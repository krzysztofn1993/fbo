// What a merge of one category into another does to the items of budgets of
// the category that goes away (the source), for the preview of the merge page
// and for the merge itself, which counts the same numbers again under its
// locks (`categoryMergePlan` in `src/lib/catalog/merge-queries.ts`). The rule
// is that of `mergeBudgetItems` (`catalog-write.ts`): each item takes the
// label a part with its label gets, and an item that lands on a label the
// category that stays (the target) already has in the same budget is summed
// into it; the items go one by one, by ascending ID, so an item may also land
// on one moved before it.
//
// Reads only. Takes the database handle, or an open transaction, as a
// parameter and is loaded by the database tests, so it imports only packages
// and relative `.ts` paths.

import { and, asc, eq, inArray } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { labelKey } from "../catalog/labels.ts";
import { budgetItems } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { CategoryId } from "../ids.ts";

export type BudgetItemMergeCounts = {
  /** The items of budgets in the source, all of which the target takes. */
  budgetItems: number;
  /** The items among them summed into an item of the target of the same budget and label. */
  budgetItemsJoined: number;
};

/**
 * What merging the category `sourceId` into the category `targetId` does to
 * the items of budgets of `sourceId`, when an item with the label `label`
 * takes the label `labelOf(label)`. Takes an open transaction too, so the
 * merge counts under its own locks.
 */
export async function budgetItemMergeCounts(
  db: NodePgDatabase | DbTransaction,
  merge: {
    sourceId: CategoryId;
    targetId: CategoryId;
    labelOf: (label: string | null) => string | null;
  },
): Promise<BudgetItemMergeCounts> {
  const source = await db
    .select({ budgetId: budgetItems.budgetId, label: budgetItems.label })
    .from(budgetItems)
    .where(eq(budgetItems.categoryId, merge.sourceId))
    .orderBy(asc(budgetItems.id));
  if (source.length === 0) {
    return { budgetItems: 0, budgetItemsJoined: 0 };
  }
  const budgetIds = [...new Set(source.map((item) => item.budgetId))];
  const target = await db
    .select({ budgetId: budgetItems.budgetId, label: budgetItems.label })
    .from(budgetItems)
    .where(and(eq(budgetItems.categoryId, merge.targetId), inArray(budgetItems.budgetId, budgetIds)));

  const slot = (budgetId: string, label: string | null) =>
    `${budgetId}\u0000${label === null ? "" : `+${labelKey(label)}`}`;
  const taken = new Set(target.map((item) => slot(item.budgetId, item.label)));
  let joined = 0;
  for (const item of source) {
    const key = slot(item.budgetId, merge.labelOf(item.label));
    if (taken.has(key)) {
      joined += 1;
    } else {
      taken.add(key);
    }
  }
  return { budgetItems: source.length, budgetItemsJoined: joined };
}
