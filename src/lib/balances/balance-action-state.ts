// The state the opening balance actions of `actions.ts` give the forms of the
// month overview (entering or correcting a balance, accepting the computed
// one, keeping the stored one, deleting one entered by hand), and the Polish
// message for each outcome. Apart from the actions because a "use server" file
// may export async functions only, while a form needs the initial state too;
// and so the messages can be tested without a request.
//
// Loaded by the unit tests and by the browser, so it imports only relative
// `.ts` paths, and from the write module only a type.

import { AMOUNT_INPUT_MAX_LENGTH, type SignedAmountInputProblem } from "../money/parse.ts";
import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "../transactions/approval-action-state.ts";
import { tooPreciseMessage } from "../transactions/split-action-state.ts";
import type { OpeningBalanceWriteRefusal } from "./opening-balance-write.ts";

/** What an opening balance action does. */
export type BalanceAction = "set" | "accept" | "keep" | "delete";

export type BalanceActionState =
  | { status: "idle" }
  | { status: "saved"; message: string }
  | {
      status: "error";
      message: string;
      /** Set when the amount is what was refused, for `aria-invalid` and its description. */
      field?: "amount";
      /**
       * The amount as typed: React resets the fields of a form after its
       * action, so the form shows it again from here.
       */
      amount?: string;
    };

export const initialBalanceActionState: BalanceActionState = { status: "idle" };

/**
 * Why an action did not write: a refusal of the write, an amount that cannot
 * be read, a form whose hidden fields cannot be read, no database configured,
 * or the write failing (the database down, a query error).
 */
export type BalanceActionProblem =
  | OpeningBalanceWriteRefusal
  | SignedAmountInputProblem
  | "form-invalid"
  | "database-not-configured"
  | "write-failed";

export const BALANCE_SAVED_MESSAGES: Record<BalanceAction, string> = {
  set: "Zapisano saldo otwarcia.",
  accept: "Przyjęto wyliczone saldo.",
  keep: "Zostawiono wpisane saldo.",
  delete: "Usunięto wpisane saldo otwarcia.",
};
export const BALANCE_UNCHANGED_MESSAGE = "Bez zmian: saldo jest już takie.";
export const BALANCE_AMOUNT_INVALID_MESSAGE = "Wpisz kwotę salda, np. 1 234,56 albo -250,00.";
export const BALANCE_AMOUNT_OUT_OF_RANGE_MESSAGE = "Kwota salda jest za duża.";
export const BALANCE_STALE_MESSAGE = "Wyliczone saldo zmieniło się — odśwież pulpit.";
export const BALANCE_CURRENCY_CHANGED_MESSAGE =
  "Waluta konta zmieniła się — odśwież pulpit i wpisz saldo jeszcze raz.";
export const BALANCE_ACCOUNT_NOT_FOUND_MESSAGE = "Nie ma już tego konta.";
export const BALANCE_NO_STORED_MESSAGE =
  "To konto nie ma już zapisanego salda w tym miesiącu — odśwież pulpit.";
export const BALANCE_NO_COMPUTED_MESSAGE =
  "To konto nie ma wyliczonego salda w tym miesiącu — odśwież pulpit.";
export const BALANCE_MIGRATED_MESSAGE =
  "Saldo przeniesione ze starej wersji można poprawić, ale nie usunąć.";
export const BALANCE_FORM_INVALID_MESSAGE = "Nie udało się odczytać formularza — odśwież pulpit.";

/**
 * The message of a problem, and the field when the amount is what was
 * refused. `currency` is the currency of the account, which says how many
 * decimal places an amount may have; without it the message gives no number.
 */
function describeProblem(
  problem: BalanceActionProblem,
  currency: string | undefined,
): { message: string; field?: "amount" } {
  switch (problem) {
    case "amount-missing":
    case "amount-invalid":
      return { message: BALANCE_AMOUNT_INVALID_MESSAGE, field: "amount" };
    case "amount-too-precise":
      return {
        message:
          currency === undefined
            ? "Kwota ma za dużo miejsc po przecinku."
            : tooPreciseMessage(currency),
        field: "amount",
      };
    case "amount-out-of-range":
      return { message: BALANCE_AMOUNT_OUT_OF_RANGE_MESSAGE, field: "amount" };
    case "stale":
      return { message: BALANCE_STALE_MESSAGE };
    case "currency_changed":
      return { message: BALANCE_CURRENCY_CHANGED_MESSAGE };
    case "account_not_found":
      return { message: BALANCE_ACCOUNT_NOT_FOUND_MESSAGE };
    case "no_stored_balance":
      return { message: BALANCE_NO_STORED_MESSAGE };
    case "no_computed_balance":
      return { message: BALANCE_NO_COMPUTED_MESSAGE };
    case "migrated_balance":
      return { message: BALANCE_MIGRATED_MESSAGE };
    case "form-invalid":
      return { message: BALANCE_FORM_INVALID_MESSAGE };
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}

/**
 * The error state of an action for this problem. `amount` is the amount typed
 * in the form, sent back as it was (cut one character past the longest amount
 * a field reads), so a refused or failed save keeps it; `currency` is the
 * currency of the account, for the message about decimal places.
 */
export function balanceErrorState(
  problem: BalanceActionProblem,
  options: { amount?: string; currency?: string } = {},
): BalanceActionState {
  const { message, field } = describeProblem(problem, options.currency);
  return {
    status: "error",
    message,
    ...(field !== undefined ? { field } : {}),
    ...(options.amount !== undefined
      ? { amount: [...options.amount].slice(0, AMOUNT_INPUT_MAX_LENGTH + 1).join("") }
      : {}),
  };
}

/** The state after a write: a change, or none, which is not an error. */
export function balanceSavedState(
  action: BalanceAction,
  outcome: "saved" | "unchanged",
): BalanceActionState {
  return {
    status: "saved",
    message: outcome === "unchanged" ? BALANCE_UNCHANGED_MESSAGE : BALANCE_SAVED_MESSAGES[action],
  };
}
