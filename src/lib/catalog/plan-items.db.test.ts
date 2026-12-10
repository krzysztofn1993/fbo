import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { readMonthBudget } from "@/lib/budget/month-budget";
import { budgetVersion } from "@/lib/budget/version-sql";
import { previewCategoryMove } from "@/lib/catalog/category-move-queries";
import { createCategory, moveCategory, updateCategory } from "@/lib/catalog/category-write";
import { renameLabel } from "@/lib/catalog/label-write";
import {
  categoryEditImpact,
  listCategoryLabelGroups,
  previewLabelRename,
} from "@/lib/catalog/queries";
import {
  budgetItems,
  budgets,
  fixedPlanItems,
  fixedPlanItemTerms,
  fixedPlanMatches,
  fixedPlanOccurrences,
  historyEntries,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import { parseHistoryDetails } from "@/lib/history/entries";
import type { AccountId, BudgetId, BudgetItemId, CategoryId, FixedPlanItemId } from "@/lib/ids";

// The catalog of categories and the items of the plan, on made-up data
// (budget-and-planning, phase 8): the labels of a category turned on and off
// take the items of budgets and the terms of fixed items along like parts,
// and a label any of them still has keeps the labels on; a root with an item
// of the plan takes no subcategory, and a new kind does not stop at them; the
// page of the labels of a category lists a label only the plan uses, which a
// rename renames and joins like any other.

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

let account: AccountId;

beforeEach(async () => {
  await truncateTables(pool);
  account = await insertAccount(db);
});

afterAll(async () => {
  await pool.end();
});

/** The budget of `month` (`YYYY-MM`) in PLN. */
async function insertBudget(month: string): Promise<BudgetId> {
  const [row] = await db
    .insert(budgets)
    .values({ month: `${month}-01`, currency: "PLN" })
    .returning({ id: budgets.id });
  return row.id;
}

/** An item of `budgetId` in `categoryId` with `label`, 1,00 planned by hand unless `amount` says otherwise. */
async function insertItem(
  budgetId: BudgetId,
  categoryId: CategoryId,
  label: string | null,
  amount = 100n,
): Promise<BudgetItemId> {
  const [row] = await db
    .insert(budgetItems)
    .values({ budgetId, categoryId, label, plannedAmountMinor: amount })
    .returning({ id: budgetItems.id });
  return row.id;
}

/** A monthly fixed expense from January 2026 with one term in `categoryId` with `label`. */
async function insertFixedItem(
  categoryId: CategoryId,
  label: string | null,
): Promise<FixedPlanItemId> {
  const [row] = await db
    .insert(fixedPlanItems)
    .values({
      name: "Subskrypcja",
      direction: "expense",
      currency: "PLN",
      frequency: "monthly",
      startDate: "2026-01-05",
    })
    .returning({ id: fixedPlanItems.id });
  await db.insert(fixedPlanItemTerms).values({
    itemId: row.id,
    effectiveFrom: "2026-01-01",
    amountMinor: 4_900n,
    categoryId,
    label,
  });
  return row.id;
}

/** A match of the occurrence of `itemId` on 5 January 2026, frozen in `categoryId` with `label`. */
async function insertMatch(
  itemId: FixedPlanItemId,
  categoryId: CategoryId,
  label: string | null,
): Promise<void> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId: account, amountMinor: -4_900n, bookingDate: "2026-01-05", origin: "manual" })
    .returning({ id: transactions.id });
  await db.insert(fixedPlanOccurrences).values({ itemId, dueDate: "2026-01-05" });
  await db.insert(fixedPlanMatches).values({
    itemId,
    dueDate: "2026-01-05",
    transactionId: row.id,
    resolvedAmountMinor: 4_900n,
    resolvedCategoryId: categoryId,
    resolvedLabel: label,
    resolvedReportingClass: "standard",
  });
}

/** A transaction of -1,00 with one approved part of `label` in `categoryId`. */
async function insertPart(categoryId: CategoryId, label: string | null): Promise<void> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId: account, amountMinor: -100n, bookingDate: "2026-03-15", origin: "manual" })
    .returning({ id: transactions.id });
  await db
    .insert(transactionParts)
    .values({ transactionId: row.id, categoryId, amountMinor: -100n, label, approved: true });
}

async function itemsOf(budgetId: BudgetId) {
  return db
    .select({
      id: budgetItems.id,
      label: budgetItems.label,
      plannedAmountMinor: budgetItems.plannedAmountMinor,
    })
    .from(budgetItems)
    .where(eq(budgetItems.budgetId, budgetId))
    .orderBy(asc(budgetItems.id));
}

async function termLabels(): Promise<(string | null)[]> {
  const rows = await db
    .select({ label: fixedPlanItemTerms.label })
    .from(fixedPlanItemTerms)
    .orderBy(asc(fixedPlanItemTerms.itemId));
  return rows.map((row) => row.label);
}

async function versionOf(budgetId: BudgetId): Promise<string> {
  const [row] = await db
    .select({ version: budgetVersion })
    .from(budgets)
    .where(eq(budgets.id, budgetId));
  return row.version;
}

async function historyDetails(): Promise<{ kind: string; details: unknown }[]> {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  return rows.map((row) => ({ kind: row.kind, details: parseHistoryDetails(row.kind, row.details) }));
}

function labeledRoot(name = "Sport"): Promise<CategoryId> {
  return insertRootCategory(db, { name, kind: "expense", type: "labeled" });
}

describe("turning the labels of a category on and off", () => {
  it("gives the items of budgets and the terms of fixed items without a label the label of parts without one", async () => {
    const category = await insertRootCategory(db, { name: "Sport", kind: "expense" });
    const march = await insertBudget("2026-03");
    const april = await insertBudget("2026-04");
    const item = await insertItem(march, category, null);
    await insertFixedItem(category, null);
    const versions = [await versionOf(march), await versionOf(april)];

    expect(
      await updateCategory(db, { id: category, name: "Sport", kind: "expense", labeled: true }),
    ).toEqual({ ok: true, changed: true });

    expect(await itemsOf(march)).toEqual([
      { id: item, label: "Bez etykiety", plannedAmountMinor: 100n },
    ]);
    expect(await termLabels()).toEqual(["Bez etykiety"]);
    expect(await versionOf(march)).not.toBe(versions[0]);
    expect(await versionOf(april)).toBe(versions[1]);
    expect(await historyDetails()).toEqual([
      {
        kind: "category_labels_enabled",
        details: {
          categoryId: category,
          parts: 0,
          references: [
            { table: "budget_items", updated: 1 },
            { table: "fixed_plan_item_terms", updated: 1 },
          ],
        },
      },
    ]);
  });

  it("refuses to turn them off while an item of a budget has another label, and says how many", async () => {
    const category = await labeledRoot();
    const march = await insertBudget("2026-03");
    await insertItem(march, category, "Basen");
    await insertItem(march, category, "Bez etykiety");
    await insertFixedItem(category, "Bez etykiety");
    const version = await versionOf(march);

    expect(
      await updateCategory(db, { id: category, name: "Sport", kind: "expense", labeled: false }),
    ).toEqual({
      ok: false,
      reason: "labels-in-use",
      parts: 0,
      references: [{ table: "budget_items", rows: 1 }],
    });

    expect((await itemsOf(march)).map((row) => row.label)).toEqual(["Basen", "Bez etykiety"]);
    expect(await termLabels()).toEqual(["Bez etykiety"]);
    expect(await versionOf(march)).toBe(version);
    expect(await historyDetails()).toEqual([]);
  });

  it("refuses to turn them off while a term of a fixed item has another label", async () => {
    const category = await labeledRoot();
    await insertPart(category, "Inna");
    await insertFixedItem(category, "Basen");
    expect(
      await updateCategory(db, { id: category, name: "Sport", kind: "expense", labeled: false }),
    ).toEqual({
      ok: false,
      reason: "labels-in-use",
      parts: 1,
      references: [{ table: "fixed_plan_item_terms", rows: 1 }],
    });
    expect(await historyDetails()).toEqual([]);
  });

  it("takes the label of parts without one away from items and terms, in any case", async () => {
    const category = await labeledRoot();
    const march = await insertBudget("2026-03");
    const item = await insertItem(march, category, " bez ETYKIETY ");
    await insertFixedItem(category, "Bez etykiety");
    const version = await versionOf(march);

    expect(
      await updateCategory(db, { id: category, name: "Sport", kind: "expense", labeled: false }),
    ).toEqual({ ok: true, changed: true });

    expect(await itemsOf(march)).toEqual([{ id: item, label: null, plannedAmountMinor: 100n }]);
    expect(await termLabels()).toEqual([null]);
    expect(await versionOf(march)).not.toBe(version);
    expect(await historyDetails()).toEqual([
      {
        kind: "category_labels_disabled",
        details: {
          categoryId: category,
          parts: 0,
          references: [
            { table: "budget_items", updated: 1 },
            { table: "fixed_plan_item_terms", updated: 1 },
          ],
        },
      },
    ]);
  });

  it("sums an item that lands on the label of another item of its budget", async () => {
    const category = await labeledRoot();
    const march = await insertBudget("2026-03");
    // Left without a label by a change of the labels before items followed them.
    const unlabeled = await insertItem(march, category, null, 300n);
    await insertItem(march, category, "Bez etykiety", 200n);

    expect(
      await updateCategory(db, { id: category, name: "Sport", kind: "expense", labeled: false }),
    ).toEqual({ ok: true, changed: true });

    // Off: the item of the label of parts without one loses it and meets the
    // item without a label, which had it already.
    expect(await itemsOf(march)).toEqual([
      { id: unlabeled, label: null, plannedAmountMinor: 500n },
    ]);
  });

  it("turns them off past a match with a label and leaves the match as it was", async () => {
    const category = await labeledRoot("Dom");
    const other = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const item = await insertFixedItem(other, null);
    await insertMatch(item, category, "Czynsz");

    expect(
      await updateCategory(db, { id: category, name: "Dom", kind: "expense", labeled: false }),
    ).toEqual({ ok: true, changed: true });

    const [match] = await db.select({ label: fixedPlanMatches.resolvedLabel }).from(fixedPlanMatches);
    expect(match.label).toBe("Czynsz");
    // Nothing of the plan changed, so the entry names no column.
    expect(await historyDetails()).toEqual([
      { kind: "category_labels_disabled", details: { categoryId: category, parts: 0 } },
    ]);
  });

  it("counts the items of the plan in the preview of an edit", async () => {
    const category = await labeledRoot();
    const march = await insertBudget("2026-03");
    const april = await insertBudget("2026-04");
    await insertItem(march, category, "Basen");
    await insertItem(april, category, "bez etykiety");
    await insertItem(april, category, null);
    const fixed = await insertFixedItem(category, "Basen");
    // A second term of the same fixed item is one fixed item still.
    await db.insert(fixedPlanItemTerms).values({
      itemId: fixed,
      effectiveFrom: "2026-05-01",
      amountMinor: 5_000n,
      categoryId: category,
      label: "Basen",
    });

    expect(await categoryEditImpact(db, category)).toMatchObject({
      unlabeledPlanRows: 1,
      unlabeledLabelPlanRows: 1,
      otherLabelPlanRows: 3,
      planItems: { budgetItems: 3, fixedItems: 1 },
    });
  });
});

describe("the tree and the kind of a category with items of the plan", () => {
  it("refuses a first subcategory under a root with an item of a budget", async () => {
    const root = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    await insertItem(await insertBudget("2026-03"), root, null);
    expect(
      await createCategory(db, { parentId: root, name: "Nowa", kind: "expense", labeled: false }),
    ).toEqual({ ok: false, reason: "parent-has-plan-items", budgetItems: 1, fixedItems: 0 });
    expect(await historyDetails()).toEqual([]);
  });

  it("refuses a first subcategory under a root with a term of a fixed item", async () => {
    const root = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    await insertFixedItem(root, null);
    expect(
      await createCategory(db, { parentId: root, name: "Nowa", kind: "expense", labeled: false }),
    ).toEqual({ ok: false, reason: "parent-has-plan-items", budgetItems: 0, fixedItems: 1 });
    expect(await historyDetails()).toEqual([]);
  });

  it("refuses a move under a root with items of the plan, in the preview too", async () => {
    const planned = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const other = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const moved = await insertSubcategory(db, other, { name: "Podkategoria 1", kind: "expense" });
    const march = await insertBudget("2026-03");
    await insertItem(march, planned, null);
    await insertItem(await insertBudget("2026-04"), planned, null);
    await insertFixedItem(planned, null);

    const refusal = {
      ok: false,
      reason: "parent-has-plan-items",
      budgetItems: 2,
      fixedItems: 1,
    };
    expect(await previewCategoryMove(db, moved, planned)).toEqual(refusal);
    expect(await moveCategory(db, { id: moved, newParentId: planned })).toEqual(refusal);
    expect(await historyDetails()).toEqual([]);
  });

  it("lets the kind change to a transfer and leaves the item to be fixed in its budget", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const item = await insertItem(await insertBudget("2026-03"), category, null);

    expect(
      await updateCategory(db, { id: category, name: "Kategoria A", kind: "transfer", labeled: false }),
    ).toEqual({ ok: true, changed: true });

    const budget = await readMonthBudget(db, {
      month: "2026-03",
      currency: "PLN",
      today: "2026-03-20",
    });
    expect(budget.lines.find((line) => line.item?.id === item)).toMatchObject({
      categoryId: category,
      itemProblem: "category-not-plannable",
    });
  });
});

describe("the labels page and a label only the plan uses", () => {
  it("lists the label with its rows in the plan beside the labels of parts", async () => {
    const category = await labeledRoot();
    await insertPart(category, "Siłownia");
    const march = await insertBudget("2026-03");
    await insertItem(march, category, "Basen");
    await insertItem(march, category, "Siłownia");
    await insertFixedItem(category, "basen");

    expect(await listCategoryLabelGroups(db, category)).toEqual([
      // The spelling of the plan with the most rows, with a capital first letter first.
      { key: "basen", label: "Basen", parts: 0, planRows: 2 },
      { key: "siłownia", label: "Siłownia", parts: 1, planRows: 1 },
    ]);
  });

  it("renames it in every month and records the rename without parts", async () => {
    const category = await labeledRoot();
    const march = await insertBudget("2026-03");
    const april = await insertBudget("2026-04");
    const first = await insertItem(march, category, "Basen");
    const second = await insertItem(april, category, "Basen");

    expect(
      await previewLabelRename(db, { categoryId: category, fromKey: "basen", to: "pływalnia" }),
    ).toEqual({
      ok: true,
      from: { key: "basen", label: "Basen", parts: 0, planRows: 2 },
      to: "Pływalnia",
      joined: null,
      references: [
        { table: "budget_items", rows: 2 },
        { table: "fixed_plan_item_terms", rows: 0 },
        { table: "fixed_plan_matches", rows: 0 },
        { table: "chat_proposals", rows: 0 },
        { table: "classification_rules", rows: 0 },
        { table: "category_suggestions", rows: 0 },
      ],
    });

    const rename = {
      categoryId: category,
      fromKey: "basen",
      to: "pływalnia",
      expectedParts: 0,
      expectedJoinedParts: 0,
      expectedPlanRows: 2,
      expectedJoinedPlanRows: 0,
    };
    // A form that showed other numbers of the plan is stale.
    expect(await renameLabel(db, { ...rename, expectedPlanRows: 1 })).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(await renameLabel(db, rename)).toEqual({ ok: true, parts: 0, joinedParts: 0 });

    expect(await itemsOf(march)).toEqual([
      { id: first, label: "Pływalnia", plannedAmountMinor: 100n },
    ]);
    expect(await itemsOf(april)).toEqual([
      { id: second, label: "Pływalnia", plannedAmountMinor: 100n },
    ]);
    expect(await historyDetails()).toEqual([
      {
        kind: "label_renamed",
        details: {
          categoryId: category,
          from: "Basen",
          to: "Pływalnia",
          parts: 0,
          joined: null,
          references: [
            { table: "budget_items", updated: 2, merged: 0 },
            { table: "fixed_plan_item_terms", updated: 0, merged: 0 },
            { table: "fixed_plan_matches", updated: 0, merged: 0 },
            { table: "chat_proposals", updated: 0, merged: 0 },
            { table: "classification_rules", updated: 0, merged: 0 },
            { table: "category_suggestions", updated: 0, merged: 0 },
          ],
        },
      },
    ]);
    expect(await renameLabel(db, rename)).toEqual({ ok: false, reason: "label-not-found" });
  });

  it("joins it with a label of the category and sums the items of one budget", async () => {
    const category = await labeledRoot();
    await insertPart(category, "Pływalnia");
    const march = await insertBudget("2026-03");
    const april = await insertBudget("2026-04");
    await insertItem(march, category, "Basen", 10_000n);
    const kept = await insertItem(march, category, "Pływalnia", 5_000n);
    const apart = await insertItem(april, category, "Basen", 700n);

    expect(
      await renameLabel(db, {
        categoryId: category,
        fromKey: "basen",
        to: "Pływalnia",
        expectedParts: 0,
        expectedJoinedParts: 1,
        expectedPlanRows: 2,
        expectedJoinedPlanRows: 1,
      }),
    ).toEqual({ ok: true, parts: 0, joinedParts: 1 });

    expect(await itemsOf(march)).toEqual([
      { id: kept, label: "Pływalnia", plannedAmountMinor: 15_000n },
    ]);
    expect(await itemsOf(april)).toEqual([
      { id: apart, label: "Pływalnia", plannedAmountMinor: 700n },
    ]);
    expect(await historyDetails()).toEqual([
      {
        kind: "label_renamed",
        details: expect.objectContaining({
          from: "Basen",
          parts: 0,
          joined: { label: "Pływalnia", parts: 1 },
        }),
      },
    ]);
  });
});
