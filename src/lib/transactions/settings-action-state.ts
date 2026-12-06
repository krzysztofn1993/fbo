// The state the settings action of `actions.ts` gives the settings form of a
// transaction (its account, person, reporting scope and comment, and the date,
// direction, amount and description of one added by hand), and the Polish
// message for each outcome; the messages of those fields serve the form that
// adds a transaction by hand too. Apart from the actions because a "use server" file
// may export async functions only, while the form needs the initial state too;
// and so the messages can be tested without a request.
//
// Loaded by the unit tests and by the browser, so it imports only relative
// `.ts` paths, and from the write module only a type.

import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  NOT_FOUND_MESSAGE,
  STALE_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "./approval-action-state.ts";
import { AMOUNT_INPUT_MAX_LENGTH } from "../money/parse.ts";
import { COMMENT_MAX_LENGTH } from "./comment.ts";
import { DESCRIPTION_MAX_LENGTH, type ManualFieldProblem } from "./manual-fields.ts";
import type { TransactionSettingsResult } from "./settings-write.ts";
import { AMOUNT_INVALID_MESSAGE, tooPreciseMessage } from "./split-action-state.ts";

/** A field of a transaction added by hand, in the settings and in the form that adds one. */
export type ManualField = "bookingDate" | "direction" | "amount" | "description";

/** The form field an error belongs to, for `aria-invalid` and its description. */
export type SettingsField =
  | "accountId"
  | "personOverrideId"
  | "scopeOverride"
  | "comment"
  | ManualField;

/**
 * The text fields of a transaction added by hand as typed, sent back with an
 * error, as React resets the fields of a form after its action.
 */
export type ManualTypedValues = { bookingDate: string; amount: string; description: string };

export type SettingsActionState =
  | { status: "idle" }
  | { status: "saved"; message: string }
  | {
      status: "error";
      message: string;
      field?: SettingsField;
      /**
       * The comment as typed: React resets the fields of a form after its
       * action, so the form shows it again from here.
       */
      comment?: string;
      /** The fields of a transaction added by hand as typed, for the same reason. */
      values?: ManualTypedValues;
    };

export const initialSettingsActionState: SettingsActionState = { status: "idle" };

/**
 * Why the action did not write: a refusal of the write, no valid account,
 * person or scope chosen in the form, no database configured, or the write
 * failing.
 */
export type SettingsActionProblem =
  | Extract<TransactionSettingsResult, { ok: false }>["reason"]
  | "account-missing"
  | "person-missing"
  | "scope-missing"
  | "direction-missing"
  | "database-not-configured"
  | "write-failed";

export const SETTINGS_SAVED_MESSAGE = "Zapisano ustawienia transakcji.";
export const SETTINGS_UNCHANGED_MESSAGE = "Bez zmian: ustawienia transakcji są takie same.";
export const ACCOUNT_FROM_LIST_MESSAGE = "Wybierz konto z listy.";
export const ACCOUNT_CURRENCY_MESSAGE =
  "Transakcję można przenieść tylko na konto w tej samej walucie.";
export const PERSON_FROM_LIST_MESSAGE = "Wybierz osobę z listy.";
export const SCOPE_FROM_LIST_MESSAGE = "Wybierz zakres z listy.";
export const COMMENT_TOO_LONG_MESSAGE = `Komentarz może mieć najwyżej ${COMMENT_MAX_LENGTH} znaków.`;
export const DATE_INVALID_MESSAGE = "Podaj datę księgowania z lat 1900–2999.";
export const DIRECTION_MISSING_MESSAGE = "Wybierz: wydatek albo wpływ.";
export const AMOUNT_ZERO_MESSAGE = "Kwota nie może być równa 0.";
export const DESCRIPTION_TOO_LONG_MESSAGE = `Opis może mieć najwyżej ${DESCRIPTION_MAX_LENGTH} znaków.`;
export const NOT_MANUAL_MESSAGE =
  "Datę, kwotę i opis można poprawić tylko w transakcji dodanej ręcznie.";
export const SPLIT_AMOUNT_CHANGED_MESSAGE =
  "Transakcja jest podzielona na części. Najpierw połącz je w podziale w jedną, potem zmień kwotę.";

/**
 * The message of a problem of a field of a transaction added by hand, and the
 * field. `currency` is the currency of the account, which says how many
 * decimal places an amount may have; without it the message gives no number.
 */
export function manualFieldMessage(
  problem: ManualFieldProblem | "direction-missing",
  currency?: string,
): { message: string; field: ManualField } {
  switch (problem) {
    case "date-invalid":
      return { message: DATE_INVALID_MESSAGE, field: "bookingDate" };
    case "direction-missing":
      return { message: DIRECTION_MISSING_MESSAGE, field: "direction" };
    case "amount-missing":
    case "amount-invalid":
      return { message: AMOUNT_INVALID_MESSAGE, field: "amount" };
    case "amount-too-precise":
      return {
        message:
          currency === undefined
            ? "Kwota ma za dużo miejsc po przecinku."
            : tooPreciseMessage(currency),
        field: "amount",
      };
    case "amount-zero":
      return { message: AMOUNT_ZERO_MESSAGE, field: "amount" };
    case "description-too-long":
      return { message: DESCRIPTION_TOO_LONG_MESSAGE, field: "description" };
  }
}

/** The state after a save: a change, or none, which is not an error. */
export function settingsSavedState(unchanged: boolean): SettingsActionState {
  return {
    status: "saved",
    message: unchanged ? SETTINGS_UNCHANGED_MESSAGE : SETTINGS_SAVED_MESSAGE,
  };
}

/**
 * The longest comment sent back: one character past the limit is enough to
 * show a comment that is too long, and a request with a far longer one does
 * not get it all back.
 */
const ECHOED_COMMENT_MAX_LENGTH = COMMENT_MAX_LENGTH + 1;

function describeProblem(
  problem: SettingsActionProblem,
  currency: string | undefined,
): {
  message: string;
  field?: SettingsField;
} {
  switch (problem) {
    case "stale":
      return { message: STALE_MESSAGE };
    case "not-found":
      return { message: NOT_FOUND_MESSAGE };
    case "account-missing":
    case "account-not-found":
      return { message: ACCOUNT_FROM_LIST_MESSAGE, field: "accountId" };
    case "currency-mismatch":
      return { message: ACCOUNT_CURRENCY_MESSAGE, field: "accountId" };
    case "person-missing":
    case "person-not-found":
      return { message: PERSON_FROM_LIST_MESSAGE, field: "personOverrideId" };
    case "scope-missing":
      return { message: SCOPE_FROM_LIST_MESSAGE, field: "scopeOverride" };
    case "comment-too-long":
      return { message: COMMENT_TOO_LONG_MESSAGE, field: "comment" };
    case "date-invalid":
    case "direction-missing":
    case "amount-missing":
    case "amount-invalid":
    case "amount-too-precise":
    case "amount-zero":
    case "description-too-long":
      return manualFieldMessage(problem, currency);
    case "not-manual":
      return { message: NOT_MANUAL_MESSAGE };
    case "split-amount-changed":
      return { message: SPLIT_AMOUNT_CHANGED_MESSAGE, field: "amount" };
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}

/** The longest text sent back in a field: one past the limit, as the comment. */
function echoed(text: string, limit: number): string {
  return [...text].slice(0, limit + 1).join("");
}

/** The fields of a transaction added by hand as typed, cut as the comment is. */
export function echoedManualValues(values: ManualTypedValues): ManualTypedValues {
  return {
    // A date and an amount are short; anything longer is not one anyway.
    bookingDate: echoed(values.bookingDate, 10),
    amount: echoed(values.amount, AMOUNT_INPUT_MAX_LENGTH),
    description: echoed(values.description, DESCRIPTION_MAX_LENGTH),
  };
}

/**
 * The error state for this problem, with the comment typed in the form sent
 * back as it was (cut after `ECHOED_COMMENT_MAX_LENGTH` characters), and for a
 * transaction added by hand its other typed fields with the currency of the
 * account, which a message about the amount names.
 */
export function settingsErrorState(
  problem: SettingsActionProblem,
  comment?: string,
  manual?: { values: ManualTypedValues; currency?: string },
): SettingsActionState {
  const { message, field } = describeProblem(problem, manual?.currency);
  return {
    status: "error",
    message,
    ...(field !== undefined ? { field } : {}),
    ...(comment !== undefined ? { comment: [...comment].slice(0, ECHOED_COMMENT_MAX_LENGTH).join("") } : {}),
    ...(manual !== undefined ? { values: echoedManualValues(manual.values) } : {}),
  };
}
