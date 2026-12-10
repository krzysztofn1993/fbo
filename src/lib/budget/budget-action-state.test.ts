import { describe, expect, it } from "vitest";

import {
  budgetPlanErrorState,
  budgetPlanFieldMessage,
  budgetPlanInvalidState,
  budgetPlanSavedState,
} from "@/lib/budget/budget-action-state";

describe("the answers to a save of the plan of a month", () => {
  it("says whether the plan changed", () => {
    expect(budgetPlanSavedState(true)).toEqual({
      status: "saved",
      message: "Plan zapisany.",
      changed: true,
    });
    expect(budgetPlanSavedState(false)).toEqual({
      status: "saved",
      message: "Bez zmian: plan jest już taki.",
      changed: false,
    });
  });

  it("asks to refresh a plan changed meanwhile, without a field", () => {
    expect(budgetPlanErrorState("stale")).toEqual({
      status: "error",
      message: "Plan zmienił się w międzyczasie. Odśwież stronę, żeby zobaczyć aktualny.",
      problems: [],
    });
    expect(budgetPlanErrorState("write-failed")).toEqual({
      status: "error",
      message: "Nie udało się zapisać. Spróbuj ponownie.",
      problems: [],
    });
  });

  it("puts each refused field at its item, in the order of the items", () => {
    expect(
      budgetPlanInvalidState(
        [
          { index: 2, field: "label", reason: "duplicate-item" },
          { index: 0, field: "amount", reason: "amount-too-precise" },
        ],
        "PLN",
      ),
    ).toEqual({
      status: "error",
      message: "Popraw zaznaczone pola i zapisz plan jeszcze raz.",
      problems: [
        { index: 0, field: "amount", message: "Kwota może mieć najwyżej 2 miejsca po przecinku." },
        {
          index: 2,
          field: "label",
          message: "Ta kategoria z tą etykietą jest już w planie. Zmień tamtą pozycję.",
        },
      ],
    });
  });

  it("names every reason of a field in Polish", () => {
    for (const reason of [
      "category-not-plannable",
      "label-required",
      "label-too-long",
      "duplicate-item",
      "amount-missing",
      "amount-invalid",
      "amount-too-precise",
      "lookback-invalid",
      "note-too-long",
    ] as const) {
      expect(budgetPlanFieldMessage(reason, "JPY"), reason).not.toBe("");
    }
    expect(budgetPlanFieldMessage("amount-too-precise", "JPY")).toBe(
      "Kwota musi być liczbą całkowitą.",
    );
  });
});
