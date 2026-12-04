// The state the approval actions of `actions.ts` give the form, and the Polish
// message for each outcome. Apart from that module because a "use server"
// file may export async functions only, while the form needs the initial
// state too; and so the messages can be tested without a request.
//
// Loaded by the unit tests and by the browser, so it imports only relative
// `.ts` paths, and from the write module only a type.

import { LABEL_MAX_LENGTH } from "./classification-approval.ts";
import type { ApprovalFailure, WithdrawalFailure } from "./classification-write.ts";

/** The form field an error belongs to, for `aria-invalid` and its description. */
export type ApprovalField = "categoryId" | "label" | "reportingClass";

export type ApprovalActionState =
  | { status: "idle" }
  | { status: "saved"; message: string }
  | {
      status: "error";
      message: string;
      field?: ApprovalField;
      /**
       * The label as typed: React resets the fields of a form after its action,
       * so the form shows it again from here.
       */
      label?: string;
    };

export const initialApprovalActionState: ApprovalActionState = { status: "idle" };

/**
 * The three actions: a category for the whole amount, the parts as they are,
 * or the approval withdrawn with the parts kept.
 */
export type ApprovalActionKind = "approve-category" | "approve-parts" | "withdraw-approval";

/**
 * Why an action did not write: a refusal of the write, no category or no
 * valid reporting class chosen in the form, no database configured, or the
 * write failing (the database down, a query error), which leaves the form with
 * what was chosen and typed.
 */
export type ApprovalActionProblem =
  | ApprovalFailure
  | WithdrawalFailure
  | "category-missing"
  | "reporting-class-missing"
  | "database-not-configured"
  | "write-failed";

export const APPROVAL_SAVED_MESSAGE = "Klasyfikacja została zatwierdzona.";

export function approvalSavedState(): ApprovalActionState {
  return { status: "saved", message: APPROVAL_SAVED_MESSAGE };
}

export const WITHDRAWAL_SAVED_MESSAGE = "Zatwierdzenie zostało cofnięte.";

export function withdrawalSavedState(): ApprovalActionState {
  return { status: "saved", message: WITHDRAWAL_SAVED_MESSAGE };
}

export const APPROVAL_UNCHANGED_MESSAGE = "Bez zmian: ta kategoria jest już zatwierdzona.";

/**
 * The state of approving the category and label an approved transaction
 * already has: nothing was written, which is not an error.
 */
export function approvalUnchangedState(): ApprovalActionState {
  return { status: "saved", message: APPROVAL_UNCHANGED_MESSAGE };
}

/**
 * The longest label sent back: one character past the limit is enough to show
 * a label that is too long, and a request with a far longer one does not get
 * it all back.
 */
const ECHOED_LABEL_MAX_LENGTH = LABEL_MAX_LENGTH + 1;

/**
 * The error state of an action for this problem. `label` is the label typed in
 * the form, sent back as it was (cut after `ECHOED_LABEL_MAX_LENGTH`); only the
 * form of `approve-category` has one. The fields belong to that form too, so
 * the errors of `approve-parts` and `withdraw-approval` name none.
 */
export function approvalErrorState(
  kind: ApprovalActionKind,
  problem: ApprovalActionProblem,
  label?: string,
): ApprovalActionState {
  const { message, field } = describeProblem(kind, problem);
  return {
    status: "error",
    message,
    ...(field !== undefined && kind === "approve-category" ? { field } : {}),
    ...(label !== undefined ? { label: label.slice(0, ECHOED_LABEL_MAX_LENGTH) } : {}),
  };
}

// The messages the split action of `split-action-state.ts` shares.
export const STALE_MESSAGE = "Transakcja zmieniła się w międzyczasie. Odśwież stronę.";
export const NOT_FOUND_MESSAGE = "Nie ma już takiej transakcji.";
/** The text of <DatabaseNotConfigured>. */
export const DATABASE_NOT_CONFIGURED_MESSAGE = "Baza danych nie jest skonfigurowana.";
export const WRITE_FAILED_MESSAGE = "Nie udało się zapisać. Spróbuj ponownie.";
export const CATEGORY_FROM_LIST_MESSAGE = "Wybierz kategorię z listy.";
export const LABEL_REQUIRED_MESSAGE = "Podaj etykietę.";
export const LABEL_TOO_LONG_MESSAGE = `Etykieta może mieć najwyżej ${LABEL_MAX_LENGTH} znaków.`;

/**
 * Why the approval of an approved transaction cannot be withdrawn; also shown
 * by the form in place of the button.
 */
export const NOT_REAPPROVABLE_MESSAGE =
  "Tej transakcji nie da się tu ponownie zatwierdzić bez zmian, więc nie można cofnąć jej zatwierdzenia.";

function describeProblem(
  kind: ApprovalActionKind,
  problem: ApprovalActionProblem,
): { message: string; field?: ApprovalField } {
  switch (problem) {
    case "stale":
      return { message: STALE_MESSAGE };
    case "label-required":
      return { message: LABEL_REQUIRED_MESSAGE, field: "label" };
    case "label-too-long":
      return { message: LABEL_TOO_LONG_MESSAGE, field: "label" };
    case "category-missing":
    case "category-not-found":
    case "category-not-selectable":
      return kind === "approve-category"
        ? { message: CATEGORY_FROM_LIST_MESSAGE, field: "categoryId" }
        : { message: "Kategorii tej transakcji nie można zatwierdzić. Wybierz inną." };
    case "reporting-class-missing":
      return { message: "Wybierz klasę z listy.", field: "reportingClass" };
    case "not-found":
      return { message: NOT_FOUND_MESSAGE };
    case "not-approvable":
    case "split-not-editable":
      return { message: "Tej transakcji nie da się zatwierdzić bez zmiany podziału." };
    case "not-approved":
      return { message: "Ta transakcja nie jest już zatwierdzona. Odśwież stronę." };
    case "not-reapprovable":
      return { message: NOT_REAPPROVABLE_MESSAGE };
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}
