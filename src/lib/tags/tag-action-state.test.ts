import { describe, expect, it } from "vitest";

import { TagIdSchema } from "@/lib/ids";
import {
  type TransactionTagsActionProblem,
  transactionTagsErrorState,
  transactionTagsSavedState,
} from "@/lib/tags/tag-action-state";
import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  NOT_FOUND_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "@/lib/transactions/approval-action-state";

const tags = [
  {
    id: TagIdSchema.parse("01900000-0000-7000-8000-000000000001"),
    name: "wyjazd A",
    color: "tag_1" as const,
  },
];

describe("the answer of a saved change of tags", () => {
  it.each([
    ["add", true, "Dodano tag „wyjazd A”."],
    ["add", false, "Bez zmian: transakcja ma już tag „wyjazd A”."],
    ["remove", true, "Zdjęto tag „wyjazd A”."],
    ["remove", false, "Bez zmian: transakcja nie ma tagu „wyjazd A”."],
  ] as const)("says what %s did (changed: %s) and gives the tags", (change, changed, message) => {
    expect(transactionTagsSavedState(change, { name: "wyjazd A", changed, tags })).toEqual({
      status: "saved",
      message,
      tags,
    });
  });
});

describe("the answer of a refused change of tags", () => {
  it.each<[TransactionTagsActionProblem, string]>([
    ["tag-missing", "Wybierz tag z listy albo wpisz nazwę nowego."],
    ["name-required", "Podaj nazwę tagu."],
    ["name-too-long", "Nazwa tagu może mieć najwyżej 60 znaków."],
  ])("ties %s to the field", (problem, message) => {
    expect(transactionTagsErrorState(problem)).toEqual({ status: "error", message, field: "tag" });
  });

  it.each<[TransactionTagsActionProblem, string]>([
    ["tag-not-found", "Nie ma już tego tagu. Odśwież stronę."],
    ["transaction-not-found", NOT_FOUND_MESSAGE],
    ["database-not-configured", DATABASE_NOT_CONFIGURED_MESSAGE],
    ["write-failed", WRITE_FAILED_MESSAGE],
  ])("ties %s to no field", (problem, message) => {
    expect(transactionTagsErrorState(problem)).toEqual({ status: "error", message });
  });
});
