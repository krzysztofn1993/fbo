// The category totals of the annual report: the sums of the approved parts of
// one currency and reporting view over a range of months, by side (income or
// expense), root category, own category of the part, label and month. The
// category matrix of the report is built from them (`category-matrix.ts`).
//
// A part counts by the rules of the month totals (`part-rules-sql.ts`): by the
// kind of its own category, with the sign of `monthTotals` (an expense is
// minus the amount of the part), only in an approved transaction, transfers
// in neither side. So for each month the expense rows add up to the expense
// of `monthTotals`, and the income rows to its income. A part goes under the
// root of its own category whatever the kind of that root.
//
// Labels group as one when they differ only in case or in spaces at their ends
// (`labelKeySql`); a category has one spelling of each label, and should there
// still be two, the row takes the lower one (`min`) over the whole range, so
// every month gives the same text. Takes the database handle as a parameter;
// imports only packages and relative `.ts` paths.

import { and, asc, eq, gte, lt, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { QueryBuilder } from "drizzle-orm/pg-core";

import { labelKeySql } from "../catalog/label-sql.ts";
import { accounts, categories, transactionParts, transactions } from "../db/schema.ts";
import { subqueryColumn } from "../db/subquery-column.ts";
import type { CategoryId } from "../ids.ts";
import { classificationStates } from "../transactions/classification-state-sql.ts";
import { type Month, monthBounds } from "./month.ts";
import type { ReportingView } from "./month-totals.ts";
import {
  approvedTransaction,
  countedPartLabel,
  countsAsExpense,
  countsAsIncome,
} from "./part-rules-sql.ts";
import { inView } from "./view-sql.ts";

/** The matrix a part counts in: income, or expense. */
export type MatrixSide = "income" | "expense";

/** The sum of the parts of one category and label in one month; in minor units. */
export type CategoryMonthTotal = {
  side: MatrixSide;
  month: Month;
  /** The root category: the category of the parts, or the root above it. */
  rootId: CategoryId;
  /** The own category of the parts. */
  categoryId: CategoryId;
  /** The key of the label (`labelKey`); null outside a `labeled` category. */
  labelKey: string | null;
  /** The spelling of the label in the category; null outside a `labeled` category. */
  label: string | null;
  /** Income adds the amounts of the parts, expense minus them, as `monthTotals` does. */
  amountMinor: bigint;
};

export type CategoryTotalsFilter = {
  /** The first month, inclusive. */
  fromMonth: Month;
  /** The last month, inclusive. */
  toMonth: Month;
  currency: string;
  view: ReportingView;
};

/** Every approved part that adds to income or expense in the filter, one row each. */
function countedParts(filter: CategoryTotalsFilter) {
  return new QueryBuilder()
    .select({
      side: sql<MatrixSide>`CASE WHEN ${countsAsIncome} THEN 'income' ELSE 'expense' END`.as(
        "side",
      ),
      month: sql<Month>`to_char(${transactions.bookingDate}, 'YYYY-MM')`.as("month"),
      rootId: sql<CategoryId>`coalesce(${categories.parentId}, ${categories.id})`.as("root_id"),
      categoryId: sql<CategoryId>`${categories.id}`.as("category_id"),
      label: countedPartLabel.as("label"),
      amount: sql`CASE WHEN ${countsAsIncome}
        THEN ${transactionParts.amountMinor}
        ELSE -${transactionParts.amountMinor} END`.as("amount"),
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(classificationStates, eq(classificationStates.transactionId, transactions.id))
    .innerJoin(transactionParts, eq(transactionParts.transactionId, transactions.id))
    .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
    .where(
      and(
        approvedTransaction,
        or(countsAsIncome, countsAsExpense),
        gte(transactions.bookingDate, monthBounds(filter.fromMonth).from),
        lt(transactions.bookingDate, monthBounds(filter.toMonth).to),
        eq(accounts.currency, filter.currency),
        inView(sql`${filter.view}::text`),
      ),
    )
    .as("counted_parts");
}

/**
 * The totals of every side, root, category, label and month of the filter
 * with at least one counted part, by side, month, root, category and label
 * key. A total may be zero or below zero (a refund in an expense category).
 */
export async function categoryMonthTotals(
  db: NodePgDatabase,
  filter: CategoryTotalsFilter,
): Promise<CategoryMonthTotal[]> {
  const parts = countedParts(filter);
  const side = subqueryColumn(parts, parts.side);
  const month = subqueryColumn(parts, parts.month);
  const rootId = subqueryColumn(parts, parts.rootId);
  const categoryId = subqueryColumn(parts, parts.categoryId);
  const label = subqueryColumn(parts, parts.label);
  const key = labelKeySql(label);

  return db
    .select({
      side,
      month,
      rootId,
      categoryId,
      labelKey: sql<string | null>`${key}`,
      // The same text in every month of a label: the lowest spelling over the range.
      label: sql<string | null>`min(min(${label})) OVER (PARTITION BY ${categoryId}, ${key})`,
      amountMinor: sql`sum(${subqueryColumn(parts, parts.amount)})::text`.mapWith(BigInt),
    })
    .from(parts)
    .groupBy(side, month, rootId, categoryId, key)
    .orderBy(asc(side), asc(month), asc(rootId), asc(categoryId), asc(key));
}
