// The state the settings action of `actions.ts` gives the settings form of a
// transaction (its account, person, reporting scope and comment), and the Polish
// message for each outcome. Apart from the actions because a "use server" file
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
import { COMMENT_MAX_LENGTH } from "./comment.ts";
import type { TransactionSettingsResult } from "./settings-write.ts";

/** The form field an error belongs to, for `aria-invalid` and its description. */
export type SettingsField = "accountId" | "personOverrideId" | "scopeOverride" | "comment";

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

function describeProblem(problem: SettingsActionProblem): {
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
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}

/**
 * The error state for this problem, with the comment typed in the form sent
 * back as it was (cut after `ECHOED_COMMENT_MAX_LENGTH` characters).
 */
export function settingsErrorState(
  problem: SettingsActionProblem,
  comment?: string,
): SettingsActionState {
  const { message, field } = describeProblem(problem);
  return {
    status: "error",
    message,
    ...(field !== undefined ? { field } : {}),
    ...(comment !== undefined ? { comment: [...comment].slice(0, ECHOED_COMMENT_MAX_LENGTH).join("") } : {}),
  };
}
