// The suggestions of the editor of the plan of a month: an amount for an item
// worked out from the execution of its line in the full months before the
// month of the budget, as an average or a median of the last 3, 6 or 12 of
// them (a median of 12 unless the user chooses otherwise). A month without
// execution counts as 0. A line is a category, and in a labeled category one
// of its labels (`suggestionLineKey`), as the budget joins its plan and its
// execution; a label without history suggests 0. The history of a line is
// its execution as the budget counts it (`categoryMonthTotals`): income the
// sum of its approved parts, expense minus that sum, so money spent is above
// zero on both sides, and a refund in an expense category lowers it.
//
// What the items planned by hand should add to the plan is the suggestion of
// the history minus what the fixed items of that line already plan in the
// month, never below zero (`manualSuggestion`): an item has no sign.
//
// Amounts are `bigint` in minor units; a division rounds a half away from
// zero (`divideRounded`), so 1,5 grosza is 2 and −1,5 is −2.
//
// Pure, and loaded by the browser and by the tests, so it imports only
// relative `.ts` paths.

import type { CategoryId } from "../ids.ts";
import type { BudgetPlanningMethod } from "./month-budget.ts";

/** How a suggestion sums up the months of history. */
export type SuggestionMethod = "average" | "median";

export const SUGGESTION_METHODS: readonly SuggestionMethod[] = ["median", "average"];

/** The numbers of full months before the month of the budget a suggestion may take. */
export const SUGGESTION_PERIODS = [3, 6, 12] as const;

export type SuggestionPeriod = (typeof SUGGESTION_PERIODS)[number];

/** The months of history the page reads: the longest period, of which the shorter ones are the end. */
export const SUGGESTION_HISTORY_MONTHS: SuggestionPeriod = 12;

/** The choice the editor starts with. */
export const DEFAULT_SUGGESTION: { method: SuggestionMethod; months: SuggestionPeriod } = {
  method: "median",
  months: 12,
};

/** The method an item planned from a suggestion is saved with. */
export const suggestionPlanningMethod: Record<
  SuggestionMethod,
  Exclude<BudgetPlanningMethod, "manual">
> = {
  average: "historical_average",
  median: "historical_median",
};

/** The suggestion an item planned from history was worked out with: `suggestionPlanningMethod` reversed. */
export const planningSuggestionMethod: Record<
  Exclude<BudgetPlanningMethod, "manual">,
  SuggestionMethod
> = {
  historical_average: "average",
  historical_median: "median",
};

/**
 * The key of the line of a category and label key (`labelKey`, null outside a
 * labeled category) in the history and the fixed plan of the suggestions. Its
 * form is its own, so it is never mistaken for another key of the budget.
 */
export function suggestionLineKey(categoryId: CategoryId, labelKey: string | null): string {
  return labelKey === null
    ? `suggestion:${categoryId}`
    : `suggestion:${categoryId}:label:${labelKey}`;
}

/** `dividend / divisor` rounded to the nearest whole number, a half away from zero; `divisor > 0`. */
export function divideRounded(dividend: bigint, divisor: bigint): bigint {
  if (divisor <= 0n) {
    throw new RangeError("The divisor must be above zero.");
  }
  // BigInt division truncates toward zero; the remainder has the sign of the dividend.
  const quotient = dividend / divisor;
  const remainder = dividend % divisor;
  const twice = 2n * (remainder < 0n ? -remainder : remainder);
  if (twice < divisor) {
    return quotient;
  }
  return dividend < 0n ? quotient - 1n : quotient + 1n;
}

/**
 * The average or the median of the amounts of the months `monthly` (0 for a
 * month without execution); the median of an even number of months is the
 * average of the two in the middle. Without months, 0.
 */
export function suggestAmount(monthly: readonly bigint[], method: SuggestionMethod): bigint {
  if (monthly.length === 0) {
    return 0n;
  }
  if (method === "average") {
    const sum = monthly.reduce((total, amount) => total + amount, 0n);
    return divideRounded(sum, BigInt(monthly.length));
  }
  const sorted = [...monthly].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : divideRounded(sorted[middle - 1] + sorted[middle], 2n);
}

/**
 * What the items planned by hand should plan: the suggestion of the history
 * minus what the fixed items of the category plan in the month, never below
 * zero (an expense history below zero, a month of refunds, suggests 0).
 */
export function manualSuggestion(history: bigint, fixedInMonth: bigint): bigint {
  const rest = history - fixedInMonth;
  return rest > 0n ? rest : 0n;
}

/** The suggestion of a line, with both numbers it comes from, as the editor shows them. */
export type CategorySuggestion = {
  /** The average or the median of its history. */
  history: bigint;
  /** What its fixed items plan in the month. */
  fixed: bigint;
  /** `manualSuggestion(history, fixed)`. */
  amount: bigint;
  /** Whether any month of the period taken is not 0. */
  hasHistory: boolean;
};

/**
 * The suggestion of a line from its execution in the months of history
 * `monthly` (oldest first; none for a line without execution), of which it
 * takes the last `months`, and what its fixed items plan in the month.
 */
export function categorySuggestion({
  monthly,
  historyMonths,
  months,
  method,
  fixed,
}: {
  monthly: readonly bigint[] | undefined;
  /** The number of months the history holds, `monthly` or not. */
  historyMonths: number;
  months: SuggestionPeriod;
  method: SuggestionMethod;
  fixed: bigint;
}): CategorySuggestion {
  const taken = Math.min(months, historyMonths);
  const amounts = monthly?.slice(-taken) ?? [];
  const padded = [...Array.from({ length: taken - amounts.length }, () => 0n), ...amounts];
  const history = suggestAmount(padded, method);
  return {
    history,
    fixed,
    amount: manualSuggestion(history, fixed),
    hasHistory: padded.some((amount) => amount !== 0n),
  };
}
