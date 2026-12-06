import { describe, expect, it } from "vitest";

import {
  NOT_FOUND_MESSAGE,
  STALE_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "@/lib/transactions/approval-action-state";
import { COMMENT_MAX_LENGTH } from "@/lib/transactions/comment";
import {
  ACCOUNT_CURRENCY_MESSAGE,
  ACCOUNT_FROM_LIST_MESSAGE,
  AMOUNT_ZERO_MESSAGE,
  COMMENT_TOO_LONG_MESSAGE,
  DATE_INVALID_MESSAGE,
  NOT_MANUAL_MESSAGE,
  PERSON_FROM_LIST_MESSAGE,
  SCOPE_FROM_LIST_MESSAGE,
  SETTINGS_SAVED_MESSAGE,
  SETTINGS_UNCHANGED_MESSAGE,
  settingsErrorState,
  settingsSavedState,
  SPLIT_AMOUNT_CHANGED_MESSAGE,
} from "@/lib/transactions/settings-action-state";

describe("settingsSavedState", () => {
  it("says the settings were saved, or that nothing changed", () => {
    expect(settingsSavedState(false)).toEqual({ status: "saved", message: SETTINGS_SAVED_MESSAGE });
    expect(settingsSavedState(true)).toEqual({
      status: "saved",
      message: SETTINGS_UNCHANGED_MESSAGE,
    });
  });
});

describe("settingsErrorState", () => {
  it("marks the field a problem belongs to", () => {
    expect(settingsErrorState("account-not-found")).toEqual({
      status: "error",
      message: ACCOUNT_FROM_LIST_MESSAGE,
      field: "accountId",
    });
    expect(settingsErrorState("account-missing")).toMatchObject({ field: "accountId" });
    expect(settingsErrorState("currency-mismatch", "notatka")).toEqual({
      status: "error",
      message: ACCOUNT_CURRENCY_MESSAGE,
      field: "accountId",
      comment: "notatka",
    });
    expect(settingsErrorState("person-not-found")).toEqual({
      status: "error",
      message: PERSON_FROM_LIST_MESSAGE,
      field: "personOverrideId",
    });
    expect(settingsErrorState("person-missing")).toMatchObject({ field: "personOverrideId" });
    expect(settingsErrorState("scope-missing")).toEqual({
      status: "error",
      message: SCOPE_FROM_LIST_MESSAGE,
      field: "scopeOverride",
    });
    expect(settingsErrorState("comment-too-long", "notatka")).toEqual({
      status: "error",
      message: COMMENT_TOO_LONG_MESSAGE,
      field: "comment",
      comment: "notatka",
    });
    expect(COMMENT_TOO_LONG_MESSAGE).toBe("Komentarz może mieć najwyżej 1000 znaków.");
  });

  it("names no field for a problem of the whole form", () => {
    expect(settingsErrorState("stale")).toEqual({ status: "error", message: STALE_MESSAGE });
    expect(settingsErrorState("not-found")).toEqual({ status: "error", message: NOT_FOUND_MESSAGE });
    expect(settingsErrorState("write-failed", "")).toEqual({
      status: "error",
      message: WRITE_FAILED_MESSAGE,
      comment: "",
    });
  });

  it("sends back at most one character past the limit of the typed comment", () => {
    const state = settingsErrorState("comment-too-long", "ż".repeat(COMMENT_MAX_LENGTH + 50));
    expect(state).toMatchObject({ comment: "ż".repeat(COMMENT_MAX_LENGTH + 1) });
  });
});

describe("settingsErrorState of a transaction added by hand", () => {
  const values = { bookingDate: "2026-03-15", amount: "12,505", description: "opis 1" };

  it("marks the field of the date, amount or description and sends the typed fields back", () => {
    expect(settingsErrorState("amount-too-precise", "notatka", { values, currency: "PLN" })).toEqual({
      status: "error",
      message: "Kwota może mieć najwyżej 2 miejsca po przecinku.",
      field: "amount",
      comment: "notatka",
      values,
    });
    expect(settingsErrorState("date-invalid", "", { values })).toMatchObject({
      message: DATE_INVALID_MESSAGE,
      field: "bookingDate",
    });
    expect(settingsErrorState("amount-zero", "", { values })).toMatchObject({
      message: AMOUNT_ZERO_MESSAGE,
      field: "amount",
    });
    expect(settingsErrorState("split-amount-changed", "", { values })).toMatchObject({
      message: SPLIT_AMOUNT_CHANGED_MESSAGE,
      field: "amount",
    });
  });

  it("shows a transaction not added by hand above the form", () => {
    const state = settingsErrorState("not-manual", "");
    expect(state).toEqual({ status: "error", message: NOT_MANUAL_MESSAGE, comment: "" });
  });
});
