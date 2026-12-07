import { describe, expect, it } from "vitest";

import { labelSuggestionsFor, MAX_LABEL_SUGGESTIONS } from "@/lib/catalog/label-suggestions";

const LABELS = ["Etykieta pierwsza", "Żółta etykieta", "Inna", "etykieta trzecia"];

describe("labelSuggestionsFor", () => {
  it("keeps every label, in order, for an empty text", () => {
    expect(labelSuggestionsFor(LABELS, "")).toEqual(LABELS);
    expect(labelSuggestionsFor(LABELS, "  ")).toEqual(LABELS);
  });

  it("keeps the labels with the text anywhere, without case or diacritics", () => {
    expect(labelSuggestionsFor(LABELS, "ETYK")).toEqual([
      "Etykieta pierwsza",
      "Żółta etykieta",
      "etykieta trzecia",
    ]);
    expect(labelSuggestionsFor(LABELS, "zolta")).toEqual(["Żółta etykieta"]);
  });

  it("leaves out the label typed in full, in any case", () => {
    expect(labelSuggestionsFor(LABELS, " inna ")).toEqual([]);
    expect(labelSuggestionsFor(LABELS, "ETYKIETA TRZECIA")).toEqual([]);
  });

  it("shows at most the limit", () => {
    const many = Array.from({ length: MAX_LABEL_SUGGESTIONS + 3 }, (_, index) => `Etykieta ${index}`);
    expect(labelSuggestionsFor(many, "")).toHaveLength(MAX_LABEL_SUGGESTIONS);
  });

  it("suggests nothing when no label matches", () => {
    expect(labelSuggestionsFor(LABELS, "brak")).toEqual([]);
  });
});
