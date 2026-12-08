// The annual report: the month totals of one year, currency and reporting
// view, twelve months from January, with the sums and averages of the year and
// how complete its classification is. Built from the rows of `monthTotals`, so
// each month gives the same numbers as the month overview of that month.
//
// The rules, as in the old version:
// - A month after the current month in Poland is in the future: it has no
//   amounts and counts in neither the sums nor the completeness of the year.
// - The averages divide the sums by 12 in a past year, by the number of the
//   current month in the current year, and do not exist in a future year.
// - An average is rounded to the nearest minor unit, a half away from zero.
//
// Pure, without the database or the clock: the caller gives the current month.
// Imports only packages and relative `.ts` paths.

import { type Month, monthsOfYear, type Year } from "./month.ts";
import { emptyMonthTotals, type MonthTotals, type ReportingView } from "./month-totals.ts";

/** The amount fields of the month totals that the reports show. */
export type MonthAmountField = Exclude<
  { [K in keyof MonthTotals]: MonthTotals[K] extends bigint ? K : never }[keyof MonthTotals],
  "pendingAmountMinor"
>;

/** The amounts of a month or of the year, in minor units of the currency. */
export type AnnualAmounts = Record<MonthAmountField, bigint> & {
  /** `income − businessTax`. */
  incomeAfterBusinessTax: bigint;
};

export type AnnualCompleteness = Pick<
  MonthTotals,
  "transactionCount" | "approvedCount" | "needsReviewCount" | "unclassifiedCount" | "approvedBps"
>;

export type AnnualMonth = {
  month: Month;
  /** After the current month: shown without amounts. */
  future: boolean;
  /** Null for a month in the future. */
  amounts: AnnualAmounts | null;
  completeness: AnnualCompleteness;
};

export type YearKind = "past" | "current" | "future";

export type AnnualReport = {
  year: Year;
  currency: string;
  view: ReportingView;
  yearKind: YearKind;
  /** Twelve months, from January. */
  months: AnnualMonth[];
  /** The sums of the months that are not in the future. */
  totals: AnnualAmounts;
  /** Null in a future year. */
  averages: AnnualAmounts | null;
  /** What the sums are divided by: 12, the number of the current month, or 0. */
  monthsInAverage: number;
  /** The counts of the months that are not in the future. */
  completeness: AnnualCompleteness;
};

// Every field of `AnnualAmounts`, typed so a new field is a type error here.
const AMOUNT_FIELD_SET: Record<keyof AnnualAmounts, true> = {
  income: true,
  incomeRefunds: true,
  expense: true,
  businessTax: true,
  savingsInvestment: true,
  expenseWithoutBusinessTax: true,
  expenseWithoutBusinessTaxAndSavings: true,
  net: true,
  incomeAfterBusinessTax: true,
};
const AMOUNT_FIELDS = Object.keys(AMOUNT_FIELD_SET) as (keyof AnnualAmounts)[];

function amountsOf(totals: MonthTotals): AnnualAmounts {
  return {
    income: totals.income,
    incomeRefunds: totals.incomeRefunds,
    expense: totals.expense,
    businessTax: totals.businessTax,
    savingsInvestment: totals.savingsInvestment,
    expenseWithoutBusinessTax: totals.expenseWithoutBusinessTax,
    expenseWithoutBusinessTaxAndSavings: totals.expenseWithoutBusinessTaxAndSavings,
    net: totals.net,
    incomeAfterBusinessTax: totals.income - totals.businessTax,
  };
}

function mapAmounts(amounts: AnnualAmounts, map: (amount: bigint) => bigint): AnnualAmounts {
  return Object.fromEntries(
    AMOUNT_FIELDS.map((field) => [field, map(amounts[field])]),
  ) as AnnualAmounts;
}

function zeroAmounts(): AnnualAmounts {
  return Object.fromEntries(AMOUNT_FIELDS.map((field) => [field, 0n])) as AnnualAmounts;
}

/** `approvedCount × 10000 / transactionCount` rounded down; 10000 without transactions. */
function approvedBps(approvedCount: number, transactionCount: number): number {
  return transactionCount === 0
    ? 10_000
    : Math.floor((approvedCount * 10_000) / transactionCount);
}

/**
 * `amount / divisor` rounded to the nearest integer, a half away from zero:
 * 201 / 2 → 101, −201 / 2 → −101. The divisor must be a positive integer.
 */
export function divideRounded(amount: bigint, divisor: bigint): bigint {
  if (divisor <= 0n) {
    throw new RangeError("The divisor must be positive.");
  }
  const magnitude = amount < 0n ? -amount : amount;
  const rounded = (2n * magnitude + divisor) / (2n * divisor);
  return amount < 0n ? -rounded : rounded;
}

/**
 * The annual report of `year`, `currency` and `view` from the month totals
 * `rows`; rows of other years, currencies or views are ignored, and a month
 * without a row has no transactions. `now` is the current month in Poland.
 */
export function buildAnnualReport({
  year,
  currency,
  view,
  rows,
  now,
}: {
  year: Year;
  currency: string;
  view: ReportingView;
  rows: readonly MonthTotals[];
  now: Month;
}): AnnualReport {
  const nowYear = now.slice(0, 4);
  const yearKind: YearKind = year < nowYear ? "past" : year === nowYear ? "current" : "future";

  const byMonth = new Map<Month, MonthTotals>();
  for (const row of rows) {
    if (row.view === view && row.currency === currency) {
      byMonth.set(row.month, row);
    }
  }

  const totals = zeroAmounts();
  const counts = {
    transactionCount: 0,
    approvedCount: 0,
    needsReviewCount: 0,
    unclassifiedCount: 0,
  };
  const months = monthsOfYear(year).map((month): AnnualMonth => {
    const row = byMonth.get(month) ?? emptyMonthTotals(view, month, currency);
    const future = month > now;
    const completeness: AnnualCompleteness = {
      transactionCount: row.transactionCount,
      approvedCount: row.approvedCount,
      needsReviewCount: row.needsReviewCount,
      unclassifiedCount: row.unclassifiedCount,
      approvedBps: row.approvedBps,
    };
    if (future) {
      return { month, future, amounts: null, completeness };
    }
    const amounts = amountsOf(row);
    for (const field of AMOUNT_FIELDS) {
      totals[field] += amounts[field];
    }
    counts.transactionCount += row.transactionCount;
    counts.approvedCount += row.approvedCount;
    counts.needsReviewCount += row.needsReviewCount;
    counts.unclassifiedCount += row.unclassifiedCount;
    return { month, future, amounts, completeness };
  });

  const monthsInAverage =
    yearKind === "past" ? 12 : yearKind === "current" ? Number(now.slice(5, 7)) : 0;
  const averages =
    monthsInAverage === 0
      ? null
      : mapAmounts(totals, (amount) => divideRounded(amount, BigInt(monthsInAverage)));

  return {
    year,
    currency,
    view,
    yearKind,
    months,
    totals,
    averages,
    monthsInAverage,
    completeness: {
      ...counts,
      approvedBps: approvedBps(counts.approvedCount, counts.transactionCount),
    },
  };
}
