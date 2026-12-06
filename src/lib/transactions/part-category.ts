// The category a part for the whole amount of a transaction goes into, read
// in the open database transaction of the write: the approval of a category
// (`approveCategory` in `classification-write.ts`) and a transaction added by
// hand with a category (`createManualTransaction` in `manual-write.ts`) check
// it by the same rule (`isSelectableCategory` and `normalizeLabel` of
// `classification-approval.ts`), so both write the same part, with the label
// in the spelling of the category (`canonicalLabel`). A read only, which
// locks the category row while it reads that spelling: the writes insert or
// update the part themselves.
//
// Loaded by the database tests, so it imports only packages and relative
// `.ts` paths.

import { eq } from "drizzle-orm";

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
