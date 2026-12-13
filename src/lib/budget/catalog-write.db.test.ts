import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { budgetVersion } from "@/lib/budget/version-sql";
import { mergeCategories } from "@/lib/catalog/category-merge-write";
import { deleteCategory } from "@/lib/catalog/category-write";
import { renameLabel } from "@/lib/catalog/label-write";
import { previewCategoryMerge } from "@/lib/catalog/merge-queries";
import {
  budgetItems,
  budgets,
  historyEntries,
  legacyBudgetItems,
  legacyCategoryMap,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import {
  type AccountId,
  type BudgetId,
  type BudgetItemId,
  type CategoryId,
  LegacyBudgetAllocationIdSchema,
  LegacyCategoryIdSchema,
} from "@/lib/ids";

// The items of budgets in the writes of the catalog, on made-up data: a merge
// of categories moves them with the labels the parts get and sums those that
// meet on one label of one budget, and a rename of a label renames them and
// sums those it joins, each moving the version of the budgets it changes and
// counting the items in its one history entry.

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

type ItemFields = Partial<Omit<typeof budgetItems.$inferInsert, "budgetId" | "categoryId">>;

/** An item of `budgetId` in `categoryId`: no label, 1,00 planned by hand, unless `fields` say otherwise. */
async function insertItem(
  budgetId: BudgetId,
  categoryId: CategoryId,
  fields: ItemFields = {},
): Promise<BudgetItemId> {
  const [row] = await db
    .insert(budgetItems)
    .values({ budgetId, categoryId, plannedAmountMinor: 100n, ...fields })
    .returning({ id: budgetItems.id });
  return row.id;
}

let traces = 0;

/** A trace of `itemId` to a made-up cell of a spreadsheet; gives its old ID. */
async function insertTrace(itemId: BudgetItemId): Promise<string> {
  traces += 1;
  const legacyId = LegacyBudgetAllocationIdSchema.parse(
    `0190b000-0000-7000-8000-${String(traces).padStart(12, "0")}`,
  );
  await db.insert(legacyBudgetItems).values({
    legacyId,
    budgetItemId: itemId,
    sourceFileName: "plik 1.xlsx",
    sourceSheet: "Arkusz 1",
    sourceCell: `B${traces}`,
  });
  return legacyId;
}

/** A transaction of -1,00 with one approved part of `label` in `categoryId`. */
async function insertPart(categoryId: CategoryId, label: string | null): Promise<void> {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: account,
      amountMinor: -100n,
      bookingDate: "2026-03-15",
      origin: "legacy_migration",
    })
    .returning({ id: transactions.id });
  await db
    .insert(transactionParts)
    .values({ transactionId: row.id, categoryId, amountMinor: -100n, label, approved: true });
}

/** Every item of a budget, by ID, with what the rules change. */
async function itemsOf(budgetId: BudgetId) {
  return db
    .select({
      id: budgetItems.id,
      categoryId: budgetItems.categoryId,
      label: budgetItems.label,
      plannedAmountMinor: budgetItems.plannedAmountMinor,
      reportingClass: budgetItems.reportingClass,
      planningMethod: budgetItems.planningMethod,
      lookbackMonths: budgetItems.lookbackMonths,
      note: budgetItems.note,
    })
    .from(budgetItems)
    .where(eq(budgetItems.budgetId, budgetId))
    .orderBy(asc(budgetItems.id));
}

/** The item each trace of a spreadsheet points at, by the old ID. */
async function traceTargets(): Promise<Record<string, BudgetItemId>> {
  const rows = await db.select().from(legacyBudgetItems);
  return Object.fromEntries(rows.map((row) => [row.legacyId, row.budgetItemId]));
}

async function versionOf(budgetId: BudgetId): Promise<string> {
  const [row] = await db
    .select({ version: budgetVersion })
    .from(budgets)
    .where(eq(budgets.id, budgetId));
  return row.version;
}

async function historyDetails(): Promise<{ kind: string; details: unknown }[]> {
  return db
    .select({ kind: historyEntries.kind, details: historyEntries.details })
    .from(historyEntries)
    .orderBy(asc(historyEntries.id));
}

/** Merges `sourceId` into `targetId` with the numbers of its preview, which must allow it. */
async function merge(sourceId: CategoryId, targetId: CategoryId) {
  const preview = await previewCategoryMerge(db, sourceId, targetId);
  if (!preview.ok) {
    throw new Error(`The merge is refused: ${preview.reason}`);
  }
  return {
    preview: preview.counts,
    result: await mergeCategories(db, { sourceId, targetId, expected: preview.counts }),
  };
}

describe("a merge of categories", () => {
  it("gives an item of a category without labels merged into a labeled one the name of the source", async () => {
    const source = await insertRootCategory(db, { name: "basen", kind: "expense" });
    const target = await insertRootCategory(db, {
      name: "Sport",
      kind: "expense",
      type: "labeled",
    });
    const march = await insertBudget("2026-03");
    const item = await insertItem(march, source, { plannedAmountMinor: 10_000n });
    const version = await versionOf(march);

    const { preview, result } = await merge(source, target);

    expect(preview).toMatchObject({ budgetItems: 1, budgetItemsJoined: 0 });
    expect(result).toMatchObject({ ok: true, budgetItems: 1, budgetItemsJoined: 0 });
    expect(await itemsOf(march)).toEqual([
      expect.objectContaining({
        id: item,
        categoryId: target,
        label: "Basen",
        plannedAmountMinor: 10_000n,
      }),
    ]);
    expect(await versionOf(march)).not.toBe(version);
    expect(await historyDetails()).toEqual([
      {
        kind: "category_merged",
        details: expect.objectContaining({ budgetItems: 1, budgetItemsJoined: 0 }),
      },
    ]);
  });

  it("sums an item that meets one of the target on its label (100 + 50 = 150) and moves its trace", async () => {
    const source = await insertRootCategory(db, { name: "Basen", kind: "expense" });
    const target = await insertRootCategory(db, {
      name: "Sport",
      kind: "expense",
      type: "labeled",
    });
    const march = await insertBudget("2026-03");
    const april = await insertBudget("2026-04");
    const may = await insertBudget("2026-05");
    const moved = await insertItem(march, source, {
      plannedAmountMinor: 10_000n,
      planningMethod: "historical_median",
      lookbackMonths: 12,
      note: "Notatka B",
    });
    const kept = await insertItem(march, target, {
      label: "Basen",
      plannedAmountMinor: 5_000n,
      reportingClass: "business_expense",
      note: "Notatka A",
    });
    const alone = await insertItem(april, source, { plannedAmountMinor: 2_500n });
    const untouched = await insertItem(may, target, { label: "Basen" });
    const movedTrace = await insertTrace(moved);
    const keptTrace = await insertTrace(kept);
    const versions = [await versionOf(march), await versionOf(april), await versionOf(may)];

    const { preview, result } = await merge(source, target);

    expect(preview).toMatchObject({ budgetItems: 2, budgetItemsJoined: 1 });
    expect(result).toMatchObject({ ok: true, budgetItems: 2, budgetItemsJoined: 1 });
    // The item of the target stays with the sum, its class and both notes.
    expect(await itemsOf(march)).toEqual([
      {
        id: kept,
        categoryId: target,
        label: "Basen",
        plannedAmountMinor: 15_000n,
        reportingClass: "business_expense",
        planningMethod: "manual",
        lookbackMonths: null,
        note: "Notatka A; Notatka B",
      },
    ]);
    expect(await traceTargets()).toEqual({ [movedTrace]: kept, [keptTrace]: kept });
    // A budget where the target has no such item takes the item as it is, with the label.
    expect(await itemsOf(april)).toEqual([
      expect.objectContaining({ id: alone, categoryId: target, label: "Basen" }),
    ]);
    expect(await itemsOf(may)).toEqual([expect.objectContaining({ id: untouched })]);
    expect(await versionOf(march)).not.toBe(versions[0]);
    expect(await versionOf(april)).not.toBe(versions[1]);
    expect(await versionOf(may)).toBe(versions[2]);
    expect(await historyDetails()).toEqual([
      {
        kind: "category_merged",
        details: expect.objectContaining({ budgetItems: 2, budgetItemsJoined: 1 }),
      },
    ]);
  });

  it("sums the items without a label of two categories without labels, keeping a note alone", async () => {
    const source = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const target = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const march = await insertBudget("2026-03");
    await insertItem(march, source, { plannedAmountMinor: 300n, note: "Notatka B" });
    const kept = await insertItem(march, target, { plannedAmountMinor: 200n });

    const { result } = await merge(source, target);

    expect(result).toMatchObject({ ok: true, budgetItems: 1, budgetItemsJoined: 1 });
    expect(await itemsOf(march)).toEqual([
      expect.objectContaining({
        id: kept,
        label: null,
        plannedAmountMinor: 500n,
        note: "Notatka B",
      }),
    ]);
  });

  it("gives the items of a labeled source the labels of its parts, while an old category without a label keeps none", async () => {
    const source = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const target = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
      type: "labeled",
    });
    // The target spells the label otherwise.
    await insertPart(target, "Etykieta x");
    const march = await insertBudget("2026-03");
    const labeled = await insertItem(march, source, { label: "Etykieta X" });
    // An item of a labeled category without a label gets the name of the source, as a part would.
    const unlabeled = await insertItem(march, source);
    const wholeOldCategory = LegacyCategoryIdSchema.parse("0190c000-0000-7000-8000-000000000001");
    const oldLabel = LegacyCategoryIdSchema.parse("0190c000-0000-7000-8000-000000000002");
    await db.insert(legacyCategoryMap).values([
      { legacyId: wholeOldCategory, categoryId: source, label: null },
      { legacyId: oldLabel, categoryId: source, label: "Etykieta X" },
    ]);

    const { result } = await merge(source, target);

    expect(result).toMatchObject({ ok: true, budgetItems: 2, budgetItemsJoined: 0 });
    expect(
      (await itemsOf(march)).map((item) => [item.id, item.categoryId, item.label]),
    ).toEqual([
      [labeled, target, "Etykieta x"],
      [unlabeled, target, "Kategoria A"],
    ]);
    const map = await db
      .select({ legacyId: legacyCategoryMap.legacyId, label: legacyCategoryMap.label })
      .from(legacyCategoryMap)
      .orderBy(asc(legacyCategoryMap.legacyId));
    expect(map).toEqual([
      { legacyId: wholeOldCategory, label: null },
      { legacyId: oldLabel, label: "Etykieta x" },
    ]);
  });

  it("refuses when an item was added to the source after the preview, and writes nothing", async () => {
    const source = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const target = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const march = await insertBudget("2026-03");
    const april = await insertBudget("2026-04");
    await insertItem(march, source);
    await insertItem(april, target);
    const preview = await previewCategoryMerge(db, source, target);
    if (!preview.ok) {
      throw new Error(preview.reason);
    }
    // An item that meets the target's item is a new join, too.
    await insertItem(april, source);
    const before = [await itemsOf(march), await itemsOf(april)];

    expect(
      await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts }),
    ).toEqual({ ok: false, reason: "count-changed" });
    expect([await itemsOf(march), await itemsOf(april)]).toEqual(before);
    expect(await historyDetails()).toEqual([]);
  });

  it("writes no numbers of budgets into the entry of a merge without items", async () => {
    const source = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const target = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });

    const { result } = await merge(source, target);

    expect(result).toMatchObject({ ok: true, budgetItems: 0, budgetItemsJoined: 0 });
    const [entry] = await historyDetails();
    expect(entry.details).not.toHaveProperty("budgetItems");
    expect(entry.details).not.toHaveProperty("budgetItemsJoined");
  });
});

describe("a delete of a category", () => {
  it("is refused while an item of a budget is in the category", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    await insertItem(await insertBudget("2026-03"), category);

    expect(await deleteCategory(db, { id: category })).toEqual({ ok: false, reason: "in-use" });
    expect(await historyDetails()).toEqual([]);
  });
});

describe("a rename of a label", () => {
  it("renames the items of the label and counts them in its entry", async () => {
    const category = await insertRootCategory(db, {
      name: "Sport",
      kind: "expense",
      type: "labeled",
    });
    const other = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
      type: "labeled",
    });
    await insertPart(category, "Basen");
    const march = await insertBudget("2026-03");
    const april = await insertBudget("2026-04");
    const item = await insertItem(march, category, { label: "basen " });
    // The same label in another category stays.
    const elsewhere = await insertItem(april, other, { label: "Basen" });
    const versions = [await versionOf(march), await versionOf(april)];

    expect(
      await renameLabel(db, {
        categoryId: category,
        fromKey: "basen",
        to: "pływalnia",
        expectedParts: 1,
        expectedJoinedParts: 0,
        expectedPlanRows: 1,
        expectedJoinedPlanRows: 0,
      }),
    ).toEqual({ ok: true, parts: 1, joinedParts: 0 });

    expect(await itemsOf(march)).toEqual([expect.objectContaining({ id: item, label: "Pływalnia" })]);
    expect(await itemsOf(april)).toEqual([expect.objectContaining({ id: elsewhere, label: "Basen" })]);
    expect(await versionOf(march)).not.toBe(versions[0]);
    expect(await versionOf(april)).toBe(versions[1]);
    expect(await historyDetails()).toEqual([
      {
        kind: "label_renamed",
        details: expect.objectContaining({
          references: [
            { table: "budget_items", updated: 1, merged: 0 },
            { table: "fixed_plan_item_terms", updated: 0, merged: 0 },
            { table: "fixed_plan_matches", updated: 0, merged: 0 },
            { table: "chat_proposals", updated: 0, merged: 0 },
            { table: "classification_rules", updated: 0, merged: 0 },
            { table: "category_suggestions", updated: 0, merged: 0 },
          ],
        }),
      },
    ]);
  });

  it("joins the items of two labels in one budget and keeps those of another budget apart", async () => {
    const category = await insertRootCategory(db, {
      name: "Sport",
      kind: "expense",
      type: "labeled",
    });
    await insertPart(category, "Basen");
    await insertPart(category, "Pływalnia");
    const march = await insertBudget("2026-03");
    const april = await insertBudget("2026-04");
    const joined = await insertItem(march, category, {
      label: "Basen",
      plannedAmountMinor: 10_000n,
      note: "Notatka B",
    });
    const kept = await insertItem(march, category, {
      label: "Pływalnia",
      plannedAmountMinor: 5_000n,
      planningMethod: "historical_average",
      lookbackMonths: 6,
      reportingClass: "savings_investment",
      note: "Notatka A",
    });
    const apart = await insertItem(april, category, { label: "Basen", plannedAmountMinor: 700n });
    const joinedTrace = await insertTrace(joined);

    expect(
      await renameLabel(db, {
        categoryId: category,
        fromKey: "basen",
        to: "pływalnia",
        expectedParts: 1,
        expectedJoinedParts: 1,
        expectedPlanRows: 2,
        expectedJoinedPlanRows: 1,
      }),
    ).toEqual({ ok: true, parts: 1, joinedParts: 1 });

    expect(await itemsOf(march)).toEqual([
      {
        id: kept,
        categoryId: category,
        label: "Pływalnia",
        plannedAmountMinor: 15_000n,
        reportingClass: "savings_investment",
        planningMethod: "manual",
        lookbackMonths: null,
        note: "Notatka A; Notatka B",
      },
    ]);
    expect(await itemsOf(april)).toEqual([
      expect.objectContaining({ id: apart, label: "Pływalnia", plannedAmountMinor: 700n }),
    ]);
    expect(await traceTargets()).toEqual({ [joinedTrace]: kept });
    expect(await historyDetails()).toEqual([
      {
        kind: "label_renamed",
        details: expect.objectContaining({
          references: [
            { table: "budget_items", updated: 1, merged: 1 },
            { table: "fixed_plan_item_terms", updated: 0, merged: 0 },
            { table: "fixed_plan_matches", updated: 0, merged: 0 },
            { table: "chat_proposals", updated: 0, merged: 0 },
            { table: "classification_rules", updated: 0, merged: 0 },
            { table: "category_suggestions", updated: 0, merged: 0 },
          ],
        }),
      },
    ]);
  });

  it("cuts the joined note at 1000 characters", async () => {
    const category = await insertRootCategory(db, {
      name: "Sport",
      kind: "expense",
      type: "labeled",
    });
    await insertPart(category, "Basen");
    await insertPart(category, "Pływalnia");
    const march = await insertBudget("2026-03");
    await insertItem(march, category, { label: "Basen", note: "b".repeat(600) });
    await insertItem(march, category, { label: "Pływalnia", note: "a".repeat(600) });

    expect(
      await renameLabel(db, {
        categoryId: category,
        fromKey: "basen",
        to: "Pływalnia",
        expectedParts: 1,
        expectedJoinedParts: 1,
        expectedPlanRows: 1,
        expectedJoinedPlanRows: 1,
      }),
    ).toMatchObject({ ok: true });

    const [item] = await itemsOf(march);
    expect(item.note).toBe(`${"a".repeat(600)}; ${"b".repeat(398)}`);
  });
});
