import { describe, expect, it } from "vitest";

import { checkTagName, compareTags, TAG_NAME_MAX_LENGTH, tagNameKey } from "@/lib/tags/tag-name";

describe("checkTagName", () => {
  it("trims the name, makes inner white space one space and keeps the case", () => {
    expect(checkTagName("  Wyjazd \t\n A\u00a0 2026 ")).toEqual({ ok: true, name: "Wyjazd A 2026" });
  });

  it("gives the composed form of a letter typed with a combining mark", () => {
    expect(checkTagName("wyjazd z\u0307")).toEqual({ ok: true, name: "wyjazd \u017c" });
  });

  it("refuses a blank name and one of combining marks alone", () => {
    for (const text of ["", "   ", "\t\n", "\u0301", " \u0301\u0307 "]) {
      expect(checkTagName(text), JSON.stringify(text)).toEqual({
        ok: false,
        reason: "name-required",
      });
    }
  });

  it("takes 60 characters and refuses 61, counting an emoji as one", () => {
    for (const character of ["a", "ż", "🏖"]) {
      const longest = character.repeat(TAG_NAME_MAX_LENGTH);
      expect(checkTagName(longest), character).toEqual({ ok: true, name: longest });
      expect(checkTagName(` ${longest} `), character).toEqual({ ok: true, name: longest });
      expect(checkTagName(longest + character), character).toEqual({
        ok: false,
        reason: "name-too-long",
      });
    }
  });
});

describe("tagNameKey", () => {
  it("is one for names that differ only in case, Polish diacritics and white space", () => {
    expect(tagNameKey("Wyjazd Ł")).toBe("wyjazd l");
    expect(tagNameKey(" wyjazd  l")).toBe("wyjazd l");
    expect(tagNameKey("ZAŻÓŁĆ GĘŚLĄ JAŹŃ")).toBe(tagNameKey("zazolc gesla jazn"));
    expect(tagNameKey("wyjazd A")).not.toBe(tagNameKey("wyjazd B"));
  });
});

describe("compareTags", () => {
  it("orders by name in Polish order, then by ID", () => {
    const tags = [
      { id: "4", name: "żaglówka" },
      { id: "3", name: "remont" },
      { id: "2", name: "łódka" },
      { id: "1", name: "remont" },
      { id: "5", name: "lato" },
    ];
    expect([...tags].sort(compareTags).map((tag) => `${tag.name} ${tag.id}`)).toEqual([
      "lato 5",
      "łódka 2",
      "remont 1",
      "remont 3",
      "żaglówka 4",
    ]);
  });
});
