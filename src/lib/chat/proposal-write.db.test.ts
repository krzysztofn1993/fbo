// The proposals of the chat: stored from a query of the model without
// touching financial data, applied all or nothing with one history entry per
// transaction of the source `chat`, rejected, refreshed and deleted; an
// apply that races a rename of its label ends without a deadlock.

import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { renameLabel } from "@/lib/catalog/label-write";
import { labelKey } from "@/lib/catalog/labels";
import { previewLabelRename } from "@/lib/catalog/queries";
import {
  applyProposal,
  createProposal,
  type CreateProposalResult,
  deleteProposal,
  refreshProposal,
  rejectProposal,
} from "@/lib/chat/proposal-write";
import { getProposal, listProposals } from "@/lib/chat/proposal-queries";
import {
  categories,
  chatProposalItems,
  chatProposals,
  historyEntries,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testChatDatabaseUrl, testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, ChatProposalId, TransactionId } from "@/lib/ids";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import type { ReportingClass } from "@/lib/transactions/filters";

const ownerPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 4 });
const chatPool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 2 });
const db = drizzle({ client: ownerPool });

let accountId: AccountId;

beforeEach(async () => {
  await truncateTables(ownerPool);
  accountId = await insertAccount(db);
});

afterAll(async () => {
  await chatPool.end();
  await ownerPool.end();
});

type NewPart = {
  categoryId: CategoryId;
  amountMinor?: bigint;
  label?: string | null;
  reportingClass?: ReportingClass;
  approved?: boolean;
};

/** A transaction of -1000 booked on 2026-03-15, with its parts (each of the whole amount unless given). */
async function insertTransaction(parts: NewPart[] = [], amountMinor = -1000n): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, amountMinor, bookingDate: "2026-03-15", origin: "manual", description: "opis" })
    .returning({ id: transactions.id });
  for (const part of parts) {
    await db.insert(transactionParts).values({ transactionId: row.id, amountMinor, ...part });
  }
  return row.id;
}

function expenseCategory(name: string, type: "standard" | "labeled" = "standard") {
  return insertRootCategory(db, { name, kind: "expense", type });
}

/** The query of the model for these transactions, each with its class. */
function queryFor(rows: readonly [TransactionId, ReportingClass][]): string {
  const values = rows.map(([id, rc]) => `('${id}'::uuid, '${rc}')`).join(", ");
  return `SELECT t.id, v.rc AS reporting_class FROM transactions t JOIN (VALUES ${values}) AS v(id, rc) ON v.id = t.id`;
}

async function propose(
  rows: readonly [TransactionId, ReportingClass][],
  categoryId: CategoryId,
  label: string | null = null,
): Promise<CreateProposalResult> {
  return createProposal(db, chatPool, {
    transactionsQuery: queryFor(rows),
    categoryId,
    label,
    modelName: "model 1",
  });
}

async function proposed(
  rows: readonly [TransactionId, ReportingClass][],
  categoryId: CategoryId,
  label: string | null = null,
): Promise<ChatProposalId> {
  const result = await propose(rows, categoryId, label);
  if (!result.ok) {
    throw new Error(`Expected a proposal, got ${result.reason}: ${result.message}`);
  }
  return result.id;
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

async function partsOf(id: TransactionId) {
  return db
    .select({
      categoryId: transactionParts.categoryId,
      label: transactionParts.label,
      reportingClass: transactionParts.reportingClass,
      approved: transactionParts.approved,
    })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, id))
    .orderBy(asc(transactionParts.id));
}

async function historyRows() {
  return db
    .select({
      kind: historyEntries.kind,
      source: historyEntries.source,
      transactionId: historyEntries.transactionId,
      batchId: historyEntries.batchId,
    })
    .from(historyEntries)
    .orderBy(asc(historyEntries.id));
}

async function proposalRow(id: ChatProposalId) {
  const [row] = await db.select().from(chatProposals).where(eq(chatProposals.id, id));
  return row;
}

async function proposalCount(): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(chatProposals);
  return row.count;
}

/** The versions of transactions and the history, to show that nothing was written. */
async function dataSnapshot(ids: readonly TransactionId[]) {
  return {
    versions: await Promise.all(ids.map(versionOf)),
    parts: await Promise.all(ids.map(partsOf)),
    history: await historyRows(),
  };
}

/** Moves the version of a transaction on, as any write does. */
async function touch(id: TransactionId): Promise<void> {
  await db
    .update(transactions)
    .set({ updatedAt: sql`${transactions.updatedAt} + interval '1 second'` })
    .where(eq(transactions.id, id));
}

describe("applyProposal", () => {
  it("approves every item with its class, one entry each of the source chat, in one batch", async () => {
    const category = await expenseCategory("Kategoria A");
    const other = await expenseCategory("Kategoria B");
    const first = await insertTransaction();
    const second = await insertTransaction([{ categoryId: other }]);
    const third = await insertTransaction();
    const id = await proposed(
      [
        [first, "standard"],
        [second, "business_expense"],
        [third, "savings_investment"],
      ],
      category,
    );

    const result = await applyProposal(db, id, { confirmApproved: false });

    expect(result).toEqual({ ok: true, appliedCount: 3, batchId: expect.any(String) });
    expect(await partsOf(first)).toEqual([
      { categoryId: category, label: null, reportingClass: "standard", approved: true },
    ]);
    expect(await partsOf(second)).toEqual([
      { categoryId: category, label: null, reportingClass: "business_expense", approved: true },
    ]);
    expect(await partsOf(third)).toEqual([
      { categoryId: category, label: null, reportingClass: "savings_investment", approved: true },
    ]);
    const batchId = result.ok ? result.batchId : null;
    const sorted = [first, second, third].sort();
    expect(await historyRows()).toEqual(
      sorted.map((transactionId) => ({
        kind: transactionId === second ? "classification_changed" : "classification_assigned",
        source: "chat",
        transactionId,
        batchId,
      })),
    );
    const row = await proposalRow(id);
    expect(row.status).toBe("applied");
    expect(row.decidedAt).not.toBeNull();
    expect(row.appliedBatchId).toBe(batchId);
  });

  it("writes one entry without a batch for a proposal of one item", async () => {
    const category = await expenseCategory("Kategoria A");
    const only = await insertTransaction();
    const id = await proposed([[only, "standard"]], category);

    expect(await applyProposal(db, id, { confirmApproved: false })).toEqual({
      ok: true,
      appliedCount: 1,
      batchId: null,
    });
    expect(await historyRows()).toEqual([
      { kind: "classification_assigned", source: "chat", transactionId: only, batchId: null },
    ]);
    const row = await proposalRow(id);
    expect(row.status).toBe("applied");
    expect(row.appliedBatchId).toBeNull();
  });

  it("writes nothing when one item changed after the proposal, and the proposal shows as stale", async () => {
    const category = await expenseCategory("Kategoria A");
    const first = await insertTransaction();
    const second = await insertTransaction();
    const id = await proposed(
      [
        [first, "standard"],
        [second, "standard"],
      ],
      category,
    );
    await touch(second);
    const before = await dataSnapshot([first, second]);

    expect(await applyProposal(db, id, { confirmApproved: true })).toEqual({
      ok: false,
      reason: "stale",
      transactionIds: [second],
    });
    expect(await dataSnapshot([first, second])).toEqual(before);
    expect((await proposalRow(id)).status).toBe("pending");
    expect(await getProposal(db, id)).toMatchObject({ stale: true, staleReason: "items" });
  });

  it("is stale when an item became split or its row went with its transaction", async () => {
    const category = await expenseCategory("Kategoria A");
    const other = await expenseCategory("Kategoria B");
    const first = await insertTransaction();
    const second = await insertTransaction();
    const split = await proposed(
      [
        [first, "standard"],
        [second, "standard"],
      ],
      category,
    );
    await db.insert(transactionParts).values([
      { transactionId: first, categoryId: other, amountMinor: -400n },
      { transactionId: first, categoryId: other, amountMinor: -600n },
    ]);
    expect(await applyProposal(db, split, { confirmApproved: true })).toEqual({
      ok: false,
      reason: "stale",
      transactionIds: [first],
    });

    await rejectProposal(db, split);
    const third = await insertTransaction();
    const missing = await proposed(
      [
        [second, "standard"],
        [third, "standard"],
      ],
      category,
    );
    await db.delete(transactions).where(eq(transactions.id, third));
    expect(await applyProposal(db, missing, { confirmApproved: true })).toEqual({
      ok: false,
      reason: "stale",
      transactionIds: [],
    });
    expect(await historyRows()).toEqual([]);
  });

  it("refuses a proposal with an approved item without the confirmation, and writes nothing", async () => {
    const category = await expenseCategory("Kategoria A");
    const other = await expenseCategory("Kategoria B");
    const approved = await insertTransaction([{ categoryId: other, approved: true }]);
    const open = await insertTransaction();
    const id = await proposed(
      [
        [approved, "standard"],
        [open, "standard"],
      ],
      category,
    );
    const before = await dataSnapshot([approved, open]);

    expect(await applyProposal(db, id, { confirmApproved: false })).toEqual({
      ok: false,
      reason: "approved-not-confirmed",
    });
    expect(await dataSnapshot([approved, open])).toEqual(before);

    expect(await applyProposal(db, id, { confirmApproved: true })).toMatchObject({
      ok: true,
      appliedCount: 2,
    });
  });

  it("applies once when two applies of the same proposal run at the same time", async () => {
    const category = await expenseCategory("Kategoria A");
    const ids = [await insertTransaction(), await insertTransaction(), await insertTransaction()];
    const id = await proposed(
      ids.map((transactionId) => [transactionId, "standard"] as [TransactionId, ReportingClass]),
      category,
    );

    const results = await Promise.all([
      applyProposal(db, id, { confirmApproved: false }),
      applyProposal(db, id, { confirmApproved: false }),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, reason: "already-decided" },
    ]);
    expect(await historyRows()).toHaveLength(3);
  });

  it("refuses a decided proposal", async () => {
    const category = await expenseCategory("Kategoria A");
    const id = await proposed([[await insertTransaction(), "standard"]], category);
    await rejectProposal(db, id);

    expect(await applyProposal(db, id, { confirmApproved: true })).toEqual({
      ok: false,
      reason: "already-decided",
    });
    expect(await historyRows()).toEqual([]);
  });

  it("writes the label of the proposal in a labeled category", async () => {
    const category = await expenseCategory("Kategoria A", "labeled");
    const only = await insertTransaction();
    const id = await proposed([[only, "business_tax"]], category, "Etykieta 1");

    expect(await applyProposal(db, id, { confirmApproved: false })).toMatchObject({ ok: true });
    expect(await partsOf(only)).toEqual([
      { categoryId: category, label: "Etykieta 1", reportingClass: "business_tax", approved: true },
    ]);
  });
});

describe("createProposal", () => {
  it("stores the items with their classes and whether they were approved", async () => {
    const category = await expenseCategory("Kategoria A");
    const other = await expenseCategory("Kategoria B");
    const open = await insertTransaction();
    const approved = await insertTransaction([{ categoryId: other, approved: true }]);

    const result = await propose(
      [
        [open, "business_expense"],
        [approved, "standard"],
      ],
      category,
    );

    expect(result).toEqual({
      ok: true,
      id: expect.any(String),
      itemCount: 2,
      approvedCount: 1,
      skippedSplit: 0,
      skippedUnchanged: 0,
    });
    const id = result.ok ? result.id : ("" as ChatProposalId);
    const items = await db
      .select({
        transactionId: chatProposalItems.transactionId,
        transactionVersion: chatProposalItems.transactionVersion,
        reportingClass: chatProposalItems.reportingClass,
        wasApproved: chatProposalItems.wasApproved,
      })
      .from(chatProposalItems)
      .where(eq(chatProposalItems.proposalId, id))
      .orderBy(asc(chatProposalItems.transactionId));
    expect(items).toEqual(
      [
        {
          transactionId: open,
          transactionVersion: await versionOf(open),
          reportingClass: "business_expense",
          wasApproved: false,
        },
        {
          transactionId: approved,
          transactionVersion: await versionOf(approved),
          reportingClass: "standard",
          wasApproved: true,
        },
      ].sort((a, b) => (a.transactionId < b.transactionId ? -1 : 1)),
    );
    expect(await proposalRow(id)).toMatchObject({
      status: "pending",
      categoryId: category,
      label: null,
      modelName: "model 1",
      itemCount: 2,
      decidedAt: null,
      appliedBatchId: null,
      supersededById: null,
    });
    expect(await historyRows()).toEqual([]);
  });

  it("leaves out a split transaction", async () => {
    const category = await expenseCategory("Kategoria A");
    const other = await expenseCategory("Kategoria B");
    const split = await insertTransaction([
      { categoryId: other, amountMinor: -300n },
      { categoryId: other, amountMinor: -700n },
    ]);
    const open = await insertTransaction();

    expect(
      await propose(
        [
          [split, "standard"],
          [open, "standard"],
        ],
        category,
      ),
    ).toMatchObject({ ok: true, itemCount: 1, skippedSplit: 1, skippedUnchanged: 0 });
  });

  it("leaves out a transaction approved in the category and label key with the same class only", async () => {
    const category = await expenseCategory("Kategoria A", "labeled");
    const sameClass = await insertTransaction([
      { categoryId: category, label: "ETYKIETA 1", reportingClass: "standard", approved: true },
    ]);
    const otherClass = await insertTransaction([
      { categoryId: category, label: "ETYKIETA 1", reportingClass: "standard", approved: true },
    ]);

    const result = await propose(
      [
        [sameClass, "standard"],
        [otherClass, "business_tax"],
      ],
      category,
      "Etykieta 1",
    );
    expect(result).toMatchObject({
      ok: true,
      itemCount: 1,
      approvedCount: 1,
      skippedSplit: 0,
      skippedUnchanged: 1,
    });
    const id = result.ok ? result.id : ("" as ChatProposalId);
    const items = await db
      .select({ transactionId: chatProposalItems.transactionId })
      .from(chatProposalItems)
      .where(eq(chatProposalItems.proposalId, id));
    expect(items).toEqual([{ transactionId: otherClass }]);
  });

  it("stores nothing when nothing is left", async () => {
    const category = await expenseCategory("Kategoria A");
    const unchanged = await insertTransaction([{ categoryId: category, approved: true }]);

    expect(await propose([[unchanged, "standard"]], category)).toMatchObject({
      ok: false,
      reason: "nothing-left",
    });
    expect(await proposalCount()).toBe(0);
  });

  it("refuses the whole proposal for a row without a reporting class, and stores nothing", async () => {
    const category = await expenseCategory("Kategoria A");
    const first = await insertTransaction();
    const second = await insertTransaction();

    const result = await createProposal(db, chatPool, {
      transactionsQuery: `SELECT id, CASE WHEN id = '${first}' THEN 'standard' END AS reporting_class FROM transactions`,
      categoryId: category,
      label: null,
      modelName: "model 1",
    });
    expect(result).toMatchObject({ ok: false, reason: "class-missing" });
    expect(result.ok ? "" : result.message).toContain("1 rows");

    const withoutColumn = await createProposal(db, chatPool, {
      transactionsQuery: `SELECT id FROM transactions WHERE id = '${second}'`,
      categoryId: category,
      label: null,
      modelName: "model 1",
    });
    expect(withoutColumn).toMatchObject({ ok: false, reason: "class-missing" });
    expect(await proposalCount()).toBe(0);
  });

  it("refuses 501 transactions", async () => {
    const category = await expenseCategory("Kategoria A");
    await db.insert(transactions).values(
      Array.from({ length: 501 }, () => ({
        accountId,
        amountMinor: -100n,
        bookingDate: "2026-03-15",
        origin: "manual" as const,
      })),
    );

    const result = await createProposal(db, chatPool, {
      transactionsQuery: "SELECT id, 'standard' AS reporting_class FROM transactions",
      categoryId: category,
      label: null,
      modelName: "model 1",
    });
    expect(result).toMatchObject({ ok: false, reason: "too-many" });
    expect(result.ok ? "" : result.message).toContain("Narrow the selection");
    expect(await proposalCount()).toBe(0);
  });

  it("stores the label in the spelling of the category, with a capital first letter", async () => {
    const category = await expenseCategory("Kategoria A", "labeled");
    await insertTransaction([
      { categoryId: category, label: "Etykieta XL", reportingClass: "standard", approved: true },
    ]);
    const first = await insertTransaction();

    const known = await proposed([[first, "standard"]], category, "etykieta xl");
    expect((await proposalRow(known)).label).toBe("Etykieta XL");

    await rejectProposal(db, known);
    const fresh = await proposed([[first, "standard"]], category, "  nowa etykieta ");
    expect((await proposalRow(fresh)).label).toBe("Nowa etykieta");
  });

  it("refuses a category that cannot take the proposal, and a failed query", async () => {
    const root = await expenseCategory("Kategoria A");
    await insertSubcategory(db, root, { name: "Kategoria A1", kind: "expense" });
    const labeled = await expenseCategory("Kategoria B", "labeled");
    const only = await insertTransaction();

    expect(await propose([[only, "standard"]], root)).toMatchObject({
      ok: false,
      reason: "category-unavailable",
    });
    expect(await propose([[only, "standard"]], labeled)).toMatchObject({
      ok: false,
      reason: "category-unavailable",
    });
    expect(
      await createProposal(db, chatPool, {
        transactionsQuery: "SELECT id, reporting_class FROM no_such_view",
        categoryId: labeled,
        label: "Etykieta 1",
        modelName: "model 1",
      }),
    ).toMatchObject({ ok: false, reason: "query-failed" });
    expect(await proposalCount()).toBe(0);
  });
});

describe("rejectProposal", () => {
  it("rejects a proposal and changes no transaction", async () => {
    const category = await expenseCategory("Kategoria A");
    const ids = [await insertTransaction(), await insertTransaction()];
    const id = await proposed(
      ids.map((transactionId) => [transactionId, "standard"] as [TransactionId, ReportingClass]),
      category,
    );
    const before = await dataSnapshot(ids);

    expect(await rejectProposal(db, id)).toEqual({ ok: true });
    expect(await dataSnapshot(ids)).toEqual(before);
    const row = await proposalRow(id);
    expect(row.status).toBe("rejected");
    expect(row.decidedAt).not.toBeNull();
    expect(await rejectProposal(db, id)).toEqual({ ok: false, reason: "already-decided" });
  });
});

describe("refreshProposal", () => {
  it("makes a new pending proposal at the new versions with the old classes, and supersedes the old one", async () => {
    const category = await expenseCategory("Kategoria A");
    const other = await expenseCategory("Kategoria B");
    const first = await insertTransaction();
    const second = await insertTransaction();
    const id = await proposed(
      [
        [first, "business_expense"],
        [second, "savings_investment"],
      ],
      category,
    );
    await db.insert(transactionParts).values({
      transactionId: second,
      categoryId: other,
      amountMinor: -1000n,
      approved: true,
    });
    await touch(second);

    const result = await refreshProposal(db, id);

    expect(result).toEqual({
      ok: true,
      id: expect.any(String),
      itemCount: 2,
      approvedCount: 1,
      skippedSplit: 0,
      skippedUnchanged: 0,
    });
    const newId = result.ok ? result.id : ("" as ChatProposalId);
    const old = await proposalRow(id);
    expect(old.status).toBe("superseded");
    expect(old.supersededById).toBe(newId);
    expect(old.decidedAt).not.toBeNull();
    expect(await proposalRow(newId)).toMatchObject({
      status: "pending",
      categoryId: category,
      label: null,
      modelName: "model 1",
      itemCount: 2,
    });
    const items = await db
      .select({
        transactionId: chatProposalItems.transactionId,
        transactionVersion: chatProposalItems.transactionVersion,
        reportingClass: chatProposalItems.reportingClass,
        wasApproved: chatProposalItems.wasApproved,
      })
      .from(chatProposalItems)
      .where(eq(chatProposalItems.proposalId, newId))
      .orderBy(asc(chatProposalItems.transactionId));
    expect(items).toEqual(
      [
        {
          transactionId: first,
          transactionVersion: await versionOf(first),
          reportingClass: "business_expense",
          wasApproved: false,
        },
        {
          transactionId: second,
          transactionVersion: await versionOf(second),
          reportingClass: "savings_investment",
          wasApproved: true,
        },
      ].sort((a, b) => (a.transactionId < b.transactionId ? -1 : 1)),
    );
    expect(await getProposal(db, newId)).toMatchObject({ stale: false, staleReason: null });
    expect(await historyRows()).toEqual([]);
  });

  it("keeps the old proposal when nothing is left", async () => {
    const category = await expenseCategory("Kategoria A");
    const other = await expenseCategory("Kategoria B");
    const only = await insertTransaction();
    const id = await proposed([[only, "standard"]], category);
    await db.insert(transactionParts).values([
      { transactionId: only, categoryId: other, amountMinor: -400n },
      { transactionId: only, categoryId: other, amountMinor: -600n },
    ]);

    expect(await refreshProposal(db, id)).toEqual({ ok: false, reason: "nothing-to-refresh" });
    expect((await proposalRow(id)).status).toBe("pending");
    expect(await proposalCount()).toBe(1);
  });

  it("refuses a current proposal", async () => {
    const category = await expenseCategory("Kategoria A");
    const id = await proposed([[await insertTransaction(), "standard"]], category);

    expect(await refreshProposal(db, id)).toEqual({ ok: false, reason: "not-stale" });
    expect(await proposalCount()).toBe(1);
  });
});

describe("deleteProposal", () => {
  it("refuses a current proposal and deletes a stale one", async () => {
    const category = await expenseCategory("Kategoria A");
    const only = await insertTransaction();
    const id = await proposed([[only, "standard"]], category);

    expect(await deleteProposal(db, id)).toEqual({ ok: false, reason: "not-stale" });
    expect((await proposalRow(id)).status).toBe("pending");

    await touch(only);
    expect(await deleteProposal(db, id)).toEqual({ ok: true });
    const row = await proposalRow(id);
    expect(row.status).toBe("deleted");
    expect(row.decidedAt).not.toBeNull();
    expect(await getProposal(db, id)).toBeNull();
    expect(await listProposals(db, { finished: false })).toEqual([]);
    expect(await listProposals(db, { finished: true })).toEqual([]);
  });
});

describe("a category that no longer accepts the proposal", () => {
  const cases: {
    name: string;
    type: "standard" | "labeled";
    label: string | null;
    change: (category: CategoryId) => Promise<unknown>;
  }[] = [
    {
      name: "a first subcategory under the proposed root",
      type: "standard",
      label: null,
      change: (category) => insertSubcategory(db, category, { name: "Kategoria A1", kind: "expense" }),
    },
    {
      name: "labels turned on for a proposal without a label",
      type: "standard",
      label: null,
      change: (category) =>
        db.update(categories).set({ type: "labeled" }).where(eq(categories.id, category)),
    },
    {
      name: "labels turned off for a proposal with a label",
      type: "labeled",
      label: "Etykieta 1",
      change: (category) =>
        db.update(categories).set({ type: "standard" }).where(eq(categories.id, category)),
    },
  ];

  for (const { name, type, label, change } of cases) {
    it(`makes it stale for its category after ${name}`, async () => {
      const category = await expenseCategory("Kategoria A", type);
      const only = await insertTransaction();
      const id = await proposed([[only, "standard"]], category, label);
      await change(category);
      const before = await dataSnapshot([only]);

      expect(await getProposal(db, id)).toMatchObject({ stale: true, staleReason: "category" });
      expect(await listProposals(db, { finished: false })).toEqual([
        expect.objectContaining({ id, stale: true, staleReason: "category" }),
      ]);
      expect(await applyProposal(db, id, { confirmApproved: true })).toEqual({
        ok: false,
        reason: "category-unavailable",
      });
      expect(await dataSnapshot([only])).toEqual(before);
      expect(await refreshProposal(db, id)).toEqual({
        ok: false,
        reason: "category-unavailable",
      });
      expect(await proposalCount()).toBe(1);
      expect(await deleteProposal(db, id)).toEqual({ ok: true });
      expect((await proposalRow(id)).status).toBe("deleted");
    });
  }
});

describe("an apply racing a rename of its label", () => {
  /**
   * A labeled category whose label "Etykieta 1" an approved part uses, and a
   * pending proposal of that label for two transactions without parts.
   */
  async function proposalOfLabel() {
    const category = await expenseCategory("Kategoria A", "labeled");
    await insertTransaction([{ categoryId: category, label: "Etykieta 1", approved: true }]);
    const items = [await insertTransaction(), await insertTransaction()];
    const id = await proposed(
      items.map((transactionId) => [transactionId, "standard"] as [TransactionId, ReportingClass]),
      category,
      "Etykieta 1",
    );
    return { category, items, id };
  }

  /** Renames "Etykieta 1" of `category` to "Etykieta 2" with the numbers of its preview now. */
  async function renameWithPreview(category: CategoryId) {
    const preview = await previewLabelRename(db, {
      categoryId: category,
      fromKey: labelKey("Etykieta 1"),
      to: "Etykieta 2",
    });
    if (!preview.ok) {
      throw new Error(`The preview refused: ${preview.reason}`);
    }
    return () =>
      renameLabel(db, {
        categoryId: category,
        fromKey: labelKey("Etykieta 1"),
        to: "Etykieta 2",
        expectedParts: preview.from.parts,
        expectedJoinedParts: 0,
        expectedPlanRows: preview.from.planRows,
        expectedJoinedPlanRows: 0,
      });
  }

  it("refuses as changed when the rename commits after the apply read the proposal, then applies the new label", async () => {
    const { category, items, id } = await proposalOfLabel();
    const rename = await renameWithPreview(category);
    // Holds the item transactions, so the apply waits after its read of the proposal.
    const blocker = await ownerPool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM transactions WHERE id = ANY($1::uuid[]) FOR UPDATE", [
        items,
      ]);
      const applying = applyProposal(db, id, { confirmApproved: false });
      // Waits until the apply waits for the locks of its transactions.
      for (let attempt = 0; ; attempt += 1) {
        const waiting = await db.execute<{ waiting: number }>(sql`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`);
        if (waiting.rows[0].waiting > 0) {
          break;
        }
        if (attempt > 200) {
          throw new Error("The apply never waited for the locks of its transactions.");
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }

      // The rename needs none of those locks and finishes first.
      expect(await rename()).toMatchObject({ ok: true });
      await blocker.query("ROLLBACK");

      expect(await applying).toEqual({ ok: false, reason: "changed" });
    } finally {
      blocker.release();
    }
    expect((await proposalRow(id)).label).toBe("Etykieta 2");
    for (const item of items) {
      expect(await partsOf(item)).toEqual([]);
    }

    // Applied again, it writes the new label.
    expect(await applyProposal(db, id, { confirmApproved: false })).toMatchObject({ ok: true });
    for (const item of items) {
      expect(await partsOf(item)).toEqual([
        { categoryId: category, label: "Etykieta 2", reportingClass: "standard", approved: true },
      ]);
    }
  });

  it("finishes both without a deadlock when they run at the same time", async () => {
    for (let round = 0; round < 5; round += 1) {
      await truncateTables(ownerPool);
      accountId = await insertAccount(db);
      const { category, items, id } = await proposalOfLabel();
      const rename = await renameWithPreview(category);

      const [applied, renamed] = await Promise.all([
        applyProposal(db, id, { confirmApproved: false }),
        rename(),
      ]);

      const label = (await proposalRow(id)).label;
      if (applied.ok) {
        // Applied with the label the proposal had then, which a rename that
        // followed gave its new name; a rename that counted its parts before
        // the apply refuses as stale instead.
        expect(label).toBe(renamed.ok ? "Etykieta 2" : "Etykieta 1");
        for (const item of items) {
          expect(await partsOf(item)).toEqual([
            { categoryId: category, label, reportingClass: "standard", approved: true },
          ]);
        }
      } else {
        expect(applied).toEqual({ ok: false, reason: "changed" });
        expect(renamed).toMatchObject({ ok: true });
        expect(label).toBe("Etykieta 2");
        for (const item of items) {
          expect(await partsOf(item)).toEqual([]);
        }
      }
      expect(renamed.ok || renamed.reason === "stale").toBe(true);
    }
  });
});
