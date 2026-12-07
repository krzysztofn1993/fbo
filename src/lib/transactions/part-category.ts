// The category a part for the whole amount of a transaction goes into, read
// in the open database transaction of the write: the approval of a category
// (`approveCategory` in `classification-write.ts`) and a transaction added by
// hand with a category (`createManualTransaction` in `manual-write.ts`) check
// it by the same rule (`isSelectableCategory` and `normalizeLabel` of
// `classification-approval.ts`), so both write the same part, with the label
// in the spelling of the category (`canonicalLabel`). A read only: the
// writes insert or update the part themselves.
//
// The category is locked before it is checked (`lockPartCategories`, `FOR KEY
// SHARE`), after the transaction row, which keeps the order of locks of every
// write that touches transactions and a catalog record. The writes of the
// category tree lock the category `FOR UPDATE` (a first subcategory under a
// root, its labels turned on or off, its kind changed, a move under it), and
// the two locks conflict: a part write waits for such a write to commit and
// then checks the category as it is now, and such a write waits for the part
// write and then counts its part. Without the lock a part checked before the
// change would still go in after it, since the foreign key of the part only
// waits for the change and does not check the rules again. Two part writes do
// not wait for each other.
//
// Loaded by the database tests, so it imports only packages and relative
// `.ts` paths.

import { asc, eq, inArray } from "drizzle-orm";

import { categories } from "../db/schema.ts";
import { canonicalLabel } from "../catalog/label-canonical.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { CategoryId } from "../ids.ts";
import { categoryHasChildren } from "./approval-sql.ts";
import { isSelectableCategory, type LabelProblem, normalizeLabel } from "./classification-approval.ts";

/** Why a part cannot go into the category with the label given. */
export type PartCategoryProblem = "category-not-found" | "category-not-selectable" | LabelProblem;

export type PartCategoryResult =
  | { ok: true; label: string | null }
  | { ok: false; reason: PartCategoryProblem };

/**
 * Locks the categories `ids` the parts of a write go into, or are approved in,
 * by ascending ID (`FOR KEY SHARE`) until the end of the database transaction,
 * so no edit of the tree changes what the write checks of them. The caller
 * reads the categories after this, in a statement of its own, which sees a
 * change committed while it waited.
 */
export async function lockPartCategories(
  tx: DbTransaction,
  ids: readonly CategoryId[],
): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  await tx
    .select({ id: categories.id })
    .from(categories)
    .where(inArray(categories.id, [...new Set(ids)]))
    .orderBy(asc(categories.id))
    .for("key share");
}

/**
 * Whether a part can go into the category `categoryId`, and the label it gets
 * there, in the spelling the category uses: refused for a category that is not
 * there or that has subcategories, and for a label that does not fit the type
 * of the category.
 */
export async function partCategoryLabel(
  tx: DbTransaction,
  categoryId: CategoryId,
  label: string | null,
): Promise<PartCategoryResult> {
  await lockPartCategories(tx, [categoryId]);
  const [category] = await tx
    .select({
      parentId: categories.parentId,
      type: categories.type,
      hasChildren: categoryHasChildren,
    })
    .from(categories)
    .where(eq(categories.id, categoryId));
  if (category === undefined) {
    return { ok: false, reason: "category-not-found" };
  }
  if (!isSelectableCategory(category)) {
    return { ok: false, reason: "category-not-selectable" };
  }
  const normalized = normalizeLabel(category.type, label);
  if (!normalized.ok || normalized.label === null) {
    return normalized;
  }
  return { ok: true, label: await canonicalLabel(tx, { categoryId, label: normalized.label }) };
}
