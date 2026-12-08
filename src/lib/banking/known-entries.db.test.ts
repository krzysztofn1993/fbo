import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { entryHash } from "@/lib/banking/entries";
import {
  EntryIdentityConflictError,
  findKnownEntries,
  findManualMatches,
  migratedCutoff,
} from "@/lib/banking/known-entries";
import {
  bankConnectionAccounts,
  bankConnections,
  bankSyncRuns,
  legacyTransactionSources,
  transactionBankSources,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount } from "@/lib/db/test-rows";
import type { AccountId, TransactionId } from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

const HASH_1 = entryHash("fake-entry-1");
const HASH_2 = entryHash("fake-entry-2");

async function insertTransaction(
  accountId: AccountId,
  values: Partial<typeof transactions.$inferInsert> = {},
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId,
      bookingDate: "2026-03-10",
      amountMinor: -4250n,
      description: "zakupy 1",
      origin: "legacy_migration",
      ...values,
    })
    .returning({ id: transactions.id });
  return row.id;
}

/** A transaction moved over from the old version, downloaded by it from a bank. */
async function insertMigrated(
  accountId: AccountId,
  hash: string | null,
  values: Partial<typeof transactions.$inferInsert> = {},
): Promise<TransactionId> {
  const id = await insertTransaction(accountId, values);
  await db.insert(legacyTransactionSources).values({
    transactionId: id,
    sourceKind: "bank_api",
    bankName: "bank 1",
    bankRecordIdHash: hash,
  });
  return id;
}

/** A transaction downloaded by this version into `accountId`. */
async function insertDownloaded(
  accountId: AccountId,
  hash: string,
  values: Partial<typeof transactions.$inferInsert> = {},
): Promise<TransactionId> {
  const [connection] = await db
    .insert(bankConnections)
    .values({
      provider: "enable_banking",
      aspspName: `bank ${hash.slice(0, 6)}`,
      aspspCountry: "PL",
      psuType: "personal",
      sessionId: "session-1",
      status: "active",
      consentValidUntil: new Date("2026-10-31T10:00:00Z"),
      authorizedAt: new Date("2026-03-01T10:00:00Z"),
    })
    .returning({ id: bankConnections.id });
  const [bankAccount] = await db
    .insert(bankConnectionAccounts)
    .values({
      connectionId: connection.id,
      identificationHash: "hash-1",
      currency: "PLN",
      usage: "private",
      mapping: "assigned",
      accountId,
    })
    .returning({ id: bankConnectionAccounts.id });
  const [run] = await db
    .insert(bankSyncRuns)
    .values({ connectionId: connection.id, trigger: "manual", outcome: "succeeded" })
    .returning({ id: bankSyncRuns.id });
  const id = await insertTransaction(accountId, { origin: "bank", ...values });
  await db.insert(transactionBankSources).values({
    transactionId: id,
    dedupeAccountId: accountId,
    connectionId: connection.id,
    connectionAccountId: bankAccount.id,
    firstSyncRunId: run.id,
    entryHash: hash,
    metadata: { direction: "DBIT", status: "BOOK", merchantCategoryCode: null },
  });
  return id;
}

describe("findKnownEntries", () => {
  it("finds an entry among the downloaded and the migrated ones, with the data of the transaction now", async () => {
    const account = await insertAccount(db);
    const downloaded = await insertDownloaded(account, HASH_1, { counterpartyName: "sklep 1" });
    const migrated = await insertMigrated(account, HASH_2, {
      bookingDate: "2026-02-01",
      amountMinor: 150000n,
      description: "wpływ 1",
    });
    // The transaction changed after it was downloaded: the current row counts.
    await db
      .update(transactions)
      .set({ description: "zakupy 2" })
      .where(eq(transactions.id, downloaded));

    const known = await findKnownEntries(db, account, [HASH_1, HASH_2, entryHash("other")]);
    expect(known).toEqual(
      new Map([
        [
          HASH_1,
          {
            transactionId: downloaded,
            bookingDate: "2026-03-10",
            amountMinor: -4250n,
            description: "zakupy 2",
            counterpartyName: "sklep 1",
            origin: "bank",
          },
        ],
        [
          HASH_2,
          {
            transactionId: migrated,
            bookingDate: "2026-02-01",
            amountMinor: 150000n,
            description: "wpływ 1",
            counterpartyName: null,
            origin: "migrated",
          },
        ],
      ]),
    );
  });

  it("finds nothing on another account", async () => {
    const account = await insertAccount(db);
    const other = await insertAccount(db, { name: "konto 2" });
    await insertDownloaded(other, HASH_1);
    await insertMigrated(other, HASH_2);

    expect(await findKnownEntries(db, account, [HASH_1, HASH_2])).toEqual(new Map());
  });

  it("stops when two transactions of one account hold the same entry", async () => {
    const account = await insertAccount(db);
    await insertDownloaded(account, HASH_1);
    await insertMigrated(account, HASH_1);

    const found = findKnownEntries(db, account, [HASH_1]);
    await expect(found).rejects.toThrow(EntryIdentityConflictError);
    await expect(findKnownEntries(db, account, [HASH_1])).rejects.toMatchObject({
      accountId: account,
      code: "entry_identity_conflict",
    });
  });
});

describe("migratedCutoff", () => {
  it("gives the last booking date of an operation the old version downloaded onto the account", async () => {
    const account = await insertAccount(db);
    expect(await migratedCutoff(db, account)).toBeNull();

    await insertMigrated(account, HASH_1, { bookingDate: "2026-02-10" });
    await insertMigrated(account, null, { bookingDate: "2026-02-20" });
    // A row of a spreadsheet does not count, even a later one.
    const sheet = await insertTransaction(account, { bookingDate: "2026-03-01" });
    await db.insert(legacyTransactionSources).values({ transactionId: sheet, sourceKind: "legacy_excel" });

    expect(await migratedCutoff(db, account)).toBe("2026-02-20");
  });
});

describe("findManualMatches", () => {
  const candidate = { entryHash: HASH_1, bookingDate: "2026-03-10", amountMinor: -4250n };

  it("finds a transaction added by hand with the same amount up to three days before or after", async () => {
    const account = await insertAccount(db);
    const before = await insertTransaction(account, { origin: "manual", bookingDate: "2026-03-07" });
    const after = await insertTransaction(account, { origin: "manual", bookingDate: "2026-03-13" });
    // Four days off, another amount, not added by hand, or on another account: no.
    await insertTransaction(account, { origin: "manual", bookingDate: "2026-03-06" });
    await insertTransaction(account, { origin: "manual", bookingDate: "2026-03-14" });
    await insertTransaction(account, { origin: "manual", amountMinor: 4250n });
    await insertTransaction(account, { origin: "manual", amountMinor: -4251n });
    await insertTransaction(account, { origin: "legacy_migration" });
    const other = await insertAccount(db, { name: "konto 2" });
    await insertTransaction(other, { origin: "manual" });

    const matches = await findManualMatches(db, account, [
      candidate,
      { entryHash: HASH_2, bookingDate: "2026-05-01", amountMinor: -4250n },
    ]);
    expect([...matches.keys()]).toEqual([HASH_1]);
    expect(matches.get(HASH_1)?.map((match) => match.transactionId)).toEqual([before, after]);
  });

  it("puts the nearest first, then the earlier date, then the smaller ID", async () => {
    const account = await insertAccount(db);
    const laterFar = await insertTransaction(account, { origin: "manual", bookingDate: "2026-03-12" });
    const earlierFar = await insertTransaction(account, { origin: "manual", bookingDate: "2026-03-08" });
    const sameDayFirst = await insertTransaction(account, {
      origin: "manual",
      bookingDate: "2026-03-11",
    });
    const sameDaySecond = await insertTransaction(account, {
      origin: "manual",
      bookingDate: "2026-03-11",
    });
    const nearest = await insertTransaction(account, { origin: "manual", bookingDate: "2026-03-10" });

    const matches = await findManualMatches(db, account, [candidate]);
    expect(matches.get(HASH_1)?.map((match) => match.transactionId)).toEqual([
      nearest,
      sameDayFirst,
      sameDaySecond,
      earlierFar,
      laterFar,
    ]);
  });

  it("gives the earlier date when two are as far before and after", async () => {
    const account = await insertAccount(db);
    const later = await insertTransaction(account, { origin: "manual", bookingDate: "2026-03-12" });
    const earlier = await insertTransaction(account, { origin: "manual", bookingDate: "2026-03-08" });

    const matches = await findManualMatches(db, account, [candidate]);
    expect(matches.get(HASH_1)?.map((match) => match.transactionId)).toEqual([earlier, later]);
  });
});
