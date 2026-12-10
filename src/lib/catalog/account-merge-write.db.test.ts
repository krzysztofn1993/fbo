import { asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { setOpeningBalance } from "@/lib/balances/opening-balance-write";
import { mergeAccounts } from "@/lib/catalog/account-merge-write";
import { type AccountMergeCounts, previewAccountMerge } from "@/lib/catalog/merge-queries";
import {
  accounts,
  bankConnectionAccounts,
  bankConnections,
  bankHeldRecords,
  bankSyncRuns,
  fixedPlanItems,
  fixedPlanItemTerms,
  historyEntries,
  historyEntrySubjects,
  legacyAccountMap,
  legacyTransactionSources,
  openingBalances,
  transactionBankSources,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertPerson, insertRootCategory } from "@/lib/db/test-rows";
import {
  type AccountId,
  AccountIdSchema,
  type BankConnectionAccountId,
  type BankConnectionId,
  LegacyAccountIdSchema,
  type PersonId,
  type TransactionId,
} from "@/lib/ids";
import { transactionVersion } from "@/lib/transactions/approval-sql";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

type ReportingScope = "personal" | "business" | "excluded";

/**
 * A transaction of -12,50 on the account, with a scope and person set by hand
 * when given, approved in one part when `approved`.
 */
async function insertTransaction(
  accountId: AccountId,
  options: {
    scope?: ReportingScope;
    person?: PersonId;
    approved?: boolean;
  } = {},
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId,
      bookingDate: "2026-03-01",
      amountMinor: -1250n,
      reportingScopeOverride: options.scope ?? null,
      personOverrideId: options.person ?? null,
      origin: "legacy_migration",
    })
    .returning({ id: transactions.id });
  if (options.approved === true) {
    const categoryId = await insertRootCategory(db, {
      name: `Kategoria ${row.id}`,
      kind: "expense",
    });
    await db
      .insert(transactionParts)
      .values({ transactionId: row.id, categoryId, amountMinor: -1250n, approved: true });
  }
  return row.id;
}

/** The account, version and overrides of each transaction, by ID. */
async function storedTransactions() {
  return db
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      reportingScopeOverride: transactions.reportingScopeOverride,
      personOverrideId: transactions.personOverrideId,
      version: transactionVersion,
    })
    .from(transactions)
    .orderBy(asc(transactions.id));
}

/** Every history entry with its subjects, the oldest first. */
async function entries() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  const subjects = await db.select().from(historyEntrySubjects);
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    batchId: row.batchId,
    details: row.details,
    subjects: subjects
      .filter((subject) => subject.entryId === row.id)
      .map(({ subjectKind, subjectId }) => ({ subjectKind, subjectId }))
      .sort((a, b) => a.subjectId.localeCompare(b.subjectId)),
  }));
}

async function accountIds(): Promise<AccountId[]> {
  const rows = await db.select({ id: accounts.id }).from(accounts).orderBy(asc(accounts.id));
  return rows.map((row) => row.id);
}

/** The counts of the preview of merging `sourceId` into `targetId`; throws on a refusal. */
async function previewCounts(sourceId: AccountId, targetId: AccountId): Promise<AccountMergeCounts> {
  const preview = await previewAccountMerge(db, sourceId, targetId);
  if (!preview.ok) {
    throw new Error(`The preview refused: ${preview.reason}`);
  }
  return preview.counts;
}

const NO_COUNTS: AccountMergeCounts = {
  transactions: 0,
  approved: 0,
  scopeChanges: 0,
  approvedScopeChanges: 0,
  personChanges: 0,
  openingBalancesSummed: 0,
  openingBalancesDropped: 0,
  fixedPlanTerms: 0,
  classificationRules: 0,
};

const UNKNOWN_ACCOUNT = AccountIdSchema.parse("01900000-0000-7000-8000-0000000000a9");

/** Stores a made-up opening balance of the account on the first day of `month` (`YYYY-MM`). */
async function storeBalance(accountId: AccountId, month: string, amountMinor: bigint) {
  await db
    .insert(openingBalances)
    .values({ accountId, monthStart: `${month}-01`, amountMinor, source: "manual" });
}

describe("previewAccountMerge", () => {
  it("counts the transactions of the source, the approved ones and those that take the target's scope and person", async () => {
    const personA = await insertPerson(db, "osoba A");
    const personB = await insertPerson(db, "osoba B");
    const source = await insertAccount(db, {
      name: "bank 1",
      reportingScope: "personal",
      personId: personA,
    });
    const target = await insertAccount(db, {
      name: "bank 2",
      reportingScope: "business",
      personId: personB,
    });
    await insertTransaction(source, { approved: true });
    await insertTransaction(source);
    await insertTransaction(source, { scope: "personal", approved: true });
    await insertTransaction(source, { person: personA });
    await insertTransaction(target, { approved: true });

    const preview = await previewAccountMerge(db, source, target);
    expect(preview).toEqual({
      ok: true,
      source: {
        id: source,
        name: "bank 1",
        currency: "PLN",
        reportingScope: "personal",
        personId: personA,
        personName: "osoba A",
      },
      target: {
        id: target,
        name: "bank 2",
        currency: "PLN",
        reportingScope: "business",
        personId: personB,
        personName: "osoba B",
      },
      counts: {
        transactions: 4,
        approved: 2,
        scopeChanges: 3,
        approvedScopeChanges: 1,
        personChanges: 3,
        openingBalancesSummed: 0,
        openingBalancesDropped: 0,
        fixedPlanTerms: 0,
        classificationRules: 0,
      },
    });
  });

  it("counts no change of scope or person when the accounts share them", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    await insertTransaction(source, { approved: true });

    expect(await previewCounts(source, target)).toEqual({
      ...NO_COUNTS,
      transactions: 1,
      approved: 1,
    });
  });

  it("counts the months whose opening balances are summed and those whose balance of the source is deleted", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    const other = await insertAccount(db, { name: "bank 3" });
    // Both: January and February; the source only: March; the target only: April.
    for (const month of ["2026-01", "2026-02", "2026-03"]) {
      await storeBalance(source, month, 1000n);
    }
    for (const month of ["2026-01", "2026-02", "2026-04"]) {
      await storeBalance(target, month, 2000n);
    }
    // A balance of another account in the month of the source only changes nothing.
    await storeBalance(other, "2026-03", 3000n);

    expect(await previewCounts(source, target)).toEqual({
      ...NO_COUNTS,
      openingBalancesSummed: 2,
      openingBalancesDropped: 1,
    });
    expect(await previewCounts(target, source)).toEqual({
      ...NO_COUNTS,
      openingBalancesSummed: 2,
      openingBalancesDropped: 1,
    });
  });

  it("refuses the same account, a missing one and accounts of two currencies", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const euro = await insertAccount(db, { name: "bank 2", currency: "EUR" });

    expect(await previewAccountMerge(db, source, source)).toEqual({
      ok: false,
      reason: "same-account",
    });
    expect(await previewAccountMerge(db, source, UNKNOWN_ACCOUNT)).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await previewAccountMerge(db, UNKNOWN_ACCOUNT, source)).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await previewAccountMerge(db, source, euro)).toEqual({
      ok: false,
      reason: "currency-mismatch",
    });
  });
});

describe("mergeAccounts", () => {
  it("moves the transactions and old accounts to the target, keeps what was set by hand, and deletes the source", async () => {
    const personA = await insertPerson(db, "osoba A");
    const personB = await insertPerson(db, "osoba B");
    const source = await insertAccount(db, {
      name: "bank 1",
      type: "bank",
      reportingScope: "personal",
      personId: personA,
    });
    const target = await insertAccount(db, {
      name: "gotówka 1",
      type: "cash",
      reportingScope: "business",
      personId: personB,
    });
    const other = await insertAccount(db, { name: "bank 3" });
    const following = await insertTransaction(source, { approved: true });
    const ownScope = await insertTransaction(source, { scope: "excluded" });
    const ownPerson = await insertTransaction(source, { person: personA });
    const onTarget = await insertTransaction(target);
    const onOther = await insertTransaction(other);
    await db.insert(legacyAccountMap).values([
      {
        legacyId: LegacyAccountIdSchema.parse("01900000-0000-7000-8000-00000000b001"),
        accountId: source,
      },
      {
        legacyId: LegacyAccountIdSchema.parse("01900000-0000-7000-8000-00000000b002"),
        accountId: other,
      },
    ]);
    const before = await storedTransactions();
    const versionOf = (rows: typeof before, id: TransactionId) =>
      rows.find((row) => row.id === id)?.version;

    const expected = await previewCounts(source, target);
    expect(await mergeAccounts(db, { sourceId: source, targetId: target, expected })).toEqual({
      ok: true,
      transactions: 3,
      legacyMapRows: 1,
    });

    expect(await accountIds()).toEqual([target, other].sort());
    const after = await storedTransactions();
    expect(
      after.map(({ id, accountId, reportingScopeOverride, personOverrideId }) => ({
        id,
        accountId,
        reportingScopeOverride,
        personOverrideId,
      })),
    ).toEqual(
      [
        {
          id: following,
          accountId: target,
          reportingScopeOverride: null,
          personOverrideId: null,
        },
        {
          id: ownScope,
          accountId: target,
          reportingScopeOverride: "excluded",
          personOverrideId: null,
        },
        {
          id: ownPerson,
          accountId: target,
          reportingScopeOverride: null,
          personOverrideId: personA,
        },
        { id: onTarget, accountId: target, reportingScopeOverride: null, personOverrideId: null },
        { id: onOther, accountId: other, reportingScopeOverride: null, personOverrideId: null },
      ].sort((a, b) => a.id.localeCompare(b.id)),
    );
    // The version of every moved transaction moves on, and only theirs.
    for (const id of [following, ownScope, ownPerson]) {
      expect(BigInt(versionOf(after, id) ?? "0")).toBeGreaterThan(
        BigInt(versionOf(before, id) ?? "0"),
      );
    }
    for (const id of [onTarget, onOther]) {
      expect(versionOf(after, id)).toBe(versionOf(before, id));
    }
    expect(
      await db
        .select({ accountId: legacyAccountMap.accountId })
        .from(legacyAccountMap)
        .orderBy(asc(legacyAccountMap.legacyId)),
    ).toEqual([{ accountId: target }, { accountId: other }]);

    // One entry for the whole merge, about both accounts; none per transaction.
    expect(await entries()).toEqual([
      {
        kind: "account_merged",
        source: "manual",
        transactionId: null,
        batchId: null,
        details: {
          sourceId: source,
          targetId: target,
          removedName: "bank 1",
          transactions: 3,
          legacyMapRows: 1,
          openingBalancesSummed: 0,
          openingBalancesDropped: 0,
        },
        subjects: [
          { subjectKind: "account", subjectId: source },
          { subjectKind: "account", subjectId: target },
        ].sort((a, b) => a.subjectId.localeCompare(b.subjectId)),
      },
    ]);
  });

  it("merges an account without transactions, an old account its only reference", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    await db.insert(legacyAccountMap).values({
      legacyId: LegacyAccountIdSchema.parse("01900000-0000-7000-8000-00000000b001"),
      accountId: source,
    });

    expect(
      await mergeAccounts(db, { sourceId: source, targetId: target, expected: NO_COUNTS }),
    ).toEqual({ ok: true, transactions: 0, legacyMapRows: 1 });
    expect(await accountIds()).toEqual([target]);
    expect(await entries()).toEqual([
      expect.objectContaining({
        kind: "account_merged",
        details: {
          sourceId: source,
          targetId: target,
          removedName: "bank 1",
          transactions: 0,
          legacyMapRows: 1,
          openingBalancesSummed: 0,
          openingBalancesDropped: 0,
        },
      }),
    ]);
  });

  it("records the numbers of opening balances the preview showed in its entry", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    await storeBalance(source, "2026-01", 1000n);
    await storeBalance(source, "2026-02", 1000n);
    await storeBalance(source, "2026-03", 1000n);
    await storeBalance(target, "2026-02", 2000n);

    const expected = await previewCounts(source, target);
    expect(expected).toEqual({ ...NO_COUNTS, openingBalancesSummed: 1, openingBalancesDropped: 2 });
    expect(await mergeAccounts(db, { sourceId: source, targetId: target, expected })).toEqual({
      ok: true,
      transactions: 0,
      legacyMapRows: 0,
    });
    expect(await entries()).toEqual([
      expect.objectContaining({
        kind: "account_merged",
        details: {
          sourceId: source,
          targetId: target,
          removedName: "bank 1",
          transactions: 0,
          legacyMapRows: 0,
          openingBalancesSummed: expected.openingBalancesSummed,
          openingBalancesDropped: expected.openingBalancesDropped,
        },
      }),
    ]);
    expect(await accountIds()).toEqual([target]);
  });

  it("refuses when an opening balance of the source was stored after the preview, writing nothing", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    await storeBalance(target, "2026-02", 2000n);
    const expected = await previewCounts(source, target);
    expect(expected).toEqual(NO_COUNTS);

    // Entered by hand on the source in the month the target has one.
    expect(
      await setOpeningBalance(db, {
        accountId: source,
        month: "2026-02",
        amountMinor: 500n,
        currency: "PLN",
      }),
    ).toEqual({ ok: true, outcome: "saved" });
    const before = {
      accounts: await accountIds(),
      transactions: await storedTransactions(),
      balances: await db.select().from(openingBalances).orderBy(asc(openingBalances.id)),
      entries: await entries(),
    };

    expect(await mergeAccounts(db, { sourceId: source, targetId: target, expected })).toEqual({
      ok: false,
      reason: "count-changed",
    });
    expect(await accountIds()).toEqual(before.accounts);
    expect(await storedTransactions()).toEqual(before.transactions);
    expect(await db.select().from(openingBalances).orderBy(asc(openingBalances.id))).toEqual(
      before.balances,
    );
    expect(await entries()).toEqual(before.entries);
  });

  /** Asserts that nothing changed: the accounts, the transactions and no entry. */
  async function expectNothingWritten(
    before: { accounts: AccountId[]; transactions: Awaited<ReturnType<typeof storedTransactions>> },
  ) {
    expect(await accountIds()).toEqual(before.accounts);
    expect(await storedTransactions()).toEqual(before.transactions);
    expect(await entries()).toEqual([]);
  }

  it("refuses accounts of two currencies, a missing account and the same account, writing nothing", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const euro = await insertAccount(db, { name: "bank 2", currency: "EUR" });
    await insertTransaction(source);
    const before = { accounts: await accountIds(), transactions: await storedTransactions() };
    const expected = { ...NO_COUNTS, transactions: 1 };

    expect(await mergeAccounts(db, { sourceId: source, targetId: euro, expected })).toEqual({
      ok: false,
      reason: "currency-mismatch",
    });
    expect(
      await mergeAccounts(db, { sourceId: source, targetId: UNKNOWN_ACCOUNT, expected }),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(
      await mergeAccounts(db, { sourceId: UNKNOWN_ACCOUNT, targetId: source, expected }),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(await mergeAccounts(db, { sourceId: source, targetId: source, expected })).toEqual({
      ok: false,
      reason: "same-account",
    });
    await expectNothingWritten(before);
  });

  it("refuses when the numbers differ from those the preview showed, writing nothing", async () => {
    const personB = await insertPerson(db, "osoba B");
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2", personId: personB });
    await insertTransaction(source);
    const expected = await previewCounts(source, target);

    // A transaction moved to the source after the preview.
    await insertTransaction(source);
    let before = { accounts: await accountIds(), transactions: await storedTransactions() };
    expect(await mergeAccounts(db, { sourceId: source, targetId: target, expected })).toEqual({
      ok: false,
      reason: "count-changed",
    });
    await expectNothingWritten(before);

    // The same number of transactions, one of them now with its own person.
    const counts = await previewCounts(source, target);
    const [first] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.accountId, source))
      .limit(1);
    await db
      .update(transactions)
      .set({ personOverrideId: personB })
      .where(inArray(transactions.id, [first.id]));
    before = { accounts: await accountIds(), transactions: await storedTransactions() };
    expect(
      await mergeAccounts(db, { sourceId: source, targetId: target, expected: counts }),
    ).toEqual({ ok: false, reason: "count-changed" });
    await expectNothingWritten(before);
  });
});

// The connections to banks: an account of a bank assigned to an account of the
// app, and the operations of banks an account knows by the hash of their entry.

const BANK_NOW = new Date("2026-05-04T10:00:00Z");

async function insertConnection(
  bank: string,
  status: "active" | "deleted" = "active",
): Promise<BankConnectionId> {
  const [row] = await db
    .insert(bankConnections)
    .values({
      provider: "enable_banking",
      aspspName: bank,
      aspspCountry: "PL",
      psuType: "personal",
      sessionId: `session-${bank}-${status}`,
      status,
      consentValidUntil: new Date("2026-10-31T10:00:00Z"),
      authorizedAt: BANK_NOW,
      ...(status === "deleted" ? { deletedAt: BANK_NOW } : {}),
    })
    .returning({ id: bankConnections.id });
  return row.id;
}

async function insertAssigned(
  connectionId: BankConnectionId,
  accountId: AccountId,
  identificationHash: string,
): Promise<BankConnectionAccountId> {
  const [row] = await db
    .insert(bankConnectionAccounts)
    .values({
      connectionId,
      identificationHash,
      currency: "PLN",
      usage: "private",
      mapping: "assigned",
      accountId,
    })
    .returning({ id: bankConnectionAccounts.id });
  return row.id;
}

async function syncRun(connectionId: BankConnectionId) {
  const [run] = await db
    .insert(bankSyncRuns)
    .values({ connectionId, trigger: "manual", outcome: "succeeded" })
    .returning({ id: bankSyncRuns.id });
  return run.id;
}

const METADATA = { direction: "DBIT", status: "BOOK", merchantCategoryCode: null } as const;

/** A transaction downloaded into `accountId` from the account of a bank, known by `entryHash`. */
async function insertDownloaded(
  accountId: AccountId,
  connectionId: BankConnectionId,
  connectionAccountId: BankConnectionAccountId,
  entryHash: string,
): Promise<void> {
  const transactionId = await insertTransaction(accountId);
  await db.insert(transactionBankSources).values({
    transactionId,
    dedupeAccountId: accountId,
    connectionId,
    connectionAccountId,
    firstSyncRunId: await syncRun(connectionId),
    entryHash,
    metadata: METADATA,
  });
}

/** A transaction moved over from the old version that it downloaded from `bank 1`. */
async function insertMigratedFromBank(accountId: AccountId, entryHash: string): Promise<void> {
  const transactionId = await insertTransaction(accountId);
  await db.insert(legacyTransactionSources).values({
    transactionId,
    sourceKind: "bank_api",
    bankName: "bank 1",
    bankCountry: "PL",
    bankRecordIdHash: entryHash,
  });
}

describe("merging accounts with connections to banks", () => {
  it("refuses two accounts that both download from a bank, in the preview and the write", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    await insertAssigned(await insertConnection("bank 1"), source, "hash-1");
    await insertAssigned(await insertConnection("bank 2"), target, "hash-2");

    expect(await previewAccountMerge(db, source, target)).toEqual({
      ok: false,
      reason: "bank-mapped-both",
    });
    expect(
      await mergeAccounts(db, { sourceId: source, targetId: target, expected: NO_COUNTS }),
    ).toEqual({ ok: false, reason: "bank-mapped-both" });
    expect(await accountIds()).toHaveLength(2);
    expect(await entries()).toEqual([]);
  });

  it("moves the assignments of the source alone to the target and counts them in the entry", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    const live = await insertAssigned(await insertConnection("bank 1"), source, "hash-1");
    // An assignment of a deleted connection of the target keeps nothing apart.
    const old = await insertAssigned(await insertConnection("bank 2", "deleted"), target, "hash-2");
    const oldOfSource = await insertAssigned(
      await insertConnection("bank 3", "deleted"),
      source,
      "hash-3",
    );

    expect(await previewCounts(source, target)).toEqual(NO_COUNTS);
    expect(
      await mergeAccounts(db, { sourceId: source, targetId: target, expected: NO_COUNTS }),
    ).toMatchObject({ ok: true });

    const rows = await db
      .select({ id: bankConnectionAccounts.id, accountId: bankConnectionAccounts.accountId })
      .from(bankConnectionAccounts)
      .where(inArray(bankConnectionAccounts.id, [live, old, oldOfSource]));
    expect(rows.map((row) => row.accountId)).toEqual([target, target, target]);
    const [entry] = await entries();
    expect(entry.details).toMatchObject({ bankMappingsMoved: 2 });
  });

  it("leaves bankMappingsMoved out of the entry when the source has no assignment", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    await insertAssigned(await insertConnection("bank 1"), target, "hash-1");
    expect(
      await mergeAccounts(db, { sourceId: source, targetId: target, expected: NO_COUNTS }),
    ).toMatchObject({ ok: true });
    const [entry] = await entries();
    expect(entry.details).not.toHaveProperty("bankMappingsMoved");
  });

  it("refuses two accounts that know the same operation of a bank, in the preview and the write", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    const connection = await insertConnection("bank 1", "deleted");
    const bankAccount = await insertAssigned(connection, source, "hash-1");
    await insertDownloaded(source, connection, bankAccount, "entry-1");
    await insertMigratedFromBank(target, "entry-1");
    expect(await previewAccountMerge(db, source, target)).toEqual({
      ok: false,
      reason: "bank-entry-conflict",
    });
    expect(await previewAccountMerge(db, target, source)).toEqual({
      ok: false,
      reason: "bank-entry-conflict",
    });
    expect(
      await mergeAccounts(db, {
        sourceId: source,
        targetId: target,
        expected: { ...NO_COUNTS, transactions: 1 },
      }),
    ).toEqual({ ok: false, reason: "bank-entry-conflict" });
    expect(await accountIds()).toHaveLength(2);
    expect(await entries()).toEqual([]);
  });

  it("refuses an operation of a bank that waits for a decision on the other account", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    const connection = await insertConnection("bank 1", "deleted");
    const bankAccount = await insertAssigned(connection, target, "hash-1");
    const run = await syncRun(connection);
    await db.insert(bankHeldRecords).values({
      accountId: target,
      connectionAccountId: bankAccount,
      entryHash: "entry-1",
      versionHash: "version-1",
      reason: "uncertain",
      bookingDate: "2026-03-01",
      amountMinor: -1250n,
      description: "zakupy 1",
      metadata: METADATA,
      firstSeenRunId: run,
      lastSeenRunId: run,
    });
    await insertMigratedFromBank(source, "entry-1");

    expect(await previewAccountMerge(db, source, target)).toEqual({
      ok: false,
      reason: "bank-entry-conflict",
    });
  });

  it("merges accounts whose operations of banks differ", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    await insertMigratedFromBank(source, "entry-1");
    await insertMigratedFromBank(target, "entry-2");
    const expected = await previewCounts(source, target);
    expect(
      await mergeAccounts(db, { sourceId: source, targetId: target, expected }),
    ).toMatchObject({ ok: true });
  });
});

// The fixed items of the plan: a term of a fixed item names an account from a
// month on, and moves with the other references of the account.

/** A made-up monthly fixed expense with one term on the account, from January 2026. */
async function insertFixedTerm(accountId: AccountId): Promise<void> {
  const categoryId = await insertRootCategory(db, {
    name: `Kategoria ${accountId}`,
    kind: "expense",
  });
  const [item] = await db
    .insert(fixedPlanItems)
    .values({
      name: "Czynsz testowy",
      direction: "expense",
      currency: "PLN",
      frequency: "monthly",
      startDate: "2026-01-10",
    })
    .returning({ id: fixedPlanItems.id });
  await db.insert(fixedPlanItemTerms).values({
    itemId: item.id,
    effectiveFrom: "2026-01-01",
    amountMinor: 10_000n,
    categoryId,
    accountId,
  });
}

describe("merging accounts with terms of fixed items", () => {
  it("moves the terms to the target and counts them in the preview and the entry", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    await insertFixedTerm(source);

    const expected = await previewCounts(source, target);
    expect(expected).toEqual({ ...NO_COUNTS, fixedPlanTerms: 1 });
    expect(await mergeAccounts(db, { sourceId: source, targetId: target, expected })).toEqual({
      ok: true,
      transactions: 0,
      legacyMapRows: 0,
    });
    expect(
      await db.select({ accountId: fixedPlanItemTerms.accountId }).from(fixedPlanItemTerms),
    ).toEqual([{ accountId: target }]);
    expect(await entries()).toEqual([
      expect.objectContaining({
        kind: "account_merged",
        details: {
          sourceId: source,
          targetId: target,
          removedName: "bank 1",
          transactions: 0,
          legacyMapRows: 0,
          openingBalancesSummed: 0,
          openingBalancesDropped: 0,
          fixedPlanTerms: 1,
        },
      }),
    ]);
  });

  it("refuses when a term was added to the source after the preview, writing nothing", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    const expected = await previewCounts(source, target);
    await insertFixedTerm(source);

    expect(await mergeAccounts(db, { sourceId: source, targetId: target, expected })).toEqual({
      ok: false,
      reason: "count-changed",
    });
    expect(await accountIds()).toContain(source);
    expect(
      await db.select({ accountId: fixedPlanItemTerms.accountId }).from(fixedPlanItemTerms),
    ).toEqual([{ accountId: source }]);
    expect(await entries()).toEqual([]);
  });
});
