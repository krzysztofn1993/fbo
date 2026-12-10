// The state the merge action of `account-actions.ts` gives the confirmation of
// a merge of accounts, and the Polish message for each refusal. A merge that
// went through leaves the page for the list of accounts, so there is no saved
// state. Apart from the actions because a "use server" file may export async
// functions only, while the form needs the initial state too; and so the
// messages can be tested without a request.
//
// Loaded by the unit tests and by the browser, so it imports only relative
// `.ts` paths, and from the write module only a type.

import type { MergeAccountsResult } from "./account-merge-write.ts";
import { DATABASE_NOT_CONFIGURED_MESSAGE, WRITE_FAILED_MESSAGE } from "./person-action-state.ts";

export type MergeActionState = { status: "idle" } | { status: "error"; message: string };

export const initialMergeActionState: MergeActionState = { status: "idle" };

/**
 * Why the action did not merge: a refusal of the write, no valid account or
 * numbers in the form (only a request not sent by the form has none), no
 * database configured, or the write failing.
 */
export type MergeActionProblem =
  | Extract<MergeAccountsResult, { ok: false }>["reason"]
  | "target-missing"
  | "database-not-configured"
  | "write-failed";

export const MERGE_SAME_ACCOUNT_MESSAGE = "Wybierz inne konto niż to, które scalasz.";
export const MERGE_CURRENCY_MESSAGE = "Scalić można tylko konta w tej samej walucie.";
export const MERGE_NOT_FOUND_MESSAGE = "Nie ma już jednego z tych kont. Wróć do listy kont.";
export const MERGE_COUNT_CHANGED_MESSAGE =
  "Transakcje albo salda otwarcia kont zmieniły się od otwarcia tej strony. Sprawdź nowy podgląd i potwierdź jeszcze raz.";
export const MERGE_TARGET_MISSING_MESSAGE = "Wybierz konto docelowe z listy.";
export const MERGE_BANK_MAPPED_BOTH_MESSAGE =
  "Oba konta pobierają operacje z banku. Najpierw ustaw jednemu z nich „Nie pobieraj” na stronie połączenia.";
export const MERGE_BANK_ENTRY_CONFLICT_MESSAGE =
  "Oba konta mają te same operacje z banku — scalenie zdublowałoby je. Zostaw konta osobno.";

/** The error state for this problem. */
export function mergeErrorState(problem: MergeActionProblem): MergeActionState {
  const messages: Record<MergeActionProblem, string> = {
    "same-account": MERGE_SAME_ACCOUNT_MESSAGE,
    "currency-mismatch": MERGE_CURRENCY_MESSAGE,
    "not-found": MERGE_NOT_FOUND_MESSAGE,
    "count-changed": MERGE_COUNT_CHANGED_MESSAGE,
    "bank-mapped-both": MERGE_BANK_MAPPED_BOTH_MESSAGE,
    "bank-entry-conflict": MERGE_BANK_ENTRY_CONFLICT_MESSAGE,
    "target-missing": MERGE_TARGET_MISSING_MESSAGE,
    "database-not-configured": DATABASE_NOT_CONFIGURED_MESSAGE,
    "write-failed": WRITE_FAILED_MESSAGE,
  };
  return { status: "error", message: messages[problem] };
}
