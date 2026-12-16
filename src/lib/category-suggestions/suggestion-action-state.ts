// The states the actions of a suggestion of a category (`actions.ts`) give
// its card on the details of a transaction, the Polish message of each
// refusal, the state of the confirmation of a decision about the suggestions
// of many transactions, and the state of the button "Zastosuj reguły" of the
// rules page with what its run did in words. Apart from the actions because a "use
// server" file may export async functions only, while a form needs the
// initial state too; and so the messages can be tested without a request.
//
// Loaded by the unit tests and by the browser, so it imports relative `.ts`
// paths and the Polish texts of `src/i18n/pl.ts`, and from the write modules
// only types.

import {
  applyRulesTexts,
  bulkSuggestionErrors,
  categorySuggestionErrors,
  categorySuggestionTexts,
} from "@/i18n/pl";

import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "../transactions/approval-action-state.ts";
import type { ApplySuggestionsSummary } from "./apply-write.ts";
import type { SuggestionSelectionRefusal } from "./bulk-write.ts";
import type { ApproveSuggestionFailure, RejectSuggestionResult } from "./suggestion-write.ts";

export type SuggestionActionState =
  | { status: "idle" }
  | { status: "saved"; message: string }
  | {
      status: "error";
      message: string;
      /**
       * The refusal refreshed the page, as the suggestion is no longer what
       * it showed: a row of the list may be gone with its message.
       */
      refreshed?: true;
    };

export const initialSuggestionActionState: SuggestionActionState = { status: "idle" };

/** Why a decision about a suggestion changed nothing. */
export type SuggestionActionProblem =
  | ApproveSuggestionFailure
  | Extract<RejectSuggestionResult, { ok: false }>["reason"]
  | "database-not-configured"
  | "write-failed";

/** The message of each refusal, next to the card. */
export function suggestionProblemMessage(problem: SuggestionActionProblem): string {
  switch (problem) {
    case "stale":
      return categorySuggestionErrors.stale;
    case "not-found":
      return categorySuggestionErrors.notFound;
    case "not-pending":
      return categorySuggestionErrors.notPending;
    case "target-changed":
      return categorySuggestionErrors.targetChanged;
    case "category-changed":
    case "category-not-found":
    case "category-not-selectable":
    case "label-required":
    case "label-too-long":
      return categorySuggestionErrors.categoryChanged;
    case "split-not-editable":
    case "not-approvable":
      return categorySuggestionErrors.stale;
    case "database-not-configured":
      return DATABASE_NOT_CONFIGURED_MESSAGE;
    case "write-failed":
      return WRITE_FAILED_MESSAGE;
  }
}

export function suggestionErrorState(problem: SuggestionActionProblem): SuggestionActionState {
  return { status: "error", message: suggestionProblemMessage(problem) };
}

export const SUGGESTION_APPROVED_STATE: SuggestionActionState = {
  status: "saved",
  message: categorySuggestionTexts.approved,
};

export const SUGGESTION_REJECTED_STATE: SuggestionActionState = {
  status: "saved",
  message: categorySuggestionTexts.rejected,
};

/**
 * The state of the confirmation of a decision about many suggestions. A
 * decision that went through leaves the page for the list, which says how
 * many were decided, so there is no saved state.
 */
export type BulkSuggestionActionState = { status: "idle" } | { status: "error"; message: string };

export const initialBulkSuggestionActionState: BulkSuggestionActionState = { status: "idle" };

/** Why a decision about many suggestions changed nothing. */
export type BulkSuggestionActionProblem =
  | SuggestionSelectionRefusal
  | { reason: "category-changed"; count: number }
  | "database-not-configured"
  | "write-failed";

/** The message of each refusal, above the confirmation form. */
export function bulkSuggestionErrorState(
  problem: BulkSuggestionActionProblem,
): BulkSuggestionActionState {
  return { status: "error", message: bulkSuggestionProblemMessage(problem) };
}

function bulkSuggestionProblemMessage(problem: BulkSuggestionActionProblem): string {
  if (typeof problem === "object") {
    return bulkSuggestionErrors.categoryChanged(problem.count);
  }
  switch (problem) {
    case "count-changed":
      return bulkSuggestionErrors.countChanged;
    case "nothing-selected":
      return bulkSuggestionErrors.nothingSelected;
    case "too-many":
      return bulkSuggestionErrors.tooMany;
    case "database-not-configured":
      return DATABASE_NOT_CONFIGURED_MESSAGE;
    case "write-failed":
      return WRITE_FAILED_MESSAGE;
  }
}

/** The state of the button "Zastosuj reguły": idle, what the run did, or why it failed. */
export type ApplyRulesActionState =
  | { status: "idle" }
  | { status: "applied"; message: string }
  | { status: "error"; message: string };

export const initialApplyRulesActionState: ApplyRulesActionState = { status: "idle" };

export function applyRulesSummaryState(summary: ApplySuggestionsSummary): ApplyRulesActionState {
  return { status: "applied", message: applyRulesTexts.summary(summary) };
}

export function applyRulesErrorState(
  problem: "database-not-configured" | "write-failed",
): ApplyRulesActionState {
  return {
    status: "error",
    message: problem === "database-not-configured" ? DATABASE_NOT_CONFIGURED_MESSAGE : applyRulesTexts.failed,
  };
}
