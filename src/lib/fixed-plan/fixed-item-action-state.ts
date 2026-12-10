// The states the actions of fixed items (`actions.ts`) give their forms on the
// pages "Stałe pozycje" and of one item, and the Polish message of each
// outcome and of each refused field. Apart from the actions because a "use
// server" file may export async functions only, while the forms need the
// initial states too; and so the messages can be tested without a request.
//
// The texts live in the translation file; loaded by the unit tests and by the
// browser, this module imports nothing that reads the database.

import { fixedItemFieldMessages, fixedItemMessages, occurrenceMessages } from "@/i18n/pl";
import type { AmountInputProblem } from "@/lib/money/parse";
import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  LABEL_TOO_LONG_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "@/lib/transactions/approval-action-state";
import { tooPreciseMessage } from "@/lib/transactions/split-action-state";

import type { FixedItemField, FixedItemReason } from "./rules";

/** A field of the forms of a fixed item, for `aria-invalid` and its message. */
export type FixedItemFormField = FixedItemField | "direction" | "frequency" | "reportingClass";

export type FixedItemActionState =
  | { status: "idle" }
  | { status: "saved"; message: string }
  | {
      status: "error";
      /** Above the form. */
      message: string;
      /** The message of each refused field; none when the whole write was refused. */
      fields: Partial<Record<FixedItemFormField, string>>;
    };

export const initialFixedItemActionState: FixedItemActionState = { status: "idle" };

/** Why a field was refused: by the rules of a fixed item, or its amount unread. */
export type FixedItemFieldReason = FixedItemReason | AmountInputProblem;

/** A refused field before its message. */
export type FixedItemFieldProblem = { field: FixedItemFormField; reason: FixedItemFieldReason };

/**
 * Why a write did not get as far as the rules, or was refused as a whole: an
 * item gone or changed since its page was read, a schedule or a delete no
 * longer allowed, a form the page could not have sent, no database, or the
 * write failing.
 */
export type FixedItemActionProblem =
  | "not-found"
  | "stale"
  | "schedule-locked"
  | "has-history"
  | "form-invalid"
  | "database-not-configured"
  | "write-failed";

const generalMessages: Record<FixedItemActionProblem, string> = {
  "not-found": fixedItemMessages.notFound,
  stale: fixedItemMessages.stale,
  "schedule-locked": fixedItemMessages.scheduleLocked,
  "has-history": fixedItemMessages.hasHistory,
  "form-invalid": fixedItemMessages.formInvalid,
  "database-not-configured": DATABASE_NOT_CONFIGURED_MESSAGE,
  "write-failed": WRITE_FAILED_MESSAGE,
};

/** The message of a refused field; an amount in `currency`, which says its decimal places. */
export function fixedItemFieldMessage(reason: FixedItemFieldReason, currency: string): string {
  switch (reason) {
    case "label-too-long":
      return LABEL_TOO_LONG_MESSAGE;
    case "amount-too-precise":
      return tooPreciseMessage(currency);
    default:
      return fixedItemFieldMessages[reason];
  }
}

/** The error state of a problem of the whole write, naming no field. */
export function fixedItemErrorState(problem: FixedItemActionProblem): FixedItemActionState {
  return { status: "error", message: generalMessages[problem], fields: {} };
}

/** The error state of refused fields, the first message of each field kept. */
export function fixedItemInvalidState(
  problems: readonly FixedItemFieldProblem[],
  currency: string,
): FixedItemActionState {
  const fields: Partial<Record<FixedItemFormField, string>> = {};
  for (const { field, reason } of problems) {
    fields[field] ??= fixedItemFieldMessage(reason, currency);
  }
  return { status: "error", message: fixedItemMessages.invalid, fields };
}

/** The state of a write that went through: `message` from `fixedItemMessages`. */
export function fixedItemSavedState(message: string): FixedItemActionState {
  return { status: "saved", message };
}

/** The state of a decision about one occurrence. */
export type OccurrenceActionState =
  | { status: "idle" }
  | { status: "saved"; message: string }
  | { status: "error"; message: string };

export const initialOccurrenceActionState: OccurrenceActionState = { status: "idle" };

/** Why a decision about an occurrence was refused. */
export type OccurrenceActionProblem =
  | "not-found"
  | "not-due-date"
  | "matched"
  | "skipped"
  | "already-matched"
  | "transaction-taken"
  | "not-candidate"
  | "not-matched"
  | "form-invalid"
  | "database-not-configured"
  | "write-failed"
  | AmountInputProblem;

/** The error state of a decision about an occurrence; an amount in `currency`. */
export function occurrenceErrorState(
  problem: OccurrenceActionProblem,
  currency: string,
): OccurrenceActionState {
  switch (problem) {
    case "not-found":
      return { status: "error", message: occurrenceMessages.notFound };
    case "not-due-date":
      return { status: "error", message: occurrenceMessages.notDueDate };
    case "matched":
    case "already-matched":
      return { status: "error", message: occurrenceMessages.matched };
    case "skipped":
      return { status: "error", message: occurrenceMessages.skipped };
    case "transaction-taken":
      return { status: "error", message: occurrenceMessages.transactionTaken };
    case "not-candidate":
      return { status: "error", message: occurrenceMessages.notCandidate };
    case "not-matched":
      return { status: "error", message: occurrenceMessages.notMatched };
    case "form-invalid":
      return { status: "error", message: occurrenceMessages.formInvalid };
    case "database-not-configured":
      return { status: "error", message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { status: "error", message: WRITE_FAILED_MESSAGE };
    default:
      return { status: "error", message: fixedItemFieldMessage(problem, currency) };
  }
}

/** The state of a decision that went through; one that changed nothing is no error either. */
export function occurrenceSavedState(changed: boolean): OccurrenceActionState {
  return {
    status: "saved",
    message: changed ? occurrenceMessages.saved : occurrenceMessages.unchanged,
  };
}

/** The state of a match confirmed, undone or a candidate turned down; one that changed nothing is no error. */
export function matchSavedState(
  outcome: "matched" | "unmatched" | "dismissed",
  changed = true,
): OccurrenceActionState {
  if (!changed) {
    return { status: "saved", message: occurrenceMessages.unchanged };
  }
  return {
    status: "saved",
    message:
      outcome === "matched"
        ? occurrenceMessages.matchConfirmed
        : outcome === "unmatched"
          ? occurrenceMessages.matchUndone
          : occurrenceMessages.candidateDismissed,
  };
}
