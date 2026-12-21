import { describe, expect, it } from "vitest";

import {
  accountCountName,
  accountCurrencyLockedText,
  accountInUseText,
  accountPersonImpactText,
  accountScopeImpactText,
  accountsWithoutBalanceText,
  applyAllReportParts,
  applyAllReportText,
  bankSyncModelText,
  bankSyncResultParts,
  bankSyncRunNumbersParts,
  categoryKindMixedSplitsText,
  categoryMoveTexts,
  categorySuggestionsTexts,
  computedFromMonthText,
  historyEntryCountName,
  modelStatusTexts,
  moveParentUnavailableText,
  personInUseText,
  personOverrideCountName,
  subcategoryCountName,
  suggestionChoiceParts,
  transactionCountName,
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

describe("accountsWithoutBalanceText", () => {
  it.each([
    [1, "bez 1 konta bez salda"],
    [2, "bez 2 kont bez salda"],
    [5, "bez 5 kont bez salda"],
    [22, "bez 22 kont bez salda"],
  ])("names %i accounts without a balance %j", (count, text) => {
    expect(accountsWithoutBalanceText(count)).toBe(text);
  });
});

describe("computedFromMonthText", () => {
  it.each([
    ["2026-01", "ze stycznia 2026"],
    ["2026-02", "z lutego 2026"],
    ["2026-03", "z marca 2026"],
    ["2026-08", "z sierpnia 2026"],
    ["2026-09", "ze września 2026"],
    ["2025-12", "z grudnia 2025"],
  ])("names %s %j", (month, text) => {
    expect(computedFromMonthText(month)).toBe(text);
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

  it("names the transactions a person was set on by hand, alone or after the accounts", () => {
    expect(personInUseText(0, 1)).toMatch(/^Osoba jest przypisana do 1 transakcji,/);
    expect(personInUseText(0, 5)).toContain("do 5 transakcji,");
    expect(personInUseText(2, 3)).toContain("do 2 kont i 3 transakcji,");
  });
});

describe("personOverrideCountName", () => {
  it.each([
    [1, "1 transakcja z osobą ustawioną ręcznie"],
    [2, "2 transakcje z osobą ustawioną ręcznie"],
    [5, "5 transakcji z osobą ustawioną ręcznie"],
    [22, "22 transakcje z osobą ustawioną ręcznie"],
  ])("names %i transactions %j", (count, name) => {
    expect(personOverrideCountName(count)).toBe(name);
  });
});

describe("transactionCountName", () => {
  it.each([
    [1, "1 transakcję"],
    [2, "2 transakcje"],
    [4, "4 transakcje"],
    [5, "5 transakcji"],
    [12, "12 transakcji"],
    [22, "22 transakcje"],
  ])("names %i transactions %j", (count, name) => {
    expect(transactionCountName(count)).toBe(name);
  });
});

describe("modelStatusTexts.waiting", () => {
  it.each([
    [0, "czeka 0 transakcji"],
    [1, "czeka 1 transakcja"],
    [2, "czekają 2 transakcje"],
    [3, "czekają 3 transakcje"],
    [4, "czekają 4 transakcje"],
    [5, "czeka 5 transakcji"],
    [12, "czeka 12 transakcji"],
    [22, "czekają 22 transakcje"],
    [25, "czeka 25 transakcji"],
  ])("says how %i transactions wait: %j", (count, text) => {
    expect(modelStatusTexts.waiting(count)).toBe(text);
  });
});

describe("categorySuggestionsTexts", () => {
  it("counts the new suggestions, and the changed, conflicting and withdrawn ones only when there are some", () => {
    const counts = { created: 0, replaced: 0, conflicts: 0, withdrawn: 0 };
    expect(categorySuggestionsTexts.counted(counts)).toBe(
      "Podpowiedzi policzone od nowa po zmianie kategorii: nowe 0.",
    );
    expect(categorySuggestionsTexts.counted({ ...counts, created: 2, conflicts: 1 })).toBe(
      "Podpowiedzi policzone od nowa po zmianie kategorii: nowe 2, sprzeczne reguły: 1.",
    );
    expect(categorySuggestionsTexts.counted({ created: 1, replaced: 2, conflicts: 3, withdrawn: 5 })).toBe(
      "Podpowiedzi policzone od nowa po zmianie kategorii: nowe 1, zmienione: 2, sprzeczne reguły: 3, wycofane: 5.",
    );
  });

  it("says how many transactions still wait for the model, with the verb agreeing", () => {
    expect(categorySuggestionsTexts.model(3)).toBe(
      "Na model lokalny czekają jeszcze 3 transakcje — zapyta przy najbliższym automatycznym pobieraniu z banków.",
    );
    expect(categorySuggestionsTexts.model(1)).toMatch(/^Na model lokalny czeka jeszcze 1 transakcja —/);
    expect(categorySuggestionsTexts.model(5)).toMatch(/^Na model lokalny czeka jeszcze 5 transakcji —/);
    expect(categorySuggestionsTexts.model(22)).toMatch(
      /^Na model lokalny czekają jeszcze 22 transakcje —/,
    );
  });

  it("says how many transactions went to the model just now", () => {
    expect(categorySuggestionsTexts.modelNow(2)).toBe("Do modelu lokalnego wysłano teraz: 2.");
  });
});

describe("bankSyncModelText", () => {
  it("says how many new transactions the model looks at now, and that the scheduler asks about the others", () => {
    expect(bankSyncModelText(1, false)).toBe("Model lokalny sprawdza teraz: 1.");
    expect(bankSyncModelText(3, true)).toBe(
      "Model lokalny sprawdza teraz: 3. Pozostałe zapyta przy najbliższym automatycznym pobieraniu z banków.",
    );
  });
});

describe("modelStatusTexts.note", () => {
  it("says the model is asked right after an add and by the automatic downloads", () => {
    expect(modelStatusTexts.note).toBe(
      "Model podpowiada od razu po dodaniu transakcji (najwyżej 3 naraz) i przy automatycznym pobieraniu z banków, gdy reguły i historia nic nie znalazły.",
    );
  });
});

describe("the texts of the account form", () => {
  it("count the transactions a change of the scope or the person reaches", () => {
    expect(accountScopeImpactText(1)).toContain("dotyczy 1 transakcji tego konta");
    expect(accountScopeImpactText(5)).toContain("dotyczy 5 transakcji tego konta");
    expect(accountScopeImpactText(0)).toContain("nie dotyczy dziś żadnej transakcji");
    expect(accountPersonImpactText(2)).toContain(
      "dotyczy 2 transakcji tego konta (poza tymi z osobą ustawioną ręcznie)",
    );
    expect(accountPersonImpactText(0)).toContain("nie dotyczy dziś żadnej transakcji");
  });

  it("say why an account cannot be deleted", () => {
    expect(accountInUseText(1)).toBe("Konto ma 1 transakcję, więc nie można go usunąć.");
    expect(accountInUseText(3)).toMatch(/^Konto ma 3 transakcje,/);
    expect(accountInUseText(0)).toMatch(/^Konto pochodzi ze starej wersji,/);
    expect(accountInUseText(0, 2)).toMatch(/^Konto ma zapisane saldo otwarcia,/);
    expect(accountInUseText(1, 2)).toMatch(/^Konto ma 1 transakcję,/);
    expect(accountInUseText(0, 0, 1)).toMatch(/^Konto jest wybrane w stałej pozycji planu,/);
    expect(accountInUseText(0, 1, 1)).toMatch(/^Konto ma zapisane saldo otwarcia,/);
  });
});

describe("accountCurrencyLockedText", () => {
  it("names the transactions, else the opening balances, else the fixed items", () => {
    expect(accountCurrencyLockedText(2)).toMatch(/^Konto ma transakcje,/);
    expect(accountCurrencyLockedText(0)).toMatch(/^Konto ma zapisane saldo otwarcia,/);
    expect(accountCurrencyLockedText(0, 1, 1)).toMatch(/^Konto ma zapisane saldo otwarcia,/);
    expect(accountCurrencyLockedText(0, 0, 1)).toMatch(/^Konto jest wybrane w stałej pozycji planu,/);
  });
});

describe("categoryKindMixedSplitsText", () => {
  it("names each kind a category cannot take, with the splits it would mix", () => {
    expect(categoryKindMixedSplitsText({})).toBeNull();
    expect(categoryKindMixedSplitsText({ income: 0, transfer: 0 })).toBeNull();
    expect(categoryKindMixedSplitsText({ income: 1, transfer: 4 })).toBe(
      "Na rodzaj „Przychód” nie można jej zmienić: podział 1 zatwierdzonej transakcji mieszałby wtedy rodzaje. Na rodzaj „Transfer” nie można jej zmienić: podział 4 zatwierdzonych transakcji mieszałby wtedy rodzaje.",
    );
  });
});

describe("moveParentUnavailableText", () => {
  it.each([
    [["labeled"], "ma etykiety"],
    [["has-parts"], "ma własne transakcje"],
    [["has-plan-items"], "ma pozycje planu"],
  ] as const)("names one reason (%j)", (blocks, text) => {
    expect(moveParentUnavailableText(blocks)).toBe(text);
  });

  it("joins two reasons with „i”", () => {
    expect(moveParentUnavailableText(["labeled", "has-parts"])).toBe(
      "ma etykiety i własne transakcje",
    );
    expect(moveParentUnavailableText(["has-parts", "has-plan-items"])).toBe(
      "ma własne transakcje i pozycje planu",
    );
  });

  it("joins three reasons with a comma and „i” before the last, in the fixed order", () => {
    expect(moveParentUnavailableText(["labeled", "has-parts", "has-plan-items"])).toBe(
      "ma etykiety, własne transakcje i pozycje planu",
    );
    expect(moveParentUnavailableText(["has-plan-items", "labeled", "has-parts"])).toBe(
      "ma etykiety, własne transakcje i pozycje planu",
    );
  });

  it("says nothing for a root that can take a subcategory", () => {
    expect(moveParentUnavailableText([])).toBe("");
  });
});

describe("categoryMoveTexts", () => {
  it("name the items of the plan next to the labels and own transactions", () => {
    expect(categoryMoveTexts.subcategoryNote).toContain("z pozycjami planu");
    expect(categoryMoveTexts.rootNote).toContain(
      "bez etykiet, bez własnych transakcji i bez pozycji planu",
    );
    expect(categoryMoveTexts.noPlacesDescription).toContain(
      "bez etykiet, bez własnych transakcji i bez pozycji planu",
    );
  });
});

describe("applyAllReportText", () => {
  const none = { noHistory: 0, noLabel: 0, noCategory: 0, toFix: 0 };

  it("names what changed, what stayed and what was skipped, with the reasons in order", () => {
    expect(
      applyAllReportText({
        changed: 24,
        unchanged: 3,
        skipped: { noHistory: 4, noLabel: 1, noCategory: 0, toFix: 1 },
      }),
    ).toBe(
      "Zmieniono 24 pozycje. Bez zmian, bo kwota już jest równa podpowiedzi: 3. Pominięto 6: brak historii (4), pusta etykieta (1), do poprawy (1).",
    );
    expect(
      applyAllReportText({
        changed: 2,
        unchanged: 0,
        skipped: { noHistory: 1, noLabel: 1, noCategory: 1, toFix: 1 },
      }),
    ).toBe(
      "Zmieniono 2 pozycje. Pominięto 4: brak historii (1), pusta etykieta (1), bez kategorii (1), do poprawy (1).",
    );
  });

  it("leaves out the parts without items", () => {
    expect(
      applyAllReportText({ changed: 1, unchanged: 0, skipped: { ...none, noHistory: 4 } }),
    ).toBe("Zmieniono 1 pozycję. Pominięto 4: brak historii (4).");
    expect(applyAllReportText({ changed: 0, unchanged: 5, skipped: none })).toBe(
      "Zmieniono 0 pozycji. Bez zmian, bo kwota już jest równa podpowiedzi: 5.",
    );
  });

  it.each([
    [1, "Zmieniono 1 pozycję."],
    [2, "Zmieniono 2 pozycje."],
    [5, "Zmieniono 5 pozycji."],
    [22, "Zmieniono 22 pozycje."],
  ])("says %i changed in its plural form", (changed, text) => {
    expect(applyAllReportText({ changed, unchanged: 0, skipped: none })).toBe(text);
  });
});

describe("applyAllReportParts", () => {
  const none = { noHistory: 0, noLabel: 0, noCategory: 0, toFix: 0 };
  const cases = [
    { changed: 24, unchanged: 3, skipped: { noHistory: 4, noLabel: 1, noCategory: 0, toFix: 1 } },
    { changed: 2, unchanged: 0, skipped: { noHistory: 1, noLabel: 1, noCategory: 1, toFix: 1 } },
    { changed: 1, unchanged: 0, skipped: { ...none, noHistory: 4 } },
    { changed: 0, unchanged: 5, skipped: none },
    { changed: 22, unchanged: 0, skipped: none },
  ];

  it.each(cases)("joins into the text of the report", (counts) => {
    expect(
      applyAllReportParts(counts)
        .map((part) => part.text)
        .join(""),
    ).toBe(applyAllReportText(counts));
  });

  it("puts each term on the name of its reason, and none on the rest", () => {
    expect(
      applyAllReportParts({
        changed: 2,
        unchanged: 0,
        skipped: { noHistory: 1, noLabel: 1, noCategory: 1, toFix: 1 },
      }),
    ).toEqual([
      { text: "Zmieniono 2 pozycje." },
      { text: " Pominięto 4: " },
      { text: "brak historii", term: "noHistory" },
      { text: " (1), " },
      { text: "pusta etykieta", term: "emptyLabel" },
      { text: " (1), " },
      { text: "bez kategorii" },
      { text: " (1), " },
      { text: "do poprawy", term: "budgetItemToFix" },
      { text: " (1)." },
    ]);
  });

  it("marks the term of a reason the sentence names, and leaves out the reasons without items", () => {
    const parts = applyAllReportParts({
      changed: 0,
      unchanged: 1,
      skipped: { ...none, noHistory: 4 },
    });
    expect(parts.filter((part) => part.term !== undefined)).toEqual([
      { text: "brak historii", term: "noHistory" },
    ]);
    expect(applyAllReportParts({ changed: 0, unchanged: 5, skipped: none })).toEqual([
      { text: "Zmieniono 0 pozycji." },
      { text: " Bez zmian, bo kwota już jest równa podpowiedzi: 5." },
    ]);
  });
});

describe("suggestionChoiceParts", () => {
  it("names the method as its term, then the period", () => {
    expect(suggestionChoiceParts("median", 12)).toEqual([
      { text: "Mediana", term: "suggestionMethod.median" },
      { text: ", 12 miesięcy" },
    ]);
    expect(
      suggestionChoiceParts("average", 3)
        .map((part) => part.text)
        .join(""),
    ).toBe("Średnia, 3 miesiące");
  });
});

describe("bankSyncResultParts", () => {
  const skipped = {
    pending: 2,
    no_reference: 0,
    no_date: 0,
    currency: 0,
    zero_amount: 0,
    before_start: 0,
  };
  const none = { ...skipped, pending: 0 };
  const joined = (parts: ReadonlyArray<{ text: string }>) =>
    parts.map((part) => part.text).join("");

  it.each([
    [
      { inserted: 3, alreadyPresent: 2, alreadyDecided: 0, held: 1, skipped },
      "Pobrano: 3 nowe, 2 już były, 1 do decyzji, 2 pominięte",
    ],
    [
      { inserted: 1, alreadyPresent: 5, alreadyDecided: 1, held: 0, skipped: none },
      "Pobrano: 1 nowa, 5 już było, 1 rozstrzygnięta wcześniej, 0 do decyzji, 0 pominiętych",
    ],
    [
      { inserted: 3, alreadyPresent: 2, alreadyDecided: 0, held: 1, unreadable: 1, skipped },
      "Pobrano: 3 nowe, 2 już były, 1 do decyzji, 1 z nieczytelną kwotą, 2 pominięte",
    ],
  ])("joins into the text of the result", (counts, text) => {
    expect(joined(bankSyncResultParts(counts))).toBe(text);
  });

  it("puts each term on the name of its number, and none on the counts", () => {
    expect(
      bankSyncResultParts({ inserted: 3, alreadyPresent: 2, alreadyDecided: 0, held: 1, skipped }),
    ).toEqual([
      { text: "Pobrano: 3 " },
      { text: "nowe", term: "syncInserted" },
      { text: ", 2 " },
      { text: "już były", term: "syncAlreadyPresent" },
      { text: ", 1 " },
      { text: "do decyzji", term: "heldRecords" },
      { text: ", 2 " },
      { text: "pominięte", term: "syncSkipped" },
    ]);
  });

  it("marks what waits for a decision and what was skipped also at 0", () => {
    const terms = bankSyncResultParts({
      inserted: 0,
      alreadyPresent: 0,
      alreadyDecided: 2,
      held: 0,
      unreadable: 1,
      skipped: none,
    }).filter((part) => part.term !== undefined);
    expect(terms).toEqual([
      { text: "nowych", term: "syncInserted" },
      { text: "już było", term: "syncAlreadyPresent" },
      { text: "rozstrzygnięte wcześniej", term: "syncAlreadyDecided" },
      { text: "do decyzji", term: "heldRecords" },
      { text: "z nieczytelną kwotą", term: "syncUnreadable" },
      { text: "pominiętych", term: "syncSkipped" },
    ]);
  });
});

describe("bankSyncRunNumbersParts", () => {
  const joined = (parts: ReadonlyArray<{ text: string }>) =>
    parts.map((part) => part.text).join("");

  it.each([
    [
      { inserted: 0, alreadyPresent: 1, held: 2, skipped: 22 },
      "0 nowych · 1 już była · 2 do decyzji · 22 pominięte",
    ],
    [
      { inserted: 0, alreadyPresent: 0, held: 1, unreadable: 1, skipped: 0 },
      "0 nowych · 0 już było · 1 do decyzji · 1 z nieczytelną kwotą · 0 pominiętych",
    ],
  ])("joins into the line of the download", (run, text) => {
    expect(joined(bankSyncRunNumbersParts(run))).toBe(text);
  });

  it("starts with the count and puts each term on the name of its number", () => {
    expect(
      bankSyncRunNumbersParts({ inserted: 2, alreadyPresent: 5, held: 0, skipped: 1 }),
    ).toEqual([
      { text: "2 " },
      { text: "nowe", term: "syncInserted" },
      { text: " · 5 " },
      { text: "już było", term: "syncAlreadyPresent" },
      { text: " · 0 " },
      { text: "do decyzji", term: "heldRecords" },
      { text: " · 1 " },
      { text: "pominięta", term: "syncSkipped" },
    ]);
  });
});
