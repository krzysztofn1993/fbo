// The state the move action of `actions.ts` gives the confirmation form of a
// move of transactions to another account, and the Polish message for each
// refusal. A move that went through leaves the page for the list, which says
// how many were moved, so there is no saved state. Apart from the actions
// because a "use server" file may export async functions only, while the form
// needs the initial state too; and so the messages can be tested without a
// request.
//
// Loaded by the unit tests and by the browser, so it imports only relative
// `.ts` paths, and from the write module only a type.

import type { MoveTransactionsResult } from "./account-move-write.ts";
import { DATABASE_NOT_CONFIGURED_MESSAGE, WRITE_FAILED_MESSAGE } from "./approval-action-state.ts";
import { ACCOUNT_FROM_LIST_MESSAGE } from "./settings-action-state.ts";

export type MoveActionState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      /** Set when the problem is the chosen account, for `aria-invalid` and its description. */
      field?: "targetAccountId";
    };

export const initialMoveActionState: MoveActionState = { status: "idle" };

/**
 * Why the action did not move: a refusal of the write, no valid account chosen
 * in the form, no database configured, or the write failing.
 */
export type MoveActionProblem =
  | Extract<MoveTransactionsResult, { ok: false }>["reason"]
  | "account-missing"
  | "database-not-configured"
  | "write-failed";

export const MOVE_CURRENCY_MESSAGE =
  "Przenieść można tylko na konto w tej samej walucie co transakcje.";
export const MOVE_COUNT_CHANGED_MESSAGE =
  "Liczba transakcji zmieniła się od otwarcia tej strony. Sprawdź nową liczbę i potwierdź jeszcze raz.";
export const MOVE_NOTHING_SELECTED_MESSAGE = "Nie ma transakcji do przeniesienia.";

/** The error state for this problem. */
export function moveErrorState(problem: MoveActionProblem): MoveActionState {
  switch (problem) {
    case "account-missing":
    case "account-not-found":
      return { status: "error", message: ACCOUNT_FROM_LIST_MESSAGE, field: "targetAccountId" };
    case "currency-mismatch":
      return { status: "error", message: MOVE_CURRENCY_MESSAGE, field: "targetAccountId" };
    case "count-changed":
      return { status: "error", message: MOVE_COUNT_CHANGED_MESSAGE };
    case "nothing-selected":
      return { status: "error", message: MOVE_NOTHING_SELECTED_MESSAGE };
    case "database-not-configured":
      return { status: "error", message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { status: "error", message: WRITE_FAILED_MESSAGE };
  }
}
