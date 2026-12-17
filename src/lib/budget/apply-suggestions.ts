// What the suggestions from history do with the items of a draft of the plan
// (`budget-editor.tsx`), decided without React, so the editor and its tests
// share one rule.
//
// The suggestion of an item (`rowSuggestion`) is the one of its line: its
// category, and in a labeled category its label (`labelKey`, so "Paliwo" and
// " paliwo " are one label, and an item labeled "Bez etykiety" takes the
// parts of its category without a label), minus what the fixed items of that
// same line plan in the month (`categorySuggestion`). An item gets none when
// it is to fix, has no category (or one the editor does not offer), or is in
// a labeled category with its label still empty.
//
// "Zastosuj do wszystkich" (`applyAllOutcome`) writes the suggestion into
// every item that has one and has history in the period (some month not 0),
// with its method and months. An item whose suggestion is 0 because its fixed
// items cover its history has history, so it takes the 0. An item that
// already holds the suggested amount, read by value (`parseAmountInput`), with
// the chosen method and months stays as it is and counts as unchanged; one
// with the same amount and another method takes the method and counts as
// changed. The counts tell the editor what to report: the rows of "Wpływy",
// "Wydatki" and "Do poprawy", each once.
//
// Pure, and loaded by the browser and by the tests, so it imports only
// relative `.ts` paths.

import { labelKey } from "../catalog/labels.ts";
import type { CategoryId } from "../ids.ts";
import { formatAmountInput, parseAmountInput } from "../money/parse.ts";
import type { BudgetPlanningMethod } from "./month-budget.ts";
import type { CategoryHistory } from "./suggestion-history.ts";
import {
  type CategorySuggestion,
  categorySuggestion,
  type SuggestionMethod,
  type SuggestionPeriod,
  suggestionLineKey,
  suggestionPlanningMethod,
} from "./suggestions.ts";

/** An item of the draft as the suggestions see it. */
export type SuggestionRow = {
  /** The key of the row in the editor. */
  key: string;
  section: "income" | "expense" | "toFix";
  categoryId: CategoryId | null;
  /** The type of its category; undefined when the editor does not offer the category. */
  categoryType: "standard" | "labeled" | undefined;
  label: string;
  /** The amount as the field holds it. */
  amount: string;
  /** The method of the row as it would be saved (typed by hand once its amount changed). */
  planningMethod: BudgetPlanningMethod;
  lookbackMonths: number | null;
};

/** What the suggestions are worked out from, and the method and period chosen. */
export type SuggestionContext = {
  history: Pick<CategoryHistory, "months" | "byLine">;
  /** What the occurrences of fixed items plan in the month, by `suggestionLineKey`; none for 0. */
  fixed: ReadonlyMap<string, bigint>;
  choice: { method: SuggestionMethod; months: SuggestionPeriod };
  currency: string;
};

/** Why an item gets no suggestion. */
export type SuggestionSkip = "toFix" | "noCategory" | "noLabel";

export type RowSuggestion =
  | { lineKey: string; suggestion: CategorySuggestion }
  | { skip: SuggestionSkip };

/** The suggestion of an item, or why it has none. */
export function rowSuggestion(row: SuggestionRow, context: SuggestionContext): RowSuggestion {
  if (row.section === "toFix") {
    return { skip: "toFix" };
  }
  if (row.categoryId === null || row.categoryType === undefined) {
    return { skip: "noCategory" };
  }
  let key: string | null = null;
  if (row.categoryType === "labeled") {
    if (row.label.trim() === "") {
      return { skip: "noLabel" };
    }
    key = labelKey(row.label);
  }
  const lineKey = suggestionLineKey(row.categoryId, key);
  const { history, fixed, choice } = context;
  return {
    lineKey,
    suggestion: categorySuggestion({
      monthly: history.byLine.get(lineKey),
      historyMonths: history.months.length,
      months: choice.months,
      method: choice.method,
      fixed: fixed.get(lineKey) ?? 0n,
    }),
  };
}

/** What applying a suggestion writes into an item. */
export type AppliedSuggestion = {
  /** The amount as a field shows it. */
  amount: string;
  planningMethod: Exclude<BudgetPlanningMethod, "manual">;
  lookbackMonths: SuggestionPeriod;
};

/** What applying the suggestion of `suggestion` with the chosen method and period writes. */
export function appliedSuggestion(
  suggestion: CategorySuggestion,
  context: Pick<SuggestionContext, "choice" | "currency">,
): AppliedSuggestion {
  return {
    amount: formatAmountInput(suggestion.amount, context.currency),
    planningMethod: suggestionPlanningMethod[context.choice.method],
    lookbackMonths: context.choice.months,
  };
}

/** What "Zastosuj do wszystkich" did, as its report says it. */
export type ApplyAllCounts = {
  changed: number;
  /** The field already held the suggested amount, with the chosen method and months. */
  unchanged: number;
  /** In the order of the report. */
  skipped: { noHistory: number; noLabel: number; noCategory: number; toFix: number };
};

/** The report of the editor: the counts, or a draft without items. */
export type ApplyAllReport = ApplyAllCounts | "empty";

export type ApplyAllOutcome = {
  /** The rows it changes, by key, with what they take. */
  changes: ReadonlyMap<string, AppliedSuggestion>;
  counts: ApplyAllCounts;
  /** The draft has no rows. */
  empty: boolean;
};

/** What "Zastosuj do wszystkich" does with each row of the draft, and the counts of its report. */
export function applyAllOutcome(
  rows: readonly SuggestionRow[],
  context: SuggestionContext,
): ApplyAllOutcome {
  const changes = new Map<string, AppliedSuggestion>();
  const counts: ApplyAllCounts = {
    changed: 0,
    unchanged: 0,
    skipped: { noHistory: 0, noLabel: 0, noCategory: 0, toFix: 0 },
  };
  for (const row of rows) {
    const outcome = rowSuggestion(row, context);
    if ("skip" in outcome) {
      counts.skipped[outcome.skip] += 1;
      continue;
    }
    if (!outcome.suggestion.hasHistory) {
      counts.skipped.noHistory += 1;
      continue;
    }
    const applied = appliedSuggestion(outcome.suggestion, context);
    const current = parseAmountInput(row.amount, context.currency);
    if (
      current.ok &&
      current.minor === outcome.suggestion.amount &&
      row.planningMethod === applied.planningMethod &&
      row.lookbackMonths === applied.lookbackMonths
    ) {
      counts.unchanged += 1;
      continue;
    }
    changes.set(row.key, applied);
    counts.changed += 1;
  }
  return { changes, counts, empty: rows.length === 0 };
}
