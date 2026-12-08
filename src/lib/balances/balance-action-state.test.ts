import { describe, expect, it } from "vitest";

import {
  BALANCE_ACCOUNT_NOT_FOUND_MESSAGE,
  BALANCE_AMOUNT_INVALID_MESSAGE,
  BALANCE_AMOUNT_OUT_OF_RANGE_MESSAGE,
  BALANCE_MIGRATED_MESSAGE,
  BALANCE_STALE_MESSAGE,
  BALANCE_UNCHANGED_MESSAGE,
  balanceErrorState,
  balanceSavedState,
  initialBalanceActionState,
} from "@/lib/balances/balance-action-state";
import { AMOUNT_INPUT_MAX_LENGTH } from "@/lib/money/parse";
import { WRITE_FAILED_MESSAGE } from "@/lib/transactions/approval-action-state";

describe("balanceErrorState", () => {
  it("marks the amount for an amount that cannot be read and sends it back", () => {
    expect(balanceErrorState("amount-invalid", { amount: "--5", currency: "PLN" })).toEqual({
      status: "error",
      message: BALANCE_AMOUNT_INVALID_MESSAGE,
      field: "amount",
      amount: "--5",
    });
    expect(balanceErrorState("amount-missing", { amount: "" })).toMatchObject({
      field: "amount",
      message: BALANCE_AMOUNT_INVALID_MESSAGE,
    });
    expect(balanceErrorState("amount-out-of-range")).toEqual({
      status: "error",
      message: BALANCE_AMOUNT_OUT_OF_RANGE_MESSAGE,
      field: "amount",
    });
  });

  it("names the decimal places of the currency of the account", () => {
    expect(balanceErrorState("amount-too-precise", { currency: "PLN" })).toMatchObject({
      field: "amount",
      message: "Kwota może mieć najwyżej 2 miejsca po przecinku.",
    });
    expect(balanceErrorState("amount-too-precise", { currency: "JPY" })).toMatchObject({
      message: "Kwota musi być liczbą całkowitą.",
    });
    expect(balanceErrorState("amount-too-precise")).toMatchObject({
      message: "Kwota ma za dużo miejsc po przecinku.",
    });
  });

  it("asks to refresh the overview when the computed balance changed", () => {
    expect(balanceErrorState("stale")).toEqual({
      status: "error",
      message: "Wyliczone saldo zmieniło się — odśwież pulpit.",
    });
    expect(BALANCE_STALE_MESSAGE).toBe("Wyliczone saldo zmieniło się — odśwież pulpit.");
  });

  it("asks to refresh the overview and enter the balance again when the currency changed", () => {
    expect(balanceErrorState("currency_changed", { amount: "1 234,56" })).toEqual({
      status: "error",
      message: "Waluta konta zmieniła się — odśwież pulpit i wpisz saldo jeszcze raz.",
      amount: "1 234,56",
    });
  });

  it("names no field for a refusal of the write, of the form or a failed write, and keeps the amount", () => {
    for (const problem of [
      "account_not_found",
      "no_stored_balance",
      "no_computed_balance",
      "migrated_balance",
      "stale",
      "currency_changed",
      "form-invalid",
      "database-not-configured",
      "write-failed",
    ] as const) {
      expect(balanceErrorState(problem), problem).not.toHaveProperty("field");
    }
    expect(balanceErrorState("account_not_found")).toMatchObject({
      message: BALANCE_ACCOUNT_NOT_FOUND_MESSAGE,
    });
    expect(balanceErrorState("migrated_balance")).toMatchObject({
      message: BALANCE_MIGRATED_MESSAGE,
    });
    expect(balanceErrorState("write-failed", { amount: "1 234,56" })).toEqual({
      status: "error",
      message: WRITE_FAILED_MESSAGE,
      amount: "1 234,56",
    });
  });

  it("sends back at most one character past the longest amount", () => {
    const state = balanceErrorState("amount-invalid", { amount: "9".repeat(5000) });
    expect(state.status === "error" ? state.amount : undefined).toHaveLength(
      AMOUNT_INPUT_MAX_LENGTH + 1,
    );
  });
});

describe("balanceSavedState", () => {
  it("starts idle and says what each write did", () => {
    expect(initialBalanceActionState).toEqual({ status: "idle" });
    expect(balanceSavedState("set", "saved")).toEqual({
      status: "saved",
      message: "Zapisano saldo otwarcia.",
    });
    expect(balanceSavedState("accept", "saved")).toMatchObject({
      message: "Przyjęto wyliczone saldo.",
    });
    expect(balanceSavedState("keep", "saved")).toMatchObject({
      message: "Zostawiono wpisane saldo.",
    });
    expect(balanceSavedState("delete", "saved")).toMatchObject({
      message: "Usunięto wpisane saldo otwarcia.",
    });
  });

  it("says that nothing changed, which is no error", () => {
    for (const action of ["set", "accept", "keep"] as const) {
      expect(balanceSavedState(action, "unchanged")).toEqual({
        status: "saved",
        message: BALANCE_UNCHANGED_MESSAGE,
      });
    }
  });
});
