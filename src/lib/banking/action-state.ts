// The states the actions of the connections to banks give their forms, and
// the Polish message for each outcome: the start of a connection, the save of
// the assignment of the accounts of a bank, and the return from a bank, which
// the page of banks reads from its address (`?error=`), a download with
// "Pobierz teraz", and a decision about a transaction of a bank that waits
// for one. Apart from the actions because a "use server" file may
// export async functions only, while a form needs the initial state too; and
// so the messages can be tested without a request.
//
// Loaded by the unit tests and by the browser, so it imports only packages,
// relative `.ts` paths and the Polish texts of `src/i18n/pl.ts`, and from the
// other modules only types.

import { z } from "zod";

import {
  BANK_SYNC_CONSENT_EXPIRED,
  BANK_SYNC_NOT_ACTIVE,
  BANK_SYNC_RUNNING,
  bankSyncConflictText,
  bankSyncFailedText,
  bankSyncRateLimitedText,
  bankSyncSummaryText,
} from "@/i18n/pl";

import type { Answer } from "../answer-toast.ts";
import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "../catalog/person-action-state.ts";
import type { SuggestionRunResult } from "../category-suggestions/new-transactions.ts";
import type { BankHeldDecision } from "../history/entries.ts";
import { dayInWarsaw } from "../dates/day.ts";
import type { BankConnectionAccountId } from "../ids.ts";
import type { AssignBankAccountsRefusal } from "./account-mapping-write.ts";
import type { StartAuthorizationResult } from "./authorization.ts";
import type { SkipReason } from "./entries.ts";
import type { MonthChange, ResolveHeldRecordRefusal } from "./held-record-write.ts";
import type { BalanceWarning } from "./sync.ts";

/** The code of a download stopped by one entry of the bank held twice on an account. */
const ENTRY_IDENTITY_CONFLICT_CODE = "entry_identity_conflict";

/** What a download did with the transactions the bank gave, in numbers. */
export type BankSyncResultCounts = {
  inserted: number;
  alreadyPresent: number;
  alreadyDecided: number;
  held: number;
  /** Whose amount could not be read; absent in the made-up results of the kitchen sink. */
  unreadable?: number;
  skipped: Record<SkipReason, number>;
  /**
   * The new suggestions of categories of the run after the download (its
   * `created`); null when that run failed, absent when there was none.
   */
  newSuggestions?: number | null;
  /**
   * How many of the new transactions went to the local model right after the
   * download; absent when none could (the model off, the suggestions failed).
   */
  modelQueued?: number;
  /** Whether more new transactions waited for the model than went to it. */
  modelMore?: boolean;
};

// The start of a connection, and of a new sign-in for an existing one
// ("Połącz ponownie"). A start that went through leaves the page for the
// bank, so there is no saved state.

export type ConnectActionState = { status: "idle" } | { status: "error"; message: string };

export const initialConnectActionState: ConnectActionState = { status: "idle" };

/** The toast of a start that did not send the user to the bank: its refusal. */
export function connectAnswer(state: ConnectActionState): Answer | null {
  return state.status === "error" ? { tone: "error", message: state.message } : null;
}

/** Why the start of a connection did not send the user to the bank. */
export type ConnectActionProblem =
  | Extract<StartAuthorizationResult, { ok: false }>["reason"]
  | "bank-missing"
  | "provider-error"
  | "provider-not-configured"
  | "database-not-configured"
  | "write-failed";

export const BANK_ALREADY_CONNECTED_MESSAGE = "Ten bank jest już połączony.";
export const CONNECTION_NOT_RENEWABLE_MESSAGE =
  "Tego połączenia nie można już odnowić: zostało usunięte albo czeka na usunięcie. Odśwież stronę.";
export const PROVIDER_NOT_CONFIGURED_MESSAGE =
  "Połączenie z pośrednikiem banków nie jest skonfigurowane.";
export const PROVIDER_ERROR_MESSAGE =
  "Pośrednik banków nie odpowiedział jak trzeba. Spróbuj ponownie za chwilę.";

export function connectErrorState(problem: ConnectActionProblem): ConnectActionState {
  const messages: Record<ConnectActionProblem, string> = {
    "bank-missing": "Wybierz bank z listy.",
    "bank-unknown": "Pośrednik nie zna już tego banku. Wybierz bank z listy jeszcze raz.",
    "bank-already-connected": BANK_ALREADY_CONNECTED_MESSAGE,
    "connection-not-renewable": CONNECTION_NOT_RENEWABLE_MESSAGE,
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
  "connection-not-renewable",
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
  "connection-not-renewable": CONNECTION_NOT_RENEWABLE_MESSAGE,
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

/**
 * The toast of an answer of the save of the assignment: its message, a
 * success when saved or unchanged, a refusal otherwise (for one tied to an
 * account of the bank, the exact text its card shows).
 */
export function mappingAnswer(state: MappingActionState): Answer | null {
  switch (state.status) {
    case "idle":
      return null;
    case "saved":
      return { tone: "success", message: state.message };
    case "error":
      return { tone: "error", message: state.message };
  }
}

// "Pobierz teraz". The state carries the outcome and its numbers; the form
// says it in Polish with the texts of the translation file.

/**
 * A balance of an account of the bank the download did not keep, as the form
 * names it: by the name of the account of the bank, without IDs or codes.
 */
export type BankBalanceWarningItem = { accountName: string | null } & (
  | { reason: "other_currency"; accountCurrency: string; currencies: string[] }
  | { reason: "read_failed" }
);

/** How a download started with "Pobierz teraz" ended, as its form shows it. */
export type SyncActionState =
  | { status: "idle" }
  | {
      status: "succeeded";
      counts: BankSyncResultCounts;
      /** The bank requires headers about the user present, and they could not all be sent. */
      psuHeadersMissing: boolean;
      /** The balances not kept; left out when every balance read was kept. */
      balanceWarnings?: BankBalanceWarningItem[];
    }
  | {
      status: "rate_limited";
      /** ISO date-time: the next automatic download. */
      nextAttemptAt: string;
      /** Whether it is on the day after the refusal, in Poland (a refusal after 23:00). */
      nextAttemptTomorrow: boolean;
    }
  | { status: "reconnect_required" }
  | { status: "running" }
  | { status: "not_active" }
  | {
      /** Two transactions of one account of the app hold the same entry of the bank. */
      status: "conflict";
      accountName: string;
    }
  | { status: "failed"; errorCode: string | null }
  | { status: "error"; message: string };

export const initialSyncActionState: SyncActionState = { status: "idle" };

/** The outcome of `syncConnection` as the action reads it. */
export type SyncOutcomeForState = {
  outcome: "succeeded" | "skipped-running" | "rate_limited" | "reconnect_required" | "failed";
  counts: BankSyncResultCounts;
  errorCode?: string;
  balanceWarnings?: readonly BalanceWarning[];
};

/**
 * The state of the form for the outcome of a download. `nextAttemptAt` is the
 * next automatic download, read for `rate_limited`, and `now` the moment of
 * the refusal; `conflictAccountName` the
 * name of the account of the app that holds one entry twice, when the outcome
 * is that conflict; `psuHeadersMissing` says that the bank requires headers
 * about the user present that could not all be sent; `suggestions` is the
 * run of the suggestions of categories after a download that succeeded, and
 * `model` what then went to the local model.
 */
export function syncResultState(
  result: SyncOutcomeForState,
  context: {
    nextAttemptAt: Date;
    now: Date;
    conflictAccountName: string | null;
    psuHeadersMissing: boolean;
    suggestions?: SuggestionRunResult;
    model?: { queued: number; more: boolean };
  },
): SyncActionState {
  switch (result.outcome) {
    case "succeeded":
      return {
        status: "succeeded",
        counts: {
          inserted: result.counts.inserted,
          alreadyPresent: result.counts.alreadyPresent,
          alreadyDecided: result.counts.alreadyDecided,
          held: result.counts.held,
          unreadable: result.counts.unreadable,
          skipped: { ...result.counts.skipped },
          ...(context.suggestions === undefined
            ? {}
            : {
                newSuggestions:
                  "failed" in context.suggestions ? null : context.suggestions.created,
              }),
          ...(context.model === undefined
            ? {}
            : { modelQueued: context.model.queued, modelMore: context.model.more }),
        },
        psuHeadersMissing: context.psuHeadersMissing,
        ...(result.balanceWarnings !== undefined && result.balanceWarnings.length > 0
          ? { balanceWarnings: result.balanceWarnings.map(balanceWarningItem) }
          : {}),
      };
    case "skipped-running":
      return { status: "running" };
    case "rate_limited":
      return {
        status: "rate_limited",
        nextAttemptAt: context.nextAttemptAt.toISOString(),
        nextAttemptTomorrow: dayInWarsaw(context.nextAttemptAt) !== dayInWarsaw(context.now),
      };
    case "reconnect_required":
      return { status: "reconnect_required" };
    case "failed":
      if (
        result.errorCode === ENTRY_IDENTITY_CONFLICT_CODE &&
        context.conflictAccountName !== null
      ) {
        return { status: "conflict", accountName: context.conflictAccountName };
      }
      if (result.errorCode === "not_active" || result.errorCode === "not_found") {
        return { status: "not_active" };
      }
      return { status: "failed", errorCode: result.errorCode ?? null };
  }
}

/** A warning about a balance as the form names it: without the IDs and the code. */
function balanceWarningItem(warning: BalanceWarning): BankBalanceWarningItem {
  return warning.reason === "other_currency"
    ? {
        accountName: warning.accountName,
        reason: "other_currency",
        accountCurrency: warning.accountCurrency,
        currencies: [...warning.currencies],
      }
    : { accountName: warning.accountName, reason: "read_failed" };
}

/**
 * The one line of the toast of a download with "Pobierz teraz": a success
 * with the number of new transactions it added, a warning when the
 * download did not run or stopped for a reason the user can act on (the bank
 * refused for now, the consent ended, another download runs, the connection
 * does not download, one entry held twice), an error when it failed or was
 * refused before it started; nothing before a first download. The detail
 * under the button stays as the form shows it.
 */
export function syncAnswer(state: SyncActionState): Answer | null {
  switch (state.status) {
    case "idle":
      return null;
    case "succeeded":
      return { tone: "success", message: bankSyncSummaryText(state.counts.inserted) };
    case "rate_limited":
      return {
        tone: "warning",
        message: bankSyncRateLimitedText(new Date(state.nextAttemptAt), state.nextAttemptTomorrow),
      };
    case "reconnect_required":
      return { tone: "warning", message: BANK_SYNC_CONSENT_EXPIRED };
    case "running":
      return { tone: "warning", message: BANK_SYNC_RUNNING };
    case "not_active":
      return { tone: "warning", message: BANK_SYNC_NOT_ACTIVE };
    case "conflict":
      return { tone: "warning", message: bankSyncConflictText(state.accountName) };
    case "failed":
      return { tone: "error", message: bankSyncFailedText(state.errorCode) };
    case "error":
      return { tone: "error", message: state.message };
  }
}

/** A refusal before the download started. */
export function syncErrorState(
  problem: "database-not-configured" | "provider-not-configured" | "write-failed" | "not-found",
): SyncActionState {
  switch (problem) {
    case "database-not-configured":
      return { status: "error", message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "provider-not-configured":
      return { status: "error", message: PROVIDER_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { status: "error", message: WRITE_FAILED_MESSAGE };
    case "not-found":
      return { status: "not_active" };
  }
}

// A decision about a transaction of a bank that waits for one. A decision
// taken takes the transaction off the list, so its message is said in a
// toast; a refusal is said in a toast too and stays with the transaction.

export type HeldDecisionActionState =
  | { status: "idle" }
  | { status: "decided"; message: string }
  | { status: "error"; message: string };

export const initialHeldDecisionActionState: HeldDecisionActionState = { status: "idle" };

/** The toast of a decision: what it decided, or why it was not taken. */
export function heldDecisionAnswer(state: HeldDecisionActionState): Answer | null {
  switch (state.status) {
    case "idle":
      return null;
    case "decided":
      return { tone: "success", message: state.message };
    case "error":
      return { tone: "error", message: state.message };
  }
}

/** `2026-03` → "03.2026". */
function monthText(month: string): string {
  return `${month.slice(5, 7)}.${month.slice(0, 4)}`;
}

export const HELD_DECIDED_MESSAGES: Record<BankHeldDecision, string> = {
  add: "Dodano operację z banku jako nową transakcję.",
  skip: "Pominięto operację z banku jako duplikat.",
  replace: "Ręczna transakcja została zastąpiona operacją z banku.",
  apply: "Przyjęto zmianę banku.",
  keep: "Zostawiono zapisaną transakcję.",
};

export const HELD_BACK_TO_REVIEW_MESSAGE = "Kwota się zmieniła — transakcja wróciła do przeglądu.";

/**
 * The message of a decision taken: what it did, that the transaction needs
 * review again after a new amount, and the month it moved to.
 */
export function heldDecidedState(
  decision: BankHeldDecision,
  result: { monthChange?: MonthChange; backToReview?: boolean },
): Extract<HeldDecisionActionState, { status: "decided" }> {
  const sentences = [
    result.backToReview === true ? HELD_BACK_TO_REVIEW_MESSAGE : HELD_DECIDED_MESSAGES[decision],
    ...(result.monthChange === undefined
      ? []
      : [
          `Transakcja przeszła z ${monthText(result.monthChange.from)} do ${monthText(result.monthChange.to)}.`,
        ]),
  ];
  return { status: "decided", message: sentences.join(" ") };
}

/** Why a decision was not taken, besides the refusals of the write. */
export type HeldDecisionProblem =
  | ResolveHeldRecordRefusal
  | "invalid"
  | "database-not-configured"
  | "write-failed";

export function heldDecisionErrorState(
  problem: HeldDecisionProblem,
): Extract<HeldDecisionActionState, { status: "error" }> {
  const messages: Record<HeldDecisionProblem, string> = {
    "already-decided": "Ta operacja jest już rozstrzygnięta. Odśwież stronę.",
    "not-found": "Nie ma już tej operacji do decyzji. Odśwież stronę.",
    "decision-not-allowed": "Tej decyzji nie można podjąć dla tej operacji.",
    stale:
      "Ręczna transakcja zmieniła się, odkąd strona ją pokazała. Sprawdź ją i wybierz jeszcze raz.",
    "manual-gone":
      "Ręcznej transakcji już nie ma. Wybierz jeszcze raz: dodaj operację jako nową albo ją pomiń.",
    "already-known":
      "Ta operacja jest już zapisana na tym koncie. Pomiń ją jako duplikat.",
    invalid: "Nie rozpoznano decyzji. Odśwież stronę i wybierz jeszcze raz.",
    "database-not-configured": DATABASE_NOT_CONFIGURED_MESSAGE,
    "write-failed": WRITE_FAILED_MESSAGE,
  };
  return { status: "error", message: messages[problem] };
}

// The removal of a connection. A removal that deleted the connection leaves
// its page for the page of banks, so there is no state of success; one the
// intermediary did not confirm shows its state on the page itself, so only a
// retry that failed again, and a refusal, have a message.

export type DisconnectActionState = { status: "idle" } | { status: "error"; message: string };

export const initialDisconnectActionState: DisconnectActionState = { status: "idle" };

/** The toast of a removal that did not delete the connection: its refusal. */
export function disconnectAnswer(state: DisconnectActionState): Answer | null {
  return state.status === "error" ? { tone: "error", message: state.message } : null;
}

/** Why a removal did not delete the connection, and is not shown by the page itself. */
export type DisconnectActionProblem =
  | "not-found"
  | "running"
  | "revocation-failed-again"
  | "provider-not-configured"
  | "database-not-configured"
  | "write-failed";

export const DISCONNECT_RUNNING_MESSAGE =
  "Trwa pobieranie z tego banku. Usuń połączenie, gdy się skończy.";
export const DISCONNECT_FAILED_AGAIN_MESSAGE =
  "Pośrednik banków znowu nie potwierdził odwołania zgody. Spróbuj ponownie za chwilę.";

export function disconnectErrorState(problem: DisconnectActionProblem): DisconnectActionState {
  const messages: Record<DisconnectActionProblem, string> = {
    "not-found": "Tego połączenia już nie ma albo jest usunięte. Odśwież stronę.",
    running: DISCONNECT_RUNNING_MESSAGE,
    "revocation-failed-again": DISCONNECT_FAILED_AGAIN_MESSAGE,
    "provider-not-configured": PROVIDER_NOT_CONFIGURED_MESSAGE,
    "database-not-configured": DATABASE_NOT_CONFIGURED_MESSAGE,
    "write-failed": WRITE_FAILED_MESSAGE,
  };
  return { status: "error", message: messages[problem] };
}
