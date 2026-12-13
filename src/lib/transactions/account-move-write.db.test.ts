import { asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  historyEntries,
  historyEntrySubjects,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertPerson, insertRootCategory } from "@/lib/db/test-rows";
import { parseHistoryDetails } from "@/lib/history/entries";
import {
  type AccountId,
  AccountIdSchema,
  type CategoryId,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";
import { moveTransactionsToAccount } from "@/lib/transactions/account-move-write";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { moveImpact } from "@/lib/transactions/move-impact";
import { getTransaction, listMoveGroups, listTransactions } from "@/lib/transactions/queries";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Made-up IDs that no row has. */
const missingAccount = AccountIdSchema.parse("0190a000-0000-7000-8000-0000000000a1");
const missingTransaction = TransactionIdSchema.parse("0190a000-0000-7000-8000-0000000000d1");

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

type NewTransaction = {
  account: AccountId;
  amountMinor?: bigint;
  approved?: boolean;
  reportingScopeOverride?: "personal" | "business" | "excluded";
  personOverrideId?: (typeof transactions.$inferInsert)["personOverrideId"];
};

let category: CategoryId;

/** A transaction of 2026-03 with one part in the category, approved unless told otherwise. */
async function insertTransaction(fields: NewTransaction): Promise<TransactionId> {
  const amountMinor = fields.amountMinor ?? -1250n;
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: fields.account,
      amountMinor,
      bookingDate: "2026-03-15",
      reportingScopeOverride: fields.reportingScopeOverride,
      personOverrideId: fields.personOverrideId,
      origin: "legacy_migration",
    })
    .returning({ id: transactions.id });
  await db.insert(transactionParts).values({
    transactionId: row.id,
    categoryId: category,
    amountMinor,
    approved: fields.approved ?? true,
  });
  return row.id;
}

/**
 * A personal PLN account of "osoba A" to move from, a business PLN account of
 * "osoba B" to move to, and a EUR account.
 */
async function accounts() {
  category = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
  const personA = await insertPerson(db, "osoba A");
  const personB = await insertPerson(db, "osoba B");
  const source = await insertAccount(db, { name: "bank 1", personId: personA });
  const target = await insertAccount(db, {
    name: "bank 2",
    reportingScope: "business",
    personId: personB,
  });
  const euro = await insertAccount(db, { name: "bank 3", currency: "EUR" });
  return { personA, personB, source, target, euro };
}

/** The account and the version of each transaction, by ID. */
async function stateOf(ids: readonly TransactionId[]) {
  const rows = await db
    .select({ id: transactions.id, accountId: transactions.accountId, version: transactionVersion })
    .from(transactions)
    .where(inArray(transactions.id, [...ids]))
    .orderBy(asc(transactions.id));
  return new Map(rows.map((row) => [row.id, row]));
}

/** Every history entry in the order it was written, with its details read back. */
async function historyOf() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    batchId: row.batchId,
    details: parseHistoryDetails(row.kind, row.details),
  }));
}

/** Everything a move may change, to show that a refused one changed nothing. */
async function snapshot(ids: readonly TransactionId[]) {
  return {
    transactions: await stateOf(ids),
    history: await historyOf(),
    subjects: await db.select().from(historyEntrySubjects),
  };
}

describe("moveTransactionsToAccount", () => {
  it("moves the chosen transactions with one entry each in one batch, leaving those already there", async () => {
    const { personB, source, target } = await accounts();
    const personC = await insertPerson(db, "osoba C");
    const follows = await insertTransaction({ account: source });
    const own = await insertTransaction({
      account: source,
      reportingScopeOverride: "excluded",
      personOverrideId: personC,
    });
    const there = await insertTransaction({ account: target });
    const before = await stateOf([follows, own, there]);

    expect(
      await moveTransactionsToAccount(db, {
        selection: { ids: [there, follows, own] },
        targetAccountId: target,
        expectedCount: 3,
      }),
    ).toEqual({ ok: true, moved: 2, alreadyThere: 1, movedIds: [follows, own].sort() });

    const after = await stateOf([follows, own, there]);
    expect([...after.values()].map((row) => row.accountId)).toEqual([target, target, target]);
    for (const id of [follows, own]) {
      expect(BigInt(after.get(id)!.version)).toBeGreaterThan(BigInt(before.get(id)!.version));
    }
    expect(after.get(there)!.version).toBe(before.get(there)!.version);

    // The transaction without its own scope and person takes those of the new
    // account; the one with them keeps them.
    expect(await getTransaction(db, follows)).toMatchObject({
      accountId: target,
      personId: personB,
      reportingScopeOverride: null,
      accountReportingScope: "business",
      state: "approved",
    });
    expect(await getTransaction(db, own)).toMatchObject({
      accountId: target,
      personId: personC,
      personOverrideId: personC,
      reportingScopeOverride: "excluded",
    });

    const history = await historyOf();
    expect(
      history.map(({ kind, source, transactionId, details }) => ({
        kind,
        source,
        transactionId,
        details,
      })),
    ).toEqual([
      {
        kind: "transaction_account_changed",
        source: "manual",
        transactionId: follows,
        details: { fromAccountId: source, toAccountId: target },
      },
      {
        kind: "transaction_account_changed",
        source: "manual",
        transactionId: own,
        details: { fromAccountId: source, toAccountId: target },
      },
    ]);
    const [first, second] = history;
    expect(first.batchId).toMatch(UUID_V7);
    expect(second.batchId).toBe(first.batchId);
    for (const entry of history) {
      expect(
        await db
          .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
          .from(historyEntrySubjects)
          .where(eq(historyEntrySubjects.entryId, entry.id))
          .orderBy(historyEntrySubjects.subjectId),
      ).toEqual([
        { kind: "account", id: source },
        { kind: "account", id: target },
      ]);
    }
  });

  it("moves every transaction of the filters, under their count", async () => {
    const { source, target } = await accounts();
    const expenses = [
      await insertTransaction({ account: source }),
      await insertTransaction({ account: source, approved: false }),
      await insertTransaction({ account: source }),
    ];
    const income = await insertTransaction({ account: source, amountMinor: 5000n });
    const elsewhere = await insertTransaction({ account: target });

    expect(
      await moveTransactionsToAccount(db, {
        selection: { filters: { account: source, direction: "expense" } },
        targetAccountId: target,
        expectedCount: 3,
      }),
    ).toEqual({ ok: true, moved: 3, alreadyThere: 0, movedIds: [...expenses].sort() });

    const after = await stateOf([...expenses, income, elsewhere]);
    for (const id of expenses) {
      expect(after.get(id)!.accountId).toBe(target);
    }
    expect(after.get(income)!.accountId).toBe(source);
    const history = await historyOf();
    expect(history.map((entry) => entry.transactionId)).toEqual(expenses);
    expect(new Set(history.map((entry) => entry.batchId)).size).toBe(1);
  });

  it("refuses a set whose count changed since the confirmation, and writes nothing", async () => {
    const { source, target } = await accounts();
    const first = await insertTransaction({ account: source });
    // A transaction that joined the filter after the confirmation was shown.
    const second = await insertTransaction({ account: source });
    const before = await snapshot([first, second]);

    expect(
      await moveTransactionsToAccount(db, {
        selection: { filters: { account: source } },
        targetAccountId: target,
        expectedCount: 1,
      }),
    ).toEqual({ ok: false, reason: "count-changed" });
    // A chosen transaction that is gone.
    expect(
      await moveTransactionsToAccount(db, {
        selection: { ids: [first, missingTransaction] },
        targetAccountId: target,
        expectedCount: 2,
      }),
    ).toEqual({ ok: false, reason: "count-changed" });

    expect(await snapshot([first, second])).toEqual(before);
  });

  it("refuses a transaction in another currency than the account, and writes nothing", async () => {
    const { source, target, euro } = await accounts();
    const zloty = await insertTransaction({ account: source });
    const foreign = await insertTransaction({ account: euro });
    const before = await snapshot([zloty, foreign]);

    expect(
      await moveTransactionsToAccount(db, {
        selection: { ids: [zloty, foreign] },
        targetAccountId: target,
        expectedCount: 2,
      }),
    ).toEqual({ ok: false, reason: "currency-mismatch" });
    expect(
      await moveTransactionsToAccount(db, {
        selection: { ids: [zloty] },
        targetAccountId: euro,
        expectedCount: 1,
      }),
    ).toEqual({ ok: false, reason: "currency-mismatch" });

    expect(await snapshot([zloty, foreign])).toEqual(before);
  });

  it("refuses an empty selection and an account that is not there", async () => {
    const { source, target } = await accounts();
    const id = await insertTransaction({ account: source });
    const before = await snapshot([id]);

    expect(
      await moveTransactionsToAccount(db, {
        selection: { ids: [] },
        targetAccountId: target,
        expectedCount: 0,
      }),
    ).toEqual({ ok: false, reason: "nothing-selected" });
    expect(
      await moveTransactionsToAccount(db, {
        selection: { filters: { account: target } },
        targetAccountId: target,
        expectedCount: 0,
      }),
    ).toEqual({ ok: false, reason: "nothing-selected" });
    expect(
      await moveTransactionsToAccount(db, {
        selection: { ids: [id] },
        targetAccountId: missingAccount,
        expectedCount: 1,
      }),
    ).toEqual({ ok: false, reason: "account-not-found" });

    expect(await snapshot([id])).toEqual(before);
  });

  it("gives one moved transaction no batch, and moves nothing when all are there already", async () => {
    const { source, target } = await accounts();
    const id = await insertTransaction({ account: source });

    expect(
      await moveTransactionsToAccount(db, {
        selection: { ids: [id] },
        targetAccountId: target,
        expectedCount: 1,
      }),
    ).toEqual({ ok: true, moved: 1, alreadyThere: 0, movedIds: [id] });
    expect((await historyOf()).map((entry) => entry.batchId)).toEqual([null]);

    const before = await snapshot([id]);
    expect(
      await moveTransactionsToAccount(db, {
        selection: { ids: [id] },
        targetAccountId: target,
        expectedCount: 1,
      }),
    ).toEqual({ ok: true, moved: 0, alreadyThere: 1, movedIds: [] });
    expect(await snapshot([id])).toEqual(before);
  });
});

describe("listMoveGroups", () => {
  it("groups the selection by what the move changes, for the impact on each account", async () => {
    const { personB, source, target } = await accounts();
    const personC = await insertPerson(db, "osoba C");
    const ids = [
      await insertTransaction({ account: source }),
      await insertTransaction({ account: source }),
      await insertTransaction({ account: source, approved: false }),
      await insertTransaction({
        account: source,
        reportingScopeOverride: "personal",
        personOverrideId: personC,
      }),
      await insertTransaction({ account: target }),
    ];
    const other = await insertTransaction({ account: source, amountMinor: 900n });

    const byIds = await listMoveGroups(db, { ids });
    const byFilters = await listMoveGroups(db, {
      filters: { direction: "expense" },
    });
    expect(byFilters).toEqual(byIds);
    expect(byIds.reduce((sum, group) => sum + group.count, 0)).toBe(5);
    expect(ids).not.toContain(other);

    expect(moveImpact(byIds, { id: target, reportingScope: "business", personId: personB })).toEqual({
      total: 5,
      moving: 4,
      alreadyThere: 1,
      approved: 3,
      scopeChanges: 3,
      approvedScopeChanges: 2,
      personChanges: 3,
      ownScope: 1,
      ownPerson: 1,
    });
    expect(await listMoveGroups(db, { ids: [] })).toEqual([]);
  });
});

describe("filteredTransactionIds", () => {
  it("gives the list its count", async () => {
    const { source } = await accounts();
    await insertTransaction({ account: source });
    await insertTransaction({ account: source, amountMinor: 700n });

    expect((await listTransactions(db, { direction: "income" }, 1)).total).toBe(1);
    expect((await listTransactions(db, {}, 1)).total).toBe(2);
  });
});
