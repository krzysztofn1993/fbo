import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";

// The data comes from e2e/fixtures/catalog.ts, e2e/fixtures/transactions.ts
// and e2e/fixtures/balances.ts, written by the global setup. The expected
// amounts are worked out by hand from those fixtures, not with the code under
// test. The tests of the opening balances that write do so in months no other
// spec opens, and the one that enters a balance deletes it again. Only correct
// sign-ins here: the sign-in throttle is shared by the server.

// Polish amounts group digits and separate the currency with a no-break space.
const NBSP = " ";

const METRICS = [
  "Przychody",
  "Wydatki",
  "Podatki firmowe",
  "Oszczędności i inwestycje",
  "Wydatki bez podatków firmowych",
  "Wydatki bez podatków firmowych i oszczędności",
  "Wynik",
] as const;

type Metric = (typeof METRICS)[number];

const EMPTY_MESSAGE = "W tym miesiącu nie ma transakcji w tej walucie i ujęciu.";

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/**
 * The overview section. A role query skips hidden elements, and Next keeps a
 * page left by client navigation hidden in the DOM.
 */
function overview(page: Page): Locator {
  return page.getByRole("region", { name: "Przegląd miesiąca" });
}

/** The card of a metric. */
function metricCard(page: Page, name: Metric): Locator {
  return overview(page)
    .locator("dl > div")
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) });
}

/** The amount of a metric: the first value of its card. */
function metric(page: Page, name: Metric): Locator {
  return metricCard(page, name).locator("dd").first();
}

/** The line of the income card with its share of refunds. */
function incomeRefunds(page: Page): Locator {
  return metricCard(page, "Przychody").locator("dd").nth(1);
}

async function expectMetrics(page: Page, expected: Record<Metric, string>): Promise<void> {
  for (const name of METRICS) {
    await expect(metric(page, name), name).toHaveText(expected[name]);
  }
}

function monthField(page: Page): Locator {
  return overview(page).getByLabel("Miesiąc", { exact: true });
}

// A label around a list also holds the option texts, so the lists are found
// by their accessible name.
function currencyField(page: Page): Locator {
  return overview(page).getByRole("combobox", { name: "Waluta", exact: true });
}

function viewField(page: Page): Locator {
  return overview(page).getByRole("combobox", { name: "Ujęcie", exact: true });
}

function text(page: Page, value: string): Locator {
  return overview(page).getByText(value, { exact: true });
}

const NO_BUDGET = "Brak budżetu na ten miesiąc";

/** The items of "Wymaga uwagi". */
function attentionItems(page: Page): Locator {
  return overview(page)
    .locator('[data-slot="card"]')
    .filter({ has: page.getByRole("heading", { name: "Wymaga uwagi" }) })
    .getByRole("listitem");
}

// The fixtures hold one rule whose target no longer fits its category
// (`e2e/fixtures/rules.ts`): "Wymaga uwagi" of every month counts it.
const RULES_TO_FIX = "Reguły do poprawy: 1";

/** The item of the rule to fix of the fixtures, with its link to the rules to fix. */
async function expectRulesToFix(page: Page): Promise<void> {
  const item = attentionItems(page).filter({ hasText: RULES_TO_FIX });
  await expect(item).toHaveCount(1);
  await expect(
    item.getByRole("link", { name: "Pokaż reguły do poprawy", exact: true }),
  ).toHaveAttribute("href", "/rules?problem=1");
}

/**
 * A month without a budget: "Wymaga uwagi" says so, with a link to plan it,
 * and besides the rule to fix of the fixtures nothing else.
 */
async function expectOnlyNoBudget(page: Page, month: string, currency = "PLN"): Promise<void> {
  await expect(attentionItems(page)).toHaveCount(2);
  await expect(attentionItems(page).filter({ hasText: NO_BUDGET })).toHaveCount(1);
  await expectRulesToFix(page);
  await expect(
    attentionItems(page).getByRole("link", { name: "Zaplanuj budżet", exact: true }),
  ).toHaveAttribute("href", `/budget?month=${month}&currency=${currency}`);
  await expect(text(page, "Nic nie wymaga uwagi.")).toHaveCount(0);
}

/**
 * "12 z 14" approved, and the share as the completeness bar and the number
 * next to it say it: "85,71%" as text, 85.71 of 100 as the bar's value.
 */
async function expectCompleteness(page: Page, approved: string, percent: string): Promise<void> {
  await expect(text(page, `Zatwierdzone: ${approved}`)).toBeVisible();
  await expect(text(page, percent)).toBeVisible();
  const bar = overview(page).getByRole("progressbar", { name: "Kompletność klasyfikacji" });
  await expect(bar).toHaveAttribute("aria-valuetext", percent);
  await expect(bar).toHaveAttribute(
    "aria-valuenow",
    String(Number(percent.replace(",", ".").replace("%", ""))),
  );
}

function zl(amount: string): string {
  return `${amount.replaceAll(" ", NBSP)}${NBSP}zł`;
}

function eur(amount: string): string {
  return `${amount.replaceAll(" ", NBSP)}${NBSP}€`;
}

/** The current month in Poland, as the page reads it, and its Polish name. */
function currentMonthInWarsaw(): { month: string; caption: string } {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const caption = new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "long",
  }).format(now);
  return { month: `${year}-${month}`, caption };
}

async function expectDefaultSelection(page: Page): Promise<void> {
  const { month, caption } = currentMonthInWarsaw();
  await expect(text(page, `${caption}, PLN, Łącznie`)).toBeVisible();
  await expect(monthField(page)).toHaveValue(month);
  await expect(currencyField(page)).toHaveValue("PLN");
  await expect(viewField(page)).toHaveValue("all");
  // No fixture is booked in the current month.
  await expect(text(page, EMPTY_MESSAGE)).toBeVisible();
  await expectCompleteness(page, "0 z 0", "100,00%");
}

test("the overview needs a session", async ({ page }) => {
  await page.goto("/?month=2026-03&currency=PLN&scope=all");
  await expect(page).toHaveURL("/login");
});

test("without parameters the overview shows the current month in PLN for all views", async ({
  page,
}) => {
  await signIn(page);

  await expect(page.getByText(`Zalogowano jako ${username}`)).toBeVisible();
  // The page title is the only heading that names the page; the overview
  // region has no second one under it.
  await expect(overview(page)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pulpit miesiąca");
  await expect(page.getByRole("heading", { name: "Przegląd miesiąca" })).toHaveCount(0);
  await expectDefaultSelection(page);
  await expectMetrics(page, {
    Przychody: zl("0,00"),
    Wydatki: zl("0,00"),
    "Podatki firmowe": zl("0,00"),
    "Oszczędności i inwestycje": zl("0,00"),
    "Wydatki bez podatków firmowych": zl("0,00"),
    "Wydatki bez podatków firmowych i oszczędności": zl("0,00"),
    Wynik: zl("0,00"),
  });
  // No fixture plans the current month.
  await expectOnlyNoBudget(page, currentMonthInWarsaw().month);
});

test("March 2026 in PLN for all views counts approved transactions only", async ({ page }) => {
  await signIn(page);
  await page.goto("/?month=2026-03&currency=PLN&scope=all");

  await expect(text(page, "marzec 2026, PLN, Łącznie")).toBeVisible();
  await expectMetrics(page, {
    Przychody: zl("9 000,00"),
    Wydatki: zl("2 666,56"),
    "Podatki firmowe": zl("300,00"),
    "Oszczędności i inwestycje": zl("400,00"),
    "Wydatki bez podatków firmowych": zl("2 366,56"),
    "Wydatki bez podatków firmowych i oszczędności": zl("1 966,56"),
    Wynik: zl("6 333,44"),
  });
  // The refund of the fixtures is booked in an expense category, so it is no
  // part of the income.
  await expect(incomeRefunds(page)).toHaveText(`w tym zwroty: ${zl("0,00")}`);
  await expect(metricCard(page, "Wydatki").locator("dd")).toHaveCount(1);
  await expectCompleteness(page, "12 z 14", "85,71%");
  await expect(text(page, "Do przeglądu: 1")).toBeVisible();
  await expect(text(page, "Niesklasyfikowane: 1")).toBeVisible();
  await expect(text(page, EMPTY_MESSAGE)).toHaveCount(0);
  await expect(text(page, "Transakcje do przeglądu: 1")).toBeVisible();
  await expect(text(page, "Transakcje niesklasyfikowane: 1")).toBeVisible();
  await expect(text(page, "Transakcje z możliwym duplikatem: 2")).toBeVisible();
  await expect(text(page, "Nic nie wymaga uwagi.")).toHaveCount(0);
});

test("March 2026 in PLN for the personal view", async ({ page }) => {
  await signIn(page);
  await page.goto("/?month=2026-03&currency=PLN&scope=personal");

  await expect(text(page, "marzec 2026, PLN, Prywatne")).toBeVisible();
  await expectMetrics(page, {
    Przychody: zl("8 000,00"),
    Wydatki: zl("2 366,56"),
    "Podatki firmowe": zl("0,00"),
    "Oszczędności i inwestycje": zl("400,00"),
    "Wydatki bez podatków firmowych": zl("2 366,56"),
    "Wydatki bez podatków firmowych i oszczędności": zl("1 966,56"),
    Wynik: zl("5 633,44"),
  });
  await expectCompleteness(page, "10 z 12", "83,33%");
  await expect(text(page, "Do przeglądu: 1")).toBeVisible();
  await expect(text(page, "Niesklasyfikowane: 1")).toBeVisible();
  await expect(text(page, "Transakcje do przeglądu: 1")).toBeVisible();
  await expect(text(page, "Transakcje niesklasyfikowane: 1")).toBeVisible();
  await expect(text(page, "Transakcje z możliwym duplikatem: 2")).toBeVisible();
});

test("March 2026 in PLN for the business view", async ({ page }) => {
  await signIn(page);
  await page.goto("/?month=2026-03&currency=PLN&scope=business");

  await expect(text(page, "marzec 2026, PLN, Firmowe")).toBeVisible();
  await expectMetrics(page, {
    Przychody: zl("1 000,00"),
    Wydatki: zl("300,00"),
    "Podatki firmowe": zl("300,00"),
    "Oszczędności i inwestycje": zl("0,00"),
    "Wydatki bez podatków firmowych": zl("0,00"),
    "Wydatki bez podatków firmowych i oszczędności": zl("0,00"),
    Wynik: zl("700,00"),
  });
  await expectCompleteness(page, "2 z 2", "100,00%");
  await expect(text(page, "Do przeglądu: 0")).toBeVisible();
  await expect(text(page, "Niesklasyfikowane: 0")).toBeVisible();
  // Nothing of the month needs attention; only the rule to fix of the
  // fixtures, which does not depend on the month, is there.
  await expect(attentionItems(page)).toHaveCount(1);
  await expectRulesToFix(page);
  await expect(text(page, "Nic nie wymaga uwagi.")).toHaveCount(0);
  await expect(overview(page).getByRole("link", { name: /^Pokaż / })).toHaveText([
    "Pokaż reguły do poprawy",
  ]);
});

test("March 2026 in EUR: the override moves the only transaction to the personal view", async ({
  page,
}) => {
  await signIn(page);

  const eurExpense = {
    Przychody: eur("0,00"),
    Wydatki: eur("42,00"),
    "Podatki firmowe": eur("0,00"),
    "Oszczędności i inwestycje": eur("0,00"),
    "Wydatki bez podatków firmowych": eur("42,00"),
    "Wydatki bez podatków firmowych i oszczędności": eur("42,00"),
    Wynik: eur("-42,00"),
  };
  for (const [scope, name] of [
    ["all", "Łącznie"],
    ["personal", "Prywatne"],
  ]) {
    await page.goto(`/?month=2026-03&currency=EUR&scope=${scope}`);
    await expect(text(page, `marzec 2026, EUR, ${name}`)).toBeVisible();
    await expectMetrics(page, eurExpense);
    await expectCompleteness(page, "1 z 1", "100,00%");
    await expect(text(page, EMPTY_MESSAGE)).toHaveCount(0);
  }

  await page.goto("/?month=2026-03&currency=EUR&scope=business");
  await expect(text(page, "marzec 2026, EUR, Firmowe")).toBeVisible();
  await expect(text(page, EMPTY_MESSAGE)).toBeVisible();
  await expectMetrics(page, {
    Przychody: eur("0,00"),
    Wydatki: eur("0,00"),
    "Podatki firmowe": eur("0,00"),
    "Oszczędności i inwestycje": eur("0,00"),
    "Wydatki bez podatków firmowych": eur("0,00"),
    "Wydatki bez podatków firmowych i oszczędności": eur("0,00"),
    Wynik: eur("0,00"),
  });
  await expectCompleteness(page, "0 z 0", "100,00%");
  // No budget of EUR.
  await expectOnlyNoBudget(page, "2026-03", "EUR");
});

test("April 2026 counts the transaction booked on 1 April with its operation in March", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/?month=2026-04&currency=PLN&scope=all");

  await expect(text(page, "kwiecień 2026, PLN, Łącznie")).toBeVisible();
  await expectMetrics(page, {
    Przychody: zl("0,00"),
    Wydatki: zl("20,00"),
    "Podatki firmowe": zl("0,00"),
    "Oszczędności i inwestycje": zl("0,00"),
    "Wydatki bez podatków firmowych": zl("20,00"),
    "Wydatki bez podatków firmowych i oszczędności": zl("20,00"),
    Wynik: zl("-20,00"),
  });
  await expectCompleteness(page, "1 z 1", "100,00%");
  await expectOnlyNoBudget(page, "2026-04");
});

test("the form shows the chosen month, currency and view", async ({ page }) => {
  await signIn(page);

  await monthField(page).fill("2026-03");
  await currencyField(page).selectOption("EUR");
  await viewField(page).selectOption({ label: "Firmowe" });
  await overview(page).getByRole("button", { name: "Pokaż" }).click();

  await expect(page).toHaveURL("/?month=2026-03&currency=EUR&scope=business");
  await expect(text(page, "marzec 2026, EUR, Firmowe")).toBeVisible();
  await expect(text(page, EMPTY_MESSAGE)).toBeVisible();
  await expectCompleteness(page, "0 z 0", "100,00%");
  await expect(monthField(page)).toHaveValue("2026-03");
  await expect(currencyField(page)).toHaveValue("EUR");
  await expect(viewField(page)).toHaveValue("business");
});

test("the next and previous month links keep the currency and the view", async ({ page }) => {
  await signIn(page);
  await page.goto("/?month=2026-03&currency=EUR&scope=personal");

  await overview(page).getByRole("link", { name: "Następny miesiąc" }).click();
  await expect(page).toHaveURL("/?month=2026-04&currency=EUR&scope=personal");
  await expect(text(page, "kwiecień 2026, EUR, Prywatne")).toBeVisible();
  await expect(monthField(page)).toHaveValue("2026-04");
  await expect(text(page, EMPTY_MESSAGE)).toBeVisible();

  await overview(page).getByRole("link", { name: "Poprzedni miesiąc" }).click();
  await expect(page).toHaveURL("/?month=2026-03&currency=EUR&scope=personal");
  await expect(text(page, "marzec 2026, EUR, Prywatne")).toBeVisible();
  await expect(metric(page, "Wydatki")).toHaveText(eur("42,00"));
});

test("invalid parameters fall back to the defaults", async ({ page }) => {
  await signIn(page);
  await page.goto("/?month=2026-13&currency=XYZ&scope=foo");

  await expectDefaultSelection(page);

  // Years outside 1900–2999, just beyond the range and at the ends of four digits.
  for (const month of ["1899-12", "3000-01", "0000-05", "9999-12"]) {
    await page.goto(`/?month=${month}`);
    await expectDefaultSelection(page);
  }
});

test("the first and the last accepted month show with links to their neighbours", async ({
  page,
}) => {
  await signIn(page);

  await page.goto("/?month=1900-01&currency=PLN&scope=all");
  await expect(text(page, "styczeń 1900, PLN, Łącznie")).toBeVisible();
  await expect(text(page, EMPTY_MESSAGE)).toBeVisible();
  await expect(overview(page).getByRole("link", { name: "Poprzedni miesiąc" })).toHaveAttribute(
    "href",
    "/?month=1899-12&currency=PLN&scope=all",
  );

  await page.goto("/?month=2999-12&currency=PLN&scope=all");
  await expect(text(page, "grudzień 2999, PLN, Łącznie")).toBeVisible();
  await expect(text(page, EMPTY_MESSAGE)).toBeVisible();
  await expect(overview(page).getByRole("link", { name: "Następny miesiąc" })).toHaveAttribute(
    "href",
    "/?month=3000-01&currency=PLN&scope=all",
  );
});

// Each attention item leads to the list filtered to the month, currency and
// view of the overview; the list counts as many transactions as the item.
const ATTENTION_LINKS = [
  {
    item: "Transakcje do przeglądu",
    link: "Pokaż do przeglądu",
    filter: "state=needs_review",
    rows: ["Do sprawdzenia"],
  },
  {
    item: "Transakcje niesklasyfikowane",
    link: "Pokaż niesklasyfikowane",
    filter: "state=unclassified",
    rows: ["Bez kategorii"],
  },
  {
    item: "Transakcje z możliwym duplikatem",
    link: "Pokaż możliwe duplikaty",
    filter: "duplicates=only",
    rows: ["Duplikat z banku", "Duplikat z arkusza"],
  },
  {
    item: "Wpływy w kategoriach wydatku",
    link: "Pokaż wpływy w kategoriach wydatku",
    filter: "attention=income-in-expense",
    rows: ["Zwrot za zakupy"],
  },
] as const;

for (const { item, link, filter, rows } of ATTENTION_LINKS) {
  test(`"${link}" lists the transactions the item counts`, async ({ page }) => {
    await signIn(page);
    await page.goto("/?month=2026-03&currency=PLN&scope=all");

    // The item, its link and the list all count the same transactions.
    await expect(text(page, `${item}: ${rows.length}`)).toBeVisible();

    await overview(page).getByRole("link", { name: link, exact: true }).click();
    await expect(page).toHaveURL(
      `/transactions?from=2026-03-01&to=2026-03-31&currency=PLN&scope=all&${filter}`,
    );
    await expect(page.getByRole("heading", { level: 1, name: "Transakcje" })).toBeVisible();
    await expect(page.getByText(`Liczba transakcji: ${rows.length}`)).toBeVisible();
    await expect(page.getByRole("table").locator("tbody tr").getByRole("link")).toHaveText([
      ...rows,
    ]);
  });
}

// The opening balances. "Dom" and "bank 1" are the accounts of PLN in the
// personal view; "Ćwiczebne konto" is the one of EUR, business; "Cyfrowe
// konto" is excluded from every view.

function balances(page: Page): Locator {
  return overview(page).getByRole("region", { name: "Salda otwarcia" });
}

function balanceRow(page: Page, account: string): Locator {
  return balances(page)
    .getByRole("listitem")
    .filter({ has: page.getByText(account, { exact: true }) });
}

function attention(page: Page): Locator {
  return overview(page)
    .locator('[data-slot="card"]')
    .filter({ has: page.getByRole("heading", { name: "Wymaga uwagi" }) });
}

const BALANCE_FIELD = "Saldo na 1. dzień miesiąca (PLN)";

async function expectBalance(
  page: Page,
  account: string,
  status: string,
  amount: string,
): Promise<void> {
  const row = balanceRow(page, account);
  await expect(row.getByText(status, { exact: true })).toBeVisible();
  await expect(row.getByText(amount, { exact: true })).toBeVisible();
}

test("March 2026: the balances of the accounts, a moved-over difference kept out of attention", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/?month=2026-03&currency=PLN&scope=all");

  await expect(balances(page).getByText(zl("10 979,40"), { exact: true })).toBeVisible();
  await expect(balances(page).getByText(/bez salda$/)).toHaveCount(0);
  await expect(balances(page).getByRole("listitem")).toHaveCount(2);
  await expectBalance(page, "bank 1", "przeniesione", zl("9 750,00"));
  await expectBalance(page, "Dom", "wyliczone ze stycznia 2025", zl("1 229,40"));
  for (const account of ["Cyfrowe konto", "Ćwiczebne konto"]) {
    await expect(balances(page).getByText(account, { exact: true })).toHaveCount(0);
  }

  // The difference of the balance moved over shows in the section only.
  await expect(balanceRow(page, "bank 1")).toContainText(
    `Wyliczone: ${zl("9 717,10")}, różnica: ${zl("32,90")}. Różnica zostawiona.`,
  );
  await expect(balanceRow(page, "Dom")).not.toContainText("Wyliczone:");
  await expect(attention(page).getByText(/^bank 1/)).toHaveCount(0);
  await expect(attention(page).getByText(/^Brak salda otwarcia/)).toHaveCount(0);
  await expect(attention(page).getByRole("button", { name: /^Przyjmij wyliczone/ })).toHaveCount(
    0,
  );

  // A balance moved over can be corrected, not deleted.
  await balanceRow(page, "bank 1").getByRole("button", { name: "Popraw: bank 1" }).click();
  await expect(balanceRow(page, "bank 1").getByLabel(BALANCE_FIELD)).toHaveValue("9750,00");
  await expect(balanceRow(page, "bank 1").getByRole("button", { name: "Usuń saldo" })).toHaveCount(
    0,
  );
});

test("the balances follow the currency and the view of the overview", async ({ page }) => {
  await signIn(page);

  await page.goto("/?month=2026-03&currency=PLN&scope=business");
  await expect(
    balances(page).getByText("Brak kont w tej walucie i ujęciu — nie ma sald do pokazania."),
  ).toBeVisible();

  await page.goto("/?month=2026-03&currency=EUR&scope=all");
  await expect(balances(page).getByRole("listitem")).toHaveCount(1);
  await expectBalance(page, "Ćwiczebne konto", "wyliczone z lutego 2026", eur("500,00"));

  await page.goto("/?month=2026-03&currency=EUR&scope=personal");
  await expect(
    balances(page).getByText("Brak kont w tej walucie i ujęciu — nie ma sald do pokazania."),
  ).toBeVisible();
});

test("a computed balance warns of possible duplicates in its period and lists them", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/?month=2026-04&currency=PLN&scope=all");

  const row = balanceRow(page, "bank 1");
  // 9 750,00 zł on 1 March and 6 761,44 zł of the transactions of March.
  await expectBalance(page, "bank 1", "wyliczone z marca 2026", zl("16 511,44"));
  await expect(
    row.getByText("Transakcje z możliwym duplikatem w okresie wyliczenia: 2"),
  ).toBeVisible();
  await row.getByRole("link", { name: "Pokaż duplikaty z okresu wyliczenia" }).click();
  await expect(page).toHaveURL(
    /^.*\/transactions\?from=2026-03-01&to=2026-03-31&account=[0-9a-f-]+&duplicates=only$/,
  );
  await expect(page.getByText("Liczba transakcji: 2")).toBeVisible();
  await expect(page.getByRole("table").locator("tbody tr").getByRole("link")).toHaveText([
    "Duplikat z banku",
    "Duplikat z arkusza",
  ]);
});

test("a balance entered for an account without one counts in the sum and the next month", async ({
  page,
}) => {
  await signIn(page);
  // No balance of either account comes before 2025.
  await page.goto("/?month=2024-06&currency=PLN&scope=all");

  const row = balanceRow(page, "bank 1");
  await expect(balances(page).getByText(zl("0,00"), { exact: true })).toBeVisible();
  await expect(balances(page).getByText("bez 2 kont bez salda", { exact: true })).toBeVisible();
  await expect(row.getByText("brak salda", { exact: true })).toBeVisible();
  await expect(attention(page).getByText("Brak salda otwarcia: 2 konta")).toBeVisible();
  await expect(
    attention(page).getByRole("link", { name: "Pokaż salda otwarcia" }),
  ).toHaveAttribute("href", "#salda-otwarcia");

  await test.step("an amount that cannot be read is refused and nothing is saved", async () => {
    await row.getByRole("button", { name: "Wpisz saldo: bank 1" }).click();
    const field = row.getByLabel(BALANCE_FIELD);
    await expect(field).toBeFocused();
    await field.fill("12,34,56");
    await row.getByRole("button", { name: "Zapisz" }).click();
    await expect(row.getByRole("alert")).toHaveText(
      "Wpisz kwotę salda, np. 1 234,56 albo -250,00.",
    );
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveValue("12,34,56");
    await expect(row.getByText("brak salda", { exact: true })).toBeVisible();
  });

  await test.step("a balance is saved and counted", async () => {
    await row.getByLabel(BALANCE_FIELD).fill("1 234,56");
    await row.getByRole("button", { name: "Zapisz" }).click();
    await expect(row.getByRole("status")).toHaveText("Zapisano saldo otwarcia.");
    // The form closed under the focused button: the focus goes to the one that opens it.
    await expect(row.getByRole("button", { name: "Popraw: bank 1" })).toBeFocused();
    await expectBalance(page, "bank 1", "wpisane", zl("1 234,56"));
    await expect(balances(page).getByText(zl("1 234,56"), { exact: true })).toHaveCount(2);
    await expect(balances(page).getByText("bez 1 konta bez salda", { exact: true })).toBeVisible();
    await expect(attention(page).getByText("Brak salda otwarcia: 1 konto")).toBeVisible();
  });

  await test.step("the next month is computed from it", async () => {
    await overview(page).getByRole("link", { name: "Następny miesiąc" }).click();
    await expect(page).toHaveURL("/?month=2024-07&currency=PLN&scope=all");
    await expectBalance(page, "bank 1", "wyliczone z czerwca 2024", zl("1 234,56"));
  });

  await test.step("deleted after its question, it leaves the account without one", async () => {
    await overview(page).getByRole("link", { name: "Poprzedni miesiąc" }).click();
    await expect(page).toHaveURL("/?month=2024-06&currency=PLN&scope=all");
    await row.getByRole("button", { name: "Popraw: bank 1" }).click();
    await expect(row.getByLabel(BALANCE_FIELD)).toHaveValue("1234,56");
    await row.getByRole("button", { name: "Usuń saldo" }).click();
    const question = row.getByRole("group", {
      name: "Usunąć wpisane saldo? Konto będzie bez salda.",
    });
    await question.getByRole("button", { name: "Usuń", exact: true }).click();
    await expect(row.getByRole("status")).toHaveText("Usunięto wpisane saldo otwarcia.");
    await expect(row.getByText("brak salda", { exact: true })).toBeVisible();
    await expect(balances(page).getByText("bez 2 kont bez salda", { exact: true })).toBeVisible();
  });
});

test("\"Zostaw wpisane\" keeps the stored balance and takes the item away", async ({ page }) => {
  await signIn(page);
  await page.goto("/?month=2026-06&currency=PLN&scope=all");

  const item = attention(page)
    .getByRole("listitem")
    .filter({ hasText: /^bank 1: zapisane/ });
  await expect(item).toContainText(
    `bank 1: zapisane ${zl("16 000,00")}, wyliczone ${zl("16 491,44")}`,
  );
  await expect(balanceRow(page, "bank 1")).toContainText(
    `Wyliczone: ${zl("16 491,44")}, różnica: ${zl("-491,44")}. Różnica czeka na decyzję`,
  );

  await item.getByRole("button", { name: "Zostaw wpisane: bank 1" }).click();
  await expect(item).toHaveCount(0);
  // The item went away with its button: "Wymaga uwagi" says what was decided
  // and takes the focus.
  const status = attention(page).getByRole("status");
  await expect(status).toHaveText("bank 1: Zostawiono wpisane saldo.");
  await expect(status).toBeFocused();
  // Only the month without a budget is left.
  await expectOnlyNoBudget(page, "2026-06");
  await expectBalance(page, "bank 1", "wpisane", zl("16 000,00"));
  await expect(balanceRow(page, "bank 1")).toContainText("Różnica zostawiona.");
});

test("\"Przyjmij wyliczone\" takes the computed balance as the stored one", async ({ page }) => {
  await signIn(page);
  await page.goto("/?month=2026-08&currency=PLN&scope=all");

  const item = attention(page)
    .getByRole("listitem")
    .filter({ hasText: /^bank 1: zapisane/ });
  await expect(item).toContainText(
    `bank 1: zapisane ${zl("17 000,00")}, wyliczone ${zl("16 000,00")}`,
  );

  await item.getByRole("button", { name: "Przyjmij wyliczone: bank 1" }).click();
  await expect(item).toHaveCount(0);
  const status = attention(page).getByRole("status");
  await expect(status).toHaveText("bank 1: Przyjęto wyliczone saldo.");
  await expect(status).toBeFocused();
  await expectOnlyNoBudget(page, "2026-08");
  await expectBalance(page, "bank 1", "wpisane", zl("16 000,00"));
  await expect(balanceRow(page, "bank 1")).not.toContainText("Wyliczone:");
});

test("a balance entered by hand is deleted after its question and computed again", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/?month=2026-10&currency=PLN&scope=all");

  const row = balanceRow(page, "bank 1");
  await expectBalance(page, "bank 1", "wpisane", zl("15 000,00"));
  await row.getByRole("button", { name: "Popraw: bank 1" }).click();
  await row.getByRole("button", { name: "Usuń saldo" }).click();
  const question = row.getByRole("group", {
    name: "Usunąć wpisane saldo? Saldo będzie wyliczane z sierpnia 2026.",
  });
  // The question takes the focus to "Anuluj", which keeps the balance, gives
  // the focus back to "Usuń saldo" and asks again next time.
  await expect(question.getByRole("button", { name: "Anuluj" })).toBeFocused();
  await question.getByRole("button", { name: "Anuluj" }).click();
  await expect(question).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Usuń saldo" })).toBeFocused();
  await row.getByRole("button", { name: "Usuń saldo" }).click();
  await question.getByRole("button", { name: "Usuń", exact: true }).click();

  await expect(row.getByRole("status")).toHaveText("Usunięto wpisane saldo otwarcia.");
  await expect(row.getByText("wyliczone z sierpnia 2026", { exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: "Wpisz saldo: bank 1" })).toBeFocused();
});

// The plan of the month. The budget of PLN in March 2026 (e2e/fixtures/budget.ts)
// plans 8 000,00 zł of income in "Kategoria C" and 2 350,00 zł of expense:
// 1 200,00 zł in "Kategoria B" and 1 000,00 + 150,00 zł in "Kategoria A"; its
// only fixed occurrence is skipped, and every fixed item of the fixtures
// ended with each occurrence decided, so nothing is overdue or expected
// whatever the day the tests run on.

function monthPlan(page: Page): Locator {
  return overview(page).getByRole("region", { name: "Plan miesiąca" });
}

function planSide(page: Page, side: "Wpływy" | "Wydatki"): Locator {
  return monthPlan(page).getByRole("region", { name: side });
}

function planRow(page: Page, side: "Wpływy" | "Wydatki", root: string): Locator {
  return planSide(page, side)
    .getByRole("listitem")
    .filter({ has: page.getByText(root, { exact: true }) });
}

async function expectPlanRow(
  page: Page,
  side: "Wpływy" | "Wydatki",
  root: string,
  amounts: string,
  percent: string,
): Promise<void> {
  const row = planRow(page, side, root);
  await expect(row).toContainText(amounts);
  const bar = row.getByRole("progressbar", { name: `${root}: wykonanie planu` });
  await expect(bar).toHaveAttribute("aria-valuetext", percent);
  await expect(row.getByText(percent, { exact: true })).toBeVisible();
}

const SHARED_PLAN_NOTE =
  "Plan budżetu jest wspólny dla całego gospodarstwa; wykonanie dotyczy wybranego ujęcia.";

test("March 2026 shows the plan next to its execution and its largest overruns", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/?month=2026-03&currency=PLN&scope=all");

  // Between the amount cards and the opening balances.
  const result = (await metricCard(page, "Wynik").boundingBox())?.y ?? Infinity;
  const plan = (await monthPlan(page).boundingBox())?.y ?? -Infinity;
  const balancesTop = (await balances(page).boundingBox())?.y ?? -Infinity;
  expect(plan).toBeGreaterThan(result);
  expect(balancesTop).toBeGreaterThan(plan);

  await expect(monthPlan(page).getByText(SHARED_PLAN_NOTE)).toHaveCount(0);
  await expect(monthPlan(page).getByRole("link", { name: "Otwórz budżet" })).toHaveAttribute(
    "href",
    "/budget?month=2026-03&currency=PLN",
  );

  await expect(planSide(page, "Wpływy")).toContainText(
    `Wykonanie ${zl("9 000,00")} z planu ${zl("8 000,00")}`,
  );
  await expect(planSide(page, "Wydatki")).toContainText(
    `Wykonanie ${zl("2 666,56")} z planu ${zl("2 350,00")}`,
  );
  // The roots in the order of the tree: "Kategoria B" before "Kategoria A".
  await expect(planSide(page, "Wydatki").getByRole("listitem")).toHaveCount(2);
  await expect(planSide(page, "Wydatki").getByRole("progressbar")).toHaveCount(2);
  await expect(planSide(page, "Wydatki").getByRole("progressbar").first()).toHaveAccessibleName(
    "Kategoria B: wykonanie planu",
  );
  const ofPlan = (executed: string, planned: string) => `${zl(executed)} z planu ${zl(planned)}`;
  await expectPlanRow(page, "Wpływy", "Kategoria C", ofPlan("9 000,00", "8 000,00"), "112,50%");
  // Both beyond their plan.
  await expectPlanRow(page, "Wydatki", "Kategoria B", ofPlan("1 432,00", "1 200,00"), "119,33%");
  await expectPlanRow(page, "Wydatki", "Kategoria A", ofPlan("1 234,56", "1 150,00"), "107,35%");
  await expect(planRow(page, "Wydatki", "Kategoria B")).toContainText(
    `Przekroczenie o ${zl("232,00")}`,
  );
  // Income beyond its plan is no overrun.
  await expect(planRow(page, "Wpływy", "Kategoria C").getByText(/^Przekroczenie/)).toHaveCount(0);

  // The overruns of expense, the larger first, lead to the budget.
  const overruns = attentionItems(page).filter({ hasText: "Największe przekroczenia planu" });
  await expect(overruns).toContainText(
    `Największe przekroczenia planu: Kategoria B o ${zl("232,00")}, Kategoria A o ${zl("84,56")}`,
  );
  await overruns.getByRole("link", { name: "Pokaż budżet", exact: true }).click();
  await expect(page).toHaveURL("/budget?month=2026-03&currency=PLN");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Budżet");

  await page.goto("/?month=2026-03&currency=PLN&scope=all");
  await expect(text(page, NO_BUDGET)).toHaveCount(0);
  await expect(attentionItems(page).filter({ hasText: /po terminie|Spodziewane/ })).toHaveCount(0);
});

test("the plan is the whole household's in the personal view", async ({ page }) => {
  await signIn(page);
  await page.goto("/?month=2026-03&currency=PLN&scope=personal");

  await expect(monthPlan(page).getByText(SHARED_PLAN_NOTE, { exact: true })).toBeVisible();
  // The whole plan, the execution of the view.
  await expect(planSide(page, "Wpływy")).toContainText(
    `Wykonanie ${zl("8 000,00")} z planu ${zl("8 000,00")}`,
  );
  await expect(planSide(page, "Wydatki")).toContainText(
    `Wykonanie ${zl("2 366,56")} z planu ${zl("2 350,00")}`,
  );
});

test("a month without a budget says so and leads to the budget", async ({ page }) => {
  await signIn(page);
  await page.goto("/?month=2026-04&currency=PLN&scope=all");

  await expect(
    monthPlan(page).getByText("Ten miesiąc nie ma planu budżetu w tej walucie.", { exact: true }),
  ).toBeVisible();
  await expect(monthPlan(page).getByRole("progressbar")).toHaveCount(0);
  await expectOnlyNoBudget(page, "2026-04");

  await attentionItems(page).getByRole("link", { name: "Zaplanuj budżet", exact: true }).click();
  await expect(page).toHaveURL("/budget?month=2026-04&currency=PLN");
});
