// The state the actions of a proposal of the chat (`proposal-actions.ts`) give
// the decision on the page of a proposal, and the Polish message for each
// refusal of an apply, a reject, a refresh and a delete. An apply or a reject
// that went through refreshes the page, which then shows the proposal
// decided, and says so in its saved state; a refresh leads to the new
// proposal and a delete to the list. Apart from the actions because a "use
// server" file may export async functions only, while the form needs the
// initial state too; and so the messages can be tested without a request.
//
// Loaded by the unit tests and by the browser, so it imports only relative
// `.ts` paths and the Polish texts of `src/i18n/pl.ts`, and from the write
// module only types.

import { proposalTexts } from "@/i18n/pl";

import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "../transactions/approval-action-state.ts";
import type {
  ApplyProposalFailure,
  DecideProposalResult,
  RefreshProposalResult,
} from "./proposal-write.ts";

export type ProposalActionState =
  | { status: "idle" }
  | { status: "saved"; message: string }
  | { status: "error"; message: string };

export const initialProposalActionState: ProposalActionState = { status: "idle" };

/** The decision an action makes about a proposal. */
export type ProposalAction = "apply" | "reject" | "refresh" | "delete";

/** The saved state of an apply or a reject that went through. */
export function proposalSavedState(action: "apply" | "reject"): ProposalActionState {
  return {
    status: "saved",
    message: action === "apply" ? proposalTexts.appliedAnswer : proposalTexts.rejectedAnswer,
  };
}

/**
 * Why an action changed nothing: a refusal of its write, no database
 * configured, or the write failing.
 */
export type ProposalActionProblem =
  | ApplyProposalFailure["reason"]
  | Extract<DecideProposalResult, { ok: false }>["reason"]
  | Extract<RefreshProposalResult, { ok: false }>["reason"]
  | "database-not-configured"
  | "write-failed";

export const PROPOSAL_NOT_FOUND_MESSAGE = "Nie ma już takiej propozycji.";
export const PROPOSAL_ALREADY_DECIDED_MESSAGE =
  "O tej propozycji już zdecydowano. Strona pokazuje teraz jej stan.";
export const PROPOSAL_APPROVED_NOT_CONFIRMED_MESSAGE =
  "Propozycja zmienia też zatwierdzone transakcje. Zaznacz, że się na to zgadzasz, i zatwierdź jeszcze raz.";
export const PROPOSAL_CHANGED_MESSAGE =
  "Kategoria albo etykieta propozycji zmieniła się w międzyczasie (scalenie kategorii lub zmiana nazwy etykiety). Sprawdź propozycję i zdecyduj jeszcze raz.";
export const PROPOSAL_CATEGORY_UNAVAILABLE_MESSAGE =
  "Kategoria nie przyjmuje już tej propozycji: ma podkategorie albo zmieniono jej etykiety. Usuń propozycję albo ją odrzuć.";
export const PROPOSAL_STALE_MESSAGE =
  "Propozycja jest nieaktualna: transakcje zmieniły się od jej utworzenia. Odśwież ją albo usuń. Nic nie zostało zapisane.";
export const PROPOSAL_NOT_STALE_DELETE_MESSAGE =
  "Propozycja jest aktualna, więc nie można jej usunąć. Możesz ją odrzucić.";
export const PROPOSAL_NOT_STALE_REFRESH_MESSAGE =
  "Propozycja jest aktualna, więc nie trzeba jej odświeżać.";
export const PROPOSAL_NOTHING_TO_REFRESH_MESSAGE =
  "Po odświeżeniu nic by nie zostało: transakcje są już w tej kategorii, podzielone albo usunięte. Usuń propozycję albo ją odrzuć.";

/** The error state of `action` for this problem. */
export function proposalErrorState(
  action: ProposalAction,
  problem: ProposalActionProblem,
): ProposalActionState {
  return { status: "error", message: proposalProblemMessage(action, problem) };
}

function proposalProblemMessage(action: ProposalAction, problem: ProposalActionProblem): string {
  switch (problem) {
    case "not-found":
      return PROPOSAL_NOT_FOUND_MESSAGE;
    case "already-decided":
      return PROPOSAL_ALREADY_DECIDED_MESSAGE;
    case "approved-not-confirmed":
      return PROPOSAL_APPROVED_NOT_CONFIRMED_MESSAGE;
    case "changed":
      return PROPOSAL_CHANGED_MESSAGE;
    case "category-unavailable":
      return PROPOSAL_CATEGORY_UNAVAILABLE_MESSAGE;
    case "stale":
      return PROPOSAL_STALE_MESSAGE;
    case "not-stale":
      return action === "refresh"
        ? PROPOSAL_NOT_STALE_REFRESH_MESSAGE
        : PROPOSAL_NOT_STALE_DELETE_MESSAGE;
    case "nothing-to-refresh":
      return PROPOSAL_NOTHING_TO_REFRESH_MESSAGE;
    case "database-not-configured":
      return DATABASE_NOT_CONFIGURED_MESSAGE;
    case "write-failed":
      return WRITE_FAILED_MESSAGE;
  }
}

/** Why an apply changed nothing. */
export type ApplyProposalProblem =
  | ApplyProposalFailure["reason"]
  | "database-not-configured"
  | "write-failed";

// Typed as a record, so a new refusal of the apply is a type error until it is listed.
const applyProblems: Record<ApplyProposalProblem, true> = {
  "not-found": true,
  "already-decided": true,
  "approved-not-confirmed": true,
  stale: true,
  "category-unavailable": true,
  changed: true,
  "database-not-configured": true,
  "write-failed": true,
};

/** Every refusal of an apply, for the kitchen sink and the tests. */
export const APPLY_PROPOSAL_PROBLEMS = Object.keys(applyProblems) as ApplyProposalProblem[];
