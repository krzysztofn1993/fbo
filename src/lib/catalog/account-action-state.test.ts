import { describe, expect, it } from "vitest";

import {
  ACCOUNT_IN_USE_MESSAGE,
  ACCOUNT_NOT_FOUND_MESSAGE,
  type AccountActionProblem,
  accountErrorState,
  CURRENCY_BANK_MAPPED_MESSAGE,
  CURRENCY_INVALID_MESSAGE,
  CURRENCY_LOCKED_MESSAGE,
} from "@/lib/catalog/account-action-state";
import {
  ACCOUNT_NAME_MAX_LENGTH,
  checkAccountName,
  checkCurrency,
} from "@/lib/catalog/account-fields";

describe("accountErrorState", () => {
  it("points at the field each refusal is about and sends the typed text back", () => {
    const typed = { name: "gotówka 1", currency: "ZL" };
    const fields: [AccountActionProblem, string][] = [
      ["name-required", "name"],
      ["name-too-long", "name"],
      ["currency-invalid", "currency"],
      ["currency-locked", "currency"],
      ["currency-bank-mapped", "currency"],
      ["type-invalid", "type"],
      ["scope-invalid", "reportingScope"],
      ["person-required", "personId"],
      ["person-not-found", "personId"],
    ];
    for (const [problem, field] of fields) {
      expect(accountErrorState(problem, typed), problem).toMatchObject({
        status: "error",
        field,
        values: typed,
      });
    }
    expect(accountErrorState("currency-invalid")).toEqual({
      status: "error",
      message: CURRENCY_INVALID_MESSAGE,
      field: "currency",
    });
    expect(accountErrorState("currency-locked")).toMatchObject({
      message: CURRENCY_LOCKED_MESSAGE,
    });
    expect(accountErrorState("currency-bank-mapped")).toMatchObject({
      message: CURRENCY_BANK_MAPPED_MESSAGE,
      field: "currency",
    });
  });

  it("names no field for a problem of the account or of the write", () => {
    for (const problem of [
      "not-found",
      "in-use",
      "database-not-configured",
      "write-failed",
    ] as const) {
      expect(accountErrorState(problem), problem).not.toHaveProperty("field");
    }
    expect(accountErrorState("in-use")).toEqual({
      status: "error",
      message: ACCOUNT_IN_USE_MESSAGE,
    });
    expect(accountErrorState("not-found")).toEqual({
      status: "error",
      message: ACCOUNT_NOT_FOUND_MESSAGE,
    });
  });

  it("has a Polish message for every problem", () => {
    const problems: AccountActionProblem[] = [
      "name-required",
      "name-too-long",
      "currency-invalid",
      "currency-locked",
      "currency-bank-mapped",
      "type-invalid",
      "scope-invalid",
      "person-required",
      "person-not-found",
      "not-found",
      "in-use",
      "database-not-configured",
      "write-failed",
    ];
    const messages = problems.map((problem) => {
      const state = accountErrorState(problem);
      return state.status === "error" ? state.message : "";
    });
    expect(messages.every((message) => message.length > 0)).toBe(true);
    // Each problem says something of its own.
    expect(new Set(messages).size).toBe(problems.length);
  });

  it("sends back at most one character past the limit", () => {
    const state = accountErrorState("name-too-long", {
      name: "x".repeat(5000),
      currency: "y".repeat(5000),
    });
    expect(state.status === "error" ? state.values?.name : undefined).toHaveLength(
      ACCOUNT_NAME_MAX_LENGTH + 1,
    );
    expect(state.status === "error" ? state.values?.currency : undefined).toHaveLength(
      ACCOUNT_NAME_MAX_LENGTH + 1,
    );
  });
});

describe("checkAccountName", () => {
  it("trims the name and refuses an empty one or one past the limit", () => {
    expect(checkAccountName("  bank 1 ")).toEqual({ ok: true, name: "bank 1" });
    expect(checkAccountName(" \t ")).toEqual({ ok: false, reason: "name-required" });
    expect(checkAccountName("x".repeat(ACCOUNT_NAME_MAX_LENGTH))).toMatchObject({ ok: true });
    expect(checkAccountName("x".repeat(ACCOUNT_NAME_MAX_LENGTH + 1))).toEqual({
      ok: false,
      reason: "name-too-long",
    });
  });
});

describe("checkCurrency", () => {
  it("takes three letters in any case and gives them in capitals", () => {
    expect(checkCurrency("PLN")).toEqual({ ok: true, currency: "PLN" });
    expect(checkCurrency(" eur ")).toEqual({ ok: true, currency: "EUR" });
  });

  it("refuses anything else", () => {
    for (const currency of ["", "PL", "PLNX", "P1N", "ZŁO", "P N", "€"]) {
      expect(checkCurrency(currency), currency).toEqual({ ok: false, reason: "currency-invalid" });
    }
  });
});
