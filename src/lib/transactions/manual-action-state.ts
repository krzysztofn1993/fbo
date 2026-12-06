// The state the actions of `actions.ts` give the form that adds a transaction
// by hand and the card that deletes one, and the Polish message for each
// outcome. Apart from the actions because a "use server" file may export async
// functions only, while the forms need the initial states too; and so the
// messages can be tested without a request. The fields a transaction added by
// hand shares with its settings take their messages from there.
//
// Loaded by the unit tests and by the browser, so it imports only relative
// `.ts` paths, and from the write module only types.

import {
  CATEGORY_FROM_LIST_MESSAGE,
  DATABASE_NOT_CONFIGURED_MESSAGE,
  LABEL_REQUIRED_MESSAGE,
  LABEL_TOO_LONG_MESSAGE,
  NOT_FOUND_MESSAGE,
  STALE_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "./approval-action-state.ts";
import { LABEL_MAX_LENGTH } from "./classification-approval.ts";
import { COMMENT_MAX_LENGTH } from "./comment.ts";
import type {
  CreateManualTransactionResult,
  DeleteManualTransactionResult,
} from "./manual-write.ts";
import {
  ACCOUNT_FROM_LIST_MESSAGE,
  COMMENT_TOO_LONG_MESSAGE,
  echoedManualValues,
  type ManualField,
  manualFieldMessage,
  type ManualTypedValues,
} from "./settings-action-state.ts";

/** A field of the form that adds a transaction, for `aria-invalid` and its description. */
export type NewTransactionField =
  | "accountId"
  | ManualField
  | "comment"
  | "categoryId"
  | "label"
  | "reportingClass";

/** The text fields as typed, sent back with an error: React resets a form after its action. */
export type NewTransactionTypedValues = ManualTypedValues & { comment: string; label: string };

export type NewTransactionActionState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      field?: NewTransactionField;
      values?: NewTransactionTypedValues;
    };

export const initialNewTransactionActionState: NewTransactionActionState = { status: "idle" };

/**
 * Why the transaction was not added: a refusal of the write, a choice the form
 * could not have sent, no database configured, or the write failing.
 */
export type NewTransactionActionProblem =
  | Extract<CreateManualTransactionResult, { ok: false }>["reason"]
  | "account-missing"
  | "direction-missing"
  | "reporting-class-missing"
  | "database-not-configured"
  | "write-failed";

function describeProblem(
  problem: NewTransactionActionProblem,
  currency: string | undefined,
): { message: string; field?: NewTransactionField } {
  switch (problem) {
    case "account-missing":
    case "account-not-found":
      return { message: ACCOUNT_FROM_LIST_MESSAGE, field: "accountId" };
    case "date-invalid":
    case "direction-missing":
    case "amount-missing":
    case "amount-invalid":
    case "amount-too-precise":
    case "amount-zero":
    case "description-too-long":
      return manualFieldMessage(problem, currency);
    case "comment-too-long":
      return { message: COMMENT_TOO_LONG_MESSAGE, field: "comment" };
    case "category-not-found":
    case "category-not-selectable":
      return { message: CATEGORY_FROM_LIST_MESSAGE, field: "categoryId" };
    case "label-required":
      return { message: LABEL_REQUIRED_MESSAGE, field: "label" };
    case "label-too-long":
      return { message: LABEL_TOO_LONG_MESSAGE, field: "label" };
    case "reporting-class-missing":
      return { message: "Wybierz klasę z listy.", field: "reportingClass" };
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}

/** Text cut one character past `limit`, enough to show a text that is too long. */
function echoed(text: string, limit: number): string {
  return [...text].slice(0, limit + 1).join("");
}

/**
 * The error state for this problem, with the text typed in the form sent back
 * (each cut one character past its limit) and the currency of the account,
 * which a message about the amount names.
 */
export function newTransactionErrorState(
  problem: NewTransactionActionProblem,
  values: NewTransactionTypedValues,
  currency?: string,
): NewTransactionActionState {
  const { message, field } = describeProblem(problem, currency);
  return {
    status: "error",
    message,
    ...(field !== undefined ? { field } : {}),
    values: {
      ...echoedManualValues(values),
      comment: echoed(values.comment, COMMENT_MAX_LENGTH),
      label: echoed(values.label, LABEL_MAX_LENGTH),
    },
  };
}

export type DeleteTransactionActionState =
  | { status: "idle" }
  | { status: "error"; message: string };

export const initialDeleteTransactionActionState: DeleteTransactionActionState = {
  status: "idle",
};

/** Why the transaction was not deleted. */
export type DeleteTransactionActionProblem =
  | Extract<DeleteManualTransactionResult, { ok: false }>["reason"]
  | "database-not-configured"
  | "write-failed";

const deleteMessages: Record<DeleteTransactionActionProblem, string> = {
  "not-found": NOT_FOUND_MESSAGE,
  stale: STALE_MESSAGE,
  "not-manual": "Usunąć można tylko transakcję dodaną ręcznie.",
  "database-not-configured": DATABASE_NOT_CONFIGURED_MESSAGE,
  "write-failed": WRITE_FAILED_MESSAGE,
};

export function deleteTransactionErrorState(
  problem: DeleteTransactionActionProblem,
): DeleteTransactionActionState {
  return { status: "error", message: deleteMessages[problem] };
}
