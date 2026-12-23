import { describe, expect, it } from "vitest";

import { historyAreaNames, historyEntryKindNames, wholeHistoryAreaName } from "@/i18n/pl";
import {
  historyOperationOptions,
  historyOperationValue,
} from "@/lib/history/operation-options";
import { searchGroups, withEmptyOption } from "@/lib/search-options";

const groups = historyOperationOptions({
  areas: historyAreaNames,
  kinds: historyEntryKindNames,
  wholeArea: wholeHistoryAreaName,
});

/** The headings and the labels of the options, group by group. */
function shape(shown: ReturnType<typeof searchGroups>) {
  return shown.map((group) => ({
    heading: group.heading,
    labels: group.options.map((option) => option.label),
  }));
}

describe("historyOperationOptions", () => {
  it("groups the kinds under their areas in the order of the areas, the whole area first", () => {
    expect(shape(groups)).toEqual([
      {
        heading: "Klasyfikacja",
        labels: [
          "Wszystkie w tym obszarze",
          "Przypisano kategorię",
          "Zmieniono klasyfikację",
          "Zatwierdzono podpowiedź",
          "Cofnięto zatwierdzenie",
          "Zapisano podział",
        ],
      },
      {
        heading: "Konta i kategorie",
        labels: [
          "Wszystkie w tym obszarze",
          "Dodano osobę",
          "Zmieniono nazwę osoby",
          "Usunięto osobę",
          "Dodano konto",
          "Zmieniono konto",
          "Usunięto konto",
          "Scalono konta",
          "Ujednolicono pisownię etykiet",
          "Dodano kategorię",
          "Zmieniono kategorię",
          "Zmieniono kolejność kategorii",
          "Włączono etykiety kategorii",
          "Wyłączono etykiety kategorii",
          "Usunięto kategorię",
          "Zmieniono nazwę etykiety",
          "Przeniesiono kategorię",
          "Scalono kategorie",
          "Dodano tag",
          "Zmieniono nazwę tagu",
          "Zmieniono kolor tagu",
          "Usunięto tag",
        ],
      },
      {
        heading: "Transakcje",
        labels: [
          "Wszystkie w tym obszarze",
          "Zmieniono osobę transakcji",
          "Zmieniono zakres transakcji",
          "Zmieniono komentarz transakcji",
          "Przeniesiono na inne konto",
          "Dodano transakcję",
          "Poprawiono transakcję",
          "Usunięto transakcję",
          "Zmieniono tagi transakcji",
        ],
      },
      {
        heading: "Reguły",
        labels: ["Wszystkie w tym obszarze", "Dodano regułę", "Usunięto regułę"],
      },
      {
        heading: "Połączenie z bankiem",
        labels: [
          "Wszystkie w tym obszarze",
          "Połączono bank",
          "Przypisano konta banku",
          "Pobrano operacje z banku",
          "Rozstrzygnięto operację z banku",
          "Usunięto połączenie z bankiem",
          "Odnowiono zgodę banku",
        ],
      },
      {
        heading: "Salda",
        labels: [
          "Wszystkie w tym obszarze",
          "Wpisano saldo otwarcia",
          "Przyjęto wyliczone saldo",
          "Zostawiono wpisane saldo",
          "Usunięto saldo otwarcia",
        ],
      },
      {
        heading: "Planowanie",
        labels: [
          "Wszystkie w tym obszarze",
          "Zapisano plan budżetu",
          "Dodano stałą pozycję",
          "Zmieniono stałą pozycję",
          "Zakończono stałą pozycję",
          "Usunięto stałą pozycję",
          "Zmieniono wystąpienie stałej pozycji",
          "Dopasowano transakcję do stałej pozycji",
          "Cofnięto dopasowanie do stałej pozycji",
          "Odrzucono podpowiedź do stałej pozycji",
        ],
      },
      {
        heading: "Migracja",
        labels: ["Wszystkie w tym obszarze", "Przeniesiono dane ze starej wersji"],
      },
    ]);
  });

  it("leaves out the areas without kinds", () => {
    expect(groups.map((group) => group.heading)).not.toContain(historyAreaNames.chat);
  });

  it("gives the values the filters read, and names a chosen area by the area", () => {
    const [classification, , , , , , , migration] = groups;
    expect(classification.options[0]).toEqual({
      value: "area:classification",
      label: "Wszystkie w tym obszarze",
      searchText: "Klasyfikacja",
      chosenLabel: "Klasyfikacja",
    });
    expect(classification.options[1]).toEqual({
      value: "kind:classification_assigned",
      label: "Przypisano kategorię",
    });
    expect(migration.options.map((option) => option.value)).toEqual([
      "area:migration",
      "kind:legacy_data_migrated",
    ]);
  });
});

describe("searchGroups over the operations", () => {
  it("finds a fragment inside a word and keeps only the groups with a match", () => {
    expect(shape(searchGroups(groups, "twierdz"))).toEqual([
      { heading: "Klasyfikacja", labels: ["Zatwierdzono podpowiedź", "Cofnięto zatwierdzenie"] },
    ]);
  });

  it("ignores case and Polish diacritics", () => {
    expect(shape(searchGroups(groups, "COFNIETO"))).toEqual([
      { heading: "Klasyfikacja", labels: ["Cofnięto zatwierdzenie"] },
      { heading: "Planowanie", labels: ["Cofnięto dopasowanie do stałej pozycji"] },
    ]);
  });

  it("finds the whole area by the name of the area", () => {
    expect(shape(searchGroups(groups, "migr"))).toEqual([
      { heading: "Migracja", labels: ["Wszystkie w tym obszarze"] },
    ]);
  });

  it("hides every group when nothing matches, and keeps all for an empty search", () => {
    expect(searchGroups(groups, "nic takiego")).toEqual([]);
    expect(searchGroups(groups, "  ")).toEqual(groups);
  });

  it("puts the empty choice in a group of its own before the areas", () => {
    const all = withEmptyOption(groups, { value: "all", label: "Wszystkie operacje" });
    expect(shape(searchGroups(all, "wszystkie op"))).toEqual([
      { heading: undefined, labels: ["Wszystkie operacje"] },
    ]);
    expect(all.slice(1)).toEqual(groups);
  });
});

describe("withEmptyOption", () => {
  it("joins the empty choice to a first group without a heading", () => {
    const plain = [{ options: [{ value: "a", label: "A" }] }];
    expect(withEmptyOption(plain, { value: "all", label: "Wszystkie" })).toEqual([
      { options: [{ value: "all", label: "Wszystkie" }, { value: "a", label: "A" }] },
    ]);
  });
});

describe("historyOperationValue", () => {
  it("is the kind, the area or empty", () => {
    expect(historyOperationValue({ kind: "split_saved" })).toBe("kind:split_saved");
    expect(historyOperationValue({ area: "migration" })).toBe("area:migration");
    expect(historyOperationValue({})).toBe("");
  });
});
