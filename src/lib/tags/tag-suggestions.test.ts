import { describe, expect, it } from "vitest";

import { TagIdSchema } from "@/lib/ids";
import { TAG_NAME_MAX_LENGTH } from "@/lib/tags/tag-name";
import {
  noTagSuggestionReason,
  TAG_SUGGESTION_LIMIT,
  tagSuggestionsFor,
} from "@/lib/tags/tag-suggestions";

const tag = (n: number, name: string) => ({
  id: TagIdSchema.parse(`01900000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`),
  name,
});

const tripA = tag(1, "wyjazd A");
const tripB = tag(2, "wyjazd B 2026");
const repair = tag(3, "remont łazienki");
const tags = [tripB, repair, tripA];

const names = (text: string, chosen: readonly { id: typeof tripA.id }[] = [], from = tags) =>
  tagSuggestionsFor(from, chosen.map((each) => each.id), text).tags.map((each) => each.name);
const create = (text: string, chosen: readonly { id: typeof tripA.id }[] = []) =>
  tagSuggestionsFor(tags, chosen.map((each) => each.id), text).create;

describe("the tags suggested for a text", () => {
  it("finds a fragment from the middle of a word, in Polish order", () => {
    expect(names("jazd")).toEqual(["wyjazd A", "wyjazd B 2026"]);
  });

  it("finds a name typed without Polish diacritics, in another case or with more spaces", () => {
    expect(names("LAZIENKI")).toEqual(["remont łazienki"]);
    expect(names("  wyjazd   a ")).toEqual(["wyjazd A"]);
  });

  it("suggests every tag for an empty text", () => {
    expect(names("")).toEqual(["remont łazienki", "wyjazd A", "wyjazd B 2026"]);
  });

  it("leaves out the chosen tags", () => {
    expect(names("jazd", [tripA])).toEqual(["wyjazd B 2026"]);
    expect(names("", [tripA, tripB, repair])).toEqual([]);
  });

  it("gives no more than the limit, the tag of exactly the typed name among them", () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      tag(10 + index, `a${String(index).padStart(2, "0")} dom`),
    );
    expect(names("dom", [], many)).toEqual(
      many.slice(0, TAG_SUGGESTION_LIMIT).map((each) => each.name),
    );
    expect(names("dom", [], [...many, tag(30, "Dom")])).toEqual([
      ...many.slice(0, TAG_SUGGESTION_LIMIT - 1).map((each) => each.name),
      "Dom",
    ]);
  });
});

describe("the new tag offered for a text", () => {
  it("offers the normalised name, also next to tags that contain it", () => {
    expect(create("  wyjazd   C ")).toBe("wyjazd C");
    expect(create("wyj")).toBe("wyj");
  });

  it("offers none for a name whose key a tag has, chosen or not", () => {
    expect(create("Wyjazd a")).toBeNull();
    expect(create("remont lazienki")).toBeNull();
    expect(create("wyjazd A", [tripA])).toBeNull();
  });

  it("offers none for the name of a new tag chosen already", () => {
    expect(tagSuggestionsFor(tags, [], "Wyjazd  c", ["wyjazd C"]).create).toBeNull();
    expect(tagSuggestionsFor(tags, [], "wyjazd D", ["wyjazd C"]).create).toBe("wyjazd D");
  });

  it("offers none for a text that is no name", () => {
    expect(create("")).toBeNull();
    expect(create("   ")).toBeNull();
    expect(create("x".repeat(TAG_NAME_MAX_LENGTH))).not.toBeNull();
    expect(create("x".repeat(TAG_NAME_MAX_LENGTH + 1))).toBeNull();
  });
});

describe("the reason of an empty list", () => {
  it("names a chosen tag, a name that is too long, and no match", () => {
    expect(noTagSuggestionReason(tags, [tripA.id], "WYJAZD a")).toBe("chosen");
    expect(noTagSuggestionReason(tags, [], "x".repeat(TAG_NAME_MAX_LENGTH + 1))).toBe(
      "name-too-long",
    );
    expect(noTagSuggestionReason(tags, [], "nic takiego")).toBe("no-match");
  });

  it("names a new tag chosen already", () => {
    expect(noTagSuggestionReason(tags, [], "Wyjazd c", ["wyjazd C"])).toBe("chosen");
    expect(noTagSuggestionReason(tags, [], "wyjazd D", ["wyjazd C"])).toBe("no-match");
  });

  it("gives none for a text without a name in it", () => {
    expect(noTagSuggestionReason(tags, [], "  ")).toBeNull();
  });
});
