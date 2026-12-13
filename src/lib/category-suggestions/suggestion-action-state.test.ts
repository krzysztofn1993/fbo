import { describe, expect, it } from "vitest";

import { categorySuggestionErrors } from "@/i18n/pl";
import {
  suggestionErrorState,
  suggestionProblemMessage,
} from "@/lib/category-suggestions/suggestion-action-state";

describe("suggestion action states", () => {
  it("tells a target that changed since the list was read apart from a stale page", () => {
    expect(suggestionProblemMessage("target-changed")).toBe(
      "Podpowiedź zmieniła się od wczytania listy. Sprawdź nową podpowiedź i zatwierdź ją jeszcze raz.",
    );
    expect(suggestionProblemMessage("target-changed")).not.toBe(categorySuggestionErrors.stale);
    expect(suggestionErrorState("target-changed")).toEqual({
      status: "error",
      message: categorySuggestionErrors.targetChanged,
    });
  });
});
