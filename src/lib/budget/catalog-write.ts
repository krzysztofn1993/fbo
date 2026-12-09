// The items of budgets in the writes of the catalog: the function of the
// `custom` rule of `budget_items.category_id` in the registry of references
// (`CATEGORY_REFERENCES` in `src/lib/catalog/references.ts`), which
// `repointReferences` calls inside the database transaction of a merge of
// categories, and the `join` of `budget_items.label` (`LABEL_REFERENCES`),
// which a rename of a label calls inside its own. A budget has one item per
// category and label, labels compared by their key (`labelKey`), so both
// follow one rule, the "sum": when an item lands on a label another item of
// the same budget and category already has, the item that already had it
// stays, with the sum of both amounts, the method `manual` (no months of
// history), its own reporting class and note, and the note of the other one
// after "; " when both have one (cut at `NOTE_MAX_LENGTH`); the trace of the
// spreadsheet of the other one (`legacy_budget_items`) moves to it, and the
// other one is deleted. Every budget whose items changed moves its version on
// (`NEXT_BUDGET_VERSION`), so a draft of its month read before stops
// matching.
//
// Neither records a decision itself: the merge appends one `category_merged`
// entry and the rename one `label_renamed` entry, with the numbers these give
// or count (`budgetItemMergeCounts` in `merge-counts.ts`).
//
// The labels of a category turned on or off (`updateCategory` in
// `src/lib/catalog/category-write.ts`) call `toggleBudgetItemLabels` through
// the `toggle` of `budget_items.label`, inside the database transaction of
// the edit, which appends its own `category_labels_enabled` or
// `category_labels_disabled` entry with the number it gives. The same rule
// holds there: an item that lands on the label of another item of its budget
// is summed into that one.
//
// Locks: the caller holds the rows of the categories (the merge `FOR UPDATE`,
// the rename `FOR NO KEY UPDATE`), so no item can be added to these
// categories meanwhile: a write of items locks the categories of its items
// `FOR KEY SHARE` first. A save of the plan of a month may still delete an
// item of these categories, since it locks only the categories of its draft
// before its budget, so these lock the budgets with an item of the category
// (`FOR UPDATE`, by ascending ID) before they read the items they move, and
// sum only what is still there.
//
// Takes an open database transaction and is loaded by the registry of
// references, the database tests and plain `node` scripts, so it imports only
// packages and relative `.ts` paths, and never `references.ts` itself, which
// imports this module (its types only).

import { and, asc, eq, inArray, isNull, ne, type SQL, sql } from "drizzle-orm";

import type { LabelJoin, LabelToggle, MergedRecords } from "../catalog/references.ts";
import { labelKeySql } from "../catalog/label-sql.ts";
import { labelKey, UNLABELED_PART_LABEL } from "../catalog/labels.ts";
import { budgetItems, budgets, legacyBudgetItems } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { uuidIn } from "../db/uuid-any.ts";
import { type BudgetId, type BudgetItemId, type CategoryId, CategoryIdSchema } from "../ids.ts";
import { NEXT_BUDGET_VERSION } from "./version-sql.ts";

/** The longest note of a budget item, in characters, as its check in the schema has it. */
const NOTE_MAX_LENGTH = 1000;

/** An item of a budget as the rule reads it. */
type Item = {
  id: BudgetItemId;
  budgetId: BudgetId;
  label: string | null;
  plannedAmountMinor: bigint;
  note: string | null;
};

const itemColumns = {
  id: budgetItems.id,
  budgetId: budgetItems.budgetId,
  label: budgetItems.label,
  plannedAmountMinor: budgetItems.plannedAmountMinor,
  note: budgetItems.note,
};

/**
 * The note of an item that takes another in: its own, then the other's after
 * "; ", either alone when the other has none, cut at `NOTE_MAX_LENGTH`
 * characters.
 */
function joinedNote(kept: string | null, joined: string | null): string | null {
  const notes = [kept, joined].filter((note): note is string => note !== null);
  if (notes.length === 0) {
    return null;
  }
  const chars = Array.from(notes.join("; "));
  return chars.length > NOTE_MAX_LENGTH ? chars.slice(0, NOTE_MAX_LENGTH).join("") : chars.join("");
}

/** The items with the label key `key`, none for null. */
function withKey(key: string | null): SQL {
  return key === null ? isNull(budgetItems.label) : eq(labelKeySql(budgetItems.label), key);
}

/** Locks the budgets `ids` (`FOR UPDATE`, by ascending ID). */
async function lockBudgets(tx: DbTransaction, ids: Iterable<BudgetId>): Promise<void> {
  const list = [...new Set(ids)].sort();
  if (list.length === 0) {
    return;
  }
  await tx
    .select({ id: budgets.id })
    .from(budgets)
    .where(inArray(budgets.id, list))
    .orderBy(asc(budgets.id))
    .for("update");
}

/**
 * Locks the budgets with an item in the category `categoryId` (`lockBudgets`),
 * so a save of the plan of their months waits until the caller has read and
 * changed the items of the category.
 */
async function lockCategoryBudgets(tx: DbTransaction, categoryId: CategoryId): Promise<void> {
  const holders = await tx
    .selectDistinct({ budgetId: budgetItems.budgetId })
    .from(budgetItems)
    .where(eq(budgetItems.categoryId, categoryId));
  await lockBudgets(
    tx,
    holders.map((row) => row.budgetId),
  );
}

/** Moves the versions of the budgets `ids` on. */
async function touchBudgets(tx: DbTransaction, ids: Iterable<BudgetId>): Promise<void> {
  const list = [...new Set(ids)];
  if (list.length === 0) {
    return;
  }
  await tx.update(budgets).set({ updatedAt: NEXT_BUDGET_VERSION }).where(uuidIn(budgets.id, list));
}

/**
 * Sums the item `joined` into the item `kept` of the same budget by the rule
 * above, gives `kept` the label `label`, and deletes `joined`.
 */
async function sumInto(tx: DbTransaction, kept: Item, joined: Item, label: string | null) {
  await tx
    .update(budgetItems)
    .set({
      label,
      plannedAmountMinor: kept.plannedAmountMinor + joined.plannedAmountMinor,
      planningMethod: "manual",
      lookbackMonths: null,
      note: joinedNote(kept.note, joined.note),
      updatedAt: sql`now()`,
    })
    .where(eq(budgetItems.id, kept.id));
  await tx
    .update(legacyBudgetItems)
    .set({ budgetItemId: kept.id })
    .where(eq(legacyBudgetItems.budgetItemId, joined.id));
  await tx.delete(budgetItems).where(eq(budgetItems.id, joined.id));
}

/**
 * Moves the items of budgets of the category `sourceId` to the category
 * `targetId`, inside the open transaction `tx` of a merge of categories: each
 * takes the label `records.labelOf` gives its label (the label a part with
 * that label gets; its own label without one), and an item that lands on a
 * label the target has in the same budget is summed into the target's item.
 * Gives how many items of the source the target took; none points at the
 * source afterwards.
 */
export async function mergeBudgetItems(
  tx: DbTransaction,
  records: MergedRecords,
): Promise<number> {
  // The registry gives the IDs of any record; these are of categories.
  const sourceId = CategoryIdSchema.parse(records.sourceId);
  const targetId = CategoryIdSchema.parse(records.targetId);
  const labelOf = records.labelOf ?? ((label: string | null) => label);

  await lockCategoryBudgets(tx, sourceId);
  const sourceItems: Item[] = await tx
    .select(itemColumns)
    .from(budgetItems)
    .where(eq(budgetItems.categoryId, sourceId))
    .orderBy(asc(budgetItems.id));
  if (sourceItems.length === 0) {
    return 0;
  }

  // One by one, so an item lands on the target as it is after the items
  // before it.
  for (const item of sourceItems) {
    const label = labelOf(item.label);
    const [kept] = await tx
      .select(itemColumns)
      .from(budgetItems)
      .where(
        and(
          eq(budgetItems.budgetId, item.budgetId),
          eq(budgetItems.categoryId, targetId),
          withKey(label === null ? null : labelKey(label)),
        ),
      );
    if (kept === undefined) {
      await tx
        .update(budgetItems)
        .set({ categoryId: targetId, label, updatedAt: sql`now()` })
        .where(eq(budgetItems.id, item.id));
    } else {
      // The item of the target keeps its own spelling of the label.
      await sumInto(tx, kept, item, kept.label);
    }
  }
  await touchBudgets(
    tx,
    sourceItems.map((item) => item.budgetId),
  );
  return sourceItems.length;
}

/**
 * Gives the items of budgets of the category `categoryId` with the label key
 * `key` the label `to`, inside the open transaction `tx` of a rename of a
 * label, and the items of the key of `to` its spelling too; in a budget with
 * items of both keys, the item of the key of `to` takes the other in (the
 * sum). Gives how many items took the new spelling without being joined
 * (`updated`) and how many were joined into another (`merged`).
 */
export const joinBudgetItemLabels: LabelJoin = async (tx, { categoryId, key, to }) => {
  const toKey = labelKey(to);
  const keys = [...new Set([key, toKey])];
  await lockCategoryBudgets(tx, categoryId);
  const rows = await tx
    .select({ ...itemColumns, key: labelKeySql(budgetItems.label) })
    .from(budgetItems)
    .where(
      and(eq(budgetItems.categoryId, categoryId), inArray(labelKeySql(budgetItems.label), keys)),
    )
    .orderBy(asc(budgetItems.id));
  if (rows.length === 0) {
    return { updated: 0, merged: 0 };
  }

  const byBudget = new Map<BudgetId, { from?: Item; to?: Item }>();
  for (const row of rows) {
    const pair = byBudget.get(row.budgetId) ?? {};
    // The key of `to` first: a respelling only (the same key) keeps the item.
    if (row.key === toKey) {
      pair.to = row;
    } else {
      pair.from = row;
    }
    byBudget.set(row.budgetId, pair);
  }

  let updated = 0;
  let merged = 0;
  const changed: BudgetId[] = [];
  for (const [budgetId, pair] of byBudget) {
    if (pair.to !== undefined && pair.from !== undefined) {
      await sumInto(tx, pair.to, pair.from, to);
      merged += 1;
      if (pair.to.label !== to) {
        updated += 1;
      }
      changed.push(budgetId);
      continue;
    }
    const item = pair.to ?? pair.from;
    if (item === undefined || item.label === to) {
      continue;
    }
    await tx
      .update(budgetItems)
      .set({ label: to, updatedAt: sql`now()` })
      .where(eq(budgetItems.id, item.id));
    updated += 1;
    changed.push(budgetId);
  }
  await touchBudgets(tx, changed);
  return { updated, merged };
};

/**
 * Turns the labels of the items of budgets of the category `categoryId` on or
 * off with the category, inside the open transaction `tx` of its edit: on, an
 * item without a label takes `UNLABELED_PART_LABEL`; off, an item with that
 * label (any case) loses it. The edit has refused before while an item has
 * any other label. An item that lands on the label of another item of the
 * same budget and category is summed into it. Gives how many items changed,
 * the summed ones among them.
 */
export const toggleBudgetItemLabels: LabelToggle = async (tx, { categoryId, labeled }) => {
  const unlabeledKey = labelKey(UNLABELED_PART_LABEL);
  await lockCategoryBudgets(tx, categoryId);
  const changing: Item[] = await tx
    .select(itemColumns)
    .from(budgetItems)
    .where(
      and(
        eq(budgetItems.categoryId, categoryId),
        labeled ? isNull(budgetItems.label) : eq(labelKeySql(budgetItems.label), unlabeledKey),
      ),
    )
    .orderBy(asc(budgetItems.id));
  if (changing.length === 0) {
    return 0;
  }

  const label = labeled ? UNLABELED_PART_LABEL : null;
  for (const item of changing) {
    const [kept] = await tx
      .select(itemColumns)
      .from(budgetItems)
      .where(
        and(
          eq(budgetItems.budgetId, item.budgetId),
          eq(budgetItems.categoryId, categoryId),
          withKey(label === null ? null : unlabeledKey),
          ne(budgetItems.id, item.id),
        ),
      );
    if (kept === undefined) {
      await tx
        .update(budgetItems)
        .set({ label, updatedAt: sql`now()` })
        .where(eq(budgetItems.id, item.id));
    } else {
      // Two items of one budget that end on one label: the one that had it stays.
      await sumInto(tx, kept, item, kept.label);
    }
  }
  await touchBudgets(
    tx,
    changing.map((item) => item.budgetId),
  );
  return changing.length;
};
