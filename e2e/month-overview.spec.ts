import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";

// The data comes from e2e/fixtures/catalog.ts and e2e/fixtures/transactions.ts,
// written by the global setup. The expected amounts are worked out by hand
// from those fixtures, not with the code under test. Only correct sign-ins
// here: the sign-in throttle is shared by the server.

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

function metric(page: Page, name: Metric): Locator {
  return overview(page)
    .locator("dl > div")
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
    .locator("dd");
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
  await expect(text(page, "Nic nie wymaga uwagi.")).toBeVisible();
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
  await expect(text(page, "Nic nie wymaga uwagi.")).toBeVisible();
  await expect(overview(page).getByRole("link", { name: /^Pokaż / })).toHaveCount(0);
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
  await expect(text(page, "Nic nie wymaga uwagi.")).toBeVisible();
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
  await expect(text(page, "Nic nie wymaga uwagi.")).toBeVisible();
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
