// The states the category actions of `category-actions.ts` give their forms,
// and the Polish message for each outcome: adding, editing, reordering,
// deleting, moving to another place and merging a category, and renaming a
// label of one. Apart from that module
// because a "use server" file may export async functions only, while a form
// needs the initial state too; and so the messages can be tested without a
// request.
//
// Loaded by the unit tests and by the browser, so it imports relative `.ts`
// paths and the Polish texts of `src/i18n/pl.ts`, and from the write modules
// only types.

import {
  categoryHasRulesText,
  labelsInUseText,
  moveParentHasPlanItemsText,
  parentHasPlanItemsText,
} from "@/i18n/pl";

import { CATEGORY_NAME_MAX_LENGTH } from "./category-fields.ts";
import type { MergeCategoriesResult } from "./category-merge-write.ts";
import type { CategoryMoveProblem, CategoryMoveRefusal } from "./category-move-queries.ts";
import type {
  CreateCategoryProblem,
  DeleteCategoryProblem,
  LabelsInUse,
  ParentHasPlanItems,
  UpdateCategoryProblem,
} from "./category-write.ts";
import type { RenameLabelProblem } from "./label-write.ts";
import { UNLABELED_PART_LABEL } from "./labels.ts";
import { DATABASE_NOT_CONFIGURED_MESSAGE, WRITE_FAILED_MESSAGE } from "./person-action-state.ts";
import { LABEL_TOO_LONG_MESSAGE } from "../transactions/approval-action-state.ts";

/** A field of the category form a refusal can point at. */
export type CategoryFormField = "name" | "kind" | "labeled";

/**
 * The fields as typed and ticked: React resets the fields of a form after its
 * action, so the form shows them again from here. The list of kinds keeps its
 * choice itself.
 */
export type CategoryTypedValues = { name: string; labeled: boolean };

export type CategoryActionState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      /** Set when one field is what was refused, for `aria-invalid` and its description. */
      field?: CategoryFormField;
      values?: CategoryTypedValues;
    };

export const initialCategoryActionState: CategoryActionState = { status: "idle" };

/**
 * Why an action did not write: a refusal of a write, a kind that is not on the
 * list (only a request not sent by the form has one), no database configured,
 * or the write failing (the database down, a query error).
 */
export type CategoryActionProblem =
  | CreateCategoryProblem
  | UpdateCategoryProblem
  | DeleteCategoryProblem
  | "kind-invalid"
  | "database-not-configured"
  | "write-failed";

export const CATEGORY_NAME_REQUIRED_MESSAGE = "Podaj nazwę kategorii.";
export const CATEGORY_NAME_TOO_LONG_MESSAGE = `Nazwa może mieć najwyżej ${CATEGORY_NAME_MAX_LENGTH} znaków.`;
export const CATEGORY_NAME_TAKEN_MESSAGE =
  "Na tym poziomie jest już kategoria o tej nazwie (wielkość liter nie ma znaczenia).";
export const CATEGORY_KIND_INVALID_MESSAGE = "Wybierz rodzaj z listy.";
export const CATEGORY_NOT_FOUND_MESSAGE = "Nie ma już tej kategorii.";
export const CATEGORY_PARENT_NOT_FOUND_MESSAGE = "Nie ma już kategorii głównej tej podkategorii.";
export const CATEGORY_PARENT_NOT_ROOT_MESSAGE =
  "Podkategorię można dodać tylko pod kategorią główną.";
export const CATEGORY_PARENT_LABELED_MESSAGE =
  "Kategoria z etykietami nie ma podkategorii: jej transakcje rozróżniają etykiety.";
export const CATEGORY_PARENT_HAS_PARTS_MESSAGE =
  "Ta kategoria ma transakcje; najpierw przenieś je albo scal kategorię.";
export const CATEGORY_LABELED_NEEDS_ROOT_MESSAGE = "Etykiety może mieć tylko kategoria główna.";
export const CATEGORY_LABELED_HAS_CHILDREN_MESSAGE =
  "Kategoria ma podkategorie, więc nie może mieć etykiet.";
export const CATEGORY_LABELS_IN_USE_MESSAGE = `Części tej kategorii mają etykiety inne niż „${UNLABELED_PART_LABEL}”, więc etykiet nie można wyłączyć.`;
export const CATEGORY_BUILTIN_LOCKED_MESSAGE =
  "To kategoria wbudowana: można zmienić jej nazwę, ale nie rodzaj ani etykiety.";
export const CATEGORY_STALE_MESSAGE =
  "Transakcje tej kategorii zmieniły się w międzyczasie. Sprawdź skutki i zapisz jeszcze raz.";
export const CATEGORY_BUILTIN_MESSAGE = "Kategorii wbudowanej nie można usunąć.";
export const CATEGORY_HAS_CHILDREN_MESSAGE =
  "Kategoria ma podkategorie, więc nie można jej usunąć. Najpierw usuń je.";
export const CATEGORY_IN_USE_MESSAGE =
  "Kategoria ma transakcje, czekającą propozycję czatu albo pochodzi ze starej wersji, więc nie można jej usunąć.";

/**
 * A refusal with its numbers, as a write gives it: the message says how many
 * rows stop it. A plain problem has no numbers to give.
 */
export type CategoryCountedRefusal =
  | { reason: "kind-mixes-splits"; transactions: number }
  | { reason: "has-rules"; rules: number }
  | LabelsInUse
  | ParentHasPlanItems;

/** "1 zatwierdzonej transakcji", "N zatwierdzonych transakcji": the genitive. */
function approvedTransactionsGenitive(transactions: number): string {
  return transactions === 1
    ? "1 zatwierdzonej transakcji"
    : `${transactions} zatwierdzonych transakcji`;
}

/**
 * A new kind refused because `transactions` approved transactions would then
 * have a split that mixes kinds, which the split rule never lets through.
 */
export function categoryKindMixesSplitsMessage(transactions: number): string {
  return `Rodzaju nie można zmienić: podział ${approvedTransactionsGenitive(transactions)} mieszałby wtedy przychody z wydatkami albo z przelewami. Najpierw popraw ${transactions === 1 ? "jej" : "ich"} podział.`;
}

/** A merge refused for the same reason: the parts of the source take the kind of the target. */
export function categoryMergeKindMixesSplitsMessage(transactions: number): string {
  return `Tych kategorii nie można scalić: części przyjęłyby rodzaj kategorii docelowej, a podział ${approvedTransactionsGenitive(transactions)} mieszałby wtedy przychody z wydatkami albo z przelewami. Najpierw popraw ${transactions === 1 ? "jej" : "ich"} podział.`;
}

/**
 * The longest text sent back: one character past the limit is enough to show
 * a name that is too long, and a request with a far longer one does not get it
 * all back.
 */
const ECHOED_TEXT_MAX_LENGTH = CATEGORY_NAME_MAX_LENGTH + 1;

function describeProblem(
  problem: CategoryActionProblem | CategoryCountedRefusal,
  transactions: number,
): {
  message: string;
  field?: CategoryFormField;
} {
  if (typeof problem !== "string") {
    switch (problem.reason) {
      case "kind-mixes-splits":
        return { message: categoryKindMixesSplitsMessage(problem.transactions), field: "kind" };
      case "labels-in-use":
        return {
          message: labelsInUseText(problem.parts, problem.references),
          field: "labeled",
        };
      case "parent-has-plan-items":
        return { message: parentHasPlanItemsText(problem) };
      case "has-rules":
        return { message: categoryHasRulesText(problem.rules) };
    }
  }
  switch (problem) {
    case "name-required":
      return { message: CATEGORY_NAME_REQUIRED_MESSAGE, field: "name" };
    case "name-too-long":
      return { message: CATEGORY_NAME_TOO_LONG_MESSAGE, field: "name" };
    case "name-taken":
      return { message: CATEGORY_NAME_TAKEN_MESSAGE, field: "name" };
    case "kind-invalid":
      return { message: CATEGORY_KIND_INVALID_MESSAGE, field: "kind" };
    case "not-found":
      return { message: CATEGORY_NOT_FOUND_MESSAGE };
    case "parent-not-found":
      return { message: CATEGORY_PARENT_NOT_FOUND_MESSAGE };
    case "parent-not-root":
      return { message: CATEGORY_PARENT_NOT_ROOT_MESSAGE };
    case "parent-labeled":
      return { message: CATEGORY_PARENT_LABELED_MESSAGE };
    case "parent-has-parts":
      return { message: CATEGORY_PARENT_HAS_PARTS_MESSAGE };
    case "parent-has-plan-items":
      // Only a request not answered by a write lacks the numbers.
      return { message: parentHasPlanItemsText({ budgetItems: 0, fixedItems: 0 }) };
    case "labeled-needs-root":
      return { message: CATEGORY_LABELED_NEEDS_ROOT_MESSAGE, field: "labeled" };
    case "labeled-has-children":
      return { message: CATEGORY_LABELED_HAS_CHILDREN_MESSAGE, field: "labeled" };
    case "labels-in-use":
      return { message: CATEGORY_LABELS_IN_USE_MESSAGE, field: "labeled" };
    case "builtin-locked":
      return { message: CATEGORY_BUILTIN_LOCKED_MESSAGE };
    case "stale":
      return { message: CATEGORY_STALE_MESSAGE };
    case "kind-mixes-splits":
      return { message: categoryKindMixesSplitsMessage(transactions), field: "kind" };
    case "builtin":
      return { message: CATEGORY_BUILTIN_MESSAGE };
    case "has-children":
      return { message: CATEGORY_HAS_CHILDREN_MESSAGE };
    case "has-rules":
      // Only a request not answered by a write lacks the number.
      return { message: categoryHasRulesText(1) };
    case "in-use":
      return { message: CATEGORY_IN_USE_MESSAGE };
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}

/**
 * The error state of an action for this problem, or for a refusal with its
 * numbers as the write gave it. `values` are the fields of the form as they
 * were sent (the name cut after `ECHOED_TEXT_MAX_LENGTH`); `transactions` is
 * the number a plain `kind-mixes-splits` refusal gives.
 */
export function categoryErrorState(
  problem: CategoryActionProblem | CategoryCountedRefusal,
  values?: CategoryTypedValues,
  transactions = 0,
): CategoryActionState {
  const { message, field } = describeProblem(problem, transactions);
  return {
    status: "error",
    message,
    ...(field !== undefined ? { field } : {}),
    ...(values !== undefined
      ? { values: { name: values.name.slice(0, ECHOED_TEXT_MAX_LENGTH), labeled: values.labeled } }
      : {}),
  };
}

/**
 * The state of the order buttons of a category: idle, moved (the button that
 * moved it takes the focus back after the tree is shown again), or a message.
 */
export type MoveCategoryActionState =
  | { status: "idle" }
  | {
      status: "moved";
      direction: "up" | "down";
      /** Tells two moves in a row apart, so each one returns the focus. */
      at: number;
    }
  | { status: "error"; message: string };

export const initialMoveCategoryActionState: MoveCategoryActionState = { status: "idle" };

export const CATEGORY_DIRECTION_INVALID_MESSAGE = "Wybierz „W górę” albo „W dół”.";

/** The message of an order button that did not move its category. */
export function moveErrorState(
  problem: "not-found" | "direction-invalid" | "database-not-configured" | "write-failed",
): MoveCategoryActionState {
  const message =
    problem === "direction-invalid"
      ? CATEGORY_DIRECTION_INVALID_MESSAGE
      : describeProblem(problem, 0).message;
  return { status: "error", message };
}

/** The state of the rename of a label: idle or a message (a rename goes back to the list). */
export type RenameLabelActionState = { status: "idle" } | { status: "error"; message: string };

export const initialRenameLabelActionState: RenameLabelActionState = { status: "idle" };

export const LABEL_STALE_MESSAGE = "Lista się zmieniła — odśwież.";
export const LABEL_NOT_FOUND_MESSAGE = "Nie ma już tej etykiety w tej kategorii.";
export const LABEL_CATEGORY_NOT_LABELED_MESSAGE = "Ta kategoria nie ma już etykiet.";
export const LABEL_UNCHANGED_MESSAGE = "To ta sama nazwa. Wpisz inną.";
export const LABEL_REQUIRED_MESSAGE = "Podaj nową nazwę etykiety.";

/** Why a rename of a label did not write, as the form shows it. */
export type RenameLabelActionProblem =
  | RenameLabelProblem
  | "database-not-configured"
  | "write-failed";

/** The message of a rename that did not write. */
export function renameLabelErrorState(problem: RenameLabelActionProblem): RenameLabelActionState {
  const message = (() => {
    switch (problem) {
      case "not-found":
        return CATEGORY_NOT_FOUND_MESSAGE;
      case "category-not-labeled":
        return LABEL_CATEGORY_NOT_LABELED_MESSAGE;
      case "label-not-found":
        return LABEL_NOT_FOUND_MESSAGE;
      case "label-required":
        return LABEL_REQUIRED_MESSAGE;
      case "label-too-long":
        return LABEL_TOO_LONG_MESSAGE;
      case "unchanged":
        return LABEL_UNCHANGED_MESSAGE;
      case "stale":
        return LABEL_STALE_MESSAGE;
      case "database-not-configured":
        return DATABASE_NOT_CONFIGURED_MESSAGE;
      case "write-failed":
        return WRITE_FAILED_MESSAGE;
    }
  })();
  return { status: "error", message };
}

/**
 * The state of the move of a category to another place and of the merge of
 * one into another: idle or a message (both go back to the tree when done).
 */
export type CategoryPlaceActionState = { status: "idle" } | { status: "error"; message: string };

export const initialCategoryPlaceActionState: CategoryPlaceActionState = {
  status: "idle",
};

/**
 * Why a move did not write: a refusal of the write, no place in the form (only
 * a request not sent by the form has none), no database configured, or the
 * write failing.
 */
export type CategoryMoveActionProblem =
  | Exclude<CategoryMoveProblem, "parent-has-plan-items">
  | "place-missing"
  | "database-not-configured"
  | "write-failed";

export const CATEGORY_MOVE_PARENT_NOT_FOUND_MESSAGE =
  "Nie ma już wybranej kategorii głównej. Wybierz inne miejsce.";
export const CATEGORY_MOVE_BUILTIN_MESSAGE =
  "Kategoria wbudowana zostaje kategorią główną, więc nie można jej przenieść.";
export const CATEGORY_MOVE_SAME_PARENT_MESSAGE = "Kategoria już tu jest. Wybierz inne miejsce.";
export const CATEGORY_MOVE_HAS_CHILDREN_MESSAGE =
  "Kategoria główna z podkategoriami nie może stać się podkategorią. Najpierw przenieś jej podkategorie albo je usuń.";
export const CATEGORY_MOVE_LABELED_MESSAGE =
  "Kategoria z etykietami zostaje kategorią główną: etykiety ma tylko kategoria główna.";
export const CATEGORY_MOVE_PARENT_NOT_ROOT_MESSAGE =
  "Kategorię można przenieść tylko pod kategorię główną albo na poziom główny.";
export const CATEGORY_MOVE_PARENT_LABELED_MESSAGE =
  "Wybrana kategoria główna ma etykiety, więc nie może mieć podkategorii. Wybierz inne miejsce.";
export const CATEGORY_MOVE_PARENT_HAS_PARTS_MESSAGE =
  "Wybrana kategoria główna ma własne transakcje, więc nie może mieć podkategorii. Wybierz inne miejsce albo najpierw przenieś jej transakcje.";
export const CATEGORY_MOVE_NAME_TAKEN_MESSAGE =
  "W wybranym miejscu jest już kategoria o tej nazwie (wielkość liter nie ma znaczenia). Najpierw zmień nazwę jednej z nich.";
export const CATEGORY_MOVE_PLACE_MISSING_MESSAGE = "Wybierz, dokąd przenieść kategorię.";

/**
 * The message of a move for this problem, or for a refusal of the write or of
 * its preview (`CategoryMoveRefusal`, with the numbers of a root that holds
 * items of the plan); also the refusal its preview shows.
 */
export function categoryMoveMessage(problem: CategoryMoveActionProblem | CategoryMoveRefusal): string {
  if (typeof problem !== "string") {
    return problem.reason === "parent-has-plan-items"
      ? moveParentHasPlanItemsText(problem)
      : categoryMoveMessage(problem.reason);
  }
  switch (problem) {
    case "not-found":
      return CATEGORY_NOT_FOUND_MESSAGE;
    case "parent-not-found":
      return CATEGORY_MOVE_PARENT_NOT_FOUND_MESSAGE;
    case "builtin":
      return CATEGORY_MOVE_BUILTIN_MESSAGE;
    case "same-parent":
      return CATEGORY_MOVE_SAME_PARENT_MESSAGE;
    case "has-children":
      return CATEGORY_MOVE_HAS_CHILDREN_MESSAGE;
    case "labeled-needs-root":
      return CATEGORY_MOVE_LABELED_MESSAGE;
    case "parent-not-root":
      return CATEGORY_MOVE_PARENT_NOT_ROOT_MESSAGE;
    case "parent-labeled":
      return CATEGORY_MOVE_PARENT_LABELED_MESSAGE;
    case "parent-has-parts":
      return CATEGORY_MOVE_PARENT_HAS_PARTS_MESSAGE;
    case "name-taken":
      return CATEGORY_MOVE_NAME_TAKEN_MESSAGE;
    case "place-missing":
      return CATEGORY_MOVE_PLACE_MISSING_MESSAGE;
    case "database-not-configured":
      return DATABASE_NOT_CONFIGURED_MESSAGE;
    case "write-failed":
      return WRITE_FAILED_MESSAGE;
  }
}

/** The error state of a move for this problem or refusal. */
export function categoryMoveErrorState(
  problem: CategoryMoveActionProblem | CategoryMoveRefusal,
): CategoryPlaceActionState {
  return { status: "error", message: categoryMoveMessage(problem) };
}

/**
 * Why a merge did not write: a refusal of the write, no valid category or
 * numbers in the form, no database configured, or the write failing.
 */
export type CategoryMergeActionProblem =
  | Extract<MergeCategoriesResult, { ok: false }>["reason"]
  | "target-missing"
  | "database-not-configured"
  | "write-failed";

export const CATEGORY_MERGE_SAME_MESSAGE = "Wybierz inną kategorię niż ta, którą scalasz.";
export const CATEGORY_MERGE_NOT_FOUND_MESSAGE =
  "Nie ma już jednej z tych kategorii. Wróć do listy kategorii.";
export const CATEGORY_MERGE_BUILTIN_MESSAGE =
  "Kategorii wbudowanej nie można scalić z inną; może być tylko kategorią docelową.";
export const CATEGORY_MERGE_HAS_CHILDREN_MESSAGE =
  "Scalić można tylko kategorie bez podkategorii: kategorię docelową wybierz spośród podkategorii albo kategorii głównych bez podkategorii.";
export const CATEGORY_MERGE_LABELED_MESSAGE =
  "Kategorię z etykietami można scalić tylko z inną kategorią z etykietami: inaczej etykiety by zginęły.";
export const CATEGORY_MERGE_COUNT_CHANGED_MESSAGE =
  "Transakcje kategorii zmieniły się od otwarcia tej strony. Sprawdź nowy podgląd i potwierdź jeszcze raz.";
export const CATEGORY_MERGE_TARGET_MISSING_MESSAGE = "Wybierz kategorię docelową z listy.";

/**
 * The message of a merge for this problem; also the refusal its preview shows.
 * `transactions` is the number a `kind-mixes-splits` refusal gives.
 */
export function categoryMergeMessage(problem: CategoryMergeActionProblem, transactions = 0): string {
  switch (problem) {
    case "kind-mixes-splits":
      return categoryMergeKindMixesSplitsMessage(transactions);
    case "same-category":
      return CATEGORY_MERGE_SAME_MESSAGE;
    case "not-found":
      return CATEGORY_MERGE_NOT_FOUND_MESSAGE;
    case "builtin-source":
      return CATEGORY_MERGE_BUILTIN_MESSAGE;
    case "has-children":
      return CATEGORY_MERGE_HAS_CHILDREN_MESSAGE;
    case "labeled-into-standard":
      return CATEGORY_MERGE_LABELED_MESSAGE;
    case "count-changed":
      return CATEGORY_MERGE_COUNT_CHANGED_MESSAGE;
    case "target-missing":
      return CATEGORY_MERGE_TARGET_MISSING_MESSAGE;
    case "database-not-configured":
      return DATABASE_NOT_CONFIGURED_MESSAGE;
    case "write-failed":
      return WRITE_FAILED_MESSAGE;
  }
}

/** The error state of a merge for this problem. */
export function categoryMergeErrorState(
  problem: CategoryMergeActionProblem,
  transactions = 0,
): CategoryPlaceActionState {
  return { status: "error", message: categoryMergeMessage(problem, transactions) };
}
