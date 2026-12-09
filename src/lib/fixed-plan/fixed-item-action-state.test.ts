import { describe, expect, it } from "vitest";

import {
  dayDifferenceText,
  fixedItemFieldMessages,
  fixedItemMessages,
  occurrenceMessages,
} from "@/i18n/pl";
import {
  fixedItemErrorState,
  fixedItemFieldMessage,
  fixedItemInvalidState,
  fixedItemSavedState,
  matchSavedState,
  occurrenceErrorState,
  occurrenceSavedState,
} from "@/lib/fixed-plan/fixed-item-action-state";
import { WRITE_FAILED_MESSAGE } from "@/lib/transactions/approval-action-state";

describe("fixedItemInvalidState", () => {
  it("names each refused field and keeps its first message", () => {
    expect(
      fixedItemInvalidState(
        [
          { field: "name", reason: "name-required" },
          { field: "amount", reason: "amount-invalid" },
          { field: "amount", reason: "amount-missing" },
        ],
        "PLN",
      ),
    ).toEqual({
      status: "error",
      message: fixedItemMessages.invalid,
      fields: {
        name: fixedItemFieldMessages["name-required"],
        amount: fixedItemFieldMessages["amount-invalid"],
      },
    });
  });

  it("says the decimal places of the currency for an amount that is too precise", () => {
    expect(fixedItemFieldMessage("amount-too-precise", "JPY")).not.toBe(
      fixedItemFieldMessage("amount-too-precise", "PLN"),
    );
  });
});

describe("fixedItemErrorState", () => {
  it("refuses the whole write without naming a field", () => {
    expect(fixedItemErrorState("stale")).toEqual({
      status: "error",
      message: fixedItemMessages.stale,
      fields: {},
    });
    expect(fixedItemErrorState("has-history").status).toBe("error");
    expect(fixedItemErrorState("write-failed")).toMatchObject({ message: WRITE_FAILED_MESSAGE });
  });

  it("says a write that went through", () => {
    expect(fixedItemSavedState(fixedItemMessages.ended)).toEqual({
      status: "saved",
      message: fixedItemMessages.ended,
    });
  });
});

describe("occurrence states", () => {
  it("gives each refusal its message", () => {
    expect(occurrenceErrorState("not-due-date", "PLN")).toEqual({
      status: "error",
      message: occurrenceMessages.notDueDate,
    });
    expect(occurrenceErrorState("amount-invalid", "PLN")).toEqual({
      status: "error",
      message: fixedItemFieldMessages["amount-invalid"],
    });
  });

  it("tells a change from a decision that changed nothing", () => {
    expect(occurrenceSavedState(true)).toEqual({
      status: "saved",
      message: occurrenceMessages.saved,
    });
    expect(occurrenceSavedState(false)).toEqual({
      status: "saved",
      message: occurrenceMessages.unchanged,
    });
  });
});

describe("match states", () => {
  it("say why a match was refused and what a match did", () => {
    expect(occurrenceErrorState("transaction-taken", "PLN")).toEqual({
      status: "error",
      message: occurrenceMessages.transactionTaken,
    });
    expect(occurrenceErrorState("already-matched", "PLN")).toEqual(
      occurrenceErrorState("matched", "PLN"),
    );
    expect(occurrenceErrorState("not-candidate", "PLN").status).toBe("error");
    expect(matchSavedState("matched")).toEqual({
      status: "saved",
      message: occurrenceMessages.matchConfirmed,
    });
    expect(matchSavedState("dismissed", false)).toEqual({
      status: "saved",
      message: occurrenceMessages.unchanged,
    });
  });

  it("say how far a payment is from its due date", () => {
    expect(dayDifferenceText(0)).toBe("w terminie");
    expect(dayDifferenceText(1)).toBe("1 dzień po terminie");
    expect(dayDifferenceText(-3)).toBe("3 dni przed terminem");
    expect(dayDifferenceText(5)).toBe("5 dni po terminie");
  });
});
