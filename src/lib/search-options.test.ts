import { describe, expect, it } from "vitest";

import { findSearchOption, type SearchGroup, searchGroups } from "@/lib/search-options";

// Made-up options of one plain list, one of them unavailable with its reason.
const groups: SearchGroup[] = [
  {
    options: [
      { value: "1", label: "Kategoria B" },
      { value: "2", label: "Kategoria A", unavailable: "ma etykiety i własne transakcje" },
      { value: "3", label: "Kategoria C" },
    ],
  },
];

describe("searchGroups", () => {
  it("keeps an unavailable option, with its reason, when the search matches its label", () => {
    expect(searchGroups(groups, "goria a")).toEqual([
      {
        options: [
          { value: "2", label: "Kategoria A", unavailable: "ma etykiety i własne transakcje" },
        ],
      },
    ]);
    expect(searchGroups(groups, "")[0].options).toHaveLength(3);
  });

  it("does not match an option by its reason", () => {
    expect(searchGroups(groups, "etykiety")).toEqual([]);
    expect(searchGroups(groups, "transakcje")).toEqual([]);
  });
});

describe("findSearchOption", () => {
  it("finds an unavailable option by its value, with its reason", () => {
    expect(findSearchOption(groups, "2")).toEqual({
      value: "2",
      label: "Kategoria A",
      unavailable: "ma etykiety i własne transakcje",
    });
    expect(findSearchOption(groups, "4")).toBeUndefined();
    expect(findSearchOption(groups, undefined)).toBeUndefined();
  });
});
