import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { entryHash } from "@/lib/banking/entries";
import {
  type FakeBankAccount,
  type FakeBankData,
  FakeBankProvider,
  fakeTransaction,
} from "@/lib/banking/fake-provider";
import { resolveHeldRecord } from "@/lib/banking/held-record-write";
import type { BankBalance, BankTransaction, ListTransactionsOptions } from "@/lib/banking/provider";
import { providerErrorOfResponse } from "@/lib/banking/provider-errors";
import { fetchDateFrom, syncConnection, type SyncOptions } from "@/lib/banking/sync";
import { acquireSyncLock } from "@/lib/banking/sync-run-write";
import { suggestForTransactions } from "@/lib/category-suggestions/new-transactions";
import { getBankConnection, listBankConnections } from "@/lib/banking/queries";
import {
  bankAccountBalances,
  bankConnectionAccounts,
  bankConnections,
  bankHeldRecords,
  bankSyncRuns,
  categorySuggestions,
  historyEntries,
  historyEntrySubjects,
  legacyTransactionSources,
  transactionBankSources,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type {
  AccountId,
  BankConnectionAccountId,
  BankConnectionId,
  TransactionId,
} from "@/lib/ids";
import { containsPattern } from "@/lib/rules/pattern";
import { createRule } from "@/lib/rules/rule-write";
import { transactionVersion } from "@/lib/transactions/approval-sql";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 3 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** 12:00 in Poland on 2026-05-04: today for the range of a download. */
const NOW = new Date("2026-05-04T10:00:00Z");
const MINUTE = 60_000;
const SESSION = "fake-session-1";
const UID = "fake-account-uid-1";

/** An account of "bank 1" in PLN with `transactions`. */
function bankAccount(
  identificationHash: string,
  transactions: BankTransaction[],
  fields: Partial<FakeBankAccount> = {},
): FakeBankAccount {
  return {
    identificationHash,
    name: "konto 1",
    accountNumber: "TEST 0000 0000 0000 0001",
    currency: "PLN",
    usage: "private",
    transactions,
    balances: [],
    ...fields,
  };
}

/** "bank 1" with `accounts`, whose session `SESSION` gives each account the ID `uids[i]`. */
function bankData(accounts: FakeBankAccount[], uids: string[] = [UID]): FakeBankData {
  return {
    banks: [
      {
        name: "bank 1",
        country: "PL",
        maximumConsentValiditySeconds: 180 * 86_400,
        requiredPsuHeaders: ["psu-ip-address"],
        psuTypes: ["personal"],
        beta: false,
        accounts,
      },
    ],
    sessions: [
      {
        sessionId: SESSION,
        bank: "bank 1",
        country: "PL",
        validUntil: "2026-10-31T10:00:00Z",
        accountUids: Object.fromEntries(
          accounts.map((account, index) => [account.identificationHash, uids[index]]),
        ),
      },
    ],
  };
}

/**
 * A fake bank that gives the whole history of an account whatever first day
 * is asked for, as bank 1 does, records the range asked for, and calls `hook`
 * before it gives the transactions of an account.
 */
class HookedProvider extends FakeBankProvider {
  hook: (call: number) => Promise<void> = async () => {};
  readonly requested: ({ accountUid: string } & ListTransactionsOptions)[] = [];

  override async listTransactions(
    accountUid: string,
    options: ListTransactionsOptions = {},
  ): Promise<BankTransaction[]> {
    const { beforeNextPage, ...asked } = options;
    this.requested.push({ accountUid, ...asked });
    await this.hook(this.requested.length);
    return super.listTransactions(accountUid, { ...asked, beforeNextPage, dateFrom: undefined });
  }
}

function fake(data: FakeBankData): HookedProvider {
  return new HookedProvider(data, { now: () => NOW });
}

async function insertConnection(
  values: Partial<typeof bankConnections.$inferInsert> = {},
): Promise<BankConnectionId> {
  const [row] = await db
    .insert(bankConnections)
    .values({
      provider: "enable_banking",
      aspspName: "bank 1",
      aspspCountry: "PL",
      psuType: "personal",
      requiredPsuHeaders: ["psu-ip-address"],
      sessionId: SESSION,
      status: "active",
      consentValidUntil: new Date("2026-10-31T10:00:00Z"),
      authorizedAt: new Date("2026-03-01T10:00:00Z"),
      ...values,
    })
    .returning({ id: bankConnections.id });
  return row.id;
}

/** An account of the bank of `connectionId`, assigned to `accountId` with the ID `UID` unless said otherwise. */
async function insertBankAccount(
  connectionId: BankConnectionId,
  accountId: AccountId | null,
  fields: Partial<typeof bankConnectionAccounts.$inferInsert> = {},
): Promise<BankConnectionAccountId> {
  const [row] = await db
    .insert(bankConnectionAccounts)
    .values({
      connectionId,
      identificationHash: "account-1",
      providerAccountUid: UID,
      name: "konto 1",
      currency: "PLN",
      usage: "private",
      mapping: accountId === null ? "unassigned" : "assigned",
      accountId,
      ...fields,
    })
    .returning({ id: bankConnectionAccounts.id });
  return row.id;
}

/** A transaction moved over from the old version as downloaded from "bank 1", with the hash of `reference`. */
async function insertMigrated(
  accountId: AccountId,
  reference: string,
  values: { bookingDate: string; amountMinor: bigint; description: string; counterpartyName?: string },
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, origin: "legacy_migration", ...values })
    .returning({ id: transactions.id });
  await db.insert(legacyTransactionSources).values({
    transactionId: row.id,
    sourceKind: "bank_api",
    bankName: "bank 1",
    bankRecordIdHash: entryHash(reference),
  });
  return row.id;
}

async function insertManual(
  accountId: AccountId,
  bookingDate: string,
  amountMinor: bigint,
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate, amountMinor, description: "ręczna", origin: "manual" })
    .returning({ id: transactions.id });
  return row.id;
}

/** A connection to "bank 1" with one account of the bank assigned to a new account of the app. */
async function setUp(): Promise<{
  account: AccountId;
  connection: BankConnectionId;
  bankAccountId: BankConnectionAccountId;
}> {
  const account = await insertAccount(db);
  const connection = await insertConnection();
  const bankAccountId = await insertBankAccount(connection, account);
  return { account, connection, bankAccountId };
}

function run(
  provider: FakeBankProvider,
  connection: BankConnectionId,
  options: Partial<SyncOptions> = {},
) {
  return syncConnection(db, provider, connection, {
    trigger: "manual",
    psuHeaders: null,
    now: NOW,
    ...options,
  });
}

async function allTransactions() {
  return db
    .select({
      id: transactions.id,
      bookingDate: transactions.bookingDate,
      amountMinor: transactions.amountMinor,
      description: transactions.description,
      counterpartyName: transactions.counterpartyName,
      origin: transactions.origin,
    })
    .from(transactions)
    .orderBy(asc(transactions.bookingDate), asc(transactions.id));
}

async function heldRows() {
  return db
    .select({
      id: bankHeldRecords.id,
      entryHash: bankHeldRecords.entryHash,
      reason: bankHeldRecords.reason,
      status: bankHeldRecords.status,
      existingTransactionId: bankHeldRecords.existingTransactionId,
      amountMinor: bankHeldRecords.amountMinor,
    })
    .from(bankHeldRecords)
    .orderBy(asc(bankHeldRecords.id));
}

async function entries() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  const subjects = await db.select().from(historyEntrySubjects);
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    details: row.details,
    subjects: subjects
      .filter((subject) => subject.entryId === row.id)
      .map(({ subjectKind, subjectId }) => ({ subjectKind, subjectId }))
      .sort((a, b) => a.subjectId.localeCompare(b.subjectId)),
  }));
}

async function connectionRow(id: BankConnectionId) {
  const [row] = await db.select().from(bankConnections).where(eq(bankConnections.id, id));
  return row;
}

async function runRows() {
  return db.select().from(bankSyncRuns).orderBy(asc(bankSyncRuns.id));
}

const SHOP = fakeTransaction({
  entryReference: "entry-1",
  amount: { currency: "PLN", amount: "42.50" },
  bookingDate: "2026-04-03",
  transactionDate: "2026-04-02",
  remittanceInformation: ["zakupy 1"],
  creditorName: "sklep 1",
});

describe("syncConnection: new transactions", () => {
  it("inserts a new transaction unclassified, from the bank, with its source and other party", async () => {
    const { account, connection, bankAccountId } = await setUp();
    const provider = fake(bankData([bankAccount("account-1", [SHOP])]));

    const result = await run(provider, connection, {
      psuHeaders: { "psu-ip-address": "192.0.2.10" },
    });
    expect(result).toMatchObject({
      outcome: "succeeded",
      psuHeadersSent: true,
      counts: { fetched: 1, inserted: 1, alreadyPresent: 0, held: 0 },
    });
    expect(result.insertedTransactionIds).toHaveLength(1);
    const [id] = result.insertedTransactionIds;

    const [row] = await db.select().from(transactions).where(eq(transactions.id, id));
    expect(row).toMatchObject({
      accountId: account,
      bookingDate: "2026-04-03",
      operationDate: "2026-04-02",
      amountMinor: -4250n,
      description: "zakupy 1 · sklep 1",
      counterpartyName: "sklep 1",
      origin: "bank",
      personOverrideId: null,
      reportingScopeOverride: null,
      comment: null,
    });
    expect(await db.select().from(transactionParts)).toEqual([]);
    expect(await db.select().from(transactionBankSources)).toEqual([
      expect.objectContaining({
        transactionId: id,
        dedupeAccountId: account,
        connectionId: connection,
        connectionAccountId: bankAccountId,
        firstSyncRunId: result.runId,
        entryHash: entryHash("entry-1"),
        metadata: { direction: "DBIT", status: "BOOK", merchantCategoryCode: null },
      }),
    ]);
    expect(provider.requested).toEqual([
      { accountUid: UID, dateTo: "2026-05-04", psuHeaders: { "psu-ip-address": "192.0.2.10" } },
    ]);

    expect(await entries()).toEqual([
      {
        kind: "bank_sync_completed",
        source: "bank",
        transactionId: null,
        details: {
          connectionId: connection,
          runId: result.runId,
          trigger: "manual",
          inserted: 1,
          counterpartiesFilled: 0,
          held: 0,
          accountIds: [account],
        },
        subjects: [{ subjectKind: "account", subjectId: account }],
      },
    ]);
    expect(await runRows()).toEqual([
      expect.objectContaining({
        id: result.runId,
        trigger: "manual",
        outcome: "succeeded",
        fetched: 1,
        inserted: 1,
        psuHeadersSent: true,
        errorCode: null,
        finishedAt: NOW,
      }),
    ]);
    expect(await connectionRow(connection)).toMatchObject({
      status: "active",
      syncRunId: null,
      syncStartedAt: null,
      lastSuccessfulSyncAt: NOW,
      lastAttemptedSyncAt: NOW,
      lastErrorCode: null,
    });
    const [fetched] = await db
      .select({ fetchedThrough: bankConnectionAccounts.fetchedThrough })
      .from(bankConnectionAccounts);
    expect(fetched.fetchedThrough).toBe("2026-05-04");
  });

  it("changes nothing when the same data comes again: no transaction, no source, no entry", async () => {
    const { connection } = await setUp();
    const provider = fake(bankData([bankAccount("account-1", [SHOP, SHOP])]));

    const first = await run(provider, connection);
    expect(first.counts).toMatchObject({ inserted: 1, alreadyPresent: 1 });
    const second = await run(provider, connection, { now: new Date(NOW.getTime() + MINUTE) });
    expect(second).toMatchObject({
      outcome: "succeeded",
      insertedTransactionIds: [],
      counts: { fetched: 2, inserted: 0, alreadyPresent: 2, held: 0, newHeld: 0 },
    });

    expect(await allTransactions()).toHaveLength(1);
    const sources = await db.select().from(transactionBankSources);
    expect(sources.map((source) => source.firstSyncRunId)).toEqual([first.runId]);
    expect(await entries()).toHaveLength(1);
    expect((await runRows()).map((row) => row.outcome)).toEqual(["succeeded", "succeeded"]);
  });

  it("records the scheduler as the trigger of the run and of its entry", async () => {
    const { connection } = await setUp();
    const provider = fake(bankData([bankAccount("account-1", [SHOP])]));

    await run(provider, connection, { trigger: "scheduled" });

    expect((await runRows())[0].trigger).toBe("scheduled");
    expect((await entries())[0]).toMatchObject({
      source: "bank",
      details: { trigger: "scheduled" },
    });
  });
});

describe("syncConnection: the rule of duplicates", () => {
  it("recognises migrated operations: the same data already there, other data waits, the transaction stays", async () => {
    const { account, connection } = await setUp();
    const same = await insertMigrated(account, "migrated-1", {
      bookingDate: "2026-03-03",
      amountMinor: -7700n,
      description: "Duplikat z banku",
    });
    const amount = await insertMigrated(account, "migrated-2", {
      bookingDate: "2026-03-05",
      amountMinor: -1000n,
      description: "opis 2",
    });
    const date = await insertMigrated(account, "migrated-3", {
      bookingDate: "2026-03-06",
      amountMinor: -2000n,
      description: "opis 3",
    });
    const description = await insertMigrated(account, "migrated-4", {
      bookingDate: "2026-03-08",
      amountMinor: -3000n,
      description: "opis 4",
    });
    const before = await allTransactions();
    const provider = fake(
      bankData([
        bankAccount("account-1", [
          fakeTransaction({
            entryReference: "migrated-1",
            amount: { currency: "PLN", amount: "77.00" },
            bookingDate: "2026-03-03",
            // The date of the operation is no part of the comparison.
            transactionDate: "2026-03-01",
            remittanceInformation: ["Duplikat z banku"],
          }),
          fakeTransaction({
            entryReference: "migrated-2",
            amount: { currency: "PLN", amount: "11.00" },
            bookingDate: "2026-03-05",
            remittanceInformation: ["opis 2"],
          }),
          fakeTransaction({
            entryReference: "migrated-3",
            amount: { currency: "PLN", amount: "20.00" },
            bookingDate: "2026-03-07",
            remittanceInformation: ["opis 3"],
          }),
          fakeTransaction({
            entryReference: "migrated-4",
            amount: { currency: "PLN", amount: "30.00" },
            bookingDate: "2026-03-08",
            remittanceInformation: ["opis 4b"],
          }),
          // Unknown: not later than the last migrated one, and later.
          fakeTransaction({
            entryReference: "unknown-1",
            amount: { currency: "PLN", amount: "5.00" },
            bookingDate: "2026-03-08",
            remittanceInformation: ["opis 5"],
          }),
          fakeTransaction({
            entryReference: "unknown-2",
            amount: { currency: "PLN", amount: "6.00" },
            bookingDate: "2026-03-09",
            remittanceInformation: ["opis 6"],
          }),
        ]),
      ]),
    );

    const result = await run(provider, connection);
    expect(result.counts).toMatchObject({
      fetched: 6,
      alreadyPresent: 1,
      held: 4,
      newHeld: 4,
      inserted: 1,
    });

    const after = await allTransactions();
    expect(after.filter((row) => row.origin === "legacy_migration")).toEqual(before);
    expect(after.filter((row) => row.origin === "bank")).toMatchObject([
      { bookingDate: "2026-03-09", amountMinor: -600n, description: "opis 6" },
    ]);
    expect(await heldRows()).toEqual([
      expect.objectContaining({
        entryHash: entryHash("migrated-2"),
        reason: "changed",
        status: "open",
        existingTransactionId: amount,
        amountMinor: -1100n,
      }),
      expect.objectContaining({
        entryHash: entryHash("migrated-3"),
        reason: "changed",
        existingTransactionId: date,
      }),
      expect.objectContaining({
        entryHash: entryHash("migrated-4"),
        reason: "changed",
        existingTransactionId: description,
      }),
      expect.objectContaining({
        entryHash: entryHash("unknown-1"),
        reason: "uncertain",
        existingTransactionId: null,
      }),
    ]);
    expect((await heldRows()).map((row) => row.existingTransactionId)).not.toContain(same);
    expect((await entries())[0].details).toMatchObject({ inserted: 1, held: 4 });
  });

  it("puts a transaction that looks like one added by hand next to it, also when it is uncertain", async () => {
    const { account, connection } = await setUp();
    await insertMigrated(account, "migrated-1", {
      bookingDate: "2026-03-08",
      amountMinor: -100n,
      description: "opis 1",
    });
    const near = await insertManual(account, "2026-03-05", -4250n);
    await insertManual(account, "2026-03-03", -4250n);
    const later = await insertManual(account, "2026-04-02", -4250n);
    const provider = fake(
      bankData([
        bankAccount("account-1", [
          fakeTransaction({
            entryReference: "entry-1",
            amount: { currency: "PLN", amount: "42.50" },
            bookingDate: "2026-03-06",
          }),
          fakeTransaction({
            entryReference: "entry-2",
            amount: { currency: "PLN", amount: "42.50" },
            bookingDate: "2026-04-05",
          }),
          // Four days off the manual one: a new transaction.
          fakeTransaction({
            entryReference: "entry-3",
            amount: { currency: "PLN", amount: "42.50" },
            bookingDate: "2026-04-09",
          }),
        ]),
      ]),
    );

    const result = await run(provider, connection);
    expect(result.counts).toMatchObject({ held: 2, inserted: 1 });
    expect(await heldRows()).toEqual([
      expect.objectContaining({
        entryHash: entryHash("entry-1"),
        reason: "manual_match",
        existingTransactionId: near,
      }),
      expect.objectContaining({
        entryHash: entryHash("entry-2"),
        reason: "manual_match",
        existingTransactionId: later,
      }),
    ]);
  });

  it("closes the waiting version when the bank gives another one, so one version waits at most", async () => {
    const { account, connection } = await setUp();
    const migrated = await insertMigrated(account, "migrated-1", {
      bookingDate: "2026-03-05",
      amountMinor: -1000n,
      description: "opis 1",
    });
    const version = (amount: string) =>
      fakeTransaction({
        entryReference: "migrated-1",
        amount: { currency: "PLN", amount },
        bookingDate: "2026-03-05",
        remittanceInformation: ["opis 1"],
      });
    const data = bankData([bankAccount("account-1", [version("11.00")])]);
    const provider = fake(data);

    await run(provider, connection);
    data.banks[0].accounts[0].transactions = [version("12.00")];
    const second = await run(provider, connection);
    expect(second.counts).toMatchObject({ superseded: 1, held: 1, newHeld: 1 });
    expect(await heldRows()).toEqual([
      expect.objectContaining({ status: "superseded", amountMinor: -1100n }),
      expect.objectContaining({ status: "open", amountMinor: -1200n, existingTransactionId: migrated }),
    ]);

    // The same version again only counts as waiting.
    const third = await run(provider, connection);
    expect(third.counts).toMatchObject({ held: 1, newHeld: 0, superseded: 0 });
    // The bank gives the data that is stored: nothing waits any more.
    data.banks[0].accounts[0].transactions = [version("10.00")];
    const fourth = await run(provider, connection);
    expect(fourth.counts).toMatchObject({ alreadyPresent: 1, superseded: 1, held: 0 });
    expect((await heldRows()).map((row) => row.status)).toEqual(["superseded", "superseded"]);
    // Two downloads put a transaction aside; the others changed nothing.
    expect((await entries()).map((entry) => entry.details)).toMatchObject([{ held: 1 }, { held: 1 }]);
  });

  it("does not put a version decided on aside again", async () => {
    const { account, connection } = await setUp();
    await insertMigrated(account, "migrated-1", {
      bookingDate: "2026-03-05",
      amountMinor: -1000n,
      description: "opis 1",
    });
    const provider = fake(
      bankData([
        bankAccount("account-1", [
          fakeTransaction({
            entryReference: "migrated-1",
            amount: { currency: "PLN", amount: "11.00" },
            bookingDate: "2026-03-05",
            remittanceInformation: ["opis 1"],
          }),
        ]),
      ]),
    );
    await run(provider, connection);
    await db.update(bankHeldRecords).set({ status: "rejected", decidedAt: NOW });

    const again = await run(provider, connection);
    expect(again.counts).toMatchObject({ alreadyDecided: 1, held: 0, newHeld: 0 });
    expect(await heldRows()).toHaveLength(1);
    expect(await entries()).toHaveLength(1);
  });

  it("fills in the other party of a known transaction only when it has none, and moves its version", async () => {
    const { account, connection } = await setUp();
    const empty = await insertMigrated(account, "migrated-1", {
      bookingDate: "2026-03-05",
      amountMinor: -4250n,
      description: "zakupy 1 · sklep 1",
    });
    const named = await insertMigrated(account, "migrated-2", {
      bookingDate: "2026-03-06",
      amountMinor: -1000n,
      description: "zakupy 2 · sklep 2",
      counterpartyName: "sklep inny",
    });
    const versionOf = async (id: TransactionId) => {
      const [row] = await db
        .select({ version: transactionVersion })
        .from(transactions)
        .where(eq(transactions.id, id));
      return row.version;
    };
    const [emptyBefore, namedBefore] = [await versionOf(empty), await versionOf(named)];
    const provider = fake(
      bankData([
        bankAccount("account-1", [
          fakeTransaction({
            entryReference: "migrated-1",
            amount: { currency: "PLN", amount: "42.50" },
            bookingDate: "2026-03-05",
            remittanceInformation: ["zakupy 1"],
            creditorName: "sklep 1",
          }),
          fakeTransaction({
            entryReference: "migrated-2",
            amount: { currency: "PLN", amount: "10.00" },
            bookingDate: "2026-03-06",
            remittanceInformation: ["zakupy 2"],
            creditorName: "sklep 2",
          }),
        ]),
      ]),
    );

    const result = await run(provider, connection);
    expect(result.counts).toMatchObject({ alreadyPresent: 2, counterpartiesFilled: 1, held: 0 });
    expect(
      (await allTransactions()).map((row) => [row.id, row.counterpartyName]),
    ).toEqual([
      [empty, "sklep 1"],
      [named, "sklep inny"],
    ]);
    expect(BigInt(await versionOf(empty))).toBeGreaterThan(BigInt(emptyBefore));
    expect(await versionOf(named)).toBe(namedBefore);
    expect(await heldRows()).toEqual([]);
    expect((await entries())[0].details).toMatchObject({
      inserted: 0,
      counterpartiesFilled: 1,
      held: 0,
      accountIds: [account],
    });

    // Filled once: the next download changes nothing.
    const again = await run(provider, connection);
    expect(again.counts).toMatchObject({ counterpartiesFilled: 0 });
    expect(await entries()).toHaveLength(1);
  });

  it("counts every skipped transaction by its reason", async () => {
    const account = await insertAccount(db);
    const connection = await insertConnection();
    await insertBankAccount(connection, account, { fetchFrom: "2026-04-01" });
    const provider = fake(
      bankData([
        bankAccount("account-1", [
          fakeTransaction({ entryReference: "pending", status: "PDNG", bookingDate: "2026-04-05" }),
          fakeTransaction({ entryReference: null, bookingDate: "2026-04-05" }),
          fakeTransaction({ entryReference: "  ", bookingDate: "2026-04-05" }),
          fakeTransaction({ entryReference: "no-date", bookingDate: null }),
          fakeTransaction({
            entryReference: "euro",
            amount: { currency: "EUR", amount: "1.00" },
            bookingDate: "2026-04-05",
          }),
          fakeTransaction({
            entryReference: "zero",
            amount: { currency: "PLN", amount: "0.00" },
            bookingDate: "2026-04-05",
          }),
          fakeTransaction({ entryReference: "early", bookingDate: "2026-03-31" }),
          fakeTransaction({ entryReference: "kept", bookingDate: "2026-04-01" }),
        ]),
      ]),
    );

    const result = await run(provider, connection);
    expect(result.counts).toMatchObject({
      fetched: 8,
      inserted: 1,
      skipped: {
        pending: 1,
        no_reference: 2,
        no_date: 1,
        currency: 1,
        zero_amount: 1,
        before_start: 1,
      },
    });
    expect(provider.requested[0].dateFrom).toBe("2026-04-01");
    expect((await runRows())[0]).toMatchObject({
      skippedPending: 1,
      skippedNoReference: 2,
      skippedNoDate: 1,
      skippedCurrency: 1,
      skippedZeroAmount: 1,
      skippedBeforeStart: 1,
    });
  });
});

describe("syncConnection: an amount it cannot read", () => {
  const ODD = fakeTransaction({
    entryReference: "entry-odd",
    amount: { currency: "PLN", amount: "10.505" },
    bookingDate: "2026-04-05",
    remittanceInformation: ["zakupy\u00002"],
    creditorName: "sklep 2",
  });

  it("puts it aside as unreadable and still inserts the others", async () => {
    const { account, connection } = await setUp();
    const provider = fake(bankData([bankAccount("account-1", [SHOP, ODD])]));

    const result = await run(provider, connection);
    expect(result).toMatchObject({
      outcome: "succeeded",
      counts: { fetched: 2, inserted: 1, held: 1, newHeld: 1, unreadable: 1 },
    });
    expect(await allTransactions()).toHaveLength(1);
    const [held] = await db.select().from(bankHeldRecords);
    expect(held).toMatchObject({
      accountId: account,
      reason: "unreadable",
      status: "open",
      existingTransactionId: null,
      bookingDate: "2026-04-05",
      amountMinor: null,
      amountText: "-10.505",
      description: "zakupy2 · sklep 2",
      counterpartyName: "sklep 2",
    });
    expect((await runRows())[0]).toMatchObject({ unreadable: 1, held: 1, inserted: 1 });
    // The page of banks counts it on the card of its connection.
    expect(await listBankConnections(db, NOW)).toEqual([
      expect.objectContaining({ id: connection, heldRecords: 1 }),
    ]);
    expect(await entries()).toEqual([
      expect.objectContaining({
        kind: "bank_sync_completed",
        details: expect.objectContaining({ inserted: 1, held: 1 }),
      }),
    ]);
    expect(await connectionRow(connection)).toMatchObject({ lastErrorCode: null });
  });

  it("does not put it aside again, and not after it was closed", async () => {
    const { connection } = await setUp();
    const provider = fake(bankData([bankAccount("account-1", [ODD])]));
    await run(provider, connection);

    expect((await run(provider, connection)).counts).toMatchObject({
      held: 1,
      newHeld: 0,
      unreadable: 1,
    });
    const [held] = await heldRows();
    expect(
      await resolveHeldRecord(db, { heldRecordId: held.id, decision: "skip", now: NOW }),
    ).toEqual({ ok: true });
    expect((await run(provider, connection)).counts).toMatchObject({
      held: 0,
      alreadyDecided: 1,
      unreadable: 1,
    });
    expect(await heldRows()).toHaveLength(1);
    expect(await allTransactions()).toEqual([]);
    expect(await entries()).toHaveLength(2);
  });
});

describe("syncConnection: the accounts and the range", () => {
  it("fetches only the accounts assigned to an account of the app", async () => {
    const account = await insertAccount(db);
    const connection = await insertConnection();
    await insertBankAccount(connection, account);
    await insertBankAccount(connection, null, {
      identificationHash: "account-2",
      providerAccountUid: "uid-2",
    });
    await insertBankAccount(connection, null, {
      identificationHash: "account-3",
      providerAccountUid: "uid-3",
      usage: "business",
      mapping: "ignored",
    });
    const provider = fake(
      bankData(
        [
          bankAccount("account-1", [SHOP]),
          bankAccount("account-2", [{ ...SHOP, entryReference: "entry-2" }]),
          bankAccount("account-3", [{ ...SHOP, entryReference: "entry-3" }], { usage: "business" }),
        ],
        [UID, "uid-2", "uid-3"],
      ),
    );

    const result = await run(provider, connection);
    expect(result.counts.inserted).toBe(1);
    expect(provider.callsOf("listTransactions").map((call) => call.accountUid)).toEqual([UID]);
  });

  it("fetches an account assigned after the first download in full, and the others from the overlap", async () => {
    const first = await insertAccount(db);
    const second = await insertAccount(db, { name: "konto 2" });
    const connection = await insertConnection();
    await insertBankAccount(connection, first);
    const later = await insertBankAccount(connection, null, {
      identificationHash: "account-2",
      providerAccountUid: "uid-2",
    });
    const provider = fake(
      bankData(
        [bankAccount("account-1", [SHOP]), bankAccount("account-2", [{ ...SHOP, entryReference: "e-2" }])],
        [UID, "uid-2"],
      ),
    );
    await run(provider, connection);
    await db
      .update(bankConnectionAccounts)
      .set({ mapping: "assigned", accountId: second })
      .where(eq(bankConnectionAccounts.id, later));

    const result = await run(provider, connection);
    expect(result.counts.inserted).toBe(1);
    expect(provider.requested).toEqual([
      { accountUid: UID, dateFrom: undefined, dateTo: "2026-05-04" },
      { accountUid: UID, dateFrom: "2026-04-20", dateTo: "2026-05-04" },
      { accountUid: "uid-2", dateFrom: undefined, dateTo: "2026-05-04" },
    ]);
  });

  it("never starts before the first day to take", () => {
    expect(fetchDateFrom({ fetchFrom: null, fetchedThrough: null })).toBeUndefined();
    expect(fetchDateFrom({ fetchFrom: "2026-01-15", fetchedThrough: null })).toBe("2026-01-15");
    expect(fetchDateFrom({ fetchFrom: null, fetchedThrough: "2026-05-04" })).toBe("2026-04-20");
    expect(fetchDateFrom({ fetchFrom: "2026-04-25", fetchedThrough: "2026-05-04" })).toBe(
      "2026-04-25",
    );
  });
});

describe("syncConnection: the lock and the failures", () => {
  it("skips a download while another one runs", async () => {
    const { connection } = await setUp();
    const provider = fake(bankData([bankAccount("account-1", [SHOP])]));
    let parallel: Awaited<ReturnType<typeof run>> | undefined;
    provider.hook = async () => {
      parallel = await run(provider, connection);
    };

    const result = await run(provider, connection);
    expect(parallel).toMatchObject({ outcome: "skipped-running", insertedTransactionIds: [] });
    expect(parallel?.runId).toBeUndefined();
    expect(result.outcome).toBe("succeeded");
    expect(await runRows()).toHaveLength(1);
    expect(await allTransactions()).toHaveLength(1);
  });

  it("takes over a lock older than 30 minutes; the run that lost it writes nothing and leaves the new lock", async () => {
    const { connection } = await setUp();
    const provider = fake(bankData([bankAccount("account-1", [SHOP])]));
    const takeover = new Date(NOW.getTime() + 31 * MINUTE);
    let newRun: string | undefined;
    provider.hook = async () => {
      // Within 30 minutes the lock is still held.
      const early = await acquireSyncLock(db, {
        connectionId: connection,
        trigger: "scheduled",
        psuHeadersSent: false,
        now: new Date(NOW.getTime() + 29 * MINUTE),
      });
      expect(early).toEqual({ ok: false, reason: "running" });
      const taken = await acquireSyncLock(db, {
        connectionId: connection,
        trigger: "scheduled",
        psuHeadersSent: false,
        now: takeover,
      });
      expect(taken.ok).toBe(true);
      newRun = taken.ok ? taken.runId : undefined;
    };

    const result = await run(provider, connection);
    expect(result).toMatchObject({ outcome: "failed", errorCode: "lock_lost" });
    expect(await allTransactions()).toEqual([]);
    expect(await entries()).toEqual([]);
    const runs = await runRows();
    expect(runs.find((row) => row.id === result.runId)).toMatchObject({
      outcome: "failed",
      errorCode: "lock_lost",
    });
    expect(await connectionRow(connection)).toMatchObject({
      syncRunId: newRun,
      syncStartedAt: takeover,
      lastSuccessfulSyncAt: null,
    });
  });

  it("ends a run past its time budget as failed, without writing", async () => {
    const { connection } = await setUp();
    const provider = fake(bankData([bankAccount("account-1", [SHOP])]));
    let time = 0;
    provider.hook = async () => {
      time += 21 * MINUTE;
    };

    const result = await run(provider, connection, { clock: () => time });
    expect(result).toMatchObject({ outcome: "failed", errorCode: "time_budget" });
    expect(await allTransactions()).toEqual([]);
    expect(await entries()).toEqual([]);
    expect(await connectionRow(connection)).toMatchObject({
      status: "active",
      syncRunId: null,
      lastErrorCode: "time_budget",
    });
  });

  it("stops fetching the pages of an account once the time budget is spent", async () => {
    const { connection } = await setUp();
    const pages: string[] = [];
    const provider = new (class extends HookedProvider {
      override transactionsPage(
        accountUid: string,
        options: { dateFrom?: string; dateTo?: string; continuationKey?: string },
      ) {
        pages.push(options.continuationKey ?? "first");
        return super.transactionsPage(accountUid, options);
      }
    })(
      bankData([
        bankAccount("account-1", [
          SHOP,
          fakeTransaction({ entryReference: "entry-2", bookingDate: "2026-04-11" }),
          fakeTransaction({ entryReference: "entry-3", bookingDate: "2026-04-12" }),
        ]),
      ]),
      { now: () => NOW, pageSize: 1 },
    );
    let time = 0;
    const clock = () => {
      time += 8 * MINUTE;
      return time;
    };

    const result = await run(provider, connection, { clock });
    expect(result).toMatchObject({ outcome: "failed", errorCode: "time_budget" });
    expect(pages).toHaveLength(2);
    expect(await allTransactions()).toEqual([]);
  });

  it("writes nothing when the bank fails half way through the accounts", async () => {
    const account = await insertAccount(db);
    const other = await insertAccount(db, { name: "konto 2" });
    const connection = await insertConnection();
    await insertBankAccount(connection, account);
    await insertBankAccount(connection, other, {
      identificationHash: "account-2",
      providerAccountUid: "uid-2",
    });
    const provider = fake(
      bankData(
        [bankAccount("account-1", [SHOP]), bankAccount("account-2", [{ ...SHOP, entryReference: "e-2" }])],
        [UID, "uid-2"],
      ),
    );
    provider.hook = async (call) => {
      if (call === 2) {
        throw providerErrorOfResponse(500, "INTERNAL_ERROR");
      }
    };

    const result = await run(provider, connection);
    expect(result).toMatchObject({
      outcome: "failed",
      errorCode: "internal_error",
      insertedTransactionIds: [],
      counts: { fetched: 0, inserted: 0 },
    });
    expect(await allTransactions()).toEqual([]);
    expect(await entries()).toEqual([]);
    expect(
      (await db.select().from(bankConnectionAccounts)).map((row) => row.fetchedThrough),
    ).toEqual([null, null]);
    expect((await runRows())[0]).toMatchObject({ outcome: "failed", inserted: 0, fetched: 0 });
  });

  it("stops without retrying when the bank refuses more downloads for now", async () => {
    const { connection } = await setUp();
    const provider = fake(bankData([bankAccount("account-1", [SHOP])]));
    provider.failNext("listTransactions", { status: 429, code: "ASPSP_RATE_LIMIT_EXCEEDED" });

    const result = await run(provider, connection);
    expect(result).toMatchObject({ outcome: "rate_limited", errorCode: "aspsp_rate_limit_exceeded" });
    expect(provider.callsOf("listTransactions")).toHaveLength(1);
    expect(await connectionRow(connection)).toMatchObject({
      status: "active",
      syncRunId: null,
      lastErrorCode: "aspsp_rate_limit_exceeded",
      lastSuccessfulSyncAt: null,
    });
    expect((await runRows())[0].outcome).toBe("rate_limited");
  });

  it("asks for a new sign-in when the consent expired, without fetching transactions", async () => {
    const account = await insertAccount(db);
    const connection = await insertConnection({
      consentValidUntil: new Date(NOW.getTime() - MINUTE),
    });
    await insertBankAccount(connection, account);
    const provider = fake(bankData([bankAccount("account-1", [SHOP])]));

    const result = await run(provider, connection);
    expect(result.outcome).toBe("reconnect_required");
    expect(provider.calls).toEqual([]);
    expect(await connectionRow(connection)).toMatchObject({
      status: "reconnect_required",
      syncRunId: null,
    });
    expect((await runRows())[0].outcome).toBe("reconnect_required");

    // A connection that waits for a new sign-in starts no run.
    const again = await run(provider, connection);
    expect(again).toMatchObject({ outcome: "reconnect_required" });
    expect(again.runId).toBeUndefined();
    expect(await runRows()).toHaveLength(1);
  });

  it("asks for a new sign-in when the session of the intermediary ended", async () => {
    const { connection } = await setUp();
    const data = bankData([bankAccount("account-1", [SHOP])]);
    data.sessions = data.sessions?.map((session) => ({
      ...session,
      validUntil: "2026-05-01T00:00:00Z",
    }));
    const provider = fake(data);

    const result = await run(provider, connection);
    expect(result).toMatchObject({ outcome: "reconnect_required", errorCode: "session_expired" });
    expect(provider.callsOf("listTransactions")).toEqual([]);
    expect(await allTransactions()).toEqual([]);
  });
});

describe("syncConnection: the balance of the bank", () => {
  /** A made-up balance of `type`. */
  const balance = (
    balanceType: string,
    amount: string,
    currency = "PLN",
    referenceDate: string | null = "2026-05-03",
  ): BankBalance => ({
    name: "saldo",
    amount: { currency, amount },
    balanceType,
    referenceDate,
    lastChangeDateTime: null,
  });

  async function balanceRows() {
    return db.select().from(bankAccountBalances);
  }

  it("keeps one balance of each account at a download started by the user, with the headers sent", async () => {
    const { connection, bankAccountId } = await setUp();
    const provider = fake(
      bankData([
        bankAccount("account-1", [SHOP], {
          balances: [balance("CLAV", "100.00"), balance("CLBD", "-12.34")],
        }),
      ]),
    );

    const result = await run(provider, connection, {
      psuHeaders: { "psu-ip-address": "192.0.2.10" },
    });
    expect(result).toMatchObject({
      outcome: "succeeded",
      counts: { inserted: 1, balancesSaved: 1, balanceWarnings: 0 },
      balanceWarnings: [],
    });
    expect(provider.callsOf("getBalances")).toEqual([
      {
        operation: "getBalances",
        accountUid: UID,
        psuHeaders: { "psu-ip-address": "192.0.2.10" },
      },
    ]);
    expect(await balanceRows()).toEqual([
      {
        connectionAccountId: bankAccountId,
        amountMinor: -1234n,
        currency: "PLN",
        balanceType: "CLBD",
        referenceDate: "2026-05-03",
        fetchedAt: NOW,
      },
    ]);
    // The entry is about the transaction inserted only.
    expect((await entries()).map((entry) => entry.details)).toEqual([
      expect.objectContaining({ inserted: 1, counterpartiesFilled: 0, held: 0 }),
    ]);    // The page of the connection shows it next to the account of the bank.
    expect((await getBankConnection(db, connection))?.accounts).toEqual([
      expect.objectContaining({
        id: bankAccountId,
        balance: { amountMinor: -1234n, currency: "PLN", balanceType: "CLBD", date: "2026-05-03" },
      }),
    ]);
  });

  it("shows a balance without a date of the bank on the day it was read, in Poland", async () => {
    const { connection } = await setUp();
    const provider = fake(
      bankData([
        bankAccount("account-1", [SHOP], { balances: [balance("ITAV", "5.00", "PLN", null)] }),
      ]),
    );
    // 00:30 on 2026-05-05 in Poland.
    await run(provider, connection, { now: new Date("2026-05-04T22:30:00Z") });

    expect((await getBankConnection(db, connection))?.accounts[0].balance).toEqual({
      amountMinor: 500n,
      currency: "PLN",
      balanceType: "ITAV",
      date: "2026-05-05",
    });
  });

  it("reads no balance at an automatic download", async () => {
    const { connection } = await setUp();
    const provider = fake(
      bankData([bankAccount("account-1", [SHOP], { balances: [balance("CLBD", "10.00")] })]),
    );

    const result = await run(provider, connection, { trigger: "scheduled" });
    expect(result).toMatchObject({
      outcome: "succeeded",
      counts: { inserted: 1, balancesSaved: 0, balanceWarnings: 0 },
      balanceWarnings: [],
    });
    expect(provider.callsOf("getBalances")).toEqual([]);
    expect(await balanceRows()).toEqual([]);
  });

  it("leaves no entry for a download that changed only the balance, and keeps the newer balance", async () => {
    const { connection, bankAccountId } = await setUp();
    const data = bankData([
      bankAccount("account-1", [SHOP], { balances: [balance("CLBD", "10.00", "PLN", "2026-05-03")] }),
    ]);
    const provider = fake(data);
    await run(provider, connection);
    expect(await entries()).toHaveLength(1);

    data.banks[0].accounts[0].balances = [balance("CLBD", "20.00", "PLN", "2026-05-04")];
    const later = new Date(NOW.getTime() + MINUTE);
    const again = await run(provider, connection, { now: later });
    expect(again).toMatchObject({
      outcome: "succeeded",
      counts: { inserted: 0, alreadyPresent: 1, held: 0, counterpartiesFilled: 0, balancesSaved: 1 },
    });
    expect(await balanceRows()).toEqual([
      {
        connectionAccountId: bankAccountId,
        amountMinor: 2000n,
        currency: "PLN",
        balanceType: "CLBD",
        referenceDate: "2026-05-04",
        fetchedAt: later,
      },
    ]);
    expect(await entries()).toHaveLength(1);
  });

  it("downloads the transactions as before when the bank fails to give the balance", async () => {
    const { connection } = await setUp();
    const withBalance = fake(
      bankData([bankAccount("account-1", [SHOP], { balances: [balance("CLBD", "10.00")] })]),
    );
    withBalance.failNext("getBalances", { status: 500, code: "INTERNAL_ERROR" });

    const result = await run(withBalance, connection);
    expect(result).toMatchObject({
      outcome: "succeeded",
      counts: { fetched: 1, inserted: 1, held: 0, balancesSaved: 0, balanceWarnings: 1 },
      balanceWarnings: [
        { accountName: "konto 1", reason: "read_failed", code: "internal_error" },
      ],
    });
    expect(result.insertedTransactionIds).toHaveLength(1);
    expect(await allTransactions()).toHaveLength(1);
    expect(await balanceRows()).toEqual([]);
    expect(await entries()).toHaveLength(1);
    expect((await runRows())[0]).toMatchObject({ outcome: "succeeded", inserted: 1, errorCode: null });

    // The same as a download whose balance the bank gave.
    await truncateTables(pool);
    const { connection: other } = await setUp();
    const plain = await run(
      fake(bankData([bankAccount("account-1", [SHOP], { balances: [balance("CLBD", "10.00")] })])),
      other,
    );
    const { balancesSaved, balanceWarnings, ...operations } = plain.counts;
    expect({ balancesSaved, balanceWarnings }).toEqual({ balancesSaved: 1, balanceWarnings: 0 });
    expect(result.counts).toEqual({ ...operations, balancesSaved: 0, balanceWarnings: 1 });
  });

  it("keeps no balance in another currency than the account, with a warning", async () => {
    const { connection, bankAccountId } = await setUp();
    const provider = fake(
      bankData([
        bankAccount("account-1", [SHOP], {
          balances: [balance("CLBD", "9.00", "EUR"), balance("CLAV", "9.00", "EUR")],
        }),
      ]),
    );

    const result = await run(provider, connection);
    expect(result).toMatchObject({
      outcome: "succeeded",
      counts: { inserted: 1, balancesSaved: 0, balanceWarnings: 1 },
      balanceWarnings: [
        {
          connectionAccountId: bankAccountId,
          accountName: "konto 1",
          reason: "other_currency",
          accountCurrency: "PLN",
          currencies: ["EUR"],
        },
      ],
    });
    expect(await balanceRows()).toEqual([]);
  });

  it("keeps no balance when the download fails afterwards", async () => {
    const { connection } = await setUp();
    const provider = fake(
      bankData([bankAccount("account-1", [SHOP], { balances: [balance("CLBD", "10.00")] })]),
    );
    let time = 0;
    provider.hook = async () => {
      time += 21 * MINUTE;
    };

    const result = await run(provider, connection, { clock: () => time });
    expect(result).toMatchObject({ outcome: "failed", errorCode: "time_budget", balanceWarnings: [] });
    expect(await balanceRows()).toEqual([]);
  });
});

describe("syncConnection and the suggestions of categories after it", () => {
  /** The rule "opis zawiera „zakupy”" into a new expense category. */
  async function addShopRule() {
    const categoryId = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const rule = await createRule(db, {
      pattern: containsPattern("zakupy"),
      categoryId,
      label: null,
      reportingClass: "standard",
      priority: 100,
      direction: null,
      accountId: null,
    });
    if (!rule.ok) {
      throw new Error(`The rule was refused: ${rule.reason}`);
    }
    return categoryId;
  }

  it("gives the new transaction of a download its suggestion", async () => {
    const { connection } = await setUp();
    const categoryId = await addShopRule();
    const provider = fake(bankData([bankAccount("account-1", [SHOP])]));

    const result = await run(provider, connection);
    expect(result).toMatchObject({ outcome: "succeeded", counts: { inserted: 1 } });
    expect(await suggestForTransactions(db, "all", "bank_sync")).toMatchObject({ created: 1 });

    expect(
      await db
        .select({
          transactionId: categorySuggestions.transactionId,
          status: categorySuggestions.status,
          categoryId: categorySuggestions.categoryId,
        })
        .from(categorySuggestions),
    ).toEqual([{ transactionId: result.insertedTransactionIds[0], status: "pending", categoryId }]);
  });

  it("leaves the download as it was when the suggestions fail", async () => {
    const { connection } = await setUp();
    await addShopRule();
    const provider = fake(bankData([bankAccount("account-1", [SHOP])]));
    await pool.query(
      "CREATE FUNCTION sync_suggestions_fail_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'made-up failure'; END $$",
    );
    await pool.query(
      "CREATE TRIGGER sync_suggestions_fail_test BEFORE INSERT ON category_suggestions FOR EACH ROW EXECUTE FUNCTION sync_suggestions_fail_test()",
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const result = await run(provider, connection);
      expect(await suggestForTransactions(db, "all", "bank_sync")).toEqual({
        failed: true,
        code: "P0001",
      });

      expect(result).toMatchObject({ outcome: "succeeded", counts: { inserted: 1 } });
      expect((await runRows()).map((row) => row.outcome)).toEqual(["succeeded"]);
      expect((await allTransactions()).map((row) => row.id)).toEqual(result.insertedTransactionIds);
      expect(await db.select().from(categorySuggestions)).toEqual([]);
    } finally {
      vi.restoreAllMocks();
      await pool.query("DROP TRIGGER sync_suggestions_fail_test ON category_suggestions");
      await pool.query("DROP FUNCTION sync_suggestions_fail_test()");
    }
  });
});
