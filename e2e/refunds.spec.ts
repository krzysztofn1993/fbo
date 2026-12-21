import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { accounts, categories, transactionParts, transactions } from "../src/lib/db/schema.ts";
import type { TransactionId } from "../src/lib/ids.ts";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { expectToast, toast } from "./toast";

// Inflows booked in expense categories, such as refunds from before the
// built-in refunds category: the filter of the list that finds them, and a
// move of one to "Zwroty", which takes the amount out of the expenses of its
// month into the income. The move writes its own made-up transaction into a
// month no other spec opens (the fixtures are booked in 2026-01…2026-04) and
// removes it afterwards; its history entries stay, as they do for any deleted
// transaction. Only correct sign-ins here: the sign-in throttle is shared by
// the server.

const MONTH = "2025-07";
const MONTH_CAPTION = "lipiec 2025, PLN, Łącznie";
const OVERVIEW_URL = `/?month=${MONTH}&currency=PLN&scope=all`;
const ATTENTION_LIST_URL = `/transactions?from=${MONTH}-01&to=${MONTH}-31&attention=income-in-expense`;

/** Unique among the fixtures and the other specs. */
const DESCRIPTION = "Próba przepięcia zwrotu";
const AMOUNT_MINOR = 1500n;

// Polish amounts group digits and separate the currency with a no-break space.
const NBSP = " ";
const AMOUNT = `15,00${NBSP}zł`;
const ZERO = `0,00${NBSP}zł`;

const SAVED_MESSAGE = "Klasyfikacja została zatwierdzona.";

let pool: pg.Pool;
let transactionId: TransactionId | undefined;

function database() {
  return drizzle({ client: pool });
}

test.beforeAll(() => {
  pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
});

test.afterAll(async () => {
  await pool.end();
});

// Runs after a failed test too; the parts go with the transaction.
test.afterEach(async () => {
  if (transactionId !== undefined) {
    await database().delete(transactions).where(eq(transactions.id, transactionId));
    transactionId = undefined;
  }
});

/** An approved inflow of the test in an expense subcategory, as an old refund was booked. */
async function insertRefundInExpense(): Promise<TransactionId> {
  const db = database();
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.name, "bank 1"));
  const [category] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.name, "Podkategoria 2"));
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: account.id,
      bookingDate: `${MONTH}-14`,
      amountMinor: AMOUNT_MINOR,
      description: DESCRIPTION,
      origin: "legacy_migration",
    })
    .returning({ id: transactions.id });
  transactionId = row.id;
  await db.insert(transactionParts).values({
    transactionId: row.id,
    categoryId: category.id,
    amountMinor: AMOUNT_MINOR,
    approved: true,
  });
  return row.id;
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/** The rows of the list body that are visible; a page left by a link stays hidden in the DOM. */
function bodyRows(page: Page): Locator {
  return page.locator("tbody tr").filter({ visible: true });
}

function partsCard(page: Page): Locator {
  return page.getByRole("region", { name: "Części" });
}

/**
 * Waits until the category list has closed and given the focus back to its
 * field, which it does a moment after the choice; a label field focused
 * before that would lose the focus again, and with it its suggestions.
 */
async function categoryChosen(page: Page): Promise<void> {
  await expect(page.getByRole("listbox", { name: "Kategorie" })).toBeHidden();
  await expect(partsCard(page).getByRole("combobox", { name: "Kategoria" })).toBeFocused();
}

function overview(page: Page): Locator {
  return page.getByRole("region", { name: "Przegląd miesiąca" });
}

function metric(page: Page, name: "Przychody" | "Wydatki" | "Wynik"): Locator {
  return overview(page)
    .locator("dl > div")
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
    .locator("dd")
    .first();
}

async function expectMonth(
  page: Page,
  expected: { income: string; refunds: string; expenses: string; result: string },
): Promise<void> {
  await expect(overview(page).getByText(MONTH_CAPTION, { exact: true })).toBeVisible();
  await expect(metric(page, "Przychody")).toHaveText(expected.income);
  await expect(overview(page).getByText(/^w tym zwroty:/)).toHaveText(
    `w tym zwroty: ${expected.refunds}`,
  );
  await expect(metric(page, "Wydatki")).toHaveText(expected.expenses);
  await expect(metric(page, "Wynik")).toHaveText(expected.result);
}

test("the list finds the inflows booked in expense categories", async ({ page }) => {
  await signIn(page);
  await page.goto("/transactions");

  await page.getByRole("button", { name: "Więcej filtrów" }).click();
  // By role: a transaction of the fixtures is described with the same words.
  const attention = page.getByRole("combobox", { name: "Do sprawdzenia", exact: true });
  await attention.selectOption("Wpływy w kategoriach wydatku");
  await page.getByRole("button", { name: "Pokaż" }).click();

  await expect(page).toHaveURL("/transactions?attention=income-in-expense");
  // The one refund of the fixtures, booked in an expense subcategory.
  await expect(bodyRows(page).getByRole("link")).toHaveText(["Zwrot za zakupy"]);
  await expect(attention).toHaveValue("income-in-expense");
});

test("an inflow moved from an expense category to the refunds counts as income", async ({
  page,
}) => {
  const id = await insertRefundInExpense();
  await signIn(page);

  // A refund in an expense category lowers the expenses, here below zero.
  await page.goto(OVERVIEW_URL);
  await expectMonth(page, {
    income: ZERO,
    refunds: ZERO,
    expenses: `-${AMOUNT}`,
    result: AMOUNT,
  });
  // The month asks for it to be moved, and leads to the list that finds it.
  await expect(overview(page).getByText("Wpływy w kategoriach wydatku: 1")).toBeVisible();

  await page.goto(ATTENTION_LIST_URL);
  await page.getByRole("link", { name: DESCRIPTION, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/transactions/${id}`));

  await partsCard(page).getByRole("button", { name: "Zmień kategorię", exact: true }).click();
  await partsCard(page).getByRole("combobox", { name: "Kategoria" }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill("zwroty");
  await page
    .getByRole("listbox", { name: "Kategorie" })
    .getByRole("option", { name: "Zwroty", exact: true })
    .click();
  // "Zwroty" takes labels; a new one gets a capital first letter.
  await partsCard(page).getByLabel("Etykieta", { exact: true }).fill("zwrot testowy");
  await partsCard(page).getByRole("button", { name: "Zatwierdź kategorię", exact: true }).click();

  await expectToast(page, SAVED_MESSAGE, { type: "success" });
  await expect(partsCard(page).getByRole("table").locator("tbody tr").getByRole("cell")).toHaveText([
    "Zwroty",
    AMOUNT,
    "Zwrot testowy",
    "Zwykła",
    "tak",
  ]);

  // The amount left the expenses for the income; the result stays.
  await page.goto(OVERVIEW_URL);
  await expectMonth(page, { income: AMOUNT, refunds: AMOUNT, expenses: ZERO, result: AMOUNT });
  await expect(overview(page).getByText(/^Wpływy w kategoriach wydatku/)).toHaveCount(0);

  await page.goto(ATTENTION_LIST_URL);
  await expect(page.getByText("Brak transakcji dla tych filtrów")).toBeVisible();
});

test("the label field takes a suggestion from the keyboard", async ({ page }) => {
  const id = await insertRefundInExpense();
  await signIn(page);
  await page.goto(`/transactions/${id}`);

  await partsCard(page).getByRole("button", { name: "Zmień kategorię", exact: true }).click();
  await partsCard(page).getByRole("combobox", { name: "Kategoria" }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill("Kategoria A");
  await page
    .getByRole("listbox", { name: "Kategorie" })
    .getByRole("option", { name: "Kategoria A", exact: true })
    .click();
  await categoryChosen(page);

  const field = partsCard(page).getByRole("combobox", { name: "Etykieta", exact: true });
  const suggestions = partsCard(page).getByRole("listbox", { name: "Użyte etykiety" });
  await field.focus();
  await expect(suggestions).toBeVisible();
  await expect(field).toHaveAttribute("aria-expanded", "true");
  await expect(field).not.toHaveAttribute("aria-activedescendant");

  // The arrow marks the first option, and the field names it as active.
  await field.press("ArrowDown");
  const first = suggestions.getByRole("option").first();
  await expect(first).toHaveAttribute("aria-selected", "true");
  const optionId = await first.getAttribute("id");
  expect(optionId).not.toBeNull();
  await expect(field).toHaveAttribute("aria-activedescendant", optionId ?? "");
  const label = (await first.textContent()) ?? "";

  // Enter takes it and closes the list, without sending the form.
  await field.press("Enter");
  await expect(field).toHaveValue(label);
  await expect(suggestions).toBeHidden();
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect(toast(page, SAVED_MESSAGE)).toHaveCount(0);

  // A fragment opens the list again (the label typed in full is no
  // suggestion); Escape closes it and keeps the text.
  const fragment = label.slice(0, 3);
  await field.fill(fragment);
  await expect(suggestions.getByRole("option", { name: label, exact: true })).toBeVisible();
  await field.press("ArrowDown");
  await field.press("Escape");
  await expect(suggestions).toBeHidden();
  await expect(field).toHaveValue(fragment);
  await expect(field).not.toHaveAttribute("aria-activedescendant");
  await expect(field).toBeFocused();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the label field offers the labels its category uses, and a tap takes one", async ({
    page,
  }) => {
    const id = await insertRefundInExpense();
    await signIn(page);
    await page.goto(`/transactions/${id}`);

    await partsCard(page).getByRole("button", { name: "Zmień kategorię", exact: true }).click();
    await partsCard(page).getByRole("combobox", { name: "Kategoria" }).click();
    await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill("Kategoria A");
    await page
      .getByRole("listbox", { name: "Kategorie" })
      .getByRole("option", { name: "Kategoria A", exact: true })
      .click();
    await categoryChosen(page);

    // "Kategoria A" takes labels and has approved parts with one; other specs
    // may rename it, so the test takes whichever the list offers first.
    const field = partsCard(page).getByRole("combobox", { name: "Etykieta", exact: true });
    const suggestions = partsCard(page).getByRole("listbox", { name: "Użyte etykiety" });
    await expect(suggestions).toBeHidden();
    await field.tap();
    await expect(suggestions).toBeVisible();
    const first = suggestions.getByRole("option").first();
    const label = (await first.textContent()) ?? "";
    expect(label).not.toBe("");

    await first.tap();
    await expect(field).toHaveValue(label);
    await expect(field).toBeFocused();
    await expect(suggestions).toBeHidden();

    // Typing narrows the list; a text no label contains closes it.
    await field.fill(label.slice(0, 3));
    await expect(suggestions.getByRole("option", { name: label, exact: true })).toBeVisible();
    await field.fill("żaden taki tekst");
    await expect(suggestions).toBeHidden();
    // The list sits in the page, so the save button stays on screen to tap.
    await expect(
      partsCard(page).getByRole("button", { name: "Zatwierdź kategorię", exact: true }),
    ).toBeVisible();
  });
});
