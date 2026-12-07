import { describe, expect, it } from "vitest";

import {
  CATEGORY_FROM_LIST_MESSAGE,
  LABEL_REQUIRED_MESSAGE,
  STALE_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "@/lib/transactions/approval-action-state";
import { LABEL_MAX_LENGTH } from "@/lib/transactions/classification-approval";
import { COMMENT_MAX_LENGTH } from "@/lib/transactions/comment";
import {
  deleteTransactionErrorState,
  newTransactionErrorState,
} from "@/lib/transactions/manual-action-state";
import { DESCRIPTION_MAX_LENGTH } from "@/lib/transactions/manual-fields";
import {
  ACCOUNT_FROM_LIST_MESSAGE,
  AMOUNT_ZERO_MESSAGE,
  DATE_INVALID_MESSAGE,
  DESCRIPTION_TOO_LONG_MESSAGE,
  DIRECTION_MISSING_MESSAGE,
} from "@/lib/transactions/settings-action-state";
import { AMOUNT_INVALID_MESSAGE } from "@/lib/transactions/split-action-state";

const typed = {
  bookingDate: "2026-03-15",
  amount: "12,50",
  description: "opis 1",
  comment: "notatka",
  label: "",
};

describe("newTransactionErrorState", () => {
  it("marks the field a problem belongs to and sends the typed text back", () => {
    expect(newTransactionErrorState("amount-zero", typed)).toEqual({
      status: "error",
      message: AMOUNT_ZERO_MESSAGE,
      field: "amount",
      values: typed,
    });
    expect(newTransactionErrorState("account-missing", typed)).toMatchObject({
      message: ACCOUNT_FROM_LIST_MESSAGE,
      field: "accountId",
    });
    expect(newTransactionErrorState("date-invalid", typed)).toMatchObject({
      message: DATE_INVALID_MESSAGE,
      field: "bookingDate",
    });
    expect(newTransactionErrorState("direction-missing", typed)).toMatchObject({
      message: DIRECTION_MISSING_MESSAGE,
      field: "direction",
    });
    expect(newTransactionErrorState("amount-invalid", typed)).toMatchObject({
      message: AMOUNT_INVALID_MESSAGE,
      field: "amount",
    });
    expect(newTransactionErrorState("description-too-long", typed)).toMatchObject({
      message: DESCRIPTION_TOO_LONG_MESSAGE,
      field: "description",
    });
    expect(newTransactionErrorState("category-not-selectable", typed)).toMatchObject({
      message: CATEGORY_FROM_LIST_MESSAGE,
      field: "categoryId",
    });
    expect(newTransactionErrorState("label-required", typed)).toMatchObject({
      message: LABEL_REQUIRED_MESSAGE,
      field: "label",
    });
    expect(newTransactionErrorState("reporting-class-missing", typed)).toMatchObject({
      field: "reportingClass",
    });
  });

  it("names the decimal places of the currency of the account in a too precise amount", () => {
    expect(newTransactionErrorState("amount-too-precise", typed, "PLN")).toMatchObject({
      message: "Kwota może mieć najwyżej 2 miejsca po przecinku.",
      field: "amount",
    });
    expect(newTransactionErrorState("amount-too-precise", typed, "JPY")).toMatchObject({
      message: "Kwota musi być liczbą całkowitą.",
    });
  });

  it("shows a refusal of the request above the form, naming no field", () => {
    const state = newTransactionErrorState("write-failed", typed);
    expect(state).toMatchObject({ message: WRITE_FAILED_MESSAGE });
    expect(state).not.toHaveProperty("field");
  });

  it("cuts each typed text one character past its limit", () => {
    const state = newTransactionErrorState("comment-too-long", {
      bookingDate: "2026-03-15".repeat(3),
      amount: "1".repeat(100),
      description: "o".repeat(DESCRIPTION_MAX_LENGTH + 10),
      comment: "k".repeat(COMMENT_MAX_LENGTH + 10),
      label: "e".repeat(LABEL_MAX_LENGTH + 10),
    });
    if (state.status !== "error" || state.values === undefined) {
      throw new Error("expected an error with the typed values");
    }
    expect(state.values.description).toHaveLength(DESCRIPTION_MAX_LENGTH + 1);
    expect(state.values.comment).toHaveLength(COMMENT_MAX_LENGTH + 1);
    expect(state.values.label).toHaveLength(LABEL_MAX_LENGTH + 1);
    expect(state.values.bookingDate).toHaveLength(11);
    expect(state.values.amount.length).toBeLessThan(100);
  });
});

describe("deleteTransactionErrorState", () => {
  it("says why the transaction was not deleted", () => {
    expect(deleteTransactionErrorState("stale")).toEqual({ status: "error", message: STALE_MESSAGE });
    expect(deleteTransactionErrorState("not-manual")).toEqual({
      status: "error",
      message: "Usunąć można tylko transakcję dodaną ręcznie.",
    });
  });
});
