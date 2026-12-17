// The history the suggestions of the editor of the plan are worked out from
// (`suggestions.ts`): the execution of every line in each of the 12 full
// months before the month of the budget, in one currency, read once on the
// server, so the editor works out the periods of 3 and 6 months, the last of
// them, in the browser without asking again.
//
// A line is a category and label key (`suggestionLineKey`), as the budget
// joins its plan and its execution: a category without labels has one line
// with its whole execution, and each label of a labeled category has its own,
// its parts without a label under "Bez etykiety" (`countedPartLabel`). The
// execution is counted as the budget counts it: one call of the category
// totals (`categoryMonthTotals`) over the 12 months in the view `all`, so the
// last month of the history of a line is what the budget of that month shows
// as the execution of that line.
//
// Reads only. Takes the database handle as a parameter and is loaded by the
// database tests, so it imports only packages and relative `.ts` paths.

import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { categoryMonthTotals } from "../reporting/category-totals.ts";
import { addMonths, type Month } from "../reporting/month.ts";
import { SUGGESTION_HISTORY_MONTHS, suggestionLineKey } from "./suggestions.ts";

export type CategoryHistory = {
  /** The full months before the month of the budget, oldest first. */
  months: Month[];
  /**
   * The execution of every line with any in those months, by
   * `suggestionLineKey(categoryId, labelKey)`, one amount per month of
   * `months` (0 for a month without); a line without any is not here.
   */
  byLine: ReadonlyMap<string, readonly bigint[]>;
};

/** The execution of every line in each of the 12 months before `month`, in `currency`. */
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

  const byLine = new Map<string, bigint[]>();
  for (const row of rows) {
    const position = index.get(row.month);
    if (position === undefined) {
      continue;
    }
    const key = suggestionLineKey(row.categoryId, row.labelKey);
    let amounts = byLine.get(key);
    if (amounts === undefined) {
      amounts = months.map(() => 0n);
      byLine.set(key, amounts);
    }
    amounts[position] += row.amountMinor;
  }
  return { months, byLine };
}
