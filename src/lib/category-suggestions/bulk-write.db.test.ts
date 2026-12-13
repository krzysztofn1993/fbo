// The decisions about many suggestions of categories on made-up data: an
// approval of many writes the part of each target with one entry per
// transaction in one batch (none for one transaction), a set that changed
// since the confirmation and a target its category no longer takes refuse the
// whole decision without writing, a rejection of many ends every suggestion
// without an entry, and a choice by ID is held to one page of the list. Also
// the reads behind the confirmation page and "Wymaga uwagi": the targets
// grouped with their counts and sums, and the count of a month.

import { asc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { applyCategorySuggestions } from "@/lib/category-suggestions/apply-write";
import {
  countPendingSuggestions,
  listSuggestionGroups,
  pendingSuggestionTransactionIds,
} from "@/lib/category-suggestions/bulk-queries";
import {
  approveCategorySuggestions,
  rejectCategorySuggestions,
} from "@/lib/category-suggestions/bulk-write";
import { getCurrentCategorySuggestion } from "@/lib/category-suggestions/queries";
import { rejectCategorySuggestion } from "@/lib/category-suggestions/suggestion-write";
import {
  categorySuggestions,
  historyEntries,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import { parseHistoryDetails } from "@/lib/history/entries";
import {
  type AccountId,
  type CategoryId,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";
import { MonthSchema } from "@/lib/reporting/month";
import { monthTotals } from "@/lib/reporting/month-totals";
import { containsPattern } from "@/lib/rules/pattern";
import { createRule } from "@/lib/rules/rule-write";
import type { MoveSelection } from "@/lib/transactions/move-selection";
import { MOVE_SELECTION_LIMIT } from "@/lib/transactions/move-selection";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 4 });
const db = drizzle({ client: pool });

const MARCH = MonthSchema.parse("2026-03");
const PENDING_IN_MARCH: MoveSelection = {
  filters: { from: "2026-03-01", to: "2026-03-31", suggestion: "pending" },
};

let accountId: AccountId;
let euroAccountId: AccountId;
let categoryA: CategoryId;
let categoryB: CategoryId;

beforeEach(async () => {
  await truncateTables(pool);
  accountId = await insertAccount(db);
  euroAccountId = await insertAccount(db, { name: "bank 2", currency: "EUR" });
  categoryA = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
  categoryB = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
});

afterAll(async () => {
  await pool.end();
});

async function insertTransaction(
  description: string,
  {
    amountMinor = -1250n,
    account = accountId,
    bookingDate = "2026-03-10",
  }: { amountMinor?: bigint; account?: AccountId; bookingDate?: string } = {},
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId: account, bookingDate, amountMinor, description, origin: "manual" })
    .returning({ id: transactions.id });
  return row.id;
}

async function addRule(text: string, categoryId: CategoryId, priority = 100) {
  const result = await createRule(db, {
    pattern: containsPattern(text),
    categoryId,
    label: null,
    reportingClass: "standard",
    priority,
    direction: null,
    accountId: null,
  });
  if (!result.ok) {
    throw new Error(`The rule was refused: ${result.reason}`);
  }
  return result.id;
}

async function applyAll(): Promise<void> {
  await applyCategorySuggestions(db, { scope: "all", trigger: "manual" });
}

/** Transactions "Sklep 1 …" and "Sklep 2 …" with pending suggestions into A and B. */
async function twoTargets() {
  const a1 = await insertTransaction("Sklep 1 rano", { amountMinor: -1000n });
  const a2 = await insertTransaction("Sklep 1 wieczorem", { amountMinor: -2500n });
  const b1 = await insertTransaction("Sklep 2", { amountMinor: -700n });
  await addRule("sklep 1", categoryA);
  await addRule("sklep 2", categoryB);
  await applyAll();
  return { a1, a2, b1 };
}

async function statusesOf(ids: readonly TransactionId[]) {
  const rows = await db
    .select({ transactionId: categorySuggestions.transactionId, status: categorySuggestions.status })
    .from(categorySuggestions)
    .where(inArray(categorySuggestions.transactionId, [...ids]))
    .orderBy(asc(categorySuggestions.transactionId));
  return rows.map((row) => row.status);
}

async function partCount(): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(transactionParts);
  return row.count;
}

/** The entries about transactions (the rules' own entries left out), by transaction. */
async function transactionEntries() {
  const rows = await db
    .select()
    .from(historyEntries)
    .where(sql`${historyEntries.transactionId} IS NOT NULL`)
    .orderBy(asc(historyEntries.transactionId));
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    batchId: row.batchId,
    details: parseHistoryDetails(row.kind, row.details),
  }));
}

describe("approveCategorySuggestions", () => {
  it("approves every target with one entry per transaction in one batch", async () => {
    const { a1, a2, b1 } = await twoTargets();

    expect(
      await approveCategorySuggestions(db, { selection: PENDING_IN_MARCH, expectedCount: 3 }),
    ).toEqual({ ok: true, approved: 3 });

    const parts = await db
      .select({
        transactionId: transactionParts.transactionId,
        categoryId: transactionParts.categoryId,
        amountMinor: transactionParts.amountMinor,
        approved: transactionParts.approved,
      })
      .from(transactionParts)
      .orderBy(asc(transactionParts.transactionId));
    expect(parts).toEqual(
      [
        { transactionId: a1, categoryId: categoryA, amountMinor: -1000n, approved: true },
        { transactionId: a2, categoryId: categoryA, amountMinor: -2500n, approved: true },
        { transactionId: b1, categoryId: categoryB, amountMinor: -700n, approved: true },
      ].sort((x, y) => x.transactionId.localeCompare(y.transactionId)),
    );
    expect(await statusesOf([a1, a2, b1])).toEqual(["approved", "approved", "approved"]);

    const entries = await transactionEntries();
    expect(entries).toHaveLength(3);
    const [{ batchId }] = entries;
    expect(batchId).not.toBeNull();
    for (const entry of entries) {
      expect(entry).toMatchObject({
        kind: "classification_assigned",
        source: "manual",
        batchId,
        details: { before: [], suggestion: { source: "description_rule" } },
      });
    }

    const [totals] = await monthTotals(db, { month: MARCH, currency: "PLN", view: "all" });
    expect(totals.expense).toBe(4200n);
    expect(totals.approvedCount).toBe(3);
  });

  it("approves one transaction without a batch", async () => {
    const { a1 } = await twoTargets();

    expect(
      await approveCategorySuggestions(db, { selection: { ids: [a1] }, expectedCount: 1 }),
    ).toEqual({ ok: true, approved: 1 });

    expect(await transactionEntries()).toEqual([
      expect.objectContaining({ transactionId: a1, batchId: null }),
    ]);
  });

  it("takes only the chosen transactions with a current pending suggestion", async () => {
    const { a1, b1 } = await twoTargets();
    const plain = await insertTransaction("Bez reguły");
    // A conflict of two rules of one priority: no target to approve.
    const conflict = await insertTransaction("Sprzeczna sprawa");
    await addRule("sprzeczna", categoryA);
    await addRule("sprawa", categoryB);
    await applyAll();

    expect(await pendingSuggestionTransactionIds(db, { ids: [a1, b1, plain, conflict] })).toEqual(
      [a1, b1].sort(),
    );
    expect(
      await approveCategorySuggestions(db, {
        selection: { ids: [a1, b1, plain, conflict] },
        expectedCount: 2,
      }),
    ).toEqual({ ok: true, approved: 2 });
    expect(await statusesOf([conflict])).toEqual(["conflict"]);
  });

  it("refuses a set of another size, writing nothing", async () => {
    const { a1, a2 } = await twoTargets();

    expect(
      await approveCategorySuggestions(db, { selection: PENDING_IN_MARCH, expectedCount: 2 }),
    ).toEqual({ ok: false, reason: "count-changed" });

    // A suggestion rejected after the confirmation was shown for two.
    const suggestion = await getCurrentCategorySuggestion(db, a2);
    expect(suggestion).not.toBeNull();
    await rejectCategorySuggestion(db, { suggestionId: suggestion!.id });
    expect(
      await approveCategorySuggestions(db, { selection: { ids: [a1, a2] }, expectedCount: 2 }),
    ).toEqual({ ok: false, reason: "count-changed" });

    // A suggestion made stale by a new version of its transaction.
    await db
      .update(transactions)
      .set({ updatedAt: sql`${transactions.updatedAt} + interval '1 second'` })
      .where(eq(transactions.id, a1));
    expect(
      await approveCategorySuggestions(db, { selection: { ids: [a1] }, expectedCount: 1 }),
    ).toEqual({ ok: false, reason: "count-changed" });

    expect(await partCount()).toBe(0);
    expect(await transactionEntries()).toEqual([]);
  });

  it("refuses all when one target no longer fits its category, writing nothing", async () => {
    const { a1, a2, b1 } = await twoTargets();
    // A first subcategory: "Kategoria A" cannot be chosen any more.
    await insertSubcategory(db, categoryA, { name: "Podkategoria 1", kind: "expense" });

    expect(
      await approveCategorySuggestions(db, { selection: PENDING_IN_MARCH, expectedCount: 3 }),
    ).toEqual({ ok: false, reason: "category-changed", count: 2 });

    expect(await partCount()).toBe(0);
    expect(await transactionEntries()).toEqual([]);
    expect(await statusesOf([a1, a2, b1])).toEqual(["pending", "pending", "pending"]);
  });

  it("refuses an empty choice and more IDs than one page of the list", async () => {
    await twoTargets();

    expect(await approveCategorySuggestions(db, { selection: { ids: [] }, expectedCount: 0 })).toEqual(
      { ok: false, reason: "nothing-selected" },
    );
    expect(
      await approveCategorySuggestions(db, {
        selection: { filters: { suggestion: "pending", q: "nic takiego" } },
        expectedCount: 0,
      }),
    ).toEqual({ ok: false, reason: "nothing-selected" });

    const tooMany = Array.from({ length: MOVE_SELECTION_LIMIT + 1 }, (_, n) =>
      TransactionIdSchema.parse(`01900000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`),
    );
    expect(
      await approveCategorySuggestions(db, { selection: { ids: tooMany }, expectedCount: 0 }),
    ).toEqual({ ok: false, reason: "too-many" });
    expect(
      await rejectCategorySuggestions(db, { selection: { ids: tooMany }, expectedCount: 0 }),
    ).toEqual({ ok: false, reason: "too-many" });
    expect(await partCount()).toBe(0);
  });
});

describe("rejectCategorySuggestions", () => {
  it("rejects every suggestion of the filters without an entry, and they do not come back", async () => {
    const { a1, a2, b1 } = await twoTargets();

    expect(
      await rejectCategorySuggestions(db, { selection: PENDING_IN_MARCH, expectedCount: 3 }),
    ).toEqual({ ok: true, rejected: 3 });

    expect(await statusesOf([a1, a2, b1])).toEqual(["rejected", "rejected", "rejected"]);
    expect(await partCount()).toBe(0);
    expect(await transactionEntries()).toEqual([]);

    await applyAll();
    expect(await statusesOf([a1, a2, b1])).toEqual(["rejected", "rejected", "rejected"]);
    expect(await pendingSuggestionTransactionIds(db, PENDING_IN_MARCH)).toEqual([]);
  });

  it("refuses a set of another size, writing nothing", async () => {
    const { a1, a2, b1 } = await twoTargets();

    expect(
      await rejectCategorySuggestions(db, { selection: PENDING_IN_MARCH, expectedCount: 4 }),
    ).toEqual({ ok: false, reason: "count-changed" });
    expect(await statusesOf([a1, a2, b1])).toEqual(["pending", "pending", "pending"]);
  });
});

describe("listSuggestionGroups", () => {
  it("groups the targets with their counts and their sums in each currency", async () => {
    const { a1 } = await twoTargets();
    const euro = await insertTransaction("Sklep 1 za granicą", {
      amountMinor: -4200n,
      account: euroAccountId,
    });
    await applyAll();

    expect(await listSuggestionGroups(db, PENDING_IN_MARCH)).toEqual([
      {
        categoryId: categoryA,
        categoryPath: "Kategoria A",
        label: null,
        reportingClass: "standard",
        count: 3,
        totals: [
          { currency: "EUR", amountMinor: -4200n },
          { currency: "PLN", amountMinor: -3500n },
        ],
      },
      {
        categoryId: categoryB,
        categoryPath: "Kategoria B",
        label: null,
        reportingClass: "standard",
        count: 1,
        totals: [{ currency: "PLN", amountMinor: -700n }],
      },
    ]);
    expect(await listSuggestionGroups(db, { ids: [a1, euro] })).toMatchObject([
      { categoryId: categoryA, count: 2 },
    ]);
    expect(await listSuggestionGroups(db, { ids: [] })).toEqual([]);
  });
});

describe("countPendingSuggestions", () => {
  it("counts the current pending suggestions of the month, currency and view", async () => {
    const { a1 } = await twoTargets();
    await insertTransaction("Sklep 1 w kwietniu", { bookingDate: "2026-04-02" });
    await insertTransaction("Sklep 1 w euro", { account: euroAccountId });
    await applyAll();

    expect(await countPendingSuggestions(db, { month: MARCH, currency: "PLN", view: "all" })).toBe(3);
    expect(await countPendingSuggestions(db, { month: MARCH, currency: "EUR", view: "all" })).toBe(1);
    expect(
      await countPendingSuggestions(db, { month: MARCH, currency: "PLN", view: "business" }),
    ).toBe(0);

    // A stale suggestion is no current one.
    await db
      .update(transactions)
      .set({ updatedAt: sql`${transactions.updatedAt} + interval '1 second'` })
      .where(eq(transactions.id, a1));
    expect(await countPendingSuggestions(db, { month: MARCH, currency: "PLN", view: "all" })).toBe(2);
  });
});
