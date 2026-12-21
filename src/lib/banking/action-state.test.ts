import { describe, expect, it } from "vitest";

import {
  AuthorizationErrorSchema,
  authorizationErrorMessages,
  BANK_DENIED_MESSAGE,
  connectAnswer,
  connectErrorState,
  CONNECTION_NOT_RENEWABLE_MESSAGE,
  DISCONNECT_FAILED_AGAIN_MESSAGE,
  DISCONNECT_RUNNING_MESSAGE,
  disconnectAnswer,
  disconnectErrorState,
  heldDecidedState,
  heldDecisionAnswer,
  heldDecisionErrorState,
  initialConnectActionState,
  initialDisconnectActionState,
  initialHeldDecisionActionState,
  initialMappingActionState,
  type MappingActionProblem,
  mappingAnswer,
  mappingErrorState,
  mappingSavedState,
  START_DATE_REQUIRED_MESSAGE,
  syncAnswer,
  syncErrorState,
  syncResultState,
} from "@/lib/banking/action-state";
import {
  bankBalanceTypeName,
  bankBalanceWarningText,
  bankSyncConflictText,
  bankSyncFailedText,
  bankSyncRateLimitedText,
  bankSyncResultText,
  bankSyncRunNumbersText,
  bankSyncSuggestionsText,
  bankSyncSummaryText,
} from "@/i18n/pl";
import { WRITE_FAILED_MESSAGE } from "@/lib/catalog/person-action-state";
import { BankConnectionAccountIdSchema } from "@/lib/ids";

const ACCOUNT = BankConnectionAccountIdSchema.parse("01900000-0000-7000-8000-0000000000c1");

describe("the return from a bank", () => {
  it("reads a known error of the address and drops any other", () => {
    expect(AuthorizationErrorSchema.parse("bank-denied")).toBe("bank-denied");
    expect(AuthorizationErrorSchema.parse("state-expired")).toBe("state-expired");
    expect(AuthorizationErrorSchema.parse("<script>")).toBeNull();
    expect(AuthorizationErrorSchema.parse(["bank-denied", "state-used"])).toBeNull();
    expect(AuthorizationErrorSchema.parse(undefined)).toBeNull();
  });

  it("says that the bank did not confirm", () => {
    expect(authorizationErrorMessages["bank-denied"]).toBe(BANK_DENIED_MESSAGE);
    expect(BANK_DENIED_MESSAGE).toBe("Bank nie potwierdził połączenia.");
  });
});

describe("connectErrorState", () => {
  it("gives each problem a message", () => {
    expect(connectErrorState("bank-already-connected")).toEqual({
      status: "error",
      message: "Ten bank jest już połączony.",
    });
  });

  it("says that a connection deleted or waiting for its removal cannot be renewed", () => {
    expect(connectErrorState("connection-not-renewable")).toEqual({
      status: "error",
      message: CONNECTION_NOT_RENEWABLE_MESSAGE,
    });
    expect(AuthorizationErrorSchema.parse("connection-not-renewable")).toBe(
      "connection-not-renewable",
    );
    expect(authorizationErrorMessages["connection-not-renewable"]).toBe(
      CONNECTION_NOT_RENEWABLE_MESSAGE,
    );
  });
});

describe("mappingErrorState", () => {
  const problems: MappingActionProblem[] = [
    "currency-mismatch",
    "account-already-mapped",
    "business-account",
    "already-fetched-elsewhere",
    "start-date-required",
    "account-not-found",
    "fetch-from-invalid",
    "database-not-configured",
    "write-failed",
  ];

  it("gives every problem its own message", () => {
    const messages = problems.map((problem) => {
      const state = mappingErrorState(problem);
      return state.status === "error" ? state.message : "";
    });
    expect(new Set(messages).size).toBe(problems.length);
  });

  it("points at the field of the account of the bank, with what was sent", () => {
    const values = { [ACCOUNT]: { choice: "unassigned", fetchFrom: "" } };
    expect(mappingErrorState("start-date-required", ACCOUNT, values)).toEqual({
      status: "error",
      message: START_DATE_REQUIRED_MESSAGE,
      connectionAccountId: ACCOUNT,
      field: "fetchFrom",
      values,
    });
    expect(mappingErrorState("currency-mismatch", ACCOUNT)).toMatchObject({ field: "choice" });
    // Without an account of the bank, no field.
    expect(mappingErrorState("currency-mismatch")).not.toHaveProperty("field");
    expect(mappingErrorState("account-not-found", ACCOUNT)).not.toHaveProperty("field");
  });

  it("tells a save that changed something from one that did not", () => {
    expect(mappingSavedState(true)).toEqual({ status: "saved", message: "Zapisano przypisanie kont." });
    expect(mappingSavedState(false)).toEqual({ status: "saved", message: "Nic się nie zmieniło." });
  });
});

describe("the result of a download", () => {
  const skipped = {
    pending: 1,
    no_reference: 1,
    no_date: 0,
    currency: 0,
    zero_amount: 0,
    before_start: 0,
  };
  const counts = { inserted: 3, alreadyPresent: 2, alreadyDecided: 0, held: 1, skipped };
  const context = {
    nextAttemptAt: new Date("2026-03-15T14:30:00Z"),
    now: new Date("2026-03-15T12:00:00Z"),
    conflictAccountName: null,
    psuHeadersMissing: false,
  };

  it("names the balances a download did not keep by the account of the bank, without IDs or codes", () => {
    const state = syncResultState(
      {
        outcome: "succeeded",
        counts,
        balanceWarnings: [
          {
            connectionAccountId: ACCOUNT,
            accountName: "konto 2",
            reason: "other_currency",
            accountCurrency: "PLN",
            currencies: ["EUR", "USD"],
          },
          { connectionAccountId: ACCOUNT, accountName: null, reason: "read_failed", code: "internal_error" },
        ],
      },
      context,
    );
    expect(state).toEqual({
      status: "succeeded",
      counts,
      psuHeadersMissing: false,
      balanceWarnings: [
        { accountName: "konto 2", reason: "other_currency", accountCurrency: "PLN", currencies: ["EUR", "USD"] },
        { accountName: null, reason: "read_failed" },
      ],
    });
    const warnings = state.status === "succeeded" ? (state.balanceWarnings ?? []) : [];
    expect(warnings.map(bankBalanceWarningText)).toEqual([
      "Konto banku „konto 2”: pominięto saldo w EUR, USD, bo konto jest w PLN.",
      "Konto banku „Konto bez nazwy”: nie udało się odczytać salda. Operacje pobrano.",
    ]);
    // No warning: no field.
    expect(
      syncResultState({ outcome: "succeeded", counts, balanceWarnings: [] }, context),
    ).not.toHaveProperty("balanceWarnings");
  });

  it("names the types of balance, every other one as „inne”", () => {
    expect(["CLBD", "CLAV", "ITAV", "toString"].map(bankBalanceTypeName)).toEqual([
      "księgowe",
      "dostępne",
      "inne",
      "inne",
    ]);
  });

  it("gives the numbers of a download that went through, in Polish with their plural forms", () => {
    const state = syncResultState({ outcome: "succeeded", counts }, context);
    expect(state).toEqual({ status: "succeeded", counts, psuHeadersMissing: false });
    expect(bankSyncResultText(counts)).toBe(
      "Pobrano: 3 nowe, 2 już były, 1 do decyzji, 2 pominięte",
    );
    expect(
      bankSyncResultText({
        inserted: 1,
        alreadyPresent: 5,
        alreadyDecided: 1,
        held: 0,
        skipped: { ...skipped, pending: 0, no_reference: 0 },
      }),
    ).toBe("Pobrano: 1 nowa, 5 już było, 1 rozstrzygnięta wcześniej, 0 do decyzji, 0 pominiętych");
    expect(bankSyncRunNumbersText({ inserted: 0, alreadyPresent: 1, held: 2, skipped: 22 })).toBe(
      "0 nowych · 1 już była · 2 do decyzji · 22 pominięte",
    );
    expect(bankSyncResultText({ ...counts, unreadable: 1 })).toBe(
      "Pobrano: 3 nowe, 2 już były, 1 do decyzji, 1 z nieczytelną kwotą, 2 pominięte",
    );
    expect(
      bankSyncRunNumbersText({ inserted: 0, alreadyPresent: 0, held: 1, unreadable: 1, skipped: 0 }),
    ).toBe("0 nowych · 0 już było · 1 do decyzji · 1 z nieczytelną kwotą · 0 pominiętych");
  });

  it("carries the new suggestions of the run after the download, or that it failed", () => {
    const summary = {
      created: 2,
      replaced: 1,
      withdrawn: 0,
      overridden: 0,
      refreshed: 4,
      unchanged: 7,
      conflicts: 1,
      skippedChanged: 0,
    };
    expect(
      syncResultState({ outcome: "succeeded", counts }, { ...context, suggestions: summary }),
    ).toEqual({
      status: "succeeded",
      counts: { ...counts, newSuggestions: 2 },
      psuHeadersMissing: false,
    });
    expect(
      syncResultState(
        { outcome: "succeeded", counts },
        { ...context, suggestions: { failed: true, code: "57P01" } },
      ),
    ).toEqual({
      status: "succeeded",
      counts: { ...counts, newSuggestions: null },
      psuHeadersMissing: false,
    });
    expect(bankSyncSuggestionsText(2)).toBe("Nowe podpowiedzi: 2");
  });

  it("carries how many new transactions went to the local model, and only after a download that went through", () => {
    const summary = {
      created: 0,
      replaced: 0,
      withdrawn: 0,
      overridden: 0,
      refreshed: 0,
      unchanged: 3,
      conflicts: 0,
      skippedChanged: 0,
    };
    expect(
      syncResultState(
        { outcome: "succeeded", counts },
        { ...context, suggestions: summary, model: { queued: 3, more: true } },
      ),
    ).toEqual({
      status: "succeeded",
      counts: { ...counts, newSuggestions: 0, modelQueued: 3, modelMore: true },
      psuHeadersMissing: false,
    });
    expect(
      syncResultState(
        { outcome: "succeeded", counts },
        { ...context, suggestions: summary, model: { queued: 0, more: false } },
      ),
    ).toEqual({
      status: "succeeded",
      counts: { ...counts, newSuggestions: 0, modelQueued: 0, modelMore: false },
      psuHeadersMissing: false,
    });
    // None asked (the suggestions failed, say): no fields.
    const withoutModel = syncResultState(
      { outcome: "succeeded", counts },
      { ...context, suggestions: { failed: true, code: "57P01" } },
    );
    expect(withoutModel.status === "succeeded" ? withoutModel.counts : null).not.toHaveProperty(
      "modelQueued",
    );
    expect(withoutModel.status === "succeeded" ? withoutModel.counts : null).not.toHaveProperty(
      "modelMore",
    );
    // A download that failed has no counts at all.
    expect(
      syncResultState(
        { outcome: "failed", counts, errorCode: "time_budget" },
        { ...context, model: { queued: 1, more: false } },
      ),
    ).toEqual({ status: "failed", errorCode: "time_budget" });
  });

  it("names the time of the next automatic download after a refusal for now", () => {
    const state = syncResultState({ outcome: "rate_limited", counts }, context);
    expect(state).toEqual({
      status: "rate_limited",
      nextAttemptAt: "2026-03-15T14:30:00.000Z",
      nextAttemptTomorrow: false,
    });
    expect(bankSyncRateLimitedText(new Date("2026-03-15T14:30:00Z"), false)).toBe(
      "Bank chwilowo nie pozwala na kolejne pobranie. Automat spróbuje o 15:30.",
    );
    // Refused at 23:30 in Poland: the next try is at 8:00 the next day.
    expect(
      syncResultState(
        { outcome: "rate_limited", counts },
        {
          ...context,
          now: new Date("2026-03-15T22:30:00Z"),
          nextAttemptAt: new Date("2026-03-16T07:00:00Z"),
        },
      ),
    ).toEqual({
      status: "rate_limited",
      nextAttemptAt: "2026-03-16T07:00:00.000Z",
      nextAttemptTomorrow: true,
    });
    expect(bankSyncRateLimitedText(new Date("2026-03-16T07:00:00Z"), true)).toBe(
      "Bank chwilowo nie pozwala na kolejne pobranie. Automat spróbuje jutro o 08:00.",
    );
  });

  it("tells a running download, an expired consent and a stopped connection apart", () => {
    expect(syncResultState({ outcome: "skipped-running", counts }, context)).toEqual({
      status: "running",
    });
    expect(syncResultState({ outcome: "reconnect_required", counts }, context)).toEqual({
      status: "reconnect_required",
    });
    expect(
      syncResultState(
        { outcome: "failed", counts, errorCode: "entry_identity_conflict" },
        { ...context, conflictAccountName: "konto 1" },
      ),
    ).toEqual({ status: "conflict", accountName: "konto 1" });
    expect(bankSyncConflictText("konto 1")).toBe(
      "Ta sama operacja z banku jest zapisana dwa razy na koncie konto 1 — pobieranie tego połączenia jest wstrzymane.",
    );
    expect(syncResultState({ outcome: "failed", counts, errorCode: "time_budget" }, context)).toEqual(
      { status: "failed", errorCode: "time_budget" },
    );
    expect(bankSyncFailedText("time_budget")).toBe(
      "Pobieranie nie powiodło się: trwało zbyt długo. Spróbuj ponownie.",
    );
    expect(syncResultState({ outcome: "failed", counts, errorCode: "not_active" }, context)).toEqual(
      { status: "not_active" },
    );
  });
});

describe("the toast of a download", () => {
  const counts = {
    inserted: 12,
    alreadyPresent: 2,
    alreadyDecided: 0,
    held: 1,
    skipped: { pending: 0, no_reference: 0, no_date: 0, currency: 0, zero_amount: 0, before_start: 0 },
  };

  it("says nothing before a first download", () => {
    expect(syncAnswer({ status: "idle" })).toBeNull();
  });

  it("sums up a download that went through by the new transactions it added", () => {
    expect(syncAnswer({ status: "succeeded", counts, psuHeadersMissing: false })).toEqual({
      tone: "success",
      message: "Pobrano 12 operacji.",
    });
    expect(
      syncAnswer({
        status: "succeeded",
        counts: { ...counts, inserted: 1, newSuggestions: 3 },
        psuHeadersMissing: true,
      }),
    ).toEqual({ tone: "success", message: "Pobrano 1 operację." });
    expect([0, 1, 2, 4, 5, 12, 22, 25].map(bankSyncSummaryText)).toEqual([
      "Pobrano 0 operacji.",
      "Pobrano 1 operację.",
      "Pobrano 2 operacje.",
      "Pobrano 4 operacje.",
      "Pobrano 5 operacji.",
      "Pobrano 12 operacji.",
      "Pobrano 22 operacje.",
      "Pobrano 25 operacji.",
    ]);
  });

  it("warns with the message of a download that did not run or stopped for a reason to act on", () => {
    expect(
      syncAnswer({
        status: "rate_limited",
        nextAttemptAt: "2026-03-15T14:30:00.000Z",
        nextAttemptTomorrow: false,
      }),
    ).toEqual({
      tone: "warning",
      message: "Bank chwilowo nie pozwala na kolejne pobranie. Automat spróbuje o 15:30.",
    });
    expect(syncAnswer({ status: "reconnect_required" })).toEqual({
      tone: "warning",
      message: "Zgoda wygasła — połącz bank ponownie.",
    });
    expect(syncAnswer({ status: "running" })).toEqual({
      tone: "warning",
      message: "Pobieranie już trwa.",
    });
    expect(syncAnswer({ status: "not_active" })).toEqual({
      tone: "warning",
      message: "To połączenie nie pobiera operacji. Odśwież stronę.",
    });
    expect(syncAnswer({ status: "conflict", accountName: "konto 1" })).toEqual({
      tone: "warning",
      message: bankSyncConflictText("konto 1"),
    });
  });

  it("gives an error for a download that failed or was refused before it started", () => {
    expect(syncAnswer({ status: "failed", errorCode: "time_budget" })).toEqual({
      tone: "error",
      message: "Pobieranie nie powiodło się: trwało zbyt długo. Spróbuj ponownie.",
    });
    expect(syncAnswer({ status: "failed", errorCode: null })).toEqual({
      tone: "error",
      message: bankSyncFailedText(null),
    });
    expect(syncAnswer(syncErrorState("write-failed"))).toEqual({
      tone: "error",
      message: WRITE_FAILED_MESSAGE,
    });
  });
});

describe("a decision about a transaction of a bank", () => {
  it("says what was decided, a return to review and the month the transaction went to", () => {
    expect(heldDecidedState("keep", {})).toEqual({
      status: "decided",
      message: "Zostawiono zapisaną transakcję.",
    });
    expect(heldDecidedState("apply", { backToReview: true })).toEqual({
      status: "decided",
      message: "Kwota się zmieniła — transakcja wróciła do przeglądu.",
    });
    expect(
      heldDecidedState("replace", { monthChange: { from: "2026-03", to: "2026-04" } }).message,
    ).toBe(
      "Ręczna transakcja została zastąpiona operacją z banku. Transakcja przeszła z 03.2026 do 04.2026.",
    );
  });

  it("asks to choose again when the transaction added by hand changed or is gone", () => {
    expect(heldDecisionErrorState("stale").message).toMatch(/wybierz jeszcze raz/);
    expect(heldDecisionErrorState("manual-gone").message).toMatch(/Wybierz jeszcze raz/);
    expect(heldDecisionErrorState("already-decided").status).toBe("error");
  });
});

describe("the removal of a connection", () => {
  it("says why a removal did not delete the connection", () => {
    expect(disconnectErrorState("running")).toEqual({
      status: "error",
      message: DISCONNECT_RUNNING_MESSAGE,
    });
    expect(disconnectErrorState("revocation-failed-again")).toEqual({
      status: "error",
      message: DISCONNECT_FAILED_AGAIN_MESSAGE,
    });
    expect(disconnectErrorState("not-found").status).toBe("error");
  });
});

describe("the toasts of the answers of the forms of banks", () => {
  it("say nothing before a first answer", () => {
    expect(connectAnswer(initialConnectActionState)).toBeNull();
    expect(mappingAnswer(initialMappingActionState)).toBeNull();
    expect(heldDecisionAnswer(initialHeldDecisionActionState)).toBeNull();
    expect(disconnectAnswer(initialDisconnectActionState)).toBeNull();
  });

  it("show a refusal of a start, a save, a decision or a removal as an error, with its message", () => {
    expect(connectAnswer(connectErrorState("bank-already-connected"))).toEqual({
      tone: "error",
      message: "Ten bank jest już połączony.",
    });
    // A refusal tied to one account of the bank: the exact text of its card.
    expect(mappingAnswer(mappingErrorState("currency-mismatch", ACCOUNT))).toEqual({
      tone: "error",
      message: "Wybierz konto w walucie tego konta banku.",
    });
    expect(mappingAnswer(mappingErrorState("account-not-found"))).toEqual({
      tone: "error",
      message: "Nie ma już tego konta. Odśwież stronę i wybierz jeszcze raz.",
    });
    expect(heldDecisionAnswer(heldDecisionErrorState("stale"))).toEqual({
      tone: "error",
      message: heldDecisionErrorState("stale").message,
    });
    expect(disconnectAnswer(disconnectErrorState("running"))).toEqual({
      tone: "error",
      message: DISCONNECT_RUNNING_MESSAGE,
    });
  });

  it("show a save, unchanged or not, and a decision taken as a success", () => {
    expect(mappingAnswer(mappingSavedState(true))).toEqual({
      tone: "success",
      message: "Zapisano przypisanie kont.",
    });
    expect(mappingAnswer(mappingSavedState(false))).toEqual({
      tone: "success",
      message: "Nic się nie zmieniło.",
    });
    expect(heldDecisionAnswer(heldDecidedState("keep", {}))).toEqual({
      tone: "success",
      message: "Zostawiono zapisaną transakcję.",
    });
  });
});
