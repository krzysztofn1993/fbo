import { describe, expect, it } from "vitest";

import {
  initialSplitActionState,
  splitAnswer,
  splitErrorState,
  splitProblemsState,
  splitSavedState,
} from "@/lib/transactions/split-action-state";

describe("split action states", () => {
  it("starts idle", () => {
    expect(initialSplitActionState).toEqual({ status: "idle" });
  });

  it("reports each outcome of a save as saved, with its own message", () => {
    expect(splitSavedState("saved")).toEqual({
      status: "saved",
      message: "Podział został zapisany i zatwierdzony.",
    });
    expect(splitSavedState("unchanged")).toEqual({
      status: "saved",
      message: "Bez zmian: ten podział jest już zatwierdzony.",
    });
    expect(splitSavedState("parts-merged")).toEqual({
      status: "saved",
      message: "Połączono części.",
    });
    expect(splitSavedState("parts-regrouped")).toEqual({
      status: "saved",
      message: "Zapisano nowy układ części. Klasyfikacja się nie zmieniła.",
    });
  });

  it("gives every problem of the request a general message and no field", () => {
    const messages = {
      stale: "Transakcja zmieniła się w międzyczasie. Odśwież stronę.",
      "not-found": "Nie ma już takiej transakcji.",
      "form-invalid": "Odśwież stronę i spróbuj ponownie.",
      "database-not-configured": "Baza danych nie jest skonfigurowana.",
      "write-failed": "Nie udało się zapisać. Spróbuj ponownie.",
    } as const;
    for (const [problem, message] of Object.entries(messages)) {
      expect(splitErrorState(problem as keyof typeof messages)).toEqual({
        status: "error",
        message,
        problems: [],
      });
    }
  });

  it("puts each problem of a part at its part and field", () => {
    expect(
      splitProblemsState(
        [
          { part: 0, field: "categoryId", reason: "category-missing" },
          { part: 0, field: "amount", reason: "amount-missing" },
          { part: 1, field: "categoryId", reason: "category-not-selectable" },
          { part: 1, field: "label", reason: "label-required" },
          { part: 1, field: "amount", reason: "amount-invalid" },
          { part: 2, field: "label", reason: "label-too-long" },
          { part: 2, field: "amount", reason: "amount-zero" },
          { part: 3, field: "amount", reason: "amount-too-precise" },
        ],
        "PLN",
      ),
    ).toEqual({
      status: "error",
      problems: [
        { part: 0, field: "categoryId", message: "Wybierz kategorię z listy." },
        { part: 0, field: "amount", message: "Wpisz kwotę, np. 70,00." },
        { part: 1, field: "categoryId", message: "Wybierz kategorię z listy." },
        { part: 1, field: "label", message: "Podaj etykietę." },
        { part: 1, field: "amount", message: "Wpisz kwotę, np. 70,00." },
        { part: 2, field: "label", message: "Etykieta może mieć najwyżej 200 znaków." },
        { part: 2, field: "amount", message: "Część nie może mieć kwoty 0." },
        { part: 3, field: "amount", message: "Kwota może mieć najwyżej 2 miejsca po przecinku." },
      ],
    });
  });

  it("names the decimal places of the currency for an amount too precise", () => {
    const tooPrecise = [{ part: 0, field: "amount", reason: "amount-too-precise" }] as const;
    const message = (currency: string) => {
      const state = splitProblemsState(tooPrecise, currency);
      return state.status === "error" ? state.problems[0]?.message : undefined;
    };
    expect(message("PLN")).toBe("Kwota może mieć najwyżej 2 miejsca po przecinku.");
    expect(message("KWD")).toBe("Kwota może mieć najwyżej 3 miejsca po przecinku.");
    expect(message("JPY")).toBe("Kwota musi być liczbą całkowitą.");
  });

  it("tells the problems of the whole split above the parts, next to those of a part", () => {
    expect(splitProblemsState([{ reason: "total-mismatch" }], "PLN")).toEqual({
      status: "error",
      message: "Części muszą sumować się do kwoty transakcji.",
      problems: [],
    });
    expect(
      splitProblemsState(
        [{ part: 1, field: "amount", reason: "amount-zero" }, { reason: "kinds-mixed" }],
        "PLN",
      ),
    ).toEqual({
      status: "error",
      message: "Podział nie może łączyć przychodu z wydatkiem ani zawierać transferu.",
      problems: [{ part: 1, field: "amount", message: "Część nie może mieć kwoty 0." }],
    });
    expect(
      splitProblemsState([{ reason: "total-mismatch" }, { reason: "kinds-mixed" }], "PLN"),
    ).toEqual({
      status: "error",
      message:
        "Części muszą sumować się do kwoty transakcji. Podział nie może łączyć przychodu z wydatkiem ani zawierać transferu.",
      problems: [],
    });
  });

  it("asks to reload for a split without parts, which the editor never sends", () => {
    expect(splitProblemsState([{ reason: "no-parts" }], "PLN")).toEqual({
      status: "error",
      message: "Odśwież stronę i spróbuj ponownie.",
      problems: [],
    });
  });
});

describe("splitAnswer", () => {
  it("shows nothing before the first save", () => {
    expect(splitAnswer(initialSplitActionState)).toBeNull();
  });

  it("shows a save that went through as a success with its message", () => {
    expect(splitAnswer(splitSavedState("parts-merged"))).toEqual({
      tone: "success",
      message: "Połączono części.",
    });
  });

  it("shows the refusal of the whole split as an error with its message", () => {
    expect(splitAnswer(splitErrorState("stale"))).toEqual({
      tone: "error",
      message: "Transakcja zmieniła się w międzyczasie. Odśwież stronę.",
    });
  });

  it("points to the fields of the parts when only they were refused", () => {
    const state = splitProblemsState(
      [{ part: 0, field: "label", reason: "label-required" }],
      "PLN",
    );
    expect(splitAnswer(state)).toEqual({
      tone: "error",
      message: "Popraw zaznaczone pola części.",
    });
  });
});
