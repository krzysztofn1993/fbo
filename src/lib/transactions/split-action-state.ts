// The state the split action of `actions.ts` gives the split editor, and the
// Polish message for each outcome and each problem of a split. Apart from that
// module because a "use server" file may export async functions only, while
// the editor needs the initial state too; and so the messages can be tested
// without a request.
//
// Loaded by the unit tests and by the browser, so it imports only relative
// `.ts` paths and the Polish texts of `src/i18n/pl.ts`, and from the write
// module only a type.

import { splitEditorTexts } from "@/i18n/pl";

import type { Answer } from "../answer-toast.ts";
import { currencyFractionDigits } from "../money/format.ts";
import {
  CATEGORY_FROM_LIST_MESSAGE,
  DATABASE_NOT_CONFIGURED_MESSAGE,
  LABEL_REQUIRED_MESSAGE,
  LABEL_TOO_LONG_MESSAGE,
  NOT_FOUND_MESSAGE,
  STALE_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "./approval-action-state.ts";
import type { SplitPartProblem, SplitProblem } from "./classification-approval.ts";
import type { SplitResult } from "./classification-write.ts";

/** The field of a part an error belongs to, for `aria-invalid` and its description. */
export type SplitField = SplitPartProblem["field"];

/** A refused field of a part, `part` being its index in the editor (from 0). */
export type SplitFieldError = { part: number; field: SplitField; message: string };

export type SplitActionState =
  | { status: "idle" }
  | { status: "saved"; message: string }
  | {
      status: "error";
      /** About the whole split or the request, shown above the parts; none when only fields are wrong. */
      message?: string;
      /** In the order of the parts, and within a part in the order of its fields. */
      problems: SplitFieldError[];
    };

export const initialSplitActionState: SplitActionState = { status: "idle" };

/**
 * The toast of an answer to the save of a split: its message when saved, the
 * refusal of the whole split when there is one, else a word that the fields
 * of the parts say what to correct; nothing before the first answer.
 */
export function splitAnswer(state: SplitActionState): Answer | null {
  switch (state.status) {
    case "idle":
      return null;
    case "saved":
      return { tone: "success", message: state.message };
    case "error":
      return { tone: "error", message: state.message ?? splitEditorTexts.partsRefused };
  }
}

/** The outcomes of a save that went through, `unchanged` among them. */
export type SplitSaveOutcome = Extract<SplitResult, { ok: true }>["outcome"];

export const SPLIT_SAVED_MESSAGE = "Podział został zapisany i zatwierdzony.";
export const SPLIT_UNCHANGED_MESSAGE = "Bez zmian: ten podział jest już zatwierdzony.";
export const SPLIT_PARTS_MERGED_MESSAGE = "Połączono części.";
export const SPLIT_PARTS_REGROUPED_MESSAGE =
  "Zapisano nowy układ części. Klasyfikacja się nie zmieniła.";

const savedMessages: Record<SplitSaveOutcome, string> = {
  saved: SPLIT_SAVED_MESSAGE,
  "parts-merged": SPLIT_PARTS_MERGED_MESSAGE,
  "parts-regrouped": SPLIT_PARTS_REGROUPED_MESSAGE,
  unchanged: SPLIT_UNCHANGED_MESSAGE,
};

/**
 * The state of a save that went through. `unchanged` wrote nothing, which is
 * not an error either.
 */
export function splitSavedState(outcome: SplitSaveOutcome): SplitActionState {
  return { status: "saved", message: savedMessages[outcome] };
}

/**
 * Why the action did not get as far as the rule of a split: a refusal of the
 * write, a form the editor could not have sent (`form-invalid`: the indices
 * of the parts not 0…n−1, no parts, a class outside the enum), no database
 * configured, or the write failing.
 */
export type SplitActionProblem =
  | Exclude<Extract<SplitResult, { ok: false }>["reason"], "invalid-split">
  | "form-invalid"
  | "database-not-configured"
  | "write-failed";

/** The answer to a form the editor could not have sent; reloading gives a sound one. */
export const SPLIT_FORM_INVALID_MESSAGE = "Odśwież stronę i spróbuj ponownie.";

const generalMessages: Record<SplitActionProblem, string> = {
  stale: STALE_MESSAGE,
  "not-found": NOT_FOUND_MESSAGE,
  "form-invalid": SPLIT_FORM_INVALID_MESSAGE,
  "database-not-configured": DATABASE_NOT_CONFIGURED_MESSAGE,
  "write-failed": WRITE_FAILED_MESSAGE,
};

/** The error state of a problem that concerns the whole request, naming no field. */
export function splitErrorState(problem: SplitActionProblem): SplitActionState {
  return { status: "error", message: generalMessages[problem], problems: [] };
}

const polishPlural = new Intl.PluralRules("pl");

/** An amount that is missing or cannot be read. */
export const AMOUNT_INVALID_MESSAGE = "Wpisz kwotę, np. 70,00.";

/**
 * An amount with more decimal places than `currency` has: "Kwota może mieć
 * najwyżej 2 miejsca po przecinku." with the noun in the Polish plural of the
 * number, or for 0 places that it must be whole.
 */
export function tooPreciseMessage(currency: string): string {
  const digits = currencyFractionDigits(currency);
  if (digits === 0) {
    return "Kwota musi być liczbą całkowitą.";
  }
  const plural = polishPlural.select(digits);
  const places = plural === "one" ? "miejsce" : plural === "few" ? "miejsca" : "miejsc";
  return `Kwota może mieć najwyżej ${digits} ${places} po przecinku.`;
}

/**
 * The message of a problem of a part, at its field. Also for the editor, which
 * shows the problem of an amount as soon as the field is left.
 */
export function splitPartMessage(problem: SplitPartProblem, currency: string): string {
  switch (problem.reason) {
    case "category-missing":
    case "category-not-selectable":
      return CATEGORY_FROM_LIST_MESSAGE;
    case "label-required":
      return LABEL_REQUIRED_MESSAGE;
    case "label-too-long":
      return LABEL_TOO_LONG_MESSAGE;
    case "amount-missing":
    case "amount-invalid":
      return AMOUNT_INVALID_MESSAGE;
    case "amount-too-precise":
      return tooPreciseMessage(currency);
    case "amount-zero":
      return "Część nie może mieć kwoty 0.";
  }
}

function setMessage(reason: Exclude<SplitProblem, SplitPartProblem>["reason"]): string {
  switch (reason) {
    case "total-mismatch":
      return "Części muszą sumować się do kwoty transakcji.";
    case "kinds-mixed":
      return "Podział nie może łączyć przychodu z wydatkiem ani zawierać transferu.";
    case "no-parts":
      // The editor always sends a part, so a split without any came from elsewhere.
      return SPLIT_FORM_INVALID_MESSAGE;
  }
}

/**
 * The error state of a split the rule refused (`splitProblems`): each problem
 * of a part at its field, and the problems of the whole split as one message
 * above them. `currency` is the currency of the account, which says how many
 * decimal places an amount may have.
 */
export function splitProblemsState(
  problems: readonly SplitProblem[],
  currency: string,
): SplitActionState {
  const fields: SplitFieldError[] = [];
  const general: string[] = [];
  for (const problem of problems) {
    if (problem.part === undefined) {
      general.push(setMessage(problem.reason));
    } else {
      fields.push({
        part: problem.part,
        field: problem.field,
        message: splitPartMessage(problem, currency),
      });
    }
  }
  return {
    status: "error",
    ...(general.length > 0 ? { message: general.join(" ") } : {}),
    problems: fields,
  };
}
