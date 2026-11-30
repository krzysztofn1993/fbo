// Month totals from approved transactions: income, expense and its subsets,
// net, and how complete the classification is, per reporting view, month and
// currency. The overview page asks for one selection, the CSV report for all
// of them, so both count with this one query.
//
// The rules:
// - A transaction belongs to the month of its booking date and to the
//   currency of its account. Its effective scope is its override, else the
//   scope of its account; `excluded` belongs to no view, and `all` is
//   `personal` together with `business`.
// - Every transaction in a selection counts in its classification state
//   (`classification-state-sql.ts`); only `approved` ones add to the amounts.
// - A part adds by the kind of its own category, never by the kind of the
//   root: `income` adds its amount to income, `expense` adds minus its amount
//   to expense (so a refund lowers expense), `mixed` goes to income when
//   positive and to expense when negative, `transfer` adds nothing.
// - Business tax and savings/investment are the parts counted as expense with
//   that reporting class; a class on any other part has no effect.
//
// Sums leave PostgreSQL as `numeric` read through text and become bigint, so
// they stay exact beyond the safe integer range and beyond the bigint range of
// a single amount. Takes the database handle as a parameter; imports only
// packages and relative `.ts` paths.

import { and, asc, eq, exists, gte, lt, or, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  accounts,
  categories,
  possibleDuplicates,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import { classificationStates } from "../transactions/classification-state-sql.ts";
import { type Month, monthBounds } from "./month.ts";

export const REPORTING_VIEWS = ["all", "personal", "business"] as const;
export type ReportingView = (typeof REPORTING_VIEWS)[number];

/** The totals of one view, month and currency; amounts in minor units of that currency. */
export type MonthTotals = {
  view: ReportingView;
  month: Month;
  currency: string;
  income: bigint;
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

export type MonthTotalsFilter = { month?: Month; currency?: string; view?: ReportingView };

export type Selection = { month: Month; currency: string; view: ReportingView };

/** The totals of a selection without transactions: zeros, and complete. */
export function emptyMonthTotals(view: ReportingView, month: Month, currency: string): MonthTotals {
  return {
    view,
    month,
    currency,
    income: 0n,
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

const countsAsIncome = sql`(${categories.kind} = 'income'
  OR (${categories.kind} = 'mixed' AND ${transactionParts.amountMinor} > 0))`;
const countsAsExpense = sql`(${categories.kind} = 'expense'
  OR (${categories.kind} = 'mixed' AND ${transactionParts.amountMinor} < 0))`;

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

const effectiveScope = sql`coalesce(${transactions.reportingScopeOverride}, ${accounts.reportingScope})`;

/** Whether the transaction belongs to the view given as a text expression. */
function inView(view: SQL): SQL {
  return sql`((${view} = 'all' AND ${effectiveScope} <> 'excluded')
    OR ${view} = ${effectiveScope}::text)`;
}

/** Conditions on the transaction month and the account currency, when given. */
function monthAndCurrency(filter: { month?: Month; currency?: string }): SQL[] {
  const conditions: SQL[] = [];
  if (filter.month !== undefined) {
    const { from, to } = monthBounds(filter.month);
    conditions.push(gte(transactions.bookingDate, from), lt(transactions.bookingDate, to));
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

/**
 * A computed column of a subquery, qualified with the subquery's alias.
 * Drizzle writes such a column bare, which would turn ambiguous as soon as a
 * joined table had a column of the same name.
 */
function subqueryColumn(subquery: { _: { alias: string } }, column: SQL.Aliased): SQL {
  return sql`${sql.identifier(subquery._.alias)}.${sql.identifier(column.fieldAlias)}`;
}

const state = subqueryColumn(classificationStates, classificationStates.state);
const approved = sql`${state} = 'approved'`;

/** Sum of a `part_totals` column over the approved transactions, as bigint. */
function approvedSum(column: SQL.Aliased): SQL<bigint> {
  const qualified = subqueryColumn(partTotals, column);
  return sql`coalesce(sum(${qualified}) FILTER (WHERE ${approved}), 0)::text`.mapWith(BigInt);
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
      expense: approvedSum(partTotals.expense),
      businessTax: approvedSum(partTotals.businessTax),
      savingsInvestment: approvedSum(partTotals.savingsInvestment),
      pendingAmountMinor: sql`coalesce(sum(${transactions.amountMinor})
        FILTER (WHERE NOT ${approved}), 0)::text`.mapWith(BigInt),
      transactionCount: sql`count(*)`.mapWith(Number),
      approvedCount: countWhere(approved),
      needsReviewCount: countWhere(sql`${state} = 'needs_review'`),
      unclassifiedCount: countWhere(sql`${state} = 'unclassified'`),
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
 * The possible duplicate pairs with at least one transaction in the
 * selection, each pair once; their classification state plays no part.
 */
export async function countPossibleDuplicatePairs(
  db: NodePgDatabase,
  selection: Selection,
): Promise<number> {
  const inSelection = new QueryBuilder()
    .select({ one: sql`1` })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        or(
          eq(transactions.id, possibleDuplicates.firstTransactionId),
          eq(transactions.id, possibleDuplicates.secondTransactionId),
        ),
        ...monthAndCurrency(selection),
        inView(sql`${selection.view}::text`),
      ),
    );

  const [row] = await db
    .select({ pairs: sql`count(*)`.mapWith(Number) })
    .from(possibleDuplicates)
    .where(exists(inSelection));
  return row.pairs;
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
