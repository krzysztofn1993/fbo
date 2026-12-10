// The history the suggestions of the editor of the plan are worked out from
// (`suggestions.ts`): the execution of every category in each of the 12 full
// months before the month of the budget, in one currency, read once on the
// server, so the editor works out the periods of 3 and 6 months, the last of
// them, in the browser without asking again.
//
// The execution is counted as the budget counts it: one call of the category
// totals (`categoryMonthTotals`) over the 12 months in the view `all`, so the
// last month of the history of a category is what the budget of that month
// shows as its execution, summed over its labels. The suggestions of a
// labeled category are made for the whole category: its labels are summed.
//
// Reads only. Takes the database handle as a parameter and is loaded by the
// database tests, so it imports only packages and relative `.ts` paths.

import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import type { CategoryId } from "../ids.ts";
import { categoryMonthTotals } from "../reporting/category-totals.ts";
import { addMonths, type Month } from "../reporting/month.ts";
import { SUGGESTION_HISTORY_MONTHS } from "./suggestions.ts";

export type CategoryHistory = {
  /** The full months before the month of the budget, oldest first. */
  months: Month[];
  /**
   * The execution of every category with any in those months, one amount per
   * month of `months` (0 for a month without); a category without any is
   * not here.
   */
  byCategory: ReadonlyMap<CategoryId, readonly bigint[]>;
};

/** The execution of every category in each of the 12 months before `month`, in `currency`. */
export async function categoryHistory(
  db: NodePgDatabase,
  { currency, month }: { currency: string; month: Month },
): Promise<CategoryHistory> {
  const months = Array.from({ length: SUGGESTION_HISTORY_MONTHS }, (_, index) =>
    addMonths(month, index - SUGGESTION_HISTORY_MONTHS),
  );
  const index = new Map(months.map((value, position) => [value, position]));
  const rows = await categoryMonthTotals(db, {
    fromMonth: months[0],
    toMonth: months[months.length - 1],
    currency,
    view: "all",
  });

  const byCategory = new Map<CategoryId, bigint[]>();
  for (const row of rows) {
    const position = index.get(row.month);
    if (position === undefined) {
      continue;
    }
    let amounts = byCategory.get(row.categoryId);
    if (amounts === undefined) {
      amounts = months.map(() => 0n);
      byCategory.set(row.categoryId, amounts);
    }
    amounts[position] += row.amountMinor;
  }
  return { months, byCategory };
}
