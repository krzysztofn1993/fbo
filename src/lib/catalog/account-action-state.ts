// The state the account actions of `account-actions.ts` give their forms, and
// the Polish message for each outcome. Apart from that module because a
// "use server" file may export async functions only, while a form needs the
// initial state too; and so the messages can be tested without a request.
//
// Loaded by the unit tests and by the browser, so it imports only relative
// `.ts` paths, and from the write module only types.

import { ACCOUNT_NAME_MAX_LENGTH, type AccountNameProblem } from "./account-fields.ts";
import type { DeleteAccountResult, UpdateAccountResult } from "./account-write.ts";
import { DATABASE_NOT_CONFIGURED_MESSAGE, WRITE_FAILED_MESSAGE } from "./person-action-state.ts";

/** A field of the account form a refusal can point at. */
export type AccountFormField = "name" | "type" | "currency" | "reportingScope" | "personId";

/**
 * The text fields as typed: React resets the fields of a form after its
 * action, so the form shows them again from here. The lists keep their choice
 * themselves.
 */
export type AccountTypedValues = { name: string; currency: string };

export type AccountActionState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      /** Set when one field is what was refused, for `aria-invalid` and its description. */
      field?: AccountFormField;
      values?: AccountTypedValues;
    };

export const initialAccountActionState: AccountActionState = { status: "idle" };

/**
 * Why an action did not write: a refusal of the write, a choice that is not on
 * the list (only a request not sent by the form has one), no database
 * configured, or the write failing (the database down, a query error).
 */
export type AccountActionProblem =
  | AccountNameProblem
  | Extract<UpdateAccountResult, { ok: false }>["reason"]
  | Extract<DeleteAccountResult, { ok: false }>["reason"]
  | "type-invalid"
  | "scope-invalid"
  | "person-required"
  | "database-not-configured"
  | "write-failed";

export const ACCOUNT_NAME_REQUIRED_MESSAGE = "Podaj nazwę konta.";
export const ACCOUNT_NAME_TOO_LONG_MESSAGE = `Nazwa może mieć najwyżej ${ACCOUNT_NAME_MAX_LENGTH} znaków.`;
export const CURRENCY_INVALID_MESSAGE = "Podaj kod waluty z trzech liter, np. PLN albo EUR.";
export const CURRENCY_LOCKED_MESSAGE =
  "Konto ma transakcje albo zapisane saldo otwarcia, więc waluty nie można zmienić.";
export const CURRENCY_BANK_MAPPED_MESSAGE =
  "Konto pobiera operacje z banku w tej walucie, więc waluty nie można zmienić. Najpierw ustaw temu kontu banku „Nie pobieraj” na stronie połączenia.";
export const ACCOUNT_TYPE_INVALID_MESSAGE = "Wybierz typ konta z listy.";
export const ACCOUNT_SCOPE_INVALID_MESSAGE = "Wybierz zakres z listy.";
export const ACCOUNT_PERSON_REQUIRED_MESSAGE = "Wybierz osobę konta.";
export const ACCOUNT_PERSON_NOT_FOUND_MESSAGE = "Nie ma już tej osoby. Wybierz inną.";
export const ACCOUNT_NOT_FOUND_MESSAGE = "Nie ma już tego konta.";
export const ACCOUNT_IN_USE_MESSAGE =
  "Konto ma transakcje albo pochodzi ze starej wersji, więc nie można go usunąć.";

/**
 * The longest text sent back: one character past the limit is enough to show
 * a name that is too long, and a request with a far longer one does not get it
 * all back.
 */
const ECHOED_TEXT_MAX_LENGTH = ACCOUNT_NAME_MAX_LENGTH + 1;

function describeProblem(problem: AccountActionProblem): {
  message: string;
  field?: AccountFormField;
} {
  switch (problem) {
    case "name-required":
      return { message: ACCOUNT_NAME_REQUIRED_MESSAGE, field: "name" };
    case "name-too-long":
      return { message: ACCOUNT_NAME_TOO_LONG_MESSAGE, field: "name" };
    case "currency-invalid":
      return { message: CURRENCY_INVALID_MESSAGE, field: "currency" };
    case "currency-locked":
      return { message: CURRENCY_LOCKED_MESSAGE, field: "currency" };
    case "currency-bank-mapped":
      return { message: CURRENCY_BANK_MAPPED_MESSAGE, field: "currency" };
    case "type-invalid":
      return { message: ACCOUNT_TYPE_INVALID_MESSAGE, field: "type" };
    case "scope-invalid":
      return { message: ACCOUNT_SCOPE_INVALID_MESSAGE, field: "reportingScope" };
    case "person-required":
      return { message: ACCOUNT_PERSON_REQUIRED_MESSAGE, field: "personId" };
    case "person-not-found":
      return { message: ACCOUNT_PERSON_NOT_FOUND_MESSAGE, field: "personId" };
    case "not-found":
      return { message: ACCOUNT_NOT_FOUND_MESSAGE };
    case "in-use":
      return { message: ACCOUNT_IN_USE_MESSAGE };
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}

/**
 * The error state of an action for this problem. `values` are the text fields
 * typed in the form, sent back as they were (each cut after
 * `ECHOED_TEXT_MAX_LENGTH`).
 */
export function accountErrorState(
  problem: AccountActionProblem,
  values?: AccountTypedValues,
): AccountActionState {
  const { message, field } = describeProblem(problem);
  return {
    status: "error",
    message,
    ...(field !== undefined ? { field } : {}),
    ...(values !== undefined
      ? {
          values: {
            name: values.name.slice(0, ECHOED_TEXT_MAX_LENGTH),
            currency: values.currency.slice(0, ECHOED_TEXT_MAX_LENGTH),
          },
        }
      : {}),
  };
}
