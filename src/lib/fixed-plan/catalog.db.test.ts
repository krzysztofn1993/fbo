import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { mergeCategories } from "@/lib/catalog/category-merge-write";
import { deleteCategory } from "@/lib/catalog/category-write";
import { canonicalLabel } from "@/lib/catalog/label-canonical";
import { renameLabel } from "@/lib/catalog/label-write";
import { previewCategoryMerge } from "@/lib/catalog/merge-queries";
import {
  fixedPlanItems,
  fixedPlanItemTerms,
  fixedPlanMatches,
  fixedPlanOccurrences,
  historyEntries,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, FixedPlanItemId } from "@/lib/ids";

// The terms of fixed items of the plan and the matches of their occurrences
// in the writes of the catalog, on made-up data: a merge of categories moves
// them with the label a part of their label gets and counts them in its
// entry, a category they name is not deleted, and a rename of a label renames
// them, never joining two terms.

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

/** A monthly fixed expense from January 2026; gives its ID. */
async function insertItem(): Promise<FixedPlanItemId> {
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
  return row.id;
}

/** A term of `itemId` from the month `month` (`YYYY-MM`) in `categoryId` with `label`. */
async function insertTerm(
  itemId: FixedPlanItemId,
  categoryId: CategoryId,
  label: string | null,
  month = "2026-01",
): Promise<void> {
  await db.insert(fixedPlanItemTerms).values({
    itemId,
    effectiveFrom: `${month}-01`,
    amountMinor: 4_900n,
    categoryId,
    label,
  });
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

/**
 * A match of the occurrence of `itemId` due on `dueDate` to a new transaction,
 * frozen in `categoryId` with `label`.
 */
async function insertMatch(
  itemId: FixedPlanItemId,
  dueDate: string,
  categoryId: CategoryId,
  label: string | null,
): Promise<void> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId: account, amountMinor: -4_900n, bookingDate: dueDate, origin: "manual" })
    .returning({ id: transactions.id });
  await db.insert(fixedPlanOccurrences).values({ itemId, dueDate });
  await db.insert(fixedPlanMatches).values({
    itemId,
    dueDate,
    transactionId: row.id,
    resolvedAmountMinor: 4_900n,
    resolvedCategoryId: categoryId,
    resolvedLabel: label,
    resolvedReportingClass: "standard",
  });
}

async function matches() {
  return db
    .select({
      dueDate: fixedPlanMatches.dueDate,
      categoryId: fixedPlanMatches.resolvedCategoryId,
      label: fixedPlanMatches.resolvedLabel,
    })
    .from(fixedPlanMatches)
    .orderBy(asc(fixedPlanMatches.dueDate));
}

async function terms() {
  return db
    .select({
      itemId: fixedPlanItemTerms.itemId,
      effectiveFrom: fixedPlanItemTerms.effectiveFrom,
      categoryId: fixedPlanItemTerms.categoryId,
      label: fixedPlanItemTerms.label,
    })
    .from(fixedPlanItemTerms)
    .orderBy(asc(fixedPlanItemTerms.itemId), asc(fixedPlanItemTerms.effectiveFrom));
}

async function historyDetails(): Promise<{ kind: string; details: unknown }[]> {
  return db
    .select({ kind: historyEntries.kind, details: historyEntries.details })
    .from(historyEntries)
    .orderBy(asc(historyEntries.id));
}

describe("a merge of categories", () => {
  it("moves the terms with the label a part gets and counts them in the preview and the entry", async () => {
    const source = await insertRootCategory(db, { name: "basen", kind: "expense" });
    const target = await insertRootCategory(db, {
      name: "Sport",
      kind: "expense",
      type: "labeled",
    });
    const item = await insertItem();
    await insertTerm(item, source, null);
    await insertTerm(item, source, null, "2026-04");

    const preview = await previewCategoryMerge(db, source, target);
    if (!preview.ok) {
      throw new Error(`The merge is refused: ${preview.reason}`);
    }
    expect(preview.counts.fixedPlanTerms).toBe(2);
    expect(
      await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts }),
    ).toMatchObject({ ok: true });

    expect(await terms()).toEqual([
      { itemId: item, effectiveFrom: "2026-01-01", categoryId: target, label: "Basen" },
      { itemId: item, effectiveFrom: "2026-04-01", categoryId: target, label: "Basen" },
    ]);
    expect(await historyDetails()).toEqual([
      {
        kind: "category_merged",
        details: expect.objectContaining({ sourceId: source, targetId: target, fixedPlanTerms: 2 }),
      },
    ]);
  });

  it("moves the matches frozen in the source like the parts and counts them", async () => {
    const source = await insertRootCategory(db, { name: "basen", kind: "expense" });
    const target = await insertRootCategory(db, {
      name: "Sport",
      kind: "expense",
      type: "labeled",
    });
    const item = await insertItem();
    await insertTerm(item, target, "Basen");
    await insertMatch(item, "2026-01-05", source, null);
    await insertMatch(item, "2026-02-05", source, null);

    const preview = await previewCategoryMerge(db, source, target);
    if (!preview.ok) {
      throw new Error(`The merge is refused: ${preview.reason}`);
    }
    expect(preview.counts).toMatchObject({ fixedPlanTerms: 0, fixedPlanMatches: 2 });
    expect(
      await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts }),
    ).toMatchObject({ ok: true });
    expect(await matches()).toEqual([
      { dueDate: "2026-01-05", categoryId: target, label: "Basen" },
      { dueDate: "2026-02-05", categoryId: target, label: "Basen" },
    ]);
    const [entry] = await historyDetails();
    expect(entry.details).toMatchObject({ fixedPlanMatches: 2 });
    expect(entry.details).not.toHaveProperty("fixedPlanTerms");
  });

  it("refuses when a match was frozen in the source after the preview", async () => {
    const source = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const target = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const preview = await previewCategoryMerge(db, source, target);
    if (!preview.ok) {
      throw new Error(`The merge is refused: ${preview.reason}`);
    }
    const item = await insertItem();
    await insertTerm(item, target, null);
    await insertMatch(item, "2026-01-05", source, null);
    expect(
      await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts }),
    ).toEqual({ ok: false, reason: "count-changed" });
  });

  it("gives a term the spelling of a label the target already has", async () => {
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
    await insertPart(target, "Basen");
    const item = await insertItem();
    await insertTerm(item, source, "BASEN");

    const preview = await previewCategoryMerge(db, source, target);
    if (!preview.ok) {
      throw new Error(`The merge is refused: ${preview.reason}`);
    }
    await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts });
    expect(await terms()).toEqual([
      { itemId: item, effectiveFrom: "2026-01-01", categoryId: target, label: "Basen" },
    ]);
  });

  it("refuses when a term was added to the source after the preview, writing nothing", async () => {
    const source = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const target = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const preview = await previewCategoryMerge(db, source, target);
    if (!preview.ok) {
      throw new Error(`The merge is refused: ${preview.reason}`);
    }
    const item = await insertItem();
    await insertTerm(item, source, null);

    expect(
      await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts }),
    ).toEqual({ ok: false, reason: "count-changed" });
    expect(await terms()).toEqual([
      { itemId: item, effectiveFrom: "2026-01-01", categoryId: source, label: null },
    ]);
    expect(await historyDetails()).toEqual([]);
  });

  it("writes no number of terms into the entry of a merge without any", async () => {
    const source = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const target = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const preview = await previewCategoryMerge(db, source, target);
    if (!preview.ok) {
      throw new Error(`The merge is refused: ${preview.reason}`);
    }
    await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts });
    const [entry] = await historyDetails();
    expect(entry.details).not.toHaveProperty("fixedPlanTerms");
  });
});

describe("a delete of a category", () => {
  it("is refused while a term of a fixed item is in the category", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    await insertTerm(await insertItem(), category, null);
    expect(await deleteCategory(db, { id: category })).toEqual({ ok: false, reason: "in-use" });
    expect(await historyDetails()).toEqual([]);
  });
});

describe("a rename of a label", () => {
  it("renames the label frozen in a match of an occurrence", async () => {
    const category = await insertRootCategory(db, {
      name: "Sport",
      kind: "expense",
      type: "labeled",
    });
    await insertPart(category, "Basen");
    const item = await insertItem();
    await insertTerm(item, category, "Basen");
    await insertMatch(item, "2026-01-05", category, "Basen");

    expect(
      await renameLabel(db, {
        categoryId: category,
        fromKey: "basen",
        to: "Pływalnia",
        expectedParts: 1,
        expectedJoinedParts: 0,
        // The term and the match of the label.
        expectedPlanRows: 2,
        expectedJoinedPlanRows: 0,
      }),
    ).toEqual({ ok: true, parts: 1, joinedParts: 0 });
    expect(await matches()).toEqual([
      { dueDate: "2026-01-05", categoryId: category, label: "Pływalnia" },
    ]);
    expect(await historyDetails()).toEqual([
      {
        kind: "label_renamed",
        details: expect.objectContaining({
          references: expect.arrayContaining([
            { table: "fixed_plan_matches", updated: 1, merged: 0 },
            { table: "chat_proposals", updated: 0, merged: 0 },
            { table: "classification_rules", updated: 0, merged: 0 },
            { table: "category_suggestions", updated: 0, merged: 0 },
          ]),
        }),
      },
    ]);
  });

  it("keeps a category with a match from being deleted", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const other = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const item = await insertItem();
    await insertTerm(item, other, null);
    await insertMatch(item, "2026-01-05", category, null);
    expect(await deleteCategory(db, { id: category })).toEqual({ ok: false, reason: "in-use" });
  });

  it("renames the terms of the label in the category and counts them in its entry", async () => {
    const category = await insertRootCategory(db, {
      name: "Sport",
      kind: "expense",
      type: "labeled",
    });
    const other = await insertRootCategory(db, {
      name: "Rozrywka",
      kind: "expense",
      type: "labeled",
    });
    await insertPart(category, "Basen");
    await insertPart(category, "Siłownia");
    const item = await insertItem();
    const elsewhere = await insertItem();
    await insertTerm(item, category, "basen");
    // A term already of the new label is not joined with the renamed one.
    await insertTerm(item, category, "Siłownia", "2026-05");
    await insertTerm(elsewhere, other, "Basen");

    expect(
      await renameLabel(db, {
        categoryId: category,
        fromKey: "basen",
        to: "Siłownia",
        expectedParts: 1,
        expectedJoinedParts: 1,
        expectedPlanRows: 1,
        expectedJoinedPlanRows: 1,
      }),
    ).toEqual({ ok: true, parts: 1, joinedParts: 1 });

    const byItem = (itemId: FixedPlanItemId) =>
      db
        .select({ label: fixedPlanItemTerms.label })
        .from(fixedPlanItemTerms)
        .where(eq(fixedPlanItemTerms.itemId, itemId))
        .orderBy(asc(fixedPlanItemTerms.effectiveFrom));
    expect(await byItem(item)).toEqual([{ label: "Siłownia" }, { label: "Siłownia" }]);
    expect(await byItem(elsewhere)).toEqual([{ label: "Basen" }]);
    expect(await historyDetails()).toEqual([
      {
        kind: "label_renamed",
        details: expect.objectContaining({
          references: expect.arrayContaining([
            { table: "fixed_plan_item_terms", updated: 1, merged: 0 },
          ]),
        }),
      },
    ]);
  });

  it("gives a label used only by a term its spelling", async () => {
    const category = await insertRootCategory(db, {
      name: "Sport",
      kind: "expense",
      type: "labeled",
    });
    await insertTerm(await insertItem(), category, "Pływalnia");
    const spelled = await db.transaction((tx) =>
      canonicalLabel(tx, { categoryId: category, label: "pływalnia" }),
    );
    expect(spelled).toBe("Pływalnia");
  });
});
