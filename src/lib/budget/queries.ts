// What the editor of the plan of a month reads besides the budget itself: the
// labels the items of budgets use in labeled categories, which its label field
// suggests next to the labels of the parts (`listLabeledCategoryLabels`), so a
// label only the plan uses ("Etykieta 2", planned but never spent) is offered
// too.
//
// Reads only. Takes the database handle as a parameter and is loaded by the
// database tests, so it imports only packages and relative `.ts` paths.

import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { labelKeySql } from "../catalog/label-sql.ts";
import { labelKey } from "../catalog/labels.ts";
import { budgetItems, categories } from "../db/schema.ts";
import type { CategoryId } from "../ids.ts";

const polishOrder = new Intl.Collator("pl");

/**
 * The labels of the items of every budget in the labeled categories
 * `categoryIds` (all of them when not given), in Polish alphabetical order,
 * each label once by its key; should a category still spell one in several
 * ways, the smallest spelling stands for them all, as in
 * `listLabeledCategoryLabels`. A category without such items has no entry.
 */
export async function listPlanLabels(
  db: NodePgDatabase,
  categoryIds?: readonly CategoryId[],
): Promise<Map<CategoryId, string[]>> {
  if (categoryIds !== undefined && categoryIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({
      categoryId: budgetItems.categoryId,
      label: sql<string>`min(${budgetItems.label})`,
    })
    .from(budgetItems)
    .innerJoin(categories, eq(categories.id, budgetItems.categoryId))
    .where(
      and(
        eq(categories.type, "labeled"),
        isNotNull(budgetItems.label),
        categoryIds === undefined ? undefined : inArray(budgetItems.categoryId, [...categoryIds]),
      ),
    )
    .groupBy(budgetItems.categoryId, labelKeySql(budgetItems.label));

  const byCategory = new Map<CategoryId, string[]>();
  for (const row of rows) {
    byCategory.set(row.categoryId, [...(byCategory.get(row.categoryId) ?? []), row.label]);
  }
  for (const labels of byCategory.values()) {
    labels.sort((a, b) => polishOrder.compare(a, b));
  }
  return byCategory;
}

/**
 * The labels a label field of the plan suggests for each category: those of
 * the parts first, as `partLabels` gives them (the most used first, in the
 * spelling of the category), then those only the plan uses, each label once
 * by its key.
 */
export function mergeLabelSuggestions(
  partLabels: ReadonlyMap<CategoryId, readonly string[]>,
  planLabels: ReadonlyMap<CategoryId, readonly string[]>,
): Map<CategoryId, string[]> {
  const merged = new Map<CategoryId, string[]>();
  for (const id of new Set([...partLabels.keys(), ...planLabels.keys()])) {
    const labels = [...(partLabels.get(id) ?? [])];
    const keys = new Set(labels.map(labelKey));
    for (const label of planLabels.get(id) ?? []) {
      if (!keys.has(labelKey(label))) {
        keys.add(labelKey(label));
        labels.push(label);
      }
    }
    merged.set(id, labels);
  }
  return merged;
}
