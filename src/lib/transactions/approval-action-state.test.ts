import { describe, expect, it } from "vitest";

import {
  approvalErrorState,
  approvalSavedState,
  approvalUnchangedState,
  initialApprovalActionState,
  withdrawalSavedState,
} from "@/lib/transactions/approval-action-state";

describe("approval action states", () => {
  it("starts idle and reports a write as saved", () => {
    expect(initialApprovalActionState).toEqual({ status: "idle" });
    expect(approvalSavedState()).toEqual({
      status: "saved",
      message: "Klasyfikacja została zatwierdzona.",
    });
  });

  it("reports a withdrawal as saved, with its own message", () => {
    expect(withdrawalSavedState()).toEqual({
      status: "saved",
      message: "Zatwierdzenie zostało cofnięte.",
    });
  });

  it("reports an approval that changed nothing as saved, saying so", () => {
    expect(approvalUnchangedState()).toEqual({
      status: "saved",
      message: "Bez zmian: ta kategoria jest już zatwierdzona.",
    });
  });

  it("tells a stale form to reload the page, naming no field", () => {
    for (const kind of ["approve-category", "approve-parts", "withdraw-approval"] as const) {
      expect(approvalErrorState(kind, "stale")).toEqual({
        status: "error",
        message: "Transakcja zmieniła się w międzyczasie. Odśwież stronę.",
      });
    }
  });

  it("asks to try again after a failed write, keeping the typed label", () => {
    expect(approvalErrorState("approve-category", "write-failed", "etykieta 1")).toEqual({
      status: "error",
      message: "Nie udało się zapisać. Spróbuj ponownie.",
      label: "etykieta 1",
    });
    expect(approvalErrorState("approve-parts", "write-failed")).toEqual({
      status: "error",
      message: "Nie udało się zapisać. Spróbuj ponownie.",
    });
  });

  it("marks the label field and sends the typed label back", () => {
    expect(approvalErrorState("approve-category", "label-required", "  ")).toEqual({
      status: "error",
      message: "Podaj etykietę.",
      field: "label",
      label: "  ",
    });
    expect(approvalErrorState("approve-category", "label-too-long", "x".repeat(201))).toEqual({
      status: "error",
      message: "Etykieta może mieć najwyżej 200 znaków.",
      field: "label",
      label: "x".repeat(201),
    });
  });

  it("sends back no more of a label than shows it is too long", () => {
    expect(approvalErrorState("approve-category", "label-too-long", "x".repeat(5000))).toEqual({
      status: "error",
      message: "Etykieta może mieć najwyżej 200 znaków.",
      field: "label",
      label: "x".repeat(201),
    });
  });

  it("asks for a category from the list when choosing one, marking its field", () => {
    for (const problem of [
      "category-missing",
      "category-not-found",
      "category-not-selectable",
    ] as const) {
      expect(approvalErrorState("approve-category", problem, "etykieta 1")).toEqual({
        status: "error",
        message: "Wybierz kategorię z listy.",
        field: "categoryId",
        label: "etykieta 1",
      });
    }
  });

  it("asks for a reporting class from the list, marking its field", () => {
    expect(approvalErrorState("approve-category", "reporting-class-missing", "etykieta 1")).toEqual({
      status: "error",
      message: "Wybierz klasę z listy.",
      field: "reportingClass",
      label: "etykieta 1",
    });
  });

  it("asks for another category when the parts cannot be approved as they are", () => {
    expect(approvalErrorState("approve-parts", "category-not-selectable")).toEqual({
      status: "error",
      message: "Kategorii tej transakcji nie można zatwierdzić. Wybierz inną.",
    });
  });

  it("names no field in an error of approving the parts, which has no fields", () => {
    expect(approvalErrorState("approve-parts", "label-required")).toEqual({
      status: "error",
      message: "Podaj etykietę.",
    });
  });

  it("reports a missing transaction, a split and a missing database", () => {
    expect(approvalErrorState("approve-parts", "not-found")).toEqual({
      status: "error",
      message: "Nie ma już takiej transakcji.",
    });
    for (const problem of ["not-approvable", "split-not-editable"] as const) {
      expect(approvalErrorState("approve-category", problem)).toEqual({
        status: "error",
        message: "Tej transakcji nie da się zatwierdzić bez zmiany podziału.",
      });
    }
    expect(approvalErrorState("approve-category", "database-not-configured")).toEqual({
      status: "error",
      message: "Baza danych nie jest skonfigurowana.",
    });
  });

  it("gives every refusal of a withdrawal a message, naming no field", () => {
    const messages = {
      "not-approved": "Ta transakcja nie jest już zatwierdzona. Odśwież stronę.",
      "not-reapprovable":
        "Tej transakcji nie da się tu ponownie zatwierdzić bez zmian, więc nie można cofnąć jej zatwierdzenia.",
      stale: "Transakcja zmieniła się w międzyczasie. Odśwież stronę.",
      "not-found": "Nie ma już takiej transakcji.",
      "database-not-configured": "Baza danych nie jest skonfigurowana.",
      "write-failed": "Nie udało się zapisać. Spróbuj ponownie.",
    } as const;
    for (const [problem, message] of Object.entries(messages)) {
      expect(approvalErrorState("withdraw-approval", problem as keyof typeof messages)).toEqual({
        status: "error",
        message,
      });
    }
  });
});
