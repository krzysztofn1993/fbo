import { describe, expect, it } from "vitest";

import {
  accountCountName,
  historyEntryCountName,
  personInUseText,
  subcategoryCountName,
} from "@/i18n/pl";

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

describe("historyEntryCountName", () => {
  it.each([
    [1, "1 wpis"],
    [2, "2 wpisy"],
    [4, "4 wpisy"],
    [5, "5 wpisów"],
    [12, "12 wpisów"],
    [14, "14 wpisów"],
    [22, "22 wpisy"],
    [25, "25 wpisów"],
  ])("names %i entries in the Polish plural form", (count, name) => {
    expect(historyEntryCountName(count)).toBe(name);
  });
});

describe("accountCountName", () => {
  it.each([
    [0, "Bez kont"],
    [1, "1 konto"],
    [2, "2 konta"],
    [4, "4 konta"],
    [5, "5 kont"],
    [12, "12 kont"],
    [21, "21 kont"],
    [22, "22 konta"],
  ])("names %i accounts %j", (count, name) => {
    expect(accountCountName(count)).toBe(name);
  });
});

describe("personInUseText", () => {
  it.each([
    [1, "do 1 konta,"],
    [2, "do 2 kont,"],
    [5, "do 5 kont,"],
    [22, "do 22 kont,"],
  ])("names %i accounts in the genitive", (count, fragment) => {
    expect(personInUseText(count)).toContain(fragment);
  });
});
