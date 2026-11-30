import { describe, expect, it } from "vitest";

import { subcategoryCountName } from "@/i18n/pl";

describe("subcategoryCountName", () => {
  it.each([
    [0, "Bez podkategorii"],
    [1, "1 podkategoria"],
    [2, "2 podkategorie"],
    [4, "4 podkategorie"],
    [5, "5 podkategorii"],
    [12, "12 podkategorii"],
    [14, "14 podkategorii"],
    [21, "21 podkategorii"],
    [22, "22 podkategorie"],
    [112, "112 podkategorii"],
  ])("names %i subcategories in the Polish plural form", (count, name) => {
    expect(subcategoryCountName(count)).toBe(name);
  });
});
