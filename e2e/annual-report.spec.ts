import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";

// The data comes from e2e/fixtures/catalog.ts and e2e/fixtures/transactions.ts,
// written by the global setup; the fixtures are booked in 2026-01…2026-04.
// Each month row of the report is checked against the month overview of that
// month, which counts with the same query; March is also checked against the
// amounts worked out by hand in month-overview.spec.ts. Only correct sign-ins
// here: the sign-in throttle is shared by the server.


/** The columns of the report that the month overview shows as cards. */
const SHARED_METRICS = [
  "Przychody",
  "Wydatki",
  "Podatki firmowe",
  "Oszczędności i inwestycje",
  "Wydatki bez podatków firmowych",
  "Wydatki bez podatków firmowych i oszczędności",
  "Wynik",
] as const;

const COLUMNS = [
  "Miesiąc",
  "Przychody",
  "Wydatki",
  "Podatki firmowe",
  "Oszczędności i inwestycje",
  "Wydatki bez podatków firmowych",
  "Wydatki bez podatków firmowych i oszczędności",
  "Przychody po podatkach firmowych",
  "Wynik",
  "Kompletność",
] as const;

type Column = (typeof COLUMNS)[number];

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

function zl(amount: string): string {
  return `${amount} zł`;
}

/**
 * The report section. A role query skips hidden elements, and Next keeps a
 * page left by client navigation hidden in the DOM.
 */
function report(page: Page): Locator {
  return page.getByRole("region", { name: "Raport roczny" });
}

function monthRow(page: Page, monthName: string): Locator {
  return report(page)
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: monthName, exact: true }) });
}

/**
 * The text with every run of whitespace as one space: `innerText` gives the
 * no-break spaces of an amount as spaces, and a line break between the lines
 * of a cell. month-overview.spec.ts checks the no-break spaces themselves.
 */
function sameSpaces(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The text of each column of a row, by the column headers of the table. */
async function rowValues(page: Page, row: Locator): Promise<Record<Column, string>> {
  await expect(report(page).getByRole("columnheader")).toHaveText([...COLUMNS]);
  const cells = await row.locator("th, td").allInnerTexts();
  expect(cells).toHaveLength(COLUMNS.length);
  return Object.fromEntries(
    COLUMNS.map((column, index) => [column, sameSpaces(cells[index])]),
  ) as Record<Column, string>;
}

/** The amount of a card of the month overview. */
function overviewMetric(page: Page, name: string): Locator {
  return page
    .getByRole("region", { name: "Przegląd miesiąca" })
    .locator("dl > div")
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
    .locator("dd");
}

test("the report needs a session", async ({ page }) => {
  await page.goto("/annual-report?year=2026&currency=PLN&scope=all");
  await expect(page).toHaveURL("/login");
});

test("the menu leads to the report of the current year in PLN for all views", async ({ page }) => {
  await signIn(page);
  await page
    .getByRole("link", { name: "Raport roczny", exact: true })
    .filter({ visible: true })
    .click();

  await expect(page).toHaveURL("/annual-report");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Raport roczny");
  const year = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Warsaw", year: "numeric" })
    .format(new Date());
  await expect(report(page).getByText(`${year}, PLN, Łącznie`, { exact: true })).toBeVisible();
  await expect(report(page).getByLabel("Rok", { exact: true })).toHaveValue(year);
  await expect(report(page).getByRole("combobox", { name: "Waluta", exact: true })).toHaveValue(
    "PLN",
  );
  await expect(report(page).getByRole("combobox", { name: "Ujęcie", exact: true })).toHaveValue(
    "all",
  );
});

test("March 2026 in the report gives the amounts of the month overview", async ({ page }) => {
  await signIn(page);
  await page.goto("/annual-report?year=2026&currency=PLN&scope=all");
  await expect(report(page).getByText("2026, PLN, Łącznie", { exact: true })).toBeVisible();

  const march = await rowValues(page, monthRow(page, "marzec 2026"));
  // Worked out by hand from the fixtures, as in month-overview.spec.ts.
  expect(march).toEqual({
    Miesiąc: "marzec 2026",
    Przychody: zl("9 000,00"),
    Wydatki: zl("2 666,56"),
    "Podatki firmowe": zl("300,00"),
    "Oszczędności i inwestycje": zl("400,00"),
    "Wydatki bez podatków firmowych": zl("2 366,56"),
    "Wydatki bez podatków firmowych i oszczędności": zl("1 966,56"),
    "Przychody po podatkach firmowych": zl("8 700,00"),
    Wynik: zl("6 333,44"),
    Kompletność: "85,71% 12 z 14",
  });
});

for (const { month, name } of [
  { month: "2026-01", name: "styczeń 2026" },
  { month: "2026-03", name: "marzec 2026" },
  { month: "2026-04", name: "kwiecień 2026" },
  { month: "2026-02", name: "luty 2026" },
]) {
  test(`the row of ${name} is the month overview its link leads to`, async ({ page }) => {
    await signIn(page);
    await page.goto("/annual-report?year=2026&currency=PLN&scope=personal");

    const row = monthRow(page, name);
    const values = await rowValues(page, row);

    await row.getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(`/?month=${month}&currency=PLN&scope=personal`);
    await expect(page.getByText(`${name}, PLN, Prywatne`, { exact: true })).toBeVisible();
    for (const metric of SHARED_METRICS) {
      expect(sameSpaces(await overviewMetric(page, metric).innerText()), metric).toBe(
        values[metric],
      );
    }
  });
}

test("the previous and next year links keep the currency and the view", async ({ page }) => {
  await signIn(page);
  await page.goto("/annual-report?year=2026&currency=EUR&scope=personal");

  await report(page).getByRole("link", { name: "Poprzedni rok" }).click();
  await expect(page).toHaveURL("/annual-report?year=2025&currency=EUR&scope=personal");
  await expect(report(page).getByText("2025, EUR, Prywatne", { exact: true })).toBeVisible();
  await expect(report(page).getByLabel("Rok", { exact: true })).toHaveValue("2025");
  await expect(monthRow(page, "styczeń 2025")).toBeVisible();
  await expect(monthRow(page, "grudzień 2025")).toBeVisible();

  await report(page).getByRole("link", { name: "Następny rok" }).click();
  await expect(page).toHaveURL("/annual-report?year=2026&currency=EUR&scope=personal");
  await expect(report(page).getByText("2026, EUR, Prywatne", { exact: true })).toBeVisible();
  // The only EUR fixture: an expense of 42,00 € in March.
  expect((await rowValues(page, monthRow(page, "marzec 2026"))).Wydatki).toBe("42,00 €");
});

test("the form shows the chosen year, currency and view", async ({ page }) => {
  await signIn(page);
  await page.goto("/annual-report?year=2026&currency=PLN&scope=all");

  await report(page).getByLabel("Rok", { exact: true }).fill("2025");
  await report(page).getByRole("combobox", { name: "Waluta", exact: true }).selectOption("EUR");
  await report(page)
    .getByRole("combobox", { name: "Ujęcie", exact: true })
    .selectOption({ label: "Firmowe" });
  await report(page).getByRole("button", { name: "Pokaż" }).click();

  await expect(page).toHaveURL("/annual-report?year=2025&currency=EUR&scope=business");
  await expect(report(page).getByText("2025, EUR, Firmowe", { exact: true })).toBeVisible();
});

test("a future year shows its months as dashes and no average", async ({ page }) => {
  await signIn(page);
  await page.goto("/annual-report?year=2999&currency=PLN&scope=all");

  await expect(report(page).getByText("2999, PLN, Łącznie", { exact: true })).toBeVisible();
  await expect(
    report(page).getByText("Ten rok jeszcze się nie zaczął, więc nie ma w nim sum ani średnich."),
  ).toBeVisible();
  const values = await rowValues(page, monthRow(page, "czerwiec 2999"));
  for (const column of COLUMNS.slice(1)) {
    expect(values[column], column).toBe("—");
  }
  await expect(report(page).getByRole("rowheader", { name: "Suma", exact: true })).toBeVisible();
  await expect(report(page).getByRole("rowheader", { name: "Średnia", exact: true })).toHaveCount(0);
});

test("invalid parameters fall back to the defaults", async ({ page }) => {
  await signIn(page);
  await page.goto("/annual-report?year=1899&currency=XYZ&scope=foo");

  const year = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Warsaw", year: "numeric" })
    .format(new Date());
  await expect(report(page).getByText(`${year}, PLN, Łącznie`, { exact: true })).toBeVisible();
});

// The warning leads to the list of the year filtered to the same currency and
// view; the list counts as many transactions as the warning.
for (const { link, filter, count } of [
  { link: "Pokaż do przeglądu", filter: "state=needs_review", count: "Do przeglądu" },
  { link: "Pokaż niesklasyfikowane", filter: "state=unclassified", count: "niesklasyfikowane" },
] as const) {
  test(`"${link}" lists the transactions of the year the warning counts`, async ({ page }) => {
    await signIn(page);
    await page.goto("/annual-report?year=2026&currency=PLN&scope=all");

    const warning = report(page).getByRole("status").filter({
      hasText: "Nie wszystkie transakcje roku są zatwierdzone.",
    });
    const text = await warning.innerText();
    const counted = new RegExp(`${count}: (\\d+)`).exec(text)?.[1];
    expect(counted).toBeDefined();
    expect(Number(counted)).toBeGreaterThan(0);

    await warning.getByRole("link", { name: link, exact: true }).click();
    await expect(page).toHaveURL(
      `/transactions?from=2026-01-01&to=2026-12-31&currency=PLN&scope=all&${filter}`,
    );
    await expect(page.getByRole("heading", { level: 1, name: "Transakcje" })).toBeVisible();
    await expect(page.getByText(`Liczba transakcji: ${counted}`)).toBeVisible();
  });
}
