// The states the actions of the connections to banks give their forms, and
// the Polish message for each outcome: the start of a connection, the save of
// the assignment of the accounts of a bank, and the return from a bank, which
// the page of banks reads from its address (`?error=`). Apart from the
// actions because a "use server" file may export async functions only, while
// a form needs the initial state too; and so the messages can be tested
// without a request.
//
// Loaded by the unit tests and by the browser, so it imports only packages
// and relative `.ts` paths, and from the other modules only types.

import { z } from "zod";

import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "../catalog/person-action-state.ts";
import type { BankConnectionAccountId } from "../ids.ts";
import type { AssignBankAccountsRefusal } from "./account-mapping-write.ts";
import type { StartAuthorizationResult } from "./authorization.ts";

// The start of a connection. A start that went through leaves the page for
// the bank, so there is no saved state.

export type ConnectActionState = { status: "idle" } | { status: "error"; message: string };

export const initialConnectActionState: ConnectActionState = { status: "idle" };

/** Why the start of a connection did not send the user to the bank. */
export type ConnectActionProblem =
  | Extract<StartAuthorizationResult, { ok: false }>["reason"]
  | "bank-missing"
  | "provider-error"
  | "provider-not-configured"
  | "database-not-configured"
  | "write-failed";

export const BANK_ALREADY_CONNECTED_MESSAGE = "Ten bank jest już połączony.";
export const PROVIDER_NOT_CONFIGURED_MESSAGE =
  "Połączenie z pośrednikiem banków nie jest skonfigurowane.";
export const PROVIDER_ERROR_MESSAGE =
  "Pośrednik banków nie odpowiedział jak trzeba. Spróbuj ponownie za chwilę.";

export function connectErrorState(problem: ConnectActionProblem): ConnectActionState {
  const messages: Record<ConnectActionProblem, string> = {
    "bank-missing": "Wybierz bank z listy.",
    "bank-unknown": "Pośrednik nie zna już tego banku. Wybierz bank z listy jeszcze raz.",
    "bank-already-connected": BANK_ALREADY_CONNECTED_MESSAGE,
    "provider-error": PROVIDER_ERROR_MESSAGE,
    "provider-not-configured": PROVIDER_NOT_CONFIGURED_MESSAGE,
    "database-not-configured": DATABASE_NOT_CONFIGURED_MESSAGE,
    "write-failed": WRITE_FAILED_MESSAGE,
  };
  return { status: "error", message: messages[problem] };
}

// The return from a bank, which ends on the page of banks with `?error=`
// when it does not end in a connection.

/**
 * Why the return from a bank did not end in a connection, as the address
 * names it: every `AuthorizationFailure`, a refusal at the bank and a missing
 * configuration.
 */
export const AUTHORIZATION_ERRORS = [
  "state-unknown",
  "state-expired",
  "state-used",
  "provider-error",
  "bank-already-connected",
  "bank-denied",
  "provider-not-configured",
  "database-not-configured",
] as const;

export type AuthorizationError = (typeof AUTHORIZATION_ERRORS)[number];

/** The error of the address of the page of banks; null for none or an unknown one. */
export const AuthorizationErrorSchema = z.enum(AUTHORIZATION_ERRORS).nullable().catch(null);

export const BANK_DENIED_MESSAGE = "Bank nie potwierdził połączenia.";

export const authorizationErrorMessages: Record<AuthorizationError, string> = {
  "state-unknown": "Nie rozpoznano powrotu z banku. Połącz bank jeszcze raz.",
  "state-expired": "Powrót z banku trwał dłużej niż 10 minut. Połącz bank jeszcze raz.",
  "state-used":
    "Ten powrót z banku był już użyty. Jeśli banku nie ma na liście, połącz go jeszcze raz.",
  "provider-error": PROVIDER_ERROR_MESSAGE,
  "bank-already-connected": BANK_ALREADY_CONNECTED_MESSAGE,
  "bank-denied": BANK_DENIED_MESSAGE,
  "provider-not-configured": PROVIDER_NOT_CONFIGURED_MESSAGE,
  "database-not-configured": DATABASE_NOT_CONFIGURED_MESSAGE,
};

// The assignment of the accounts of a bank.

/** What the form sent for one account of the bank, sent back after a refusal. */
export type MappingTypedValue = { choice: string; fetchFrom: string };

/** The field of an account of the bank a refusal points at. */
export type MappingField = "choice" | "fetchFrom";

export type MappingActionState =
  | { status: "idle" }
  | { status: "saved"; message: string }
  | {
      status: "error";
      message: string;
      /** The account of the bank the refusal is about, with its field. */
      connectionAccountId?: BankConnectionAccountId;
      field?: MappingField;
      /** What was chosen and typed for each account of the bank, by its ID. */
      values?: Record<string, MappingTypedValue>;
    };

export const initialMappingActionState: MappingActionState = { status: "idle" };

/** Why a save of the assignment did not write. */
export type MappingActionProblem =
  | AssignBankAccountsRefusal
  | "fetch-from-invalid"
  | "database-not-configured"
  | "write-failed";

export const START_DATE_REQUIRED_MESSAGE =
  "Konto ma transakcje przeniesione ze starej wersji, ale żadnej pobranej z tego banku. Podaj „Pobieraj od”, żeby bank nie przyniósł ich drugi raz.";

function describeMappingProblem(problem: MappingActionProblem): {
  message: string;
  field?: MappingField;
} {
  switch (problem) {
    case "currency-mismatch":
      return { message: "Wybierz konto w walucie tego konta banku.", field: "choice" };
    case "account-already-mapped":
      return {
        message:
          "To konto pobiera już operacje z innego konta banku. Wybierz inne konto albo „Nie pobieraj”.",
        field: "choice",
      };
    case "business-account":
      return { message: "Konta firmowego nie pobieramy.", field: "choice" };
    case "already-fetched-elsewhere":
      return {
        message:
          "Z tego konta banku pobrano już operacje na inne konto. Wybierz tamto konto albo „Nie pobieraj”.",
        field: "choice",
      };
    case "start-date-required":
      return { message: START_DATE_REQUIRED_MESSAGE, field: "fetchFrom" };
    case "fetch-from-invalid":
      return { message: "Podaj datę „Pobieraj od” albo zostaw pole puste.", field: "fetchFrom" };
    case "account-not-found":
      return { message: "Nie ma już tego konta. Odśwież stronę i wybierz jeszcze raz." };
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}

/**
 * The error state of a save for this problem, pointing at the account of the
 * bank it is about when there is one, with what was sent (`values`).
 */
export function mappingErrorState(
  problem: MappingActionProblem,
  connectionAccountId?: BankConnectionAccountId,
  values?: Record<string, MappingTypedValue>,
): MappingActionState {
  const { message, field } = describeMappingProblem(problem);
  return {
    status: "error",
    message,
    ...(connectionAccountId !== undefined ? { connectionAccountId } : {}),
    ...(connectionAccountId !== undefined && field !== undefined ? { field } : {}),
    ...(values !== undefined ? { values } : {}),
  };
}

export const MAPPING_SAVED_MESSAGE = "Zapisano przypisanie kont.";
export const MAPPING_UNCHANGED_MESSAGE = "Nic się nie zmieniło.";

export function mappingSavedState(changed: boolean): MappingActionState {
  return { status: "saved", message: changed ? MAPPING_SAVED_MESSAGE : MAPPING_UNCHANGED_MESSAGE };
}
