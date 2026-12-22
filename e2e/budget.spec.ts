import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { budgets } from "../src/lib/db/schema.ts";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { expectToast } from "./toast";

// The budget page on the made-up data of e2e/fixtures/: the budgets of PLN in
// March and February 2026 (e2e/fixtures/budget.ts) and the transactions of
// e2e/fixtures/transactions.ts. The expected amounts are worked out by hand
// from those fixtures, as in month-overview.spec.ts. The tests of the editor
// write only in months no other spec or screenshot opens (February, March
// and May 2025, May 2026; April 2025 is the fixture the copy reads); the
// budgets of 2026 are only read, the one of March 2026 opened in the editor
// without a save, as the empty draft of December 2024. The suggestions work on the history the fixtures already
// have: the fillers of January and February 2026 in "Kategoria B /
// Podkategoria 2" and the approved parts of March 2026. The budgets those tests save are deleted with their items after the
// file, since a preview of a merge of categories in the screenshots counts
// the items of every month. Only correct sign-ins here: the sign-in throttle
// is shared by the server.

/** The months the tests of the editor save a budget of PLN in. */
const EDITED_MONTHS = ["2025-02-01", "2025-03-01", "2025-05-01", "2026-05-01"];

test.afterAll(async () => {
  const pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
  try {
    await drizzle({ client: pool })
      .delete(budgets)
      .where(and(inArray(budgets.month, EDITED_MONTHS), eq(budgets.currency, "PLN")));
  } finally {
    await pool.end();
  }
});

// Polish amounts group digits and separate the currency with a no-break space.
const NBSP = " ";

function zl(amount: string): string {
  return `${amount.replaceAll(" ", NBSP)}${NBSP}zł`;
}

/** The answer to a save from a plan another tab has changed. */
const STALE = "Plan zmienił się w międzyczasie. Odśwież stronę, żeby zobaczyć aktualny.";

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

/**
 * The cells of a row: plan, execution and what is left, or in a month with
 * fixed items the fixed plan, the plan by hand, the whole plan, execution and
 * what is left.
 */
async function expectAmounts(
  line: Locator,
  amounts: [string, string, string] | [string, string, string, string, string],
): Promise<void> {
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

  // The month has an occurrence of the ended fixed item of the fixtures, skipped
  // ("Czynsz testowy" in "Kategoria B / Podkategoria 1"), so the plan shows
  // its fixed and manual parts: the skipped occurrence plans nothing.
  await expect(
    row(section(page, "Wydatki"), "Podkategoria 1").getByRole("link", { name: "Czynsz testowy" }),
  ).toBeVisible();

  // Planned below the approved income: 8 000,00 + 1 000,00 zł; "Do sprawdzenia" is not approved.
  const income = section(page, "Wpływy");
  await expectAmounts(row(income, "Podkategoria 3"), [
    "—",
    zl("8 000,00"),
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
  await expectAmounts(planned, [
    zl("0,00"),
    zl("1 200,00"),
    zl("1 200,00"),
    zl("984,00"),
    zl("216,00"),
  ]);
  await expect(planned.getByText("Koszt firmowy", { exact: true })).toBeVisible();
  // Spent outside the plan: 15,00 + 25,00 + 20,00 + 400,00 − 12,00 zł.
  const outside = row(expense, "Podkategoria 2");
  await expectAmounts(outside, ["—", "—", "—", zl("448,00"), "—"]);
  await expect(outside.getByText("poza planem", { exact: true })).toBeVisible();
  await expectAmounts(row(expense, "Kategoria B"), [
    zl("0,00"),
    zl("1 200,00"),
    zl("1 200,00"),
    zl("1 432,00"),
    zl("-232,00"),
  ]);
  // The label of the parts ("Etykieta 1") and of the item are one line.
  const overrun = row(expense, "Etykieta 1");
  await expectAmounts(overrun, [
    "—",
    zl("1 000,00"),
    zl("1 000,00"),
    zl("1 234,56"),
    zl("-234,56"),
  ]);
  await expect(overrun.getByText("Przekroczenie", { exact: true })).toBeVisible();
  // A label only the budget uses, planned from history.
  const unspent = row(expense, "Etykieta 2");
  await expectAmounts(unspent, ["—", zl("150,00"), zl("150,00"), zl("0,00"), zl("150,00")]);
  await expect(unspent.getByText("mediana z 12 mies.", { exact: true })).toBeVisible();
  await expectAmounts(row(expense, "Razem"), [
    zl("0,00"),
    zl("2 350,00"),
    zl("2 350,00"),
    zl("2 666,56"),
    zl("-316,56"),
  ]);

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
  // No section to show: only the pool.
  await expect(budget(page).getByRole("region")).toHaveText([/^Pula/]);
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
  // February has a paid occurrence of the fixed item in "Podkategoria 1": the
  // plan by hand of "Podkategoria 2" is still its second cell.
  await expect(
    row(section(page, "Wydatki"), "Podkategoria 2").getByRole("cell").nth(1),
  ).toHaveText(zl("300,00"));
  await expectAmounts(row(section(page, "Wpływy"), "Podkategoria 3"), [
    "—",
    zl("5 000,00"),
    zl("5 000,00"),
    zl("0,00"),
    zl("5 000,00"),
  ]);
});

// The pool of the month: the opening balances of "bank 1" and "Dom" (the
// accounts of PLN in both views) from e2e/fixtures/balances.ts, as the month
// overview shows them, plus the planned income, minus the planned expense.

function pool(page: Page): Locator {
  return budget(page).getByRole("region", { name: "Pula", exact: true });
}

/** The value of a line of the sums of the pool. */
function poolValue(page: Page, name: string): Locator {
  return pool(page)
    .getByRole("term")
    .filter({ hasText: new RegExp(`^${name}$`) })
    .locator("xpath=following-sibling::dd[1]");
}

function poolAccount(page: Page, account: string): Locator {
  return pool(page)
    .getByRole("listitem")
    .filter({ has: page.getByText(account, { exact: true }) });
}

test("the pool of March 2026 is the opening balances plus the planned income minus the planned expense", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/budget?month=2026-03&currency=PLN");

  await expect(pool(page).getByRole("listitem")).toHaveCount(2);
  await expect(poolAccount(page, "bank 1")).toContainText("przeniesione");
  await expect(poolAccount(page, "bank 1")).toContainText(zl("9 750,00"));
  await expect(poolAccount(page, "Dom")).toContainText("wyliczone");
  await expect(poolAccount(page, "Dom")).toContainText(zl("1 229,40"));
  await expect(poolValue(page, "Saldo na 1. dzień")).toHaveText(zl("10 979,40"));
  // The plan of the sections: 8 000,00 zł of income, 2 350,00 zł of expense.
  await expect(poolValue(page, "Plan wpływów")).toHaveText(zl("8 000,00"));
  await expect(poolValue(page, "Plan wydatków")).toHaveText(zl("-2 350,00"));
  // 10 979,40 + 8 000,00 − 2 350,00 zł.
  await expect(poolValue(page, "Do rozdzielenia")).toHaveText(zl("16 629,40"));
  // The difference of "bank 1" is kept, and every account has a balance.
  await expect(pool(page).getByText(/nierozstrzygniętą różnicę salda/)).toHaveCount(0);
  await expect(pool(page).getByText(/^Brak salda/)).toHaveCount(0);
});

test("a change of an amount in the draft changes what is left to share out before a save", async ({
  page,
}) => {
  await signIn(page);
  // Only opened: nothing is saved, so the budget of the screenshots stays.
  await page.goto("/budget?month=2026-03&currency=PLN");
  await budget(page).getByRole("button", { name: "Edytuj plan" }).click();
  await expect(pool(page)).toContainText("Liczona ze szkicu");

  // The income of "Kategoria C / Podkategoria 3", then the expense of "Podkategoria 1".
  await item(page, 1).getByLabel("Kwota planu").fill("8100,00");
  await expect(poolValue(page, "Plan wpływów")).toHaveText(zl("8 100,00"));
  await expect(poolValue(page, "Do rozdzielenia")).toHaveText(zl("16 729,40"));
  await item(page, 2).getByLabel("Kwota planu").fill("20000,00");
  await expect(poolValue(page, "Plan wydatków")).toHaveText(zl("-21 150,00"));
  // Below zero: 10 979,40 + 8 100,00 − 21 150,00 zł.
  await expect(poolValue(page, "Do rozdzielenia")).toHaveText(
    `${zl("-2 070,60")}Plan ponad pulę`,
  );

  await editor(page).getByRole("button", { name: "Anuluj" }).click();
  await expect(poolValue(page, "Do rozdzielenia")).toHaveText(zl("16 629,40"));
});

test("a month without opening balances shows no pool to share out and the fields to enter them", async ({
  page,
}) => {
  await signIn(page);
  // No balance of either account comes before 2025.
  await page.goto("/budget?month=2024-12&currency=PLN");

  await expect(poolAccount(page, "bank 1")).toContainText("brak salda");
  await expect(poolAccount(page, "Dom")).toContainText("brak salda");
  await expect(poolValue(page, "Saldo na 1. dzień")).toHaveText("—");
  await expect(poolValue(page, "Do rozdzielenia")).toHaveText("—");
  // The plan is still shown: the month has none.
  await expect(poolValue(page, "Plan wpływów")).toHaveText(zl("0,00"));
  await expect(poolValue(page, "Plan wydatków")).toHaveText(zl("0,00"));
  await expect(
    pool(page).getByText("Brak salda na 1. dzień: konta bank 1, Dom", { exact: true }),
  ).toBeVisible();
  // The balances are entered here, with no link away.
  await expect(pool(page).getByRole("link", { name: "Pokaż salda otwarcia" })).toHaveCount(0);
  for (const account of ["bank 1", "Dom"]) {
    await expect(balanceField(page, account)).toBeVisible();
    await expect(balanceField(page, account)).toHaveValue("");
    await expect(
      poolAccount(page, account).getByRole("button", { name: "Zapisz", exact: true }),
    ).toBeVisible();
    await expect(
      poolAccount(page, account).getByRole("button", { name: "Anuluj" }),
    ).toHaveCount(0);
  }
});

// The folds of the page live in a cookie of the browser; every test starts in
// a fresh context, so nothing is folded at its start.

/** The accounts of the pool, which fold away with its body. */
function poolAccounts(page: Page): Locator {
  return pool(page).getByRole("list", { name: "Salda kont na 1. dzień", exact: true });
}

test("the pool folds and stays folded after a reload", async ({ page }) => {
  await signIn(page);
  await page.goto("/budget?month=2026-03&currency=PLN");
  await expect(poolAccounts(page)).toBeVisible();

  await pool(page).getByRole("button", { name: "Zwiń: Pula", exact: true }).click();
  await expect(poolAccounts(page)).toBeHidden();
  // The header keeps what is left to share out.
  await expect(poolValue(page, "Do rozdzielenia")).toHaveText(zl("16 629,40"));
  const unfold = pool(page).getByRole("button", { name: "Rozwiń: Pula", exact: true });
  await expect(unfold).toHaveAttribute("aria-expanded", "false");

  await page.reload();
  await expect(unfold).toBeVisible();
  await expect(poolAccounts(page)).toBeHidden();
  await expect(poolValue(page, "Do rozdzielenia")).toHaveText(zl("16 629,40"));

  await unfold.click();
  await expect(poolAccounts(page)).toBeVisible();
  await page.reload();
  await expect(poolAccounts(page)).toBeVisible();
  await expect(
    pool(page).getByRole("button", { name: "Zwiń: Pula", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");
});

test("a link to the pool unfolds a folded pool for that visit only", async ({ page }) => {
  await signIn(page);
  await page.goto("/budget?month=2026-03&currency=PLN");
  await pool(page).getByRole("button", { name: "Zwiń: Pula", exact: true }).click();
  await expect(poolAccounts(page)).toBeHidden();

  // A new visit by the link of the month overview, which promises the balance forms.
  await page.goto("/");
  await page.goto("/budget?month=2026-03&currency=PLN#pula");
  await expect(poolAccounts(page)).toBeVisible();
  await expect(
    pool(page).getByRole("button", { name: "Zwiń: Pula", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");

  // The choice remembered stays: without the hash the pool is folded again.
  await page.goto("/budget?month=2026-03&currency=PLN");
  await expect(pool(page).getByRole("button", { name: "Rozwiń: Pula", exact: true })).toBeVisible();
  await expect(poolAccounts(page)).toBeHidden();
});

test("the link of the month overview unfolds the pool also on a budget page Next kept", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/?month=2026-03&currency=PLN");
  const link = page.getByRole("link", { name: "Edytuj salda w budżecie", exact: true });
  await link.click();
  await expect(page).toHaveURL("/budget?month=2026-03&currency=PLN#pula");
  await pool(page).getByRole("button", { name: "Zwiń: Pula", exact: true }).click();
  await expect(poolAccounts(page)).toBeHidden();

  // Back to the overview and by the link again, all by client navigation:
  // Next shows the budget page it kept hidden, with its state, and the link
  // still promises the balance forms.
  await page.goBack();
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL("/budget?month=2026-03&currency=PLN#pula");
  await expect(poolAccounts(page)).toBeVisible();
  await expect(
    pool(page).getByRole("button", { name: "Zwiń: Pula", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");
});

/** The sums of "Kategoria B" in the expense of March 2026: fixed, by hand, plan, execution, left. */
const GROUP_B_SUMS = [
  zl("0,00"),
  zl("1 200,00"),
  zl("1 200,00"),
  zl("1 432,00"),
  zl("-232,00"),
] as const;

test("a root category group folds by its name and stays folded after a reload", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/budget?month=2026-03&currency=PLN");
  const expense = section(page, "Wydatki");
  // The name is the toggle, so the row header still reads as the name alone.
  const toggle = expense.getByRole("button", { name: "Kategoria B", exact: true });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  // The toggle names each row it folds, and its header heads them in one body.
  const ids = (await toggle.getAttribute("aria-controls"))?.split(" ") ?? [];
  expect(ids).toHaveLength(2);
  const rows = page.locator(ids.map((id) => `[id="${id}"]`).join(", "));
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toBeVisible();
  await expect(rows.last()).toBeVisible();
  await expect(
    expense
      .locator("tbody")
      .filter({ has: page.getByRole("button", { name: "Kategoria B", exact: true }) })
      .getByRole("rowheader"),
  ).toHaveText(["Kategoria B", /^Podkategoria 2/, /^Podkategoria 1/]);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(rows.first()).toBeHidden();
  await expect(rows.last()).toBeHidden();
  // The rows of the group go, its header keeps its sums, the other group stays open.
  await expect(expense.getByRole("rowheader")).toHaveText([
    "Kategoria B",
    "Kategoria A",
    /^Etykieta 1/,
    /^Etykieta 2/,
    "Razem",
  ]);
  await expectAmounts(row(expense, "Kategoria B"), [...GROUP_B_SUMS]);

  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(row(expense, "Podkategoria 1")).toBeHidden();
  await expect(row(expense, "Podkategoria 2")).toBeHidden();
  await expectAmounts(row(expense, "Kategoria B"), [...GROUP_B_SUMS]);

  await toggle.click();
  await expect(row(expense, "Podkategoria 1")).toBeVisible();
  await expect(row(expense, "Podkategoria 2")).toBeVisible();
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(row(expense, "Podkategoria 1")).toBeVisible();
});

test("the lists of fixed occurrences hide under the rows and stay hidden after a reload", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/budget?month=2026-03&currency=PLN");
  const expense = section(page, "Wydatki");
  const occurrence = row(expense, "Podkategoria 1").getByRole("link", { name: "Czynsz testowy" });
  await expect(occurrence).toBeVisible();
  const hide = budget(page).getByRole("button", {
    name: "Ukryj stałe pozycje pod wierszami",
    exact: true,
  });
  const show = budget(page).getByRole("button", {
    name: "Pokaż stałe pozycje pod wierszami",
    exact: true,
  });
  await expect(hide).toHaveAttribute("aria-expanded", "true");

  await hide.click();
  await expect(occurrence).toBeHidden();
  await expect(show).toHaveAttribute("aria-expanded", "false");
  // The fixed and manual parts of the plan stay.
  const planned = [zl("0,00"), zl("1 200,00"), zl("1 200,00"), zl("984,00"), zl("216,00")] as const;
  await expectAmounts(row(expense, "Podkategoria 1"), [...planned]);

  await page.reload();
  await expect(show).toBeVisible();
  await expect(occurrence).toBeHidden();
  await expectAmounts(row(expense, "Podkategoria 1"), [...planned]);

  // The toggle belongs to the plan read only, not to the editor.
  await budget(page).getByRole("button", { name: "Edytuj plan" }).click();
  await expect(editor(page)).toBeVisible();
  await expect(show).toHaveCount(0);
  await editor(page).getByRole("button", { name: "Anuluj" }).click();

  await show.click();
  await expect(occurrence).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a root category group folds by its name in the cards too", async ({ page }) => {
    await signIn(page);
    await page.goto("/budget?month=2026-03&currency=PLN");
    const expense = section(page, "Wydatki");
    // The button sits in the heading of the group, which still reads as the name.
    const heading = expense.getByRole("heading", { level: 3, name: "Kategoria B", exact: true });
    const toggle = heading.getByRole("button", { name: "Kategoria B", exact: true });
    const rows = expense.getByRole("list", { name: "Kategoria B", exact: true });
    const sums = heading.locator("xpath=following-sibling::dl[1]").getByRole("definition");
    await expect(rows.getByText("Podkategoria 1", { exact: true })).toBeVisible();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(rows).toBeHidden();
    await expect(sums).toHaveText([...GROUP_B_SUMS]);
    // The other group stays open.
    await expect(expense.getByRole("list", { name: "Kategoria A", exact: true })).toBeVisible();

    await page.reload();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(rows).toBeHidden();
    await expect(sums).toHaveText([...GROUP_B_SUMS]);
  });
});

/** The amount field of an account in the pool, named with the account. */
function balanceField(page: Page, account: string): Locator {
  return pool(page).getByLabel(`Saldo na 1. dzień miesiąca (PLN): ${account}`, { exact: true });
}

/** The editor of the plan, once open. */
function editor(page: Page): Locator {
  return budget(page).getByRole("form", { name: "Edycja planu" });
}

/** An item of the editor, by its place in the draft. */
function item(page: Page, number: number): Locator {
  return editor(page).getByRole("group", { name: `Pozycja ${number}`, exact: true });
}

/** Chooses `option` in the category field of `row`, found by typing `fragment` into its search. */
async function chooseCategory(row: Locator, fragment: string, option: string): Promise<void> {
  const page = row.page();
  await row.getByRole("combobox", { name: /^Kategoria/ }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill(fragment);
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(row.getByRole("combobox", { name: /^Kategoria/ })).toContainText(option);
}

/** Adds an item in the section `name` of the editor: the next number in the draft. */
async function addItem(page: Page, name: "Wpływy" | "Wydatki"): Promise<void> {
  await editor(page)
    .getByRole("region", { name, exact: true })
    .getByRole("button", { name: "Dodaj pozycję" })
    .click();
}

test("a plan is entered, saved, changed and recorded in the history", async ({ page }) => {
  await signIn(page);
  await page.goto("/budget?month=2025-02&currency=PLN");
  await expect(budget(page).getByText("Brak planu na luty 2025", { exact: true })).toBeVisible();
  // January 2025 has no plan to copy.
  await expect(budget(page).getByRole("button", { name: /^Skopiuj z/ })).toHaveCount(0);
  await budget(page).getByRole("button", { name: "Zaplanuj" }).click();
  await expect(budget(page).getByRole("heading", { name: "Edycja planu" })).toBeFocused();

  await addItem(page, "Wydatki");
  await chooseCategory(item(page, 1), "kategoria a", "Kategoria A");
  await item(page, 1).getByLabel("Etykieta", { exact: true }).fill("etykieta 3");
  await item(page, 1).getByLabel("Kwota planu").fill("120,00");
  await addItem(page, "Wydatki");
  await chooseCategory(item(page, 2), "podkategoria 1", "Kategoria B / Podkategoria 1");
  await item(page, 2).getByLabel("Kwota planu").fill("300");
  // The sum of the section follows the typing.
  await expect(
    editor(page).getByRole("region", { name: "Wydatki", exact: true }).getByRole("status"),
  ).toContainText(zl("420,00"));
  await editor(page).getByRole("button", { name: "Zapisz plan" }).click();

  await expectToast(page, "Plan zapisany.", { type: "success" });
  await expect(editor(page)).toHaveCount(0);
  // The first plan of the month saved, the focus goes to the button that
  // opens the editor again, now "Edytuj plan".
  await expect(budget(page).getByRole("button", { name: "Edytuj plan" })).toBeFocused();
  await page.reload();
  const expense = section(page, "Wydatki");
  await expectAmounts(row(expense, "Etykieta 3"), [zl("120,00"), zl("0,00"), zl("120,00")]);
  await expectAmounts(row(expense, "Podkategoria 1"), [zl("300,00"), zl("0,00"), zl("300,00")]);

  // Change one amount and remove the labeled item.
  await budget(page).getByRole("button", { name: "Edytuj plan" }).click();
  await expect(item(page, 1)).toContainText("Kategoria B / Podkategoria 1");
  await item(page, 1).getByLabel("Kwota planu").fill("350,00");
  await item(page, 2).getByRole("button", { name: "Usuń pozycję: Pozycja 2" }).click();
  await expect(item(page, 2)).toHaveCount(0);
  await editor(page).getByRole("button", { name: "Zapisz plan" }).click();
  await expectToast(page, "Plan zapisany.", { type: "success" });
  await expect(budget(page).getByRole("button", { name: "Edytuj plan" })).toBeFocused();

  await page.reload();
  await expect(section(page, "Wydatki").getByRole("rowheader")).toHaveText([
    "Kategoria B",
    /^Podkategoria 1/,
    "Razem",
  ]);
  await expectAmounts(row(section(page, "Wydatki"), "Podkategoria 1"), [
    zl("350,00"),
    zl("0,00"),
    zl("350,00"),
  ]);

  // Both saves are decisions of the planning area, newest first.
  await page.goto("/history?area=planning");
  const saves = page
    .getByRole("row")
    .filter({ hasText: "Zapisano plan budżetu" })
    .filter({ hasText: "luty 2025, PLN" })
    .filter({ visible: true });
  await expect(saves).toHaveCount(2);
  await expect(saves.first()).toContainText("Usunięto: Kategoria A (Etykieta 3)");
  await expect(saves.first()).toContainText(
    `Zmieniono: Kategoria B / Podkategoria 1 ${zl("300,00")} → ${zl("350,00")}`,
  );
  await expect(saves.last()).toContainText("nowy budżet");
  await expect(saves.last()).toContainText(`Dodano: Kategoria A (Etykieta 3) ${zl("120,00")}`);
});

test("the plan of the month before is copied into the draft and saved", async ({ page }) => {
  await signIn(page);
  await page.goto("/budget?month=2025-05&currency=PLN");
  await budget(page).getByRole("button", { name: "Skopiuj z kwietnia 2025" }).click();

  // Nothing is saved yet: the draft holds the items of April.
  await expect(item(page, 1)).toContainText("Kategoria C / Podkategoria 3");
  await expect(item(page, 1).getByLabel("Kwota planu")).toHaveValue("6000,00");
  await expect(item(page, 2)).toContainText("Kategoria B / Podkategoria 2");
  await expect(item(page, 2).getByLabel("Notatka")).toHaveValue("Notatka 2");
  await expect(item(page, 2)).toContainText("średnia z 6 mies.");
  await editor(page).getByRole("button", { name: "Zapisz plan" }).click();
  await expectToast(page, "Plan zapisany.", { type: "success" });
  await expect(budget(page).getByRole("button", { name: "Edytuj plan" })).toBeFocused();

  await page.reload();
  await expectAmounts(row(section(page, "Wpływy"), "Podkategoria 3"), [
    zl("6 000,00"),
    zl("0,00"),
    zl("6 000,00"),
  ]);
  const copied = row(section(page, "Wydatki"), "Podkategoria 2");
  await expectAmounts(copied, [zl("250,00"), zl("0,00"), zl("250,00")]);
  await expect(copied.getByText("średnia z 6 mies.", { exact: true })).toBeVisible();
});

test("a save from a plan changed in another tab is refused and overwrites nothing", async ({
  page,
  context,
}) => {
  await signIn(page);
  // The refused draft keeps its changes, so a reload asks first: leave it.
  page.on("dialog", (dialog) => void dialog.accept());
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto("/budget?month=2025-03&currency=PLN");
    await budget(tab).getByRole("button", { name: "Zaplanuj" }).click();
    await addItem(tab, "Wydatki");
  }

  // Both tabs plan the empty month; the second tab saves first.
  await chooseCategory(item(other, 1), "podkategoria 2", "Kategoria B / Podkategoria 2");
  await item(other, 1).getByLabel("Kwota planu").fill("40,00");
  await editor(other).getByRole("button", { name: "Zapisz plan" }).click();
  await expectToast(other, "Plan zapisany.", { type: "success" });

  await chooseCategory(item(page, 1), "podkategoria 1", "Kategoria B / Podkategoria 1");
  await item(page, 1).getByLabel("Kwota planu").fill("50,00");
  await editor(page).getByRole("button", { name: "Zapisz plan" }).click();
  await expectToast(page, STALE, { type: "error" });
  // The draft stays as typed.
  await expect(item(page, 1).getByLabel("Kwota planu")).toHaveValue("50,00");

  // The same for a plan that exists: the other tab changes it first.
  await other.reload();
  await budget(other).getByRole("button", { name: "Edytuj plan" }).click();
  await page.reload();
  await budget(page).getByRole("button", { name: "Edytuj plan" }).click();
  await item(other, 1).getByLabel("Kwota planu").fill("45,00");
  await editor(other).getByRole("button", { name: "Zapisz plan" }).click();
  await expectToast(other, "Plan zapisany.", { type: "success" });
  await item(page, 1).getByLabel("Kwota planu").fill("60,00");
  await editor(page).getByRole("button", { name: "Zapisz plan" }).click();
  await expectToast(page, STALE, { type: "error" });

  await page.reload();
  await expect(section(page, "Wydatki").getByRole("rowheader")).toHaveText([
    "Kategoria B",
    /^Podkategoria 2/,
    "Razem",
  ]);
  await expect(row(section(page, "Wydatki"), "Podkategoria 2").getByRole("cell").first()).toHaveText(
    zl("45,00"),
  );
  await other.close();
});

/** The suggestion of an item of the editor, the line that starts with "Podpowiedź". */
function suggestion(row: Locator): Locator {
  return row.getByText(/^Podpowiedź/);
}

test("the editor suggests amounts from the history of the months before", async ({ page }) => {
  await signIn(page);
  await page.goto("/budget?month=2026-03&currency=PLN");
  await budget(page).getByRole("button", { name: "Edytuj plan" }).click();

  // A median of 12 months to start with.
  const method = editor(page).getByLabel("Metoda", { exact: true });
  const period = editor(page).getByLabel("Okres", { exact: true });
  await expect(method).toHaveValue("median");
  await expect(period).toHaveValue("12");

  // Income first ("Kategoria C / Podkategoria 3"), then the expense in the
  // order of the page: "Kategoria B / Podkategoria 1", "Kategoria A" twice.
  // Nothing was executed in them before March: the suggestions are 0 with a
  // note, and the fixed item of "Podkategoria 1" plans nothing in March
  // (skipped).
  await expect(suggestion(item(page, 2))).toHaveText(
    `Podpowiedź: ${zl("0,00")} (historia ${zl("0,00")} − stałe ${zl("0,00")}), brak historii w wybranym okresie`,
  );
  // Each label of a labeled category has its own suggestion, to apply as any other.
  for (const number of [3, 4]) {
    await expect(suggestion(item(page, number))).toHaveText(
      `Podpowiedź: ${zl("0,00")} (historia ${zl("0,00")} − stałe ${zl("0,00")}), brak historii w wybranym okresie`,
    );
    await expect(
      item(page, number).getByRole("button", { name: `Zastosuj podpowiedź: Pozycja ${number}` }),
    ).toBeVisible();
  }

  // "Kategoria B / Podkategoria 2" spent 380,50 zł in January and 173,00 zł
  // in February 2026, nothing in the ten months before.
  await addItem(page, "Wydatki");
  await chooseCategory(item(page, 5), "podkategoria 2", "Kategoria B / Podkategoria 2");
  const added = suggestion(item(page, 5));
  await expect(added).toContainText(`Podpowiedź: ${zl("0,00")}`);
  await period.selectOption("3");
  await expect(added).toContainText(`Podpowiedź: ${zl("173,00")}`);
  await method.selectOption("average");
  await expect(added).toContainText(`Podpowiedź: ${zl("184,50")}`);
  // 553,50 zł / 12 = 46,125 zł: a half of a grosz is rounded away from zero.
  await period.selectOption("12");
  await expect(added).toContainText(`Podpowiedź: ${zl("46,13")}`);
  // The choice changes no address, so the draft stays.
  await expect(page).toHaveURL("/budget?month=2026-03&currency=PLN");

  await item(page, 5).getByRole("button", { name: "Zastosuj podpowiedź: Pozycja 5" }).click();
  await expect(item(page, 5).getByLabel("Kwota planu")).toHaveValue("46,13");
  await expect(item(page, 5)).toContainText("Sposób: średnia z 12 mies.");
  // An amount typed by hand makes the item one typed by hand again.
  await item(page, 5).getByLabel("Kwota planu").fill("50,00");
  await expect(item(page, 5)).toContainText("Po zmianie kwoty pozycja będzie wpisana ręcznie.");

  // Every item with history in the period takes its suggestion; the four
  // without any keep their amounts, and the report under the button says so.
  await period.selectOption("3");
  const applyAll = editor(page).getByRole("button", { name: "Zastosuj do wszystkich" });
  const report = editor(page).getByRole("status").filter({ hasText: /^Zmieniono/ });
  await applyAll.click();
  await expect(item(page, 5).getByLabel("Kwota planu")).toHaveValue("184,50");
  await expect(item(page, 5)).toContainText("Sposób: średnia z 3 mies.");
  await expect(item(page, 1).getByLabel("Kwota planu")).toHaveValue("8000,00");
  await expect(item(page, 2).getByLabel("Kwota planu")).toHaveValue("1200,00");
  await expect(item(page, 3).getByLabel("Kwota planu")).toHaveValue("1000,00");
  await expect(item(page, 4).getByLabel("Kwota planu")).toHaveValue("150,00");
  await expect(report).toHaveText("Zmieniono 1 pozycję. Pominięto 4: brak historii (4).");
  await expect(applyAll).toBeFocused();
  // Again: the item already holds its suggestion.
  await applyAll.click();
  await expect(report).toHaveText(
    "Zmieniono 0 pozycji. Bez zmian, bo kwota już jest równa podpowiedzi: 1. Pominięto 4: brak historii (4).",
  );
  // Another period makes the counts untrue: the report goes.
  await period.selectOption("6");
  await expect(report).toHaveCount(0);

  // Only the draft changed: nothing is saved.
  await editor(page).getByRole("button", { name: "Anuluj" }).click();
  await page.reload();
  await expectAmounts(row(section(page, "Wydatki"), "Podkategoria 1"), [
    zl("0,00"),
    zl("1 200,00"),
    zl("1 200,00"),
    zl("984,00"),
    zl("216,00"),
  ]);
});

test('an empty draft says so after "Zastosuj do wszystkich"', async ({ page }) => {
  await signIn(page);
  // Neither December nor November 2024 has a plan, so there is nothing to copy.
  await page.goto("/budget?month=2024-12&currency=PLN");
  await expect(budget(page).getByRole("button", { name: /^Skopiuj z/ })).toHaveCount(0);
  await budget(page).getByRole("button", { name: "Zaplanuj" }).click();

  await editor(page).getByRole("button", { name: "Zastosuj do wszystkich" }).click();
  await expect(
    editor(page)
      .getByRole("status")
      .filter({ hasText: "Szkic nie ma pozycji. Dodaj pozycje, a potem zastosuj podpowiedzi." }),
  ).toBeVisible();
});

test("a suggestion applied is saved with its method and months", async ({ page }) => {
  await signIn(page);
  await page.goto("/budget?month=2026-05&currency=PLN");
  await budget(page).getByRole("button", { name: "Zaplanuj" }).click();
  await addItem(page, "Wydatki");
  await chooseCategory(item(page, 1), "podkategoria 1", "Kategoria B / Podkategoria 1");

  // February, March and April 2026: 0,00 + 984,00 + 0,00 zł.
  await editor(page).getByLabel("Metoda", { exact: true }).selectOption("average");
  await editor(page).getByLabel("Okres", { exact: true }).selectOption("3");
  await expect(suggestion(item(page, 1))).toHaveText(
    `Podpowiedź: ${zl("328,00")} (historia ${zl("328,00")} − stałe ${zl("0,00")})`,
  );
  await item(page, 1).getByRole("button", { name: "Zastosuj podpowiedź: Pozycja 1" }).click();
  await editor(page).getByRole("button", { name: "Zapisz plan" }).click();
  await expectToast(page, "Plan zapisany.", { type: "success" });

  await page.reload();
  const saved = row(section(page, "Wydatki"), "Podkategoria 1");
  await expectAmounts(saved, [zl("328,00"), zl("0,00"), zl("328,00")]);
  await expect(saved.getByText("średnia z 3 mies.", { exact: true })).toBeVisible();

  await page.goto("/history?area=planning");
  const entry = page
    .getByRole("row")
    .filter({ hasText: "Zapisano plan budżetu" })
    .filter({ hasText: "maj 2026, PLN" })
    .filter({ visible: true });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText(
    `Dodano: Kategoria B / Podkategoria 1 · średnia z 3 mies. ${zl("328,00")}`,
  );
});

test("the suggestions card folds and stays folded after a reload", async ({ page }) => {
  await signIn(page);
  // Only opened: nothing is saved, so the budget of the screenshots stays.
  await page.goto("/budget?month=2026-03&currency=PLN");
  await budget(page).getByRole("button", { name: "Edytuj plan" }).click();
  const method = editor(page).getByLabel("Metoda", { exact: true });
  const applyAll = editor(page).getByRole("button", { name: "Zastosuj do wszystkich" });
  const choice = editor(page).getByText("Mediana, 12 miesięcy", { exact: true });
  await expect(method).toBeVisible();
  await expect(choice).toBeHidden();

  // Inside the form of the editor the toggle saves nothing.
  await editor(page)
    .getByRole("button", { name: "Zwiń: Podpowiedzi z historii", exact: true })
    .click();
  await expect(method).toBeHidden();
  await expect(applyAll).toBeHidden();
  await expect(choice).toBeVisible();
  await expect(editor(page)).toBeVisible();
  // The items keep their own suggestions.
  await expect(suggestion(item(page, 2))).toBeVisible();
  await expect(
    item(page, 2).getByRole("button", { name: "Zastosuj podpowiedź: Pozycja 2" }),
  ).toBeVisible();

  await page.reload();
  await budget(page).getByRole("button", { name: "Edytuj plan" }).click();
  await expect(choice).toBeVisible();
  await expect(method).toBeHidden();
  const unfold = editor(page).getByRole("button", {
    name: "Rozwiń: Podpowiedzi z historii",
    exact: true,
  });
  await expect(unfold).toHaveAttribute("aria-expanded", "false");

  await unfold.click();
  await expect(method).toBeVisible();
  await expect(applyAll).toBeVisible();
  await expect(choice).toBeHidden();
  await editor(page).getByRole("button", { name: "Anuluj" }).click();
});
