// What the writes of the category tree count of the plan: the items of
// budgets and the fixed items of the plan (by their terms) in a category. A
// root that holds any takes no subcategory, as a root that holds parts
// (`parent-has-plan-items` in `createCategory` and `categoryMoveProblem`):
// an item there could no longer be chosen. The edit page of a category says
// how many items a change of its kind concerns.
//
// Reads only. Takes the database handle, or an open transaction, as a
// parameter, so a write counts under its own locks (a write of an item locks
// its category `FOR KEY SHARE`, which the lock of the category the catalog
// takes waits for). Loaded by the database tests, so it imports only
// packages and relative `.ts` paths.

import { countDistinct, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { budgetItems, fixedPlanItemTerms } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { CategoryId } from "../ids.ts";

/** The plan in a category: items of budgets, and fixed items with a term in it. */
export type PlanItemCounts = {
  /** The items of budgets in the category, of every month. */
  budgetItems: number;
  /** The fixed items with a term in the category, from any month. */
  fixedItems: number;
};

/** How many items of budgets and fixed items the category `categoryId` holds. */
export async function countPlanItems(
  db: NodePgDatabase | DbTransaction,
  categoryId: CategoryId,
): Promise<PlanItemCounts> {
  const [budget] = await db
    .select({ rows: sql<number>`count(*)::int` })
    .from(budgetItems)
    .where(eq(budgetItems.categoryId, categoryId));
  const [fixed] = await db
    .select({ items: countDistinct(fixedPlanItemTerms.itemId) })
    .from(fixedPlanItemTerms)
    .where(eq(fixedPlanItemTerms.categoryId, categoryId));
  return { budgetItems: budget?.rows ?? 0, fixedItems: fixed?.items ?? 0 };
}

/** Whether a category holds any item of the plan. */
export function hasPlanItems(counts: PlanItemCounts): boolean {
  return counts.budgetItems > 0 || counts.fixedItems > 0;
}

/** The categories among `ids` that hold items of budgets or terms of fixed items. */
export async function categoriesWithPlanItems(
  db: NodePgDatabase,
  ids: readonly CategoryId[],
): Promise<Set<CategoryId>> {
  if (ids.length === 0) {
    return new Set();
  }
  const [budget, fixed] = await Promise.all([
    db
      .selectDistinct({ id: budgetItems.categoryId })
      .from(budgetItems)
      .where(inArray(budgetItems.categoryId, [...ids])),
    db
      .selectDistinct({ id: fixedPlanItemTerms.categoryId })
      .from(fixedPlanItemTerms)
      .where(inArray(fixedPlanItemTerms.categoryId, [...ids])),
  ]);
  return new Set([...budget, ...fixed].map((row) => row.id));
}
