// Month totals from approved transactions: income, expense and its subsets,
// net, and how complete the classification is, per reporting view, month and
// currency. The overview page asks for one selection, the annual report for
// the months of a year, the CSV report for all of them, so all count with this
// one query.
//
// The rules:
// - A transaction belongs to the month of its booking date and to the
//   currency of its account. Its effective scope is its override, else the
//   scope of its account; `excluded` belongs to no view, and `all` is
//   `personal` together with `business` (`view-sql.ts`, shared with the
//   transaction list).
// - Every transaction in a selection counts in its classification state
//   (`classification-state-sql.ts`); only `approved` ones add to the amounts.
// - A part adds by the kind of its own category, never by the kind of the
//   root: `income` adds its amount to income, `expense` adds minus its amount
//   to expense, `transfer` adds nothing (`part-rules-sql.ts`, shared with the
//   category totals). So a positive part in an expense category lowers
//   expense: that is how the old version recorded refunds, and its migrated
//   refunds keep counting so. A new refund is income in the built-in refunds
//   category.
// - Of the income, `incomeRefunds` is the share of the parts in the built-in
//   refunds category or a subcategory of it (`refunds-sql.ts`); a positive
//   part in an expense category is none of it.
// - Business tax and savings/investment are the parts counted as expense with
//   that reporting class; a class on any other part has no effect.
//
// Sums leave PostgreSQL as `numeric` read through text and become bigint, so
// they stay exact beyond the safe integer range and beyond the bigint range of
// a single amount. Takes the database handle as a parameter; imports only
// packages and relative `.ts` paths.

import { and, asc, eq, gte, lt, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  accounts,
  categories,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import { subqueryColumn } from "../db/subquery-column.ts";
import {
  classificationStateColumn,
  classificationStates,
} from "../transactions/classification-state-sql.ts";
import { hasPossibleDuplicate } from "../transactions/possible-duplicate-sql.ts";
import { type Month, monthBounds } from "./month.ts";
import { approvedTransaction, countsAsExpense, countsAsIncome } from "./part-rules-sql.ts";
import { inRefundsCategory } from "./refunds-sql.ts";
import { REPORTING_VIEWS, type ReportingView } from "./reporting-view.ts";
import { inView } from "./view-sql.ts";

export { REPORTING_VIEWS, type ReportingView } from "./reporting-view.ts";

/** The totals of one view, month and currency; amounts in minor units of that currency. */
export type MonthTotals = {
  view: ReportingView;
  month: Month;
  currency: string;
  income: bigint;
  /** The share of `income` from the parts in the built-in refunds category. */
  incomeRefunds: bigint;
  expense: bigint;
  businessTax: bigint;
  savingsInvestment: bigint;
  /** `expense − businessTax`. */
  expenseWithoutBusinessTax: bigint;
  /** `expense − businessTax − savingsInvestment`. */
  expenseWithoutBusinessTaxAndSavings: bigint;
  /** `income − expense`. */
  net: bigint;
  /** The sum of the amounts of the transactions that are not approved. */
  pendingAmountMinor: bigint;
  transactionCount: number;
  approvedCount: number;
  needsReviewCount: number;
  unclassifiedCount: number;
  /** `approvedCount × 10000 / transactionCount` rounded down; 10000 without transactions. */
  approvedBps: number;
};

/**
 * Either one month, or a range from `fromMonth` to `toMonth`, both inclusive
 * and each optional; never both.
 */
type MonthRange =
  | { month?: Month; fromMonth?: never; toMonth?: never }
  | { month?: never; fromMonth?: Month; toMonth?: Month };

export type MonthTotalsFilter = MonthRange & { currency?: string; view?: ReportingView };

export type Selection = { month: Month; currency: string; view: ReportingView };

/** The totals of a selection without transactions: zeros, and complete. */
export function emptyMonthTotals(view: ReportingView, month: Month, currency: string): MonthTotals {
  return {
    view,
    month,
    currency,
    income: 0n,
    incomeRefunds: 0n,
    expense: 0n,
    businessTax: 0n,
    savingsInvestment: 0n,
    expenseWithoutBusinessTax: 0n,
    expenseWithoutBusinessTaxAndSavings: 0n,
    net: 0n,
    pendingAmountMinor: 0n,
    transactionCount: 0,
    approvedCount: 0,
    needsReviewCount: 0,
    unclassifiedCount: 0,
    approvedBps: 10_000,
  };
}

/**
 * What the parts of each transaction would add to the amounts, as `numeric`;
 * one row per transaction with parts, so joining it does not repeat a
 * transaction.
 */
const partTotals = new QueryBuilder()
  .select({
    transactionId: transactionParts.transactionId,
    income: sql`coalesce(sum(${transactionParts.amountMinor})
      FILTER (WHERE ${countsAsIncome}), 0)`.as("income"),
    incomeRefunds: sql`coalesce(sum(${transactionParts.amountMinor})
      FILTER (WHERE ${countsAsIncome} AND ${inRefundsCategory}), 0)`.as("income_refunds"),
    expense: sql`-coalesce(sum(${transactionParts.amountMinor})
      FILTER (WHERE ${countsAsExpense}), 0)`.as("expense"),
    businessTax: sql`-coalesce(sum(${transactionParts.amountMinor})
      FILTER (WHERE ${countsAsExpense}
        AND ${transactionParts.reportingClass} = 'business_tax'), 0)`.as("business_tax"),
    savingsInvestment: sql`-coalesce(sum(${transactionParts.amountMinor})
      FILTER (WHERE ${countsAsExpense}
        AND ${transactionParts.reportingClass} = 'savings_investment'), 0)`.as(
      "savings_investment",
    ),
  })
  .from(transactionParts)
  .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
  .groupBy(transactionParts.transactionId)
  .as("part_totals");

/** Conditions on the transaction month and the account currency, when given. */
function monthAndCurrency(filter: MonthRange & { currency?: string }): SQL[] {
  const range = filter.fromMonth !== undefined || filter.toMonth !== undefined;
  if (filter.month !== undefined && range) {
    throw new RangeError("A month filter takes either a month or a range, not both.");
  }
  const conditions: SQL[] = [];
  const fromMonth = filter.month ?? filter.fromMonth;
  const toMonth = filter.month ?? filter.toMonth;
  if (fromMonth !== undefined) {
    conditions.push(gte(transactions.bookingDate, monthBounds(fromMonth).from));
  }
  if (toMonth !== undefined) {
    conditions.push(lt(transactions.bookingDate, monthBounds(toMonth).to));
  }
  if (filter.currency !== undefined) {
    conditions.push(eq(accounts.currency, filter.currency));
  }
  return conditions;
}

/** The views in order, as a table to join: each transaction meets every view it belongs to. */
const reportingViews = sql`(VALUES ${sql.join(
  REPORTING_VIEWS.map((view, index) => sql`(${view}::text, ${index}::integer)`),
  sql`, `,
)}) AS reporting_views (view_name, view_order)`;
const viewName = sql`reporting_views.view_name`;
const viewOrder = sql`reporting_views.view_order`;

/** Sum of a `part_totals` column over the approved transactions, as bigint. */
function approvedSum(column: SQL.Aliased): SQL<bigint> {
  const qualified = subqueryColumn(partTotals, column);
  return sql`coalesce(sum(${qualified}) FILTER (WHERE ${approvedTransaction}), 0)::text`.mapWith(
    BigInt,
  );
}

function countWhere(condition: SQL): SQL<number> {
  return sql`count(*) FILTER (WHERE ${condition})`.mapWith(Number);
}

/**
 * The totals of every view, month and currency in the filter that has at
 * least one transaction, by view in the order of `REPORTING_VIEWS`, then by
 * month, then by currency.
 */
export async function monthTotals(
  db: NodePgDatabase,
  filter: MonthTotalsFilter = {},
): Promise<MonthTotals[]> {
  const month = sql<Month>`to_char(${transactions.bookingDate}, 'YYYY-MM')`;
  const conditions = monthAndCurrency(filter);
  if (filter.view !== undefined) {
    conditions.push(sql`${viewName} = ${filter.view}`);
  }

  const rows = await db
    .select({
      view: sql<ReportingView>`${viewName}`,
      month,
      currency: accounts.currency,
      income: approvedSum(partTotals.income),
      incomeRefunds: approvedSum(partTotals.incomeRefunds),
      expense: approvedSum(partTotals.expense),
      businessTax: approvedSum(partTotals.businessTax),
      savingsInvestment: approvedSum(partTotals.savingsInvestment),
      pendingAmountMinor: sql`coalesce(sum(${transactions.amountMinor})
        FILTER (WHERE NOT ${approvedTransaction}), 0)::text`.mapWith(BigInt),
      transactionCount: sql`count(*)`.mapWith(Number),
      approvedCount: countWhere(approvedTransaction),
      needsReviewCount: countWhere(sql`${classificationStateColumn} = 'needs_review'`),
      unclassifiedCount: countWhere(sql`${classificationStateColumn} = 'unclassified'`),
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(reportingViews, inView(viewName))
    .innerJoin(classificationStates, eq(classificationStates.transactionId, transactions.id))
    .leftJoin(partTotals, eq(partTotals.transactionId, transactions.id))
    .where(and(...conditions))
    .groupBy(viewName, viewOrder, month, accounts.currency)
    .orderBy(viewOrder, month, asc(accounts.currency));

  return rows.map((row): MonthTotals => {
    const expenseWithoutBusinessTax = row.expense - row.businessTax;
    return {
      ...row,
      expenseWithoutBusinessTax,
      expenseWithoutBusinessTaxAndSavings: expenseWithoutBusinessTax - row.savingsInvestment,
      net: row.income - row.expense,
      // Every row has a transaction; `emptyMonthTotals` covers a selection without.
      approvedBps: Math.floor((row.approvedCount * 10_000) / row.transactionCount),
    };
  });
}

/**
 * The transactions of the selection in a possible duplicate pair, each once
 * however many pairs it is in; their classification state plays no part. A
 * pair within the selection counts twice, a pair across a month or view
 * boundary once on each side. The condition is the one of the "only possible
 * duplicates" filter of the transaction list, so the list filtered by the
 * same month, currency and view shows this many transactions.
 */
export async function countTransactionsWithPossibleDuplicate(
  db: NodePgDatabase,
  selection: Selection,
): Promise<number> {
  const [row] = await db
    .select({ count: sql`count(*)`.mapWith(Number) })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        ...monthAndCurrency(selection),
        inView(sql`${selection.view}::text`),
        hasPossibleDuplicate,
      ),
    );
  return row.count;
}

/**
 * The currencies of all accounts, each once, alphabetically. Excluded
 * accounts count too: an override can move their transactions into a view.
 */
export async function listReportingCurrencies(db: NodePgDatabase): Promise<string[]> {
  const rows = await db
    .selectDistinct({ currency: accounts.currency })
    .from(accounts)
    .orderBy(asc(accounts.currency));
  return rows.map((row) => row.currency);
}
