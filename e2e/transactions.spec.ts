import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { classificationState } from "../src/lib/transactions/classification-state.ts";
import { fixtureAccounts } from "./fixtures/catalog";
import { password, username } from "./fixtures/test-account";
import { type FixtureTransaction, fixtureTransactions } from "./fixtures/transactions";

// The data comes from e2e/fixtures/catalog.ts and e2e/fixtures/transactions.ts,
// written by the global setup. Only correct sign-ins here: the sign-in
// throttle is shared by the server.

const PAGE_SIZE = 50;

// Polish amounts group digits and separate the currency with a no-break space.
const NBSP = " ";

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

// Newest booking date first; within a date, the one inserted later (later in
// the source, with the greater UUIDv7) first.
const expectedOrder = fixtureTransactions
  .map((transaction, index) => ({ transaction, index }))
  .sort(
    (a, b) =>
      b.transaction.bookingDate.localeCompare(a.transaction.bookingDate) || b.index - a.index,
  )
  .map(({ transaction }) => transaction);

/** How the UI shows an ISO date: `2026-03-10` → "10.03.2026". */
function shownDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day}.${month}.${year}`;
}

function descriptions(list: typeof fixtureTransactions): string[] {
  return list.map((transaction) => transaction.description ?? "Bez opisu");
}

function bodyRows(page: Page): Locator {
  return page.getByRole("table").locator("tbody tr");
}

function rowOf(page: Page, description: string): Locator {
  return bodyRows(page).filter({
    has: page.getByRole("link", { name: description, exact: true }),
  });
}

/**
 * The value of a field in the details list, found by its exact name. Only the
 * visible list: Next keeps a page left by client navigation hidden in the DOM.
 */
function field(page: Page, name: string): Locator {
  return page
    .locator("dl > div")
    .filter({ visible: true })
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
    .locator("dd");
}

test("the transaction list and details need a session", async ({ page }) => {
  for (const path of ["/transactions", "/transactions/01900000-0000-7000-8000-000000000000"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/login");
  }
});

test("the first page lists 50 transactions, newest first, with Polish states and amounts", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/transactions");

  await expect(page.getByRole("heading", { level: 1, name: "Transakcje" })).toBeVisible();
  // The first column holds the checkbox of each row, named for screen readers only.
  await expect(page.getByRole("table").getByRole("columnheader")).toHaveText([
    "Zaznacz",
    "Data",
    "Opis",
    "Konto",
    "Kategoria",
    "Kwota",
    "Stan",
  ]);
  await expect(page.getByText(`Liczba transakcji: ${fixtureTransactions.length}`)).toBeVisible();
  await expect(page.getByText("Strona 1 z 2")).toBeVisible();

  const firstPage = expectedOrder.slice(0, PAGE_SIZE);
  await expect(bodyRows(page)).toHaveCount(PAGE_SIZE);
  await expect(bodyRows(page).getByRole("link")).toHaveText(descriptions(firstPage));
  await expect(bodyRows(page).locator("td:nth-child(2)")).toHaveText(
    firstPage.map((transaction) => shownDate(transaction.bookingDate)),
  );

  await expect(rowOf(page, "Wypłata z etykietą").getByRole("cell")).toHaveText([
    "",
    "10.03.2026",
    "Wypłata z etykietą",
    "bank 1",
    "Kategoria A",
    `-1${NBSP}234,56${NBSP}zł`,
    "Zatwierdzona",
  ]);
  // Shown in the Polish order, kept ISO as the machine-readable value.
  await expect(rowOf(page, "Wypłata z etykietą").locator("time")).toHaveAttribute(
    "datetime",
    "2026-03-10",
  );
  await expect(rowOf(page, "Do sprawdzenia").getByRole("cell")).toHaveText([
    "",
    "06.03.2026",
    "Do sprawdzenia",
    "Dom",
    // A review row with one part offers its quick approval under the category.
    "Kategoria C / Podkategoria 3Zatwierdź",
    `2${NBSP}500,00${NBSP}zł`,
    "Do przeglądu",
  ]);
  await expect(
    rowOf(page, "Do sprawdzenia").getByRole("button", {
      name: "Zatwierdź: Do sprawdzenia (06.03.2026)",
      exact: true,
    }),
  ).toBeVisible();
  await expect(rowOf(page, "Bez opisu").getByRole("cell")).toHaveText([
    "",
    "12.03.2026",
    "Bez opisu",
    "Cyfrowe konto",
    // An unclassified row offers its quick approval under the category.
    "—Zatwierdź",
    `-9,99${NBSP}zł`,
    "Niesklasyfikowana",
  ]);
  await expect(rowOf(page, "Wydatek w euro").getByRole("cell")).toHaveText([
    "",
    "05.03.2026",
    // Its scope is set on the transaction, in place of its account's.
    /^Wydatek w euro\s*Zakres zmieniony$/,
    "Ćwiczebne konto",
    "Kategoria B / Podkategoria 2",
    `-42,00${NBSP}€`,
    "Zatwierdzona",
  ]);
  await expect(rowOf(page, "Zakupy podzielone").getByRole("cell").nth(4)).toHaveText(
    "Podzielona (2)",
  );

  // Two transactions booked on one day keep the order of the source.
  const sameDay = bodyRows(page).filter({ hasText: "Ten sam dzień" }).getByRole("link");
  await expect(sameDay).toHaveText([
    "Ten sam dzień, później w źródle",
    "Ten sam dzień, wcześniej w źródle",
  ]);
});

test("the next page shows the remaining transactions and the previous one goes back", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/transactions");

  await page.getByRole("link", { name: "Następna" }).click();
  await expect(page).toHaveURL("/transactions?page=2");
  await expect(page.getByText("Strona 2 z 2")).toBeVisible();
  const secondPage = expectedOrder.slice(PAGE_SIZE);
  expect(secondPage).toHaveLength(fixtureTransactions.length - PAGE_SIZE);
  await expect(bodyRows(page)).toHaveCount(secondPage.length);
  await expect(bodyRows(page).getByRole("link")).toHaveText(descriptions(secondPage));
  await expect(page.getByRole("link", { name: "Następna" })).toHaveCount(0);

  // The first page has no page parameter: the canonical address of the list.
  await page.getByRole("link", { name: "Poprzednia" }).click();
  await expect(page).toHaveURL("/transactions");
  await expect(page.getByText("Strona 1 z 2")).toBeVisible();
  await expect(bodyRows(page)).toHaveCount(PAGE_SIZE);
});

test("a page parameter that is not a page number shows the first page", async ({ page }) => {
  await signIn(page);
  await page.goto("/transactions?page=abc");

  await expect(page.getByText("Strona 1 z 2")).toBeVisible();
  await expect(bodyRows(page)).toHaveCount(PAGE_SIZE);
  await expect(bodyRows(page).first().getByRole("link")).toHaveText(
    descriptions(expectedOrder.slice(0, 1)),
  );
});

test("the details show the fields and the parts of a transaction", async ({ page }) => {
  await signIn(page);
  await page.goto("/transactions");

  await page.getByRole("link", { name: "Faktura firmowa", exact: true }).click();
  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Transakcja" })).toBeVisible();
  await expect(field(page, "Kwota")).toHaveText(`-500,00${NBSP}zł`);
  await expect(field(page, "Data księgowania")).toHaveText("08.03.2026");
  await expect(field(page, "Data księgowania").locator("time")).toHaveAttribute(
    "datetime",
    "2026-03-08",
  );
  await expect(field(page, "Data operacji")).toHaveText("07.03.2026");
  await expect(field(page, "Konto")).toHaveText("bank 1 (Prywatne)");
  await expect(field(page, "Zakres transakcji")).toHaveCount(0);
  // The account belongs to "osoba A"; the transaction has its own person and a comment.
  await expect(field(page, "Osoba")).toHaveText("osoba B (ustawiona ręcznie)");
  await expect(field(page, "Komentarz")).toHaveText("Zażółć gęślą: zwrot od osoby B");
  await expect(field(page, "Źródło")).toHaveText("Połączenie z bankiem");
  await expect(field(page, "Opis")).toHaveText("Faktura firmowa");
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");

  const parts = page.getByRole("table");
  await expect(parts.getByRole("columnheader")).toHaveText([
    "Kategoria",
    "Kwota",
    "Etykieta",
    "Klasa",
    "Zatwierdzona",
  ]);
  await expect(parts.locator("tbody tr")).toHaveCount(1);
  await expect(parts.locator("tbody tr").getByRole("cell")).toHaveText([
    "Kategoria B / Podkategoria 1",
    `-500,00${NBSP}zł`,
    "—",
    "Koszt firmowy",
    "tak",
  ]);
  await expect(page.getByRole("heading", { name: "Możliwy duplikat" })).toHaveCount(0);

  await page.getByRole("link", { name: "← Transakcje" }).click();
  await expect(page).toHaveURL("/transactions");

  await page.getByRole("link", { name: "Wypłata z etykietą", exact: true }).click();
  await expect(field(page, "Źródło")).toHaveText("Arkusz");
  await expect(field(page, "Osoba")).toHaveText("osoba A (jak konto)");
  await expect(field(page, "Komentarz")).toHaveCount(0);
  await expect(page.getByRole("table").locator("tbody tr").getByRole("cell")).toHaveText([
    "Kategoria A",
    `-1${NBSP}234,56${NBSP}zł`,
    "Etykieta 1",
    "Zwykła",
    "tak",
  ]);

  await page.goto("/transactions");
  await page.getByRole("link", { name: "Wydatek w euro", exact: true }).click();
  await expect(field(page, "Kwota")).toHaveText(`-42,00${NBSP}€`);
  await expect(field(page, "Data operacji")).toHaveText("—");
  await expect(field(page, "Konto")).toHaveText("Ćwiczebne konto (Firmowe)");
  await expect(field(page, "Zakres transakcji")).toHaveText("Prywatne");
  await expect(field(page, "Źródło")).toHaveText("—");

  await page.goto("/transactions");
  await page.getByRole("link", { name: "Do sprawdzenia", exact: true }).click();
  await expect(field(page, "Stan")).toHaveText("Do przeglądu");
  await expect(page.getByRole("table").locator("tbody tr").getByRole("cell").last()).toHaveText(
    "nie",
  );

  await page.goto("/transactions");
  await page.getByRole("link", { name: "Bez opisu", exact: true }).click();
  await expect(field(page, "Opis")).toHaveText("Bez opisu");
  await expect(field(page, "Stan")).toHaveText("Niesklasyfikowana");
  await expect(page.getByText("Transakcja nie ma części.")).toBeVisible();
});

test("a possible duplicate is marked on the list and links to the other transaction", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/transactions");

  for (const description of ["Duplikat z banku", "Duplikat z arkusza"]) {
    await expect(
      rowOf(page, description).getByText("Możliwy duplikat", { exact: true }),
    ).toBeVisible();
  }
  await expect(
    page.getByRole("table").getByText("Możliwy duplikat", { exact: true }),
  ).toHaveCount(2);

  await page.getByRole("link", { name: "Duplikat z banku", exact: true }).click();
  const fromBank = page.getByRole("region", { name: "Możliwy duplikat" });
  await expect(fromBank.getByRole("listitem")).toHaveCount(1);
  await expect(fromBank.getByRole("listitem")).toContainText("02.03.2026");
  await expect(fromBank.getByRole("listitem")).toContainText(`-77,00${NBSP}zł`);
  await expect(fromBank.getByRole("listitem")).toContainText("Arkusz");
  const bankUrl = page.url();

  await fromBank.getByRole("link", { name: "Duplikat z arkusza" }).click();
  await expect(field(page, "Opis")).toHaveText("Duplikat z arkusza");
  expect(page.url()).not.toBe(bankUrl);
  const fromSheet = page.getByRole("region", { name: "Możliwy duplikat" });
  await expect(fromSheet.getByRole("listitem")).toContainText("Połączenie z bankiem");
  await fromSheet.getByRole("link", { name: "Duplikat z banku" }).click();
  await expect(page).toHaveURL(bankUrl);
});

test("the technical details fold away the source trace of a migrated transaction", async ({
  page,
}) => {
  await signIn(page);
  const technical = page.getByRole("button", { name: "Szczegóły techniczne" });

  await page.goto("/transactions");
  await page.getByRole("link", { name: "Duplikat z arkusza", exact: true }).click();
  await expect(field(page, "Opis")).toHaveText("Duplikat z arkusza");
  await expect(technical).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("heading", { name: "Ślad źródła" })).toHaveCount(0);
  await expect(field(page, "Plik")).toHaveCount(0);
  await technical.click();
  await expect(technical).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("heading", { name: "Ślad źródła" })).toBeVisible();
  await expect(field(page, "Plik")).toHaveText("plik 1.xlsx");
  await expect(field(page, "Arkusz")).toHaveText("Arkusz 1");
  await expect(field(page, "Komórka")).toHaveText("B5");
  await expect(field(page, "Wiersz w pliku")).toHaveText("4");
  await expect(field(page, "Wartość w pliku")).toHaveText("wartość 2");
  await expect(field(page, "Import")).toHaveText("importer 1 1.0");
  await expect(field(page, "Bank")).toHaveCount(0);

  await page.goto("/transactions");
  await page.getByRole("link", { name: "Duplikat z banku", exact: true }).click();
  await expect(field(page, "Opis")).toHaveText("Duplikat z banku");
  await technical.click();
  await expect(field(page, "Bank")).toHaveText("bank 1");
  await expect(field(page, "Dostawca")).toHaveText("provider 1");
  await expect(field(page, "Kraj")).toHaveText("PL");
  // Started at 23:30 UTC on 3 March, which is already 4 March in Poland.
  await expect(field(page, "Pobrano")).toHaveText("04.03.2026");
  await expect(field(page, "Pobrano").locator("time")).toHaveAttribute("datetime", "2026-03-04");
  await expect(field(page, "Plik")).toHaveCount(0);

  await page.goto("/transactions");
  await page.getByRole("link", { name: "Do sprawdzenia", exact: true }).click();
  await expect(field(page, "Źródło")).toHaveText("Ręcznie");
  await technical.click();
  await expect(
    page.getByText("Stara wersja nie zapisała dalszych danych o źródle.", { exact: true }),
  ).toBeVisible();

  await page.goto("/transactions");
  await page.getByRole("link", { name: "Bez kategorii", exact: true }).click();
  await expect(field(page, "Opis")).toHaveText("Bez kategorii");
  await expect(field(page, "Źródło")).toHaveText("—");
  await expect(technical).toHaveCount(0);
});

test("an unknown or malformed transaction ID shows the not-found screen of the details", async ({
  page,
}) => {
  await signIn(page);

  for (const id of ["01900000-0000-7000-8000-000000000000", "abc"]) {
    await page.goto(`/transactions/${id}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Nie znaleziono transakcji" }),
    ).toBeVisible();
    await expect(page.getByText("Nie ma takiej transakcji.")).toBeVisible();
    await page.getByRole("link", { name: "Wróć do listy transakcji" }).click();
    await expect(page).toHaveURL("/transactions");
  }
});

test("the home page links to the transactions", async ({ page }) => {
  await signIn(page);

  await page.getByRole("link", { name: "Transakcje" }).click();
  await expect(page).toHaveURL("/transactions");
  await expect(page.getByRole("heading", { level: 1, name: "Transakcje" })).toBeVisible();
});

// The filters. Each test derives what it expects from the fixtures.

/** The fixtures that match, in the order of the list. */
function listed(match: (transaction: FixtureTransaction) => boolean): FixtureTransaction[] {
  return expectedOrder.filter(match);
}

function accountOf(transaction: FixtureTransaction) {
  const account = fixtureAccounts.find((candidate) => candidate.name === transaction.account);
  if (account === undefined) {
    throw new Error(`No fixture account ${transaction.account}`);
  }
  return account;
}

function filterForm(page: Page): Locator {
  return page.getByRole("search", { name: "Filtry transakcji" });
}

async function show(page: Page): Promise<void> {
  await filterForm(page).getByRole("button", { name: "Pokaż" }).click();
}

async function expectListed(page: Page, expected: FixtureTransaction[]): Promise<void> {
  await expect(page.getByText(`Liczba transakcji: ${expected.length}`)).toBeVisible();
  await expect(bodyRows(page).getByRole("link")).toHaveText(
    descriptions(expected.slice(0, PAGE_SIZE)),
  );
}

test("a state link filters the list and is marked as chosen", async ({ page }) => {
  await signIn(page);
  await page.goto("/transactions");
  const states = page.getByRole("navigation", { name: "Stan klasyfikacji" });
  await expect(states.getByRole("link")).toHaveText([
    "Wszystkie",
    "Niesklasyfikowane",
    "Do przeglądu",
    "Zatwierdzone",
  ]);
  await expect(states.getByRole("link", { name: "Wszystkie" })).toHaveAttribute(
    "aria-current",
    "true",
  );

  await states.getByRole("link", { name: "Do przeglądu" }).click();
  await expect(page).toHaveURL("/transactions?state=needs_review");
  const expected = listed(
    (transaction) =>
      classificationState(transaction.amountMinor, transaction.parts) === "needs_review",
  );
  expect(descriptions(expected)).toEqual(["Do sprawdzenia"]);
  await expectListed(page, expected);
  await expect(states.getByRole("link", { name: "Do przeglądu" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(states.getByRole("link", { name: "Wszystkie" })).not.toHaveAttribute("aria-current");
});

test("the search finds a fragment of the description in any case", async ({ page }) => {
  await signIn(page);
  const expected = listed((transaction) =>
    (transaction.description ?? "").toLowerCase().includes("dupl"),
  );
  expect(expected).toHaveLength(2);

  for (const query of ["dupl", "DUPL"]) {
    await page.goto("/transactions");
    await filterForm(page).getByRole("searchbox", { name: "Szukaj" }).fill(query);
    await show(page);
    await expect(page).toHaveURL(`/transactions?q=${query}`);
    await expectListed(page, expected);
  }
});

test("the search finds a fragment of the comment without Polish diacritics", async ({ page }) => {
  await signIn(page);
  const expected = listed((transaction) => transaction.comment !== undefined);
  expect(descriptions(expected)).toEqual(["Faktura firmowa"]);
  // The comment is marked on the list, never shown there.
  await page.goto("/transactions");
  await expect(rowOf(page, "Faktura firmowa").getByText("Ma komentarz")).toBeAttached();
  await expect(bodyRows(page).getByText("Ma komentarz")).toHaveCount(1);
  await expect(page.getByText("gęślą")).toHaveCount(0);

  await filterForm(page).getByRole("searchbox", { name: "Szukaj" }).fill("zazolc gesla");
  await show(page);
  await expect(page).toHaveURL("/transactions?q=zazolc+gesla");
  await expectListed(page, expected);
});

test("the person filter keeps the transactions of a person, set by hand or by the account", async ({
  page,
}) => {
  await signIn(page);
  const personOf = (transaction: FixtureTransaction) =>
    transaction.person ?? accountOf(transaction).person ?? "Wspólne";
  for (const person of ["osoba A", "osoba B"]) {
    await page.goto("/transactions");
    await filterForm(page).getByRole("combobox", { name: "Osoba" }).selectOption({ label: person });
    await show(page);
    await expect(page).toHaveURL(/^[^?]*\/transactions\?person=[0-9a-f-]{36}$/);
    await expect(filterForm(page).getByRole("combobox", { name: "Osoba" })).toHaveValue(/.+/);
    await expectListed(
      page,
      listed((transaction) => personOf(transaction) === person),
    );
  }
  // "Faktura firmowa" is on an account of "osoba A", set to "osoba B" by hand.
  await expect(page.getByRole("link", { name: "Faktura firmowa", exact: true })).toBeVisible();
});

test("the category field narrows its options to a fragment, and a root covers its subcategories", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/transactions");
  const category = filterForm(page).getByRole("combobox", { name: "Kategoria" });
  await expect(category).toHaveText("Wszystkie kategorie");

  // The options of the open field; the selects of the form have options too.
  const options = page.getByRole("listbox", { name: "Kategorie" }).getByRole("option");

  // A fragment inside a word, chosen from the keyboard.
  await category.click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill("kategoria 1");
  await expect(options).toHaveText(["Kategoria B / Podkategoria 1"]);
  await page.keyboard.press("Enter");
  await expect(options).toHaveCount(0);
  await expect(category).toHaveText("Kategoria B / Podkategoria 1");
  await show(page);
  await expect(page).toHaveURL(/^[^?]*\/transactions\?category=[0-9a-f-]{36}$/);
  await expectListed(
    page,
    listed((transaction) =>
      transaction.parts.some((part) => part.category === "Kategoria B / Podkategoria 1"),
    ),
  );

  // The root: its own parts and those of its subcategories.
  await expect(category).toHaveText("Kategoria B / Podkategoria 1");
  await category.click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill("kategoria b");
  await options.filter({ hasText: /^Kategoria B$/ }).click();
  await show(page);
  const inRoot = listed((transaction) =>
    transaction.parts.some(
      (part) => part.category === "Kategoria B" || part.category.startsWith("Kategoria B / "),
    ),
  );
  expect(inRoot.length).toBeGreaterThan(PAGE_SIZE);
  await expectListed(page, inRoot);
  await expect(category).toHaveText("Kategoria B");
});

test("the expense filter spans two pages and the next page keeps it", async ({ page }) => {
  await signIn(page);
  await page.goto("/transactions");
  await filterForm(page).getByRole("combobox", { name: "Typ" }).selectOption({ label: "Wydatki" });
  await show(page);
  await expect(page).toHaveURL("/transactions?direction=expense");
  const expected = listed((transaction) => transaction.amountMinor < 0n);
  expect(expected.length).toBeGreaterThan(PAGE_SIZE);
  await expectListed(page, expected);
  await expect(page.getByText("Strona 1 z 2")).toBeVisible();

  await page.getByRole("link", { name: "Następna" }).click();
  await expect(page).toHaveURL("/transactions?direction=expense&page=2");
  await expect(page.getByText("Strona 2 z 2")).toBeVisible();
  await expect(bodyRows(page).getByRole("link")).toHaveText(
    descriptions(expected.slice(PAGE_SIZE)),
  );
  await expect(filterForm(page).getByRole("combobox", { name: "Typ" })).toHaveValue("expense");
});

test("filters that match nothing say so, and clearing them shows the whole list", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/transactions");
  const query = "nie ma takiego opisu";
  expect(listed((transaction) => (transaction.description ?? "").includes(query))).toHaveLength(0);
  await filterForm(page).getByRole("searchbox", { name: "Szukaj" }).fill(query);
  await show(page);

  await expect(page.getByText("Brak transakcji dla tych filtrów")).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(filterForm(page)).toBeVisible();
  await page.locator("[data-slot=empty]").getByRole("link", { name: "Wyczyść filtry" }).click();
  await expect(page).toHaveURL("/transactions");
  await expectListed(page, expectedOrder);
});

test("a submit from the second page shows the first page", async ({ page }) => {
  await signIn(page);
  await page.goto("/transactions?page=2");
  await expect(page.getByText("Strona 2 z 2")).toBeVisible();
  await show(page);
  await expect(page).toHaveURL("/transactions");
  await expect(page.getByText("Strona 1 z 2")).toBeVisible();
});

test("currency and reporting view filter by the effective scope of a transaction", async ({
  page,
}) => {
  await signIn(page);
  const inView = (scope: "personal" | "business") =>
    listed(
      (transaction) =>
        accountOf(transaction).currency === "EUR" &&
        (transaction.reportingScopeOverride ?? accountOf(transaction).reportingScope) === scope,
    );
  // The only EUR transaction is on a business account, overridden to personal.
  expect(inView("business")).toHaveLength(0);
  expect(descriptions(inView("personal"))).toEqual(["Wydatek w euro"]);

  for (const [scope, label] of [
    ["business", "Firmowe"],
    ["personal", "Prywatne"],
  ] as const) {
    await page.goto("/transactions");
    await filterForm(page).getByRole("button", { name: "Więcej filtrów" }).click();
    await filterForm(page).getByRole("combobox", { name: "Waluta" }).selectOption("EUR");
    await filterForm(page).getByRole("combobox", { name: "Ujęcie" }).selectOption({ label });
    await show(page);
    await expect(page).toHaveURL(`/transactions?currency=EUR&scope=${scope}`);
    if (inView(scope).length === 0) {
      await expect(page.getByText("Brak transakcji dla tych filtrów")).toBeVisible();
      await expect(page.getByRole("link", { name: "Wydatek w euro", exact: true })).toHaveCount(0);
    } else {
      await expectListed(page, inView(scope));
    }
  }
});

test("a submit sends only the fields that are set", async ({ page }) => {
  await signIn(page);
  await page.goto("/transactions");
  await filterForm(page).getByLabel("Od", { exact: true }).fill("2026-03-01");
  await show(page);
  await expect(page).toHaveURL("/transactions?from=2026-03-01");
  await expectListed(
    page,
    listed((transaction) => transaction.bookingDate >= "2026-03-01"),
  );
});

test("a filter behind folded more filters still goes with the form", async ({ page }) => {
  await signIn(page);
  await page.goto("/transactions");
  const more = filterForm(page).getByRole("button", { name: "Więcej filtrów" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await filterForm(page).getByRole("combobox", { name: "Waluta" }).selectOption("PLN");
  await more.click();
  await expect(filterForm(page).getByRole("combobox", { name: "Waluta" })).toBeHidden();
  await show(page);

  await expect(page).toHaveURL("/transactions?currency=PLN");
  await expectListed(
    page,
    listed((transaction) => accountOf(transaction).currency === "PLN"),
  );
  // A filter behind it is set, so the section starts open.
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(filterForm(page).getByRole("combobox", { name: "Waluta" })).toHaveValue("PLN");
});

test("a currency, an account or a person that does not exist is no filter", async ({ page }) => {
  await signIn(page);
  for (const query of [
    "currency=XYZ",
    "account=01900000-0000-7000-8000-000000000000",
    "person=01900000-0000-7000-8000-000000000000",
  ]) {
    await page.goto(`/transactions?${query}`);
    await expectListed(page, expectedOrder);
    // "More filters" stays folded, as no filter behind it is set.
    await expect(filterForm(page).locator("select[name=currency]")).toHaveValue("");
    await expect(filterForm(page).getByRole("combobox", { name: "Konto" })).toHaveValue("");
    await expect(filterForm(page).getByRole("combobox", { name: "Osoba" })).toHaveValue("");
  }
});
