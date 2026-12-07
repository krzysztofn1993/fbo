// How many transactions of a selection the transaction list shows under the
// filter "income-in-expense": a part of a positive amount in an expense
// category, such as a refund booked there before the refunds had their own
// category, to move to the refunds by hand. The month overview shows the count
// of its month as an item that needs attention, the annual report the count of
// its year, each with a link to the list with that filter.
//
// The count takes the set of the list itself (`filteredTransactionIds`), so it
// is the number of rows the link shows. Takes the database handle as a
// parameter; imports only packages and relative `.ts` paths.

import { count } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { type Month, monthBounds, monthLastDay } from "../reporting/month.ts";
import type { ReportingView } from "../reporting/month-totals.ts";
import type { TransactionFilters } from "./filters.ts";
import { filteredTransactionIds } from "./queries.ts";

export type RefundCandidatesSelection = {
  /** The first month, inclusive. */
  fromMonth: Month;
  /** The last month, inclusive. */
  toMonth: Month;
  currency: string;
  view: ReportingView;
};

/** The filters of the list that shows the transactions of the selection this counts. */
function refundCandidatesFilters({
  fromMonth,
  toMonth,
  currency,
  view,
}: RefundCandidatesSelection): TransactionFilters {
  return {
    from: monthBounds(fromMonth).from,
    to: monthLastDay(toMonth),
    currency,
    scope: view,
    attention: "income-in-expense",
  };
}

/**
 * The transactions booked from the first day of `fromMonth` to the last day
 * of `toMonth` in the currency and view with a positive part in an expense
 * category, whatever their classification state.
 */
export async function countRefundCandidates(
  db: NodePgDatabase,
  selection: RefundCandidatesSelection,
): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(filteredTransactionIds(refundCandidatesFilters(selection)).as("refund_candidates"));
  return row.count;
}
