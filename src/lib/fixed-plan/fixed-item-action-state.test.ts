import { describe, expect, it } from "vitest";

import { fixedItemFieldMessages, fixedItemMessages, occurrenceMessages } from "@/i18n/pl";
import {
  fixedItemErrorState,
  fixedItemFieldMessage,
  fixedItemInvalidState,
  fixedItemSavedState,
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
