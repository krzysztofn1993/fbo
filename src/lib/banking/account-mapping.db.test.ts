import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { assignBankAccounts } from "@/lib/banking/account-mapping-write";
import { mappingTargets, suggestAccounts } from "@/lib/banking/queries";
import {
  bankConnectionAccounts,
  bankConnections,
  bankSyncRuns,
  historyEntries,
  historyEntrySubjects,
  legacyTransactionSources,
  transactionBankSources,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount } from "@/lib/db/test-rows";
import type { AccountId, BankConnectionAccountId, BankConnectionId } from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

const NOW = new Date("2026-05-04T10:00:00Z");

/** A connection to `bank` (made up), active unless said otherwise. */
async function insertConnection(
  bank = "bank 1",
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
      authorizedAt: NOW,
      ...(status === "deleted" ? { deletedAt: NOW } : {}),
    })
    .returning({ id: bankConnections.id });
  return row.id;
}

/** An account of the bank of `connectionId`, private in PLN without a choice unless said otherwise. */
async function insertBankAccount(
  connectionId: BankConnectionId,
  fields: Partial<typeof bankConnectionAccounts.$inferInsert> = {},
): Promise<BankConnectionAccountId> {
  const [row] = await db
    .insert(bankConnectionAccounts)
    .values({
      connectionId,
      identificationHash: "hash-1",
      name: "konto 1",
      currency: "PLN",
      usage: "private",
      ...fields,
    })
    .returning({ id: bankConnectionAccounts.id });
  return row.id;
}

/** A transaction moved over from the old version, with its source. */
async function insertMigrated(
  accountId: AccountId,
  bookingDate: string,
  source: { kind: "legacy_excel" | "bank_api"; bankName?: string; recordHash?: string },
): Promise<void> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate, amountMinor: -1250n, origin: "legacy_migration" })
    .returning({ id: transactions.id });
  await db.insert(legacyTransactionSources).values({
    transactionId: row.id,
    sourceKind: source.kind,
    bankName: source.bankName ?? null,
    bankCountry: source.bankName === undefined ? null : "PL",
    bankRecordIdHash: source.recordHash ?? null,
  });
}

/** A transaction downloaded from the account of a bank into `accountId`. */
async function insertDownloaded(
  accountId: AccountId,
  connectionId: BankConnectionId,
  connectionAccountId: BankConnectionAccountId,
  entryHash: string,
): Promise<void> {
  const [run] = await db
    .insert(bankSyncRuns)
    .values({ connectionId, trigger: "manual", outcome: "succeeded" })
    .returning({ id: bankSyncRuns.id });
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate: "2026-04-01", amountMinor: -500n, origin: "bank" })
    .returning({ id: transactions.id });
  await db.insert(transactionBankSources).values({
    transactionId: row.id,
    dedupeAccountId: accountId,
    connectionId,
    connectionAccountId,
    firstSyncRunId: run.id,
    entryHash,
    metadata: { direction: "DBIT", status: "BOOK", merchantCategoryCode: null },
  });
}

async function stored(id: BankConnectionAccountId) {
  const [row] = await db
    .select({
      mapping: bankConnectionAccounts.mapping,
      accountId: bankConnectionAccounts.accountId,
      fetchFrom: bankConnectionAccounts.fetchFrom,
      fetchedThrough: bankConnectionAccounts.fetchedThrough,
    })
    .from(bankConnectionAccounts)
    .where(eq(bankConnectionAccounts.id, id));
  return row;
}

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

describe("assignBankAccounts", () => {
  it("assigns, records one entry about the accounts of the app, and clears what was fetched", async () => {
    const home = await insertAccount(db, { name: "konto A" });
    const other = await insertAccount(db, { name: "konto B" });
    const connection = await insertConnection();
    const first = await insertBankAccount(connection, {
      mapping: "assigned",
      accountId: home,
      fetchedThrough: "2026-04-30",
    });
    const second = await insertBankAccount(connection, {
      identificationHash: "hash-2",
      fetchedThrough: "2026-04-30",
    });
    const untouched = await insertBankAccount(connection, {
      identificationHash: "hash-3",
      mapping: "ignored",
      fetchedThrough: "2026-04-30",
    });

    expect(
      await assignBankAccounts(db, connection, [
        { connectionAccountId: first, mapping: "assigned", accountId: other, fetchFrom: "2026-03-01" },
        { connectionAccountId: second, mapping: "ignored" },
        { connectionAccountId: untouched, mapping: "ignored" },
      ]),
    ).toEqual({ ok: true, changed: true });

    expect(await stored(first)).toEqual({
      mapping: "assigned",
      accountId: other,
      fetchFrom: "2026-03-01",
      fetchedThrough: null,
    });
    expect(await stored(second)).toEqual({
      mapping: "ignored",
      accountId: null,
      fetchFrom: null,
      fetchedThrough: null,
    });
    // Not changed, so it keeps what was fetched.
    expect(await stored(untouched)).toMatchObject({ mapping: "ignored", fetchedThrough: "2026-04-30" });

    expect(await entries()).toEqual([
      {
        kind: "bank_accounts_assigned",
        source: "manual",
        transactionId: null,
        batchId: null,
        details: {
          connectionId: connection,
          changes: [
            {
              connectionAccountId: first,
              before: { mapping: "assigned", accountId: home },
              after: { mapping: "assigned", accountId: other, fetchFrom: "2026-03-01" },
            },
            {
              connectionAccountId: second,
              before: { mapping: "unassigned" },
              after: { mapping: "ignored" },
            },
          ],
        },
        subjects: [
          { subjectKind: "account", subjectId: home },
          { subjectKind: "account", subjectId: other },
        ].sort((a, b) => a.subjectId.localeCompare(b.subjectId)),
      },
    ]);
  });

  it("writes nothing for a save that changes nothing", async () => {
    const home = await insertAccount(db, { name: "konto A" });
    const connection = await insertConnection();
    const account = await insertBankAccount(connection, {
      mapping: "assigned",
      accountId: home,
      fetchFrom: "2026-01-01",
      fetchedThrough: "2026-04-30",
    });
    expect(
      await assignBankAccounts(db, connection, [
        { connectionAccountId: account, mapping: "assigned", accountId: home, fetchFrom: "2026-01-01" },
      ]),
    ).toEqual({ ok: true, changed: false });
    expect(await stored(account)).toMatchObject({ fetchedThrough: "2026-04-30" });
    expect(await entries()).toEqual([]);
  });

  it("clears what was fetched on a change of the first day alone", async () => {
    const home = await insertAccount(db, { name: "konto A" });
    const connection = await insertConnection();
    const account = await insertBankAccount(connection, {
      mapping: "assigned",
      accountId: home,
      fetchFrom: "2026-01-01",
      fetchedThrough: "2026-04-30",
    });
    expect(
      await assignBankAccounts(db, connection, [
        { connectionAccountId: account, mapping: "assigned", accountId: home, fetchFrom: null },
      ]),
    ).toEqual({ ok: true, changed: true });
    expect(await stored(account)).toEqual({
      mapping: "assigned",
      accountId: home,
      fetchFrom: null,
      fetchedThrough: null,
    });
    expect(await entries()).toHaveLength(1);
  });

  it("refuses an account of the app in another currency, and a business account", async () => {
    const euro = await insertAccount(db, { name: "konto EUR", currency: "EUR" });
    const home = await insertAccount(db, { name: "konto A" });
    const connection = await insertConnection();
    const account = await insertBankAccount(connection);
    const business = await insertBankAccount(connection, {
      identificationHash: "hash-2",
      usage: "business",
      mapping: "ignored",
    });

    expect(
      await assignBankAccounts(db, connection, [
        { connectionAccountId: account, mapping: "assigned", accountId: euro },
      ]),
    ).toEqual({ ok: false, reason: "currency-mismatch", connectionAccountId: account });
    expect(
      await assignBankAccounts(db, connection, [
        { connectionAccountId: business, mapping: "assigned", accountId: home },
      ]),
    ).toEqual({ ok: false, reason: "business-account", connectionAccountId: business });
    expect(await stored(account)).toMatchObject({ mapping: "unassigned", accountId: null });
    expect(await entries()).toEqual([]);
  });

  it("gives an account of the app at most one account of a bank among the live connections", async () => {
    const home = await insertAccount(db, { name: "konto A" });
    const first = await insertConnection("bank 1");
    const taken = await insertBankAccount(first, { mapping: "assigned", accountId: home });
    const second = await insertConnection("bank 2");
    const candidate = await insertBankAccount(second, { identificationHash: "hash-9" });
    const sibling = await insertBankAccount(second, { identificationHash: "hash-10" });

    expect(
      await assignBankAccounts(db, second, [
        { connectionAccountId: candidate, mapping: "assigned", accountId: home, fetchFrom: null },
      ]),
    ).toEqual({ ok: false, reason: "account-already-mapped", connectionAccountId: candidate });
    // Two accounts of one bank to the same account of the app in one save.
    await db
      .update(bankConnectionAccounts)
      .set({ mapping: "ignored", accountId: null })
      .where(eq(bankConnectionAccounts.id, taken));
    expect(
      await assignBankAccounts(db, second, [
        { connectionAccountId: candidate, mapping: "assigned", accountId: home },
        { connectionAccountId: sibling, mapping: "assigned", accountId: home },
      ]),
    ).toEqual({ ok: false, reason: "account-already-mapped", connectionAccountId: sibling });
    expect(await entries()).toEqual([]);

    // A deleted connection keeps its assignment but takes no account.
    await db
      .update(bankConnectionAccounts)
      .set({ mapping: "assigned", accountId: home })
      .where(eq(bankConnectionAccounts.id, taken));
    await db
      .update(bankConnections)
      .set({ status: "deleted", deletedAt: NOW })
      .where(eq(bankConnections.id, first));
    expect(
      await assignBankAccounts(db, second, [
        { connectionAccountId: candidate, mapping: "assigned", accountId: home },
      ]),
    ).toEqual({ ok: true, changed: true });
  });

  it("moves an account of the app from one account of a bank to another in one save", async () => {
    const home = await insertAccount(db, { name: "konto A" });
    const connection = await insertConnection();
    const from = await insertBankAccount(connection, { mapping: "assigned", accountId: home });
    const to = await insertBankAccount(connection, { identificationHash: "hash-2" });
    expect(
      await assignBankAccounts(db, connection, [
        { connectionAccountId: from, mapping: "ignored" },
        { connectionAccountId: to, mapping: "assigned", accountId: home },
      ]),
    ).toEqual({ ok: true, changed: true });
  });

  it("keeps an account of a bank with downloaded transactions on their account of the app", async () => {
    const home = await insertAccount(db, { name: "konto A" });
    const other = await insertAccount(db, { name: "konto B" });
    const old = await insertConnection("bank 1", "deleted");
    const oldAccount = await insertBankAccount(old, { mapping: "assigned", accountId: home });
    await insertDownloaded(home, old, oldAccount, "entry-1");

    const connection = await insertConnection("bank 1");
    const account = await insertBankAccount(connection);
    expect(
      await assignBankAccounts(db, connection, [
        { connectionAccountId: account, mapping: "assigned", accountId: other },
      ]),
    ).toEqual({ ok: false, reason: "already-fetched-elsewhere", connectionAccountId: account });
    expect(await entries()).toEqual([]);

    expect(
      await assignBankAccounts(db, connection, [{ connectionAccountId: account, mapping: "ignored" }]),
    ).toEqual({ ok: true, changed: true });
    expect(
      await assignBankAccounts(db, connection, [
        { connectionAccountId: account, mapping: "assigned", accountId: home },
      ]),
    ).toEqual({ ok: true, changed: true });
  });

  it("needs a first day for an account with old transactions but none from this bank", async () => {
    const sheet = await insertAccount(db, { name: "konto A" });
    await insertMigrated(sheet, "2026-02-27", { kind: "legacy_excel" });
    await insertMigrated(sheet, "2026-02-28", { kind: "bank_api", bankName: "bank 2" });
    const fromBank = await insertAccount(db, { name: "konto B" });
    await insertMigrated(fromBank, "2026-03-15", { kind: "bank_api", bankName: "bank 1" });
    const connection = await insertConnection("bank 1");
    const first = await insertBankAccount(connection);
    const second = await insertBankAccount(connection, { identificationHash: "hash-2" });

    expect(
      await assignBankAccounts(db, connection, [
        { connectionAccountId: first, mapping: "assigned", accountId: sheet, fetchFrom: null },
      ]),
    ).toEqual({ ok: false, reason: "start-date-required", connectionAccountId: first });
    expect(await entries()).toEqual([]);

    expect(
      await assignBankAccounts(db, connection, [
        { connectionAccountId: first, mapping: "assigned", accountId: sheet, fetchFrom: "2026-03-01" },
        // Old operations of this bank: they are recognised, so no day is needed.
        { connectionAccountId: second, mapping: "assigned", accountId: fromBank, fetchFrom: null },
      ]),
    ).toEqual({ ok: true, changed: true });

    const targets = await mappingTargets(db, { name: "bank 1", country: "PL" });
    expect(targets.find((target) => target.id === sheet)).toMatchObject({
      migratedTransactions: 2,
      lastMigratedDate: "2026-02-28",
      bankOperations: 0,
      startDateRequired: true,
      suggestedFetchFrom: "2026-03-01",
    });
    expect(targets.find((target) => target.id === fromBank)).toMatchObject({
      bankOperations: 1,
      lastBankOperationDate: "2026-03-15",
      startDateRequired: false,
      suggestedFetchFrom: null,
    });
  });

  it("refuses an unknown or deleted connection and an account of another connection", async () => {
    const home = await insertAccount(db, { name: "konto A" });
    const connection = await insertConnection("bank 1");
    const other = await insertConnection("bank 2");
    const foreign = await insertBankAccount(other);
    expect(
      await assignBankAccounts(db, connection, [
        { connectionAccountId: foreign, mapping: "assigned", accountId: home },
      ]),
    ).toEqual({ ok: false, reason: "account-not-found", connectionAccountId: foreign });

    await db
      .update(bankConnections)
      .set({ status: "deleted", deletedAt: NOW })
      .where(eq(bankConnections.id, other));
    expect(
      await assignBankAccounts(db, other, [{ connectionAccountId: foreign, mapping: "ignored" }]),
    ).toEqual({ ok: false, reason: "account-not-found" });
    expect(await entries()).toEqual([]);
  });
});

describe("suggestAccounts", () => {
  it("suggests the account of the app with old operations of this bank, in the currency", async () => {
    const sheet = await insertAccount(db, { name: "konto A" });
    await insertMigrated(sheet, "2026-02-01", { kind: "legacy_excel" });
    const fromBank = await insertAccount(db, { name: "konto B" });
    await insertMigrated(fromBank, "2026-03-14", { kind: "bank_api", bankName: "bank 1" });
    await insertMigrated(fromBank, "2026-03-15", { kind: "bank_api", bankName: "bank 1" });
    const otherBank = await insertAccount(db, { name: "konto C" });
    await insertMigrated(otherBank, "2026-03-20", { kind: "bank_api", bankName: "bank 2" });

    const connection = await insertConnection("bank 1");
    const pln = await insertBankAccount(connection);
    const eur = await insertBankAccount(connection, { identificationHash: "hash-2", currency: "EUR" });
    const business = await insertBankAccount(connection, {
      identificationHash: "hash-3",
      usage: "business",
      mapping: "ignored",
    });

    const suggestions = await suggestAccounts(db, connection);
    expect(suggestions.get(pln)).toEqual({
      reason: "migrated",
      accountId: fromBank,
      bankOperations: 2,
      lastBankOperationDate: "2026-03-15",
    });
    expect(suggestions.has(eur)).toBe(false);
    expect(suggestions.has(business)).toBe(false);
  });

  it("after a deletion, suggests the account the same account of the bank had", async () => {
    const fromBank = await insertAccount(db, { name: "konto B" });
    await insertMigrated(fromBank, "2026-03-15", { kind: "bank_api", bankName: "bank 1" });
    const before = await insertAccount(db, { name: "konto A" });
    const old = await insertConnection("bank 1", "deleted");
    await insertBankAccount(old, { mapping: "assigned", accountId: before });

    const connection = await insertConnection("bank 1");
    const again = await insertBankAccount(connection);
    const fresh = await insertBankAccount(connection, { identificationHash: "hash-2" });

    const suggestions = await suggestAccounts(db, connection);
    expect(suggestions.get(again)).toEqual({ reason: "previous", accountId: before });
    expect(suggestions.get(fresh)).toMatchObject({ reason: "migrated", accountId: fromBank });
  });
});
