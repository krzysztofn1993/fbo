// Whether a category can move to another place in the tree, for the preview
// of the move page and for the move itself (`moveCategory` in
// `category-write.ts`), which checks the same rules again under its locks.
//
// A category moves under another root or, as a subcategory, to the level of
// the roots, and keeps its kind and labels. The tree keeps its rules: two
// levels (a root with subcategories does not go under another root), labels
// only on a root, no subcategory under a labeled root or under a root that
// holds parts or items of the plan (items of budgets, terms of fixed items:
// they could no longer be chosen; they are moved or the root merged first),
// names unique among the new siblings regardless of case.
// The built-in category stays a root, as the app recognises it by that.
//
// Reads only. Takes the database handle, or an open transaction, as a
// parameter and is loaded by the database tests, so it imports only packages
// and relative `.ts` paths.

import { and, count, eq, inArray, isNull, ne, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { countPlanItems, hasPlanItems, type PlanItemCounts } from "../budget/catalog-queries.ts";
import { categories, transactionParts } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { CategoryId } from "../ids.ts";
import { type CategoryDetails, getCategory } from "./queries.ts";

/** Why a category does not move to the place chosen. */
export type CategoryMoveProblem =
  | "not-found"
  | "parent-not-found"
  | "builtin"
  | "same-parent"
  | "has-children"
  | "labeled-needs-root"
  | "parent-not-root"
  | "parent-labeled"
  | "parent-has-parts"
  | "parent-has-plan-items"
  | "name-taken";

/**
 * Why a category does not move, with the items of the plan of the root chosen
 * for `parent-has-plan-items`, so the message can say how many.
 */
export type CategoryMoveRefusal =
  | { reason: Exclude<CategoryMoveProblem, "parent-has-plan-items"> }
  | ({ reason: "parent-has-plan-items" } & PlanItemCounts);

/** The fields of a category a move checks. */
export type MovedCategory = Pick<
  CategoryDetails,
  "id" | "parentId" | "name" | "type" | "builtinRole"
>;

/** How many rows of `table` have `where`. */
async function countWhere(
  db: NodePgDatabase | DbTransaction,
  table: typeof categories | typeof transactionParts,
  where: SQL | undefined,
): Promise<number> {
  const [row] = await db.select({ rows: count() }).from(table).where(where);
  return row?.rows ?? 0;
}

/**
 * Why `category` cannot move under the root `newParentId` (null for the level
 * of the roots), or null when it can. Takes an open transaction too, so the
 * move checks under its own locks.
 */
export async function categoryMoveProblem(
  db: NodePgDatabase | DbTransaction,
  category: MovedCategory,
  newParentId: CategoryId | null,
): Promise<CategoryMoveRefusal | null> {
  if (category.builtinRole !== null) {
    return { reason: "builtin" };
  }
  // The category itself is no place to move it to either.
  if (newParentId === category.parentId || newParentId === category.id) {
    return { reason: "same-parent" };
  }
  if (newParentId !== null) {
    if ((await countWhere(db, categories, eq(categories.parentId, category.id))) > 0) {
      return { reason: "has-children" };
    }
    if (category.type === "labeled") {
      return { reason: "labeled-needs-root" };
    }
    const [parent] = await db
      .select({ parentId: categories.parentId, type: categories.type })
      .from(categories)
      .where(eq(categories.id, newParentId));
    if (parent === undefined) {
      return { reason: "parent-not-found" };
    }
    if (parent.parentId !== null) {
      return { reason: "parent-not-root" };
    }
    if (parent.type === "labeled") {
      return { reason: "parent-labeled" };
    }
    if (
      (await countWhere(db, transactionParts, eq(transactionParts.categoryId, newParentId))) > 0
    ) {
      return { reason: "parent-has-parts" };
    }
    const planItems = await countPlanItems(db, newParentId);
    if (hasPlanItems(planItems)) {
      return { reason: "parent-has-plan-items", ...planItems };
    }
  }
  const siblingsTaken = await countWhere(
    db,
    categories,
    and(
      newParentId === null ? isNull(categories.parentId) : eq(categories.parentId, newParentId),
      sql`lower(${categories.name}) = lower(${category.name})`,
      ne(categories.id, category.id),
    ),
  );
  return siblingsTaken > 0 ? { reason: "name-taken" } : null;
}

/** A place in the tree: under a root, by its name, or the level of the roots (null). */
export type CategoryPlace = { id: CategoryId; name: string } | null;

export type CategoryMovePreview =
  | {
      ok: true;
      category: Pick<CategoryDetails, "id" | "name" | "kind" | "type">;
      from: CategoryPlace;
      to: CategoryPlace;
    }
  | ({ ok: false } & CategoryMoveRefusal);

/**
 * What moving the category `id` under the root `newParentId` (null for the
 * level of the roots) would do, or why it cannot be done.
 */
export async function previewCategoryMove(
  db: NodePgDatabase,
  id: CategoryId,
  newParentId: CategoryId | null,
): Promise<CategoryMovePreview> {
  const [category, parent] = await Promise.all([
    getCategory(db, id),
    newParentId === null ? Promise.resolve(null) : getCategory(db, newParentId),
  ]);
  if (category === null) {
    return { ok: false, reason: "not-found" };
  }
  const refusal = await categoryMoveProblem(db, category, newParentId);
  if (refusal !== null) {
    return { ok: false, ...refusal };
  }
  return {
    ok: true,
    category: {
      id: category.id,
      name: category.name,
      kind: category.kind,
      type: category.type,
    },
    from: category.parent === null ? null : { id: category.parent.id, name: category.parent.name },
    to: parent === null ? null : { id: parent.id, name: parent.name },
  };
}

/** The roots among `ids` that hold parts of transactions. */
export async function rootsWithParts(
  db: NodePgDatabase,
  ids: readonly CategoryId[],
): Promise<Set<CategoryId>> {
  if (ids.length === 0) {
    return new Set();
  }
  const rows = await db
    .selectDistinct({ id: transactionParts.categoryId })
    .from(transactionParts)
    .where(inArray(transactionParts.categoryId, [...ids]));
  return new Set(rows.map((row) => row.id));
}
