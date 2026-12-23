import { describe, expect, it } from "vitest";

import { tagPageTexts } from "@/i18n/pl";
import { TagIdSchema } from "@/lib/ids";
import {
  type BulkTagsActionProblem,
  bulkTagsErrorState,
  TAG_NAME_INPUT_MAX_LENGTH,
  type TagFormActionProblem,
  tagFormErrorState,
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

describe("the answer of a refused form of the page of a tag", () => {
  it.each<[TagFormActionProblem, string]>([
    ["name-required", "Podaj nazwę tagu."],
    ["name-too-long", "Nazwa tagu może mieć najwyżej 60 znaków."],
    ["name-taken", "Jest już tag o tej nazwie. Wielkość liter i polskie znaki nie mają znaczenia."],
  ])("ties %s to the name and sends it back", (problem, message) => {
    expect(tagFormErrorState(problem, { name: "Wyjazd a" })).toEqual({
      status: "error",
      message,
      field: "name",
      name: "Wyjazd a",
    });
  });

  it("sends back at most one unit more than the longest allowed name takes", () => {
    const state = tagFormErrorState("name-too-long", { name: "x".repeat(5000) });
    expect(state.status === "error" ? state.name : undefined).toHaveLength(
      TAG_NAME_INPUT_MAX_LENGTH,
    );
  });

  it("ties a refused colour to its field, and keeps the choice only while it can be made", () => {
    expect(tagFormErrorState("color-missing")).toEqual({
      status: "error",
      message: "Wybierz kolor z listy.",
      field: "color",
    });
    expect(tagFormErrorState("color-taken", { color: "tag_2" })).toEqual({
      status: "error",
      message: "Ten kolor ma już inny tag. Wybierz wolny.",
      field: "color",
    });
    expect(tagFormErrorState("write-failed", { color: "tag_2" })).toEqual({
      status: "error",
      message: WRITE_FAILED_MESSAGE,
      color: "tag_2",
    });
  });

  it.each<[TagFormActionProblem, string]>([
    [
      "count-changed",
      "Liczba transakcji z tym tagiem zmieniła się od otwarcia tej strony. Sprawdź nową liczbę i potwierdź jeszcze raz.",
    ],
    ["not-found", "Nie ma już tego tagu. Odśwież stronę."],
    ["database-not-configured", DATABASE_NOT_CONFIGURED_MESSAGE],
  ])("ties %s to no field", (problem, message) => {
    expect(tagFormErrorState(problem)).toEqual({ status: "error", message });
  });
});

describe("the answer of a refused change of the tags of many transactions", () => {
  it.each<[BulkTagsActionProblem, string]>([
    ["no-tags", "Wybierz co najmniej jeden tag."],
    ["too-many-tags", "Naraz można wybrać najwyżej 20 tagów."],
    [
      "tag-not-found",
      "Któregoś z wybranych tagów już nie ma, więc zniknął z wyboru. Sprawdź pozostałe i potwierdź jeszcze raz.",
    ],
    ["name-required", "Podaj nazwę tagu."],
    ["name-too-long", "Nazwa tagu może mieć najwyżej 60 znaków."],
  ])("ties %s to the field of the tags", (problem, message) => {
    expect(bulkTagsErrorState(problem)).toEqual({ status: "error", message, field: "tags" });
  });

  it.each<[BulkTagsActionProblem, string]>([
    [
      "count-changed",
      "Liczba transakcji zmieniła się od otwarcia tej strony. Sprawdź nową liczbę i potwierdź jeszcze raz.",
    ],
    ["nothing-selected", "Nie ma transakcji do zmiany tagów."],
    ["change-missing", "Wybierz, czy dodać tagi, czy je zdjąć."],
    ["database-not-configured", DATABASE_NOT_CONFIGURED_MESSAGE],
    ["write-failed", WRITE_FAILED_MESSAGE],
  ])("ties %s to no field", (problem, message) => {
    expect(bulkTagsErrorState(problem)).toEqual({ status: "error", message });
  });
});

describe("the texts of the page of a tag", () => {
  it("ask about the deletion and count the transactions in the right form", () => {
    expect([0, 1, 3, 30].map(tagPageTexts.question)).toEqual([
      "Żadna transakcja nie ma tego tagu. Usunąć go?",
      "Tag zniknie z 1 transakcji. Usunąć go?",
      "Tag zniknie z 3 transakcji. Usunąć go?",
      "Tag zniknie z 30 transakcji. Usunąć go?",
    ]);
    expect([0, 1, 3, 12, 22].map(tagPageTexts.count)).toEqual([
      "Bez transakcji",
      "1 transakcja",
      "3 transakcje",
      "12 transakcji",
      "22 transakcje",
    ]);
  });

  it("name the first tag of a taken colour and the number of the others", () => {
    expect(tagPageTexts.colorTaken(["wyjazd A"])).toBe("Ma go tag „wyjazd A”");
    expect(tagPageTexts.colorTaken(["wyjazd A", "remont"])).toBe("Ma go tag „wyjazd A” i 1 inny");
    expect(tagPageTexts.colorTaken(["a", "b", "c", "d"])).toBe("Ma go tag „a” i 3 inne");
  });
});
