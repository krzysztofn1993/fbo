import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";

// The budget page, read only, on the made-up data of e2e/fixtures/: the
// budgets of PLN in March and February 2026 (e2e/fixtures/budget.ts) and the
// transactions of e2e/fixtures/transactions.ts. The expected amounts are
// worked out by hand from those fixtures, as in month-overview.spec.ts. No
// test here writes. Only correct sign-ins here: the sign-in throttle is
// shared by the server.

// Polish amounts group digits and separate the currency with a no-break space.
const NBSP = " ";

function zl(amount: string): string {
  return `${amount.replaceAll(" ", NBSP)}${NBSP}zł`;
}

function euro(amount: string): string {
  return `${amount.replaceAll(" ", NBSP)}${NBSP}€`;
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/**
 * The budget of the page. A role query skips hidden elements, and Next keeps
 * a page left by client navigation hidden in the DOM.
 */
function budget(page: Page): Locator {
  return page.getByRole("region", { name: "Budżet miesiąca" });
}

function section(page: Page, name: "Wpływy" | "Wydatki"): Locator {
  return budget(page).getByRole("region", { name, exact: true });
}

/** The row of a table whose header starts with `name` (the badges follow it). */
function row(table: Locator, name: string): Locator {
  return table
    .getByRole("row")
    .filter({ has: table.page().getByRole("rowheader", { name: new RegExp(`^${name}`) }) });
}

/** Plan, execution and what is left, as the cells of a row show them. */
async function expectAmounts(line: Locator, amounts: [string, string, string]): Promise<void> {
  await expect(line.getByRole("cell")).toHaveText(amounts);
}

test("the budget needs a session", async ({ page }) => {
  await page.goto("/budget?month=2026-03&currency=PLN");
  await expect(page).toHaveURL("/login");
});

test("the menu leads to the budget of the current month in PLN", async ({ page }) => {
  await signIn(page);
  await page.getByRole("link", { name: "Budżet", exact: true }).filter({ visible: true }).click();

  await expect(page).toHaveURL("/budget");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Budżet");
  const month = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
  await expect(budget(page).getByLabel("Miesiąc", { exact: true })).toHaveValue(month);
  await expect(budget(page).getByRole("combobox", { name: "Waluta", exact: true })).toHaveValue(
    "PLN",
  );
  // The budget is one for both views: no field for a view.
  await expect(budget(page).getByRole("combobox", { name: "Ujęcie" })).toHaveCount(0);
});

test("March 2026 shows the plan next to its execution, by root category", async ({ page }) => {
  await signIn(page);
  await page.goto("/budget?month=2026-03&currency=PLN");
  await expect(budget(page).getByRole("heading", { name: /^marzec 2026, PLN$/i })).toBeVisible();

  // Planned below the approved income: 8 000,00 + 1 000,00 zł; "Do sprawdzenia" is not approved.
  const income = section(page, "Wpływy");
  await expectAmounts(row(income, "Podkategoria 3"), [
    zl("8 000,00"),
    zl("9 000,00"),
    zl("-1 000,00"),
  ]);
  await expect(row(income, "Podkategoria 3").getByText("Przekroczenie")).toHaveCount(0);

  const expense = section(page, "Wydatki");
  // The groups in the order of the tree: "Kategoria B" before "Kategoria A".
  await expect(expense.getByRole("rowheader")).toHaveText([
    "Kategoria B",
    /^Podkategoria 2/,
    /^Podkategoria 1/,
    "Kategoria A",
    /^Etykieta 1/,
    /^Etykieta 2/,
    "Razem",
  ]);
  // 500,00 + 2 × 77,00 + 30,00 + 300,00 zł of approved parts, with the class of the item.
  const planned = row(expense, "Podkategoria 1");
  await expectAmounts(planned, [zl("1 200,00"), zl("984,00"), zl("216,00")]);
  await expect(planned.getByText("Koszt firmowy", { exact: true })).toBeVisible();
  // Spent outside the plan: 15,00 + 25,00 + 20,00 + 400,00 − 12,00 zł.
  const outside = row(expense, "Podkategoria 2");
  await expectAmounts(outside, ["—", zl("448,00"), "—"]);
  await expect(outside.getByText("poza planem", { exact: true })).toBeVisible();
  await expectAmounts(row(expense, "Kategoria B"), [zl("1 200,00"), zl("1 432,00"), zl("-232,00")]);
  // The label of the parts ("etykieta 1") and of the item are one line.
  const overrun = row(expense, "Etykieta 1");
  await expectAmounts(overrun, [zl("1 000,00"), zl("1 234,56"), zl("-234,56")]);
  await expect(overrun.getByText("Przekroczenie", { exact: true })).toBeVisible();
  // A label only the budget uses, planned from history.
  const unspent = row(expense, "Etykieta 2");
  await expectAmounts(unspent, [zl("150,00"), zl("0,00"), zl("150,00")]);
  await expect(unspent.getByText("mediana z 12 mies.", { exact: true })).toBeVisible();
  await expectAmounts(row(expense, "Razem"), [zl("2 350,00"), zl("2 666,56"), zl("-316,56")]);

  await expect(budget(page).getByRole("region", { name: "Do poprawy" })).toHaveCount(0);
});

test("the warning about the transactions that are not approved leads to them", async ({ page }) => {
  await signIn(page);
  await page.goto("/budget?month=2026-03&currency=PLN");
  // "Do sprawdzenia" (2 500,00 zł, to review) and "Bez kategorii" (−6,00 zł, unclassified).
  const warning = budget(page).getByRole("status").filter({ hasText: "nie są zatwierdzone" });
  await expect(warning).toContainText(`2 transakcje nie są zatwierdzone (suma ${zl("2 494,00")})`);

  await warning.getByRole("link", { name: "Pokaż do przeglądu" }).click();
  await expect(page).toHaveURL(/\/transactions\?/);
  await expect(page.getByText("Liczba transakcji: 1")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Do sprawdzenia", exact: true }).filter({ visible: true }),
  ).toBeVisible();

  await page.goBack();
  await budget(page)
    .getByRole("status")
    .filter({ hasText: "nie są zatwierdzone" })
    .getByRole("link", { name: "Pokaż niesklasyfikowane" })
    .click();
  await expect(page).toHaveURL(/\/transactions\?/);
  await expect(page.getByText("Liczba transakcji: 1")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Bez kategorii", exact: true }).filter({ visible: true }),
  ).toBeVisible();
});

test("a month without a plan says so and shows its execution outside the plan", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/budget?month=2026-04&currency=PLN");
  await expect(
    budget(page).getByText("Brak planu na kwiecień 2026", { exact: true }),
  ).toBeVisible();
  // "Na przełomie miesięcy", booked on 1 April.
  const outside = row(section(page, "Wydatki"), "Podkategoria 2");
  await expectAmounts(outside, ["—", zl("20,00"), "—"]);

  await page.goto("/budget?month=2024-06&currency=PLN");
  await expect(
    budget(page).getByText("Brak planu na czerwiec 2024", { exact: true }),
  ).toBeVisible();
  await expect(
    budget(page).getByText("W tym miesiącu nie ma też zatwierdzonych transakcji w tej walucie."),
  ).toBeVisible();
  await expect(budget(page).getByRole("region")).toHaveCount(0);
});

test("the form changes the currency and the links the month", async ({ page }) => {
  await signIn(page);
  await page.goto("/budget?month=2026-03&currency=PLN");

  await budget(page).getByRole("combobox", { name: "Waluta", exact: true }).selectOption("EUR");
  await budget(page).getByRole("button", { name: "Pokaż" }).click();
  await expect(page).toHaveURL("/budget?month=2026-03&currency=EUR");
  await expect(budget(page).getByText("Brak planu na marzec 2026", { exact: true })).toBeVisible();
  // "Wydatek w euro".
  await expectAmounts(row(section(page, "Wydatki"), "Podkategoria 2"), ["—", euro("42,00"), "—"]);

  await page.goto("/budget?month=2026-03&currency=PLN");
  await budget(page).getByRole("link", { name: "Poprzedni miesiąc" }).click();
  await expect(page).toHaveURL("/budget?month=2026-02&currency=PLN");
  await expect(budget(page).getByRole("heading", { name: /^luty 2026, PLN$/i })).toBeVisible();
  await expect(
    row(section(page, "Wydatki"), "Podkategoria 2").getByRole("cell").first(),
  ).toHaveText(zl("300,00"));
  await expectAmounts(row(section(page, "Wpływy"), "Podkategoria 3"), [
    zl("5 000,00"),
    zl("0,00"),
    zl("5 000,00"),
  ]);
});
