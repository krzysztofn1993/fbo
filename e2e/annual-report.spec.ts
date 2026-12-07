import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";

// The data comes from e2e/fixtures/catalog.ts and e2e/fixtures/transactions.ts,
// written by the global setup; the fixtures are booked in 2026-01…2026-04.
// Each month row of the report is checked against the month overview of that
// month, which counts with the same query; March is also checked against the
// amounts worked out by hand in month-overview.spec.ts. The category matrices
// below the table are checked against its expense and against the list their
// cells lead to. Only correct sign-ins here: the sign-in throttle is shared by
// the server.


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
  "W tym zwroty",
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
  const table = report(page).getByRole("table", { name: /^Wykonanie miesiąc po miesiącu/ });
  await expect(table.getByRole("columnheader")).toHaveText([...COLUMNS]);
  const cells = await row.locator("th, td").allInnerTexts();
  expect(cells).toHaveLength(COLUMNS.length);
  return Object.fromEntries(
    COLUMNS.map((column, index) => [column, sameSpaces(cells[index])]),
  ) as Record<Column, string>;
}

/** A card of the month overview. */
function overviewCard(page: Page, name: string): Locator {
  return page
    .getByRole("region", { name: "Przegląd miesiąca" })
    .locator("dl > div")
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) });
}

/** The amount of a card of the month overview: the first value of the card. */
function overviewMetric(page: Page, name: string): Locator {
  return overviewCard(page, name).locator("dd").first();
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
    // The refund of the fixtures is booked in an expense category.
    "W tym zwroty": zl("0,00"),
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
    // The refunds: a line of the income card.
    const refunds = overviewCard(page, "Przychody").locator("dd").nth(1);
    expect(sameSpaces(await refunds.innerText())).toBe(`w tym zwroty: ${values["W tym zwroty"]}`);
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

test("the warning of inflows in expense categories lists them for the whole year", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/annual-report?year=2026&currency=PLN&scope=all");

  // The one inflow of the fixtures booked in an expense category.
  const warning = report(page).getByRole("status").filter({
    hasText: "Wpływy w kategoriach wydatku: 1",
  });
  await expect(warning).toBeVisible();
  await warning.getByRole("link", { name: "Pokaż wpływy w kategoriach wydatku" }).click();
  await expect(page).toHaveURL(
    "/transactions?from=2026-01-01&to=2026-12-31&currency=PLN&scope=all&attention=income-in-expense",
  );
  await expect(page.getByText("Liczba transakcji: 1")).toBeVisible();
  await expect(page.getByRole("table").locator("tbody tr").getByRole("link")).toHaveText([
    "Zwrot za zakupy",
  ]);
});

test("a year without inflows in expense categories has no such warning", async ({ page }) => {
  await signIn(page);
  await page.goto("/annual-report?year=2026&currency=PLN&scope=business");

  await expect(report(page).getByText("2026, PLN, Firmowe", { exact: true })).toBeVisible();
  await expect(report(page).getByText(/^Wpływy w kategoriach wydatku/)).toHaveCount(0);
});

// The category matrices: the expense of every month comes from the parts of
// the fixtures by category, Kategoria A is the labeled root with "etykieta 1"
// on one transaction in March, and Kategoria B has its subcategories.

/** A category matrix of the report, by its title. */
function matrix(page: Page, title: string): Locator {
  return report(page).getByRole("region", { name: title, exact: true });
}

function matrixRow(page: Page, title: string, name: string): Locator {
  return matrix(page, title)
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name, exact: true }) });
}

/** "-1 234,56 zł" → -123456n: an amount of two decimal places in minor units. */
function minorUnits(text: string): bigint {
  const digits = text.replace(/[^\d,\-−]/g, "").replace("−", "-").replace(",", "");
  return BigInt(digits);
}

const MATRIX_COLUMNS = [
  "Kategoria",
  "styczeń",
  "luty",
  "marzec",
  "kwiecień",
  "maj",
  "czerwiec",
  "lipiec",
  "sierpień",
  "wrzesień",
  "październik",
  "listopad",
  "grudzień",
  "Suma",
] as const;

test("each column of the expense matrix adds up to the expense of its month", async ({ page }) => {
  await signIn(page);
  await page.goto("/annual-report?year=2026&currency=PLN&scope=all");

  const expense = matrix(page, "Wydatki według kategorii");
  await expect(expense.getByRole("columnheader")).toHaveText([...MATRIX_COLUMNS]);
  // Folded: the rows of the roots and the row of the totals.
  const rows = expense.getByRole("row").filter({ has: page.getByRole("cell") });
  await expect(rows).toHaveCount(3);
  const roots = await rows.evaluateAll((elements) =>
    elements.map((row) =>
      [...row.querySelectorAll("th, td")].map((cell) => (cell as HTMLElement).innerText),
    ),
  );
  const totals = roots.pop();
  expect(totals?.[0]).toBe("Razem");

  for (const [index, name] of [
    [1, "styczeń 2026"],
    [2, "luty 2026"],
    [3, "marzec 2026"],
    [4, "kwiecień 2026"],
  ] as const) {
    const table = minorUnits((await rowValues(page, monthRow(page, name))).Wydatki);
    expect(table, name).toBeGreaterThan(0n);
    const sum = roots.reduce((total, cells) => total + minorUnits(cells[index]), 0n);
    expect(sum, name).toBe(table);
    expect(minorUnits(totals?.[index] ?? ""), name).toBe(table);
  }
});

test("a root of the matrix unfolds and folds from the keyboard", async ({ page }) => {
  await signIn(page);
  await page.goto("/annual-report?year=2026&currency=PLN&scope=all");

  const expense = matrix(page, "Wydatki według kategorii");
  const toggle = expense.getByRole("button", { name: "Kategoria A", exact: true });
  const label = matrixRow(page, "Wydatki według kategorii", "etykieta 1");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(label).toHaveCount(0);

  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(label).toBeVisible();
  const controls = await toggle.getAttribute("aria-controls");
  expect(controls).toBe(await label.getAttribute("id"));

  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(label).toHaveCount(0);

  await expense.getByRole("button", { name: "Rozwiń wszystkie" }).click();
  await expect(label).toBeVisible();
  await expect(matrixRow(page, "Wydatki według kategorii", "Podkategoria 1")).toBeVisible();
  await expense.getByRole("button", { name: "Zwiń wszystkie" }).click();
  await expect(label).toHaveCount(0);
});

test("a label cell of the matrix lists the transactions behind it", async ({ page }) => {
  await signIn(page);
  await page.goto("/annual-report?year=2026&currency=PLN&scope=all");

  await matrix(page, "Wydatki według kategorii")
    .getByRole("button", { name: "Kategoria A", exact: true })
    .click();
  const label = matrixRow(page, "Wydatki według kategorii", "etykieta 1");
  const cells = label.locator("th, td");
  // The year cell: the whole year, with the same filters.
  await expect(cells.nth(MATRIX_COLUMNS.indexOf("Suma")).getByRole("link")).toHaveAttribute(
    "href",
    /^\/transactions\?from=2026-01-01&to=2026-12-31&category=[0-9a-f-]+&label=etykieta\+1&currency=PLN&scope=all&state=approved$/,
  );

  const march = cells.nth(MATRIX_COLUMNS.indexOf("marzec"));
  await expect(march).toHaveText(zl("1 234,56"));
  await march.getByRole("link").click();
  await expect(page).toHaveURL(
    /\/transactions\?from=2026-03-01&to=2026-03-31&category=[0-9a-f-]+&label=etykieta\+1&currency=PLN&scope=all&state=approved$/,
  );
  await expect(page.getByRole("heading", { level: 1, name: "Transakcje" })).toBeVisible();
  // The one transaction of the fixtures with this label.
  await expect(page.getByText("Liczba transakcji: 1")).toBeVisible();
  await expect(page.getByRole("link", { name: "Wypłata z etykietą" }).first()).toBeVisible();
});
