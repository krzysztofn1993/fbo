import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { eq, inArray, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { mergeCategories } from "../src/lib/catalog/category-merge-write.ts";
import { previewCategoryMerge } from "../src/lib/catalog/merge-queries.ts";
import { applyCategorySuggestions } from "../src/lib/category-suggestions/apply-write.ts";
import {
  accounts,
  categories,
  categorySuggestions,
  classificationRules,
  fixedPlanItemTerms,
  fixedPlanItems,
  fixedPlanMatches,
  fixedPlanOccurrences,
  transactionParts,
  transactions,
} from "../src/lib/db/schema.ts";
import { insertRootCategory } from "../src/lib/db/test-rows.ts";
import type { CategoryId, TransactionId } from "../src/lib/ids.ts";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { expectToast, toast } from "./toast";

// The approval of a suggestion straight from a row of the transaction list:
// one click approves the target the row shows, the row leaves the filter of
// the pending suggestions, the notice above the list says which, focus moves
// to the button of the row now in its place, a row checked before stays
// checked, the history holds the approval with the suggestion, and the month
// overview counts it. A suggestion whose target a merge of categories changed
// since the list was read is refused, and the transaction stays unapproved.
// "Zatwierdź" opens a sheet with the manual choice of a category, label and
// class, which starts at the only part of a row in review or at what the
// occurrence of a fixed item a row paid plans; an empty label in a labeled
// category is refused in the sheet. An approved row and a split have neither.
// Each test writes its own made-up transactions in April 2025, a month no
// other spec writes or opens, with two categories and a rule of its own, and
// removes them afterwards; it never approves, merges or changes a fixture row
// or category. Its history entries stay, as for any deleted record, and are
// read only through the filter of the test's own transaction. Only correct
// sign-ins here: the sign-in throttle is shared by the server.

const MONTH = "2025-04";
const MONTH_FILTER = `from=${MONTH}-01&to=${MONTH}-30`;
const LIST_URL = `/transactions?${MONTH_FILTER}&suggestion=pending`;
const OVERVIEW_URL = `/?month=${MONTH}&currency=PLN&scope=all`;
const MONTH_CAPTION = "kwiecień 2025, PLN, Łącznie";

/** Unique among the fixtures and the other specs: every description, rule and category starts with it. */
const PREFIX = "Szybkie zatwierdzenie e2e";

// Polish amounts group digits and separate the currency with a no-break space.
const NBSP = " ";

const TARGET_CHANGED =
  "Podpowiedź zmieniła się od wczytania listy. Sprawdź nową podpowiedź i zatwierdź ją jeszcze raz.";

let pool: pg.Pool;
let transactionIds: TransactionId[] = [];
let categoryIds: CategoryId[] = [];

function database() {
  return drizzle({ client: pool });
}

test.beforeAll(() => {
  pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
});

test.afterAll(async () => {
  await pool.end();
});

// Runs after a failed test too: the transactions go with their parts and
// suggestions, then the rules, then the categories, once nothing points at
// them. A category left behind would change the category tree of other specs.
test.afterEach(async () => {
  const db = database();
  if (transactionIds.length > 0) {
    await db.delete(transactions).where(inArray(transactions.id, transactionIds));
    transactionIds = [];
  }
  await db.delete(classificationRules).where(like(classificationRules.pattern, `${PREFIX}%`));
  // With its terms, occurrences and matches.
  await db.delete(fixedPlanItems).where(like(fixedPlanItems.name, `${PREFIX}%`));
  if (categoryIds.length > 0) {
    await db.delete(categories).where(inArray(categories.id, categoryIds));
    categoryIds = [];
  }
});

/** A root expense category of the test, without labels unless `type` says otherwise. */
async function insertCategory(
  name: string,
  type: "standard" | "labeled" = "standard",
): Promise<CategoryId> {
  const id = await insertRootCategory(database(), { name, kind: "expense", type });
  categoryIds.push(id);
  return id;
}

/**
 * Expenses of the test on "bank 1" without parts, booked on the given days of
 * the month, a rule "opis zawiera PREFIX" into `categoryId`, and the
 * suggestions run for these transactions alone.
 */
async function insertSuggested(
  categoryId: CategoryId,
  rows: readonly { description: string; day: string; amountMinor: bigint }[],
): Promise<TransactionId[]> {
  const db = database();
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.name, "bank 1"));
  await db.insert(classificationRules).values({
    kind: "description_pattern",
    origin: "manual",
    pattern: PREFIX,
    categoryId,
  });
  const ids: TransactionId[] = [];
  for (const row of rows) {
    const [inserted] = await db
      .insert(transactions)
      .values({
        accountId: account.id,
        bookingDate: `${MONTH}-${row.day}`,
        amountMinor: row.amountMinor,
        description: row.description,
        origin: "manual",
      })
      .returning({ id: transactions.id });
    transactionIds.push(inserted.id);
    ids.push(inserted.id);
  }
  await applyCategorySuggestions(db, { scope: ids, trigger: "manual" });
  return ids;
}

/** The ID of the fixture account "bank 1", which the rows of the test are on. */
async function bankAccountId() {
  const [account] = await database()
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.name, "bank 1"));
  return account.id;
}

/**
 * Expenses of the test on "bank 1" booked on the given days of the month,
 * with the given parts (none: unclassified), and no suggestion.
 */
async function insertRows(
  rows: readonly {
    description: string;
    day: string;
    amountMinor: bigint;
    parts?: readonly { categoryId: CategoryId; amountMinor: bigint; approved: boolean }[];
  }[],
): Promise<TransactionId[]> {
  const db = database();
  const accountId = await bankAccountId();
  const ids: TransactionId[] = [];
  for (const row of rows) {
    const [inserted] = await db
      .insert(transactions)
      .values({
        accountId,
        bookingDate: `${MONTH}-${row.day}`,
        amountMinor: row.amountMinor,
        description: row.description,
        origin: "manual",
      })
      .returning({ id: transactions.id });
    transactionIds.push(inserted.id);
    ids.push(inserted.id);
    for (const part of row.parts ?? []) {
      await db.insert(transactionParts).values({ transactionId: inserted.id, ...part });
    }
  }
  return ids;
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/** The rows of the list shown at this width: the table, or the cards of a phone. */
function listRows(page: Page): Locator {
  return page.getByRole("table").filter({ visible: true }).locator("tbody tr");
}

/** The button that approves the suggestion of the row named `rowName`. */
function approveButton(page: Page, rowName: string): Locator {
  return page
    .getByRole("button", { name: `Zatwierdź podpowiedź: ${rowName} → `, exact: false })
    .filter({ visible: true });
}

function rowCheckbox(page: Page, rowName: string): Locator {
  return page.getByRole("checkbox", { name: `Zaznacz: ${rowName}`, exact: true }).filter({
    visible: true,
  });
}

test("a suggestion approved from its row leaves the list and counts in the month", async ({
  page,
}) => {
  const category = `${PREFIX} kategoria`;
  const categoryId = await insertCategory(category);
  const first = `${PREFIX} 1`;
  const second = `${PREFIX} 2`;
  // Newest first: the first row of the list is booked later.
  const [firstId] = await insertSuggested(categoryId, [
    { description: first, day: "12", amountMinor: -4321n },
    { description: second, day: "11", amountMinor: -1234n },
  ]);
  const firstName = `${first} (12.04.2025)`;
  const secondName = `${second} (11.04.2025)`;
  await signIn(page);

  await test.step("the rows show the target of their suggestion", async () => {
    await page.goto(LIST_URL);
    await expect(listRows(page)).toHaveCount(2);
    await expect(listRows(page).nth(0)).toContainText(first);
    await expect(listRows(page).nth(0)).toContainText("Zwykła · reguła opisu");
    await expect(
      page
        .getByRole("button", { name: `Zatwierdź podpowiedź: ${firstName} → ${category}` })
        .filter({ visible: true }),
    ).toBeVisible();
  });

  await test.step("one click approves the first, and the checked second stays", async () => {
    await rowCheckbox(page, secondName).check();
    await expect(page.getByText("Zaznaczone: 1")).toBeVisible();

    await approveButton(page, firstName).click();
    await expectToast(page, `Zatwierdzono: ${firstName}`, { type: "success" });
    await expect(listRows(page)).toHaveCount(1);
    await expect(listRows(page).nth(0)).toContainText(second);
    await expect(approveButton(page, secondName)).toBeFocused();
    await expect(rowCheckbox(page, secondName)).toBeChecked();
    await expect(page.getByText("Zaznaczone: 1")).toBeVisible();
  });

  await test.step("the history holds one approval from the suggestion", async () => {
    await page.goto(`/history?transaction=${firstId}`);
    const rows = page
      .getByRole("table")
      .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
      .locator("tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0)).toContainText(category);
    await expect(rows.nth(0)).toContainText("z podpowiedzi: reguła opisu");
  });

  await test.step("the month overview counts the approved amount", async () => {
    await page.goto(OVERVIEW_URL);
    const overview = page.getByRole("region", { name: "Przegląd miesiąca" });
    await expect(overview.getByText(MONTH_CAPTION, { exact: true })).toBeVisible();
    await expect(
      overview
        .locator("dl > div")
        .filter({ has: page.locator("dt").getByText("Wydatki", { exact: true }) })
        .locator("dd")
        .first(),
    ).toHaveText(`43,21${NBSP}zł`);
  });
});

test("a suggestion changed by a merge since the list was read is refused", async ({ page }) => {
  const source = `${PREFIX} kategoria X`;
  const target = `${PREFIX} kategoria Y`;
  const sourceId = await insertCategory(source);
  const targetId = await insertCategory(target);
  const description = `${PREFIX} scalenie`;
  const [id] = await insertSuggested(sourceId, [
    { description, day: "15", amountMinor: -999n },
  ]);
  const rowName = `${description} (15.04.2025)`;
  await signIn(page);

  await page.goto(LIST_URL);
  await expect(listRows(page)).toHaveCount(1);
  await expect(
    page
      .getByRole("button", { name: `Zatwierdź podpowiedź: ${rowName} → ${source}` })
      .filter({ visible: true }),
  ).toBeVisible();

  // The merge moves the suggestion to the other category in place, while the
  // page still shows the old target.
  const db = database();
  const preview = await previewCategoryMerge(db, sourceId, targetId);
  if (!preview.ok) {
    throw new Error(`The merge is refused: ${preview.reason}`);
  }
  const merged = await mergeCategories(db, { sourceId, targetId, expected: preview.counts });
  expect(merged.ok).toBe(true);

  await approveButton(page, rowName).click();
  await expectToast(page, TARGET_CHANGED, { type: "error" });
  await expect(listRows(page).getByText(TARGET_CHANGED, { exact: true })).toBeVisible();
  await expect(approveButton(page, rowName)).toHaveAccessibleDescription(TARGET_CHANGED);
  // The list refreshed: the row is still there with the new target.
  await expect(listRows(page)).toHaveCount(1);
  await expect(
    page
      .getByRole("button", { name: `Zatwierdź podpowiedź: ${rowName} → ${target}` })
      .filter({ visible: true }),
  ).toBeVisible();
  const parts = await db
    .select({ id: transactionParts.id })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, id));
  expect(parts).toHaveLength(0);
});

/** The "Zatwierdź" button of the row named `rowName`, which opens the sheet. */
function sheetButton(page: Page, rowName: string): Locator {
  return page
    .getByRole("button", { name: `Zatwierdź: ${rowName}`, exact: true })
    .filter({ visible: true });
}

function sheet(page: Page): Locator {
  return page.getByRole("dialog", { name: "Zatwierdź transakcję" });
}

/** Chooses a category in the form of the sheet by typing its name. */
async function chooseCategory(page: Page, name: string): Promise<void> {
  await sheet(page).getByRole("combobox", { name: "Kategoria" }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill(name);
  await page
    .getByRole("listbox", { name: "Kategorie" })
    .getByRole("option", { name, exact: true })
    .click();
  await expect(sheet(page).getByRole("combobox", { name: "Kategoria" })).toContainText(name);
}

test("a row approved by hand in the sheet leaves the list and counts in the month", async ({
  page,
}) => {
  const category = `${PREFIX} etykiety`;
  await insertCategory(category, "labeled");
  const first = `${PREFIX} ręcznie 1`;
  const second = `${PREFIX} ręcznie 2`;
  const [firstId] = await insertRows([
    { description: first, day: "22", amountMinor: -2500n },
    { description: second, day: "21", amountMinor: -700n },
  ]);
  const firstName = `${first} (22.04.2025)`;
  const secondName = `${second} (21.04.2025)`;
  const label = "Etykieta e2e";
  await signIn(page);

  await test.step("the sheet approves the chosen category, label and class", async () => {
    await page.goto(`/transactions?state=unclassified&${MONTH_FILTER}`);
    await expect(listRows(page)).toHaveCount(2);
    await sheetButton(page, firstName).click();
    await expect(sheet(page)).toBeVisible();
    await expect(sheet(page)).toContainText(first);
    await expect(sheet(page)).toContainText("22.04.2025");
    await expect(sheet(page)).toContainText("bank 1");
    await chooseCategory(page, category);
    await sheet(page).getByLabel("Etykieta", { exact: true }).fill(label);
    await sheet(page).getByLabel("Klasa", { exact: true }).selectOption({ label: "Koszt firmowy" });
    await sheet(page).getByRole("button", { name: "Zatwierdź kategorię", exact: true }).click();

    await expect(sheet(page)).toBeHidden();
    await expectToast(page, `Zatwierdzono: ${firstName}`, { type: "success" });
    await expect(listRows(page)).toHaveCount(1);
    await expect(listRows(page).nth(0)).toContainText(second);
    await expect(sheetButton(page, secondName)).toBeFocused();
  });

  await test.step("the history holds the assignment with its label and class", async () => {
    await page.goto(`/history?transaction=${firstId}`);
    const rows = page
      .getByRole("table")
      .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
      .locator("tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0)).toContainText("Przypisano kategorię");
    await expect(rows.nth(0)).toContainText(`${category} (${label})`);
    await expect(rows.nth(0)).toContainText("Koszt firmowy");
  });

  await test.step("the month overview counts the approved amount", async () => {
    await page.goto(OVERVIEW_URL);
    const overview = page.getByRole("region", { name: "Przegląd miesiąca" });
    await expect(overview.getByText(MONTH_CAPTION, { exact: true })).toBeVisible();
    await expect(
      overview
        .locator("dl > div")
        .filter({ has: page.locator("dt").getByText("Wydatki", { exact: true }) })
        .locator("dd")
        .first(),
    ).toHaveText(`25,00${NBSP}zł`);
  });
});

test("an empty label in a labeled category is refused in the sheet", async ({ page }) => {
  const category = `${PREFIX} etykiety`;
  await insertCategory(category, "labeled");
  const description = `${PREFIX} bez etykiety`;
  const [id] = await insertRows([{ description, day: "23", amountMinor: -300n }]);
  const rowName = `${description} (23.04.2025)`;
  await signIn(page);

  await page.goto(`/transactions?state=unclassified&${MONTH_FILTER}`);
  await sheetButton(page, rowName).click();
  await chooseCategory(page, category);
  await sheet(page).getByRole("button", { name: "Zatwierdź kategorię", exact: true }).click();

  await expect(sheet(page).getByText("Podaj etykietę.", { exact: true })).toBeVisible();
  await expect(sheet(page).getByLabel("Etykieta", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(sheet(page).getByLabel("Etykieta", { exact: true })).toHaveAccessibleDescription(
    /^Podaj etykietę\./,
  );
  const parts = await database()
    .select({ id: transactionParts.id })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, id));
  expect(parts).toHaveLength(0);
});

test("the sheet of a row in review starts at its part", async ({ page }) => {
  const category = `${PREFIX} przegląd`;
  const categoryId = await insertCategory(category);
  const description = `${PREFIX} do sprawdzenia`;
  await insertRows([
    {
      description,
      day: "24",
      amountMinor: -1100n,
      parts: [{ categoryId, amountMinor: -1100n, approved: false }],
    },
  ]);
  await signIn(page);

  await page.goto(`/transactions?state=needs_review&${MONTH_FILTER}`);
  await expect(listRows(page)).toHaveCount(1);
  await sheetButton(page, `${description} (24.04.2025)`).click();
  await expect(sheet(page).getByRole("combobox", { name: "Kategoria" })).toContainText(category);
  await expect(sheet(page).getByText("podpowiedź ze stałej pozycji")).toHaveCount(0);
});

test("the sheet of a row that paid a fixed item starts at what it plans", async ({ page }) => {
  const category = `${PREFIX} stała`;
  const categoryId = await insertCategory(category);
  const description = `${PREFIX} opłacona`;
  const [id] = await insertRows([{ description, day: "06", amountMinor: -5000n }]);
  // Plain rows, as the fixtures write theirs: an item planned once, its
  // occurrence paid by the row of the test.
  const db = database();
  const dueDate = `${MONTH}-05`;
  const [item] = await db
    .insert(fixedPlanItems)
    .values({
      name: `${PREFIX} pozycja`,
      direction: "expense",
      currency: "PLN",
      frequency: "once",
      startDate: dueDate,
      endDate: null,
    })
    .returning({ id: fixedPlanItems.id });
  await db.insert(fixedPlanItemTerms).values({
    itemId: item.id,
    effectiveFrom: `${MONTH}-01`,
    amountMinor: 5000n,
    categoryId,
    reportingClass: "business_expense",
  });
  await db.insert(fixedPlanOccurrences).values({ itemId: item.id, dueDate });
  await db.insert(fixedPlanMatches).values({
    itemId: item.id,
    dueDate,
    transactionId: id,
    resolvedAmountMinor: 5000n,
    resolvedCategoryId: categoryId,
    resolvedLabel: null,
    resolvedReportingClass: "business_expense",
  });
  await signIn(page);

  await page.goto(`/transactions?state=unclassified&${MONTH_FILTER}`);
  await expect(listRows(page)).toHaveCount(1);
  await sheetButton(page, `${description} (06.04.2025)`).click();
  await expect(sheet(page).getByRole("combobox", { name: "Kategoria" })).toContainText(category);
  await expect(sheet(page).getByText("podpowiedź ze stałej pozycji")).toBeVisible();
  await expect(sheet(page).getByLabel("Klasa", { exact: true })).toHaveValue("business_expense");
});

test("an approved row and a split show no quick approval", async ({ page }) => {
  const categoryId = await insertCategory(`${PREFIX} bez szybkiego`);
  await insertRows([
    {
      description: `${PREFIX} zatwierdzona`,
      day: "26",
      amountMinor: -800n,
      parts: [{ categoryId, amountMinor: -800n, approved: true }],
    },
    {
      description: `${PREFIX} podzielona`,
      day: "25",
      amountMinor: -900n,
      parts: [
        { categoryId, amountMinor: -400n, approved: false },
        { categoryId, amountMinor: -500n, approved: false },
      ],
    },
  ]);
  await signIn(page);

  await page.goto(`/transactions?${MONTH_FILTER}`);
  await expect(listRows(page)).toHaveCount(2);
  await expect(page.getByRole("button", { name: /^Zatwierdź/ })).toHaveCount(0);
  // The details stay one click away.
  await expect(listRows(page).nth(0).getByRole("link", { name: `${PREFIX} zatwierdzona` })).toBeVisible();
});

test("the answer and the focus stay when the approval empties the list", async ({ page }) => {
  const category = `${PREFIX} kategoria`;
  const categoryId = await insertCategory(category);
  const description = `${PREFIX} ostatnia`;
  await insertSuggested(categoryId, [{ description, day: "16", amountMinor: -555n }]);
  const rowName = `${description} (16.04.2025)`;
  await signIn(page);

  await page.goto(LIST_URL);
  await expect(listRows(page)).toHaveCount(1);
  await approveButton(page, rowName).click();

  // The list gives way to its empty state, and its wrapper takes the focus.
  await expect(page.getByText("Brak transakcji dla tych filtrów")).toBeVisible();
  await expectToast(page, `Zatwierdzono: ${rowName}`, { type: "success" });
  await expect(page.getByRole("group", { name: "Transakcje", exact: true })).toBeFocused();
});

test("a refusal of the suggestion in the sheet is a toast closed over the open sheet", async ({
  page,
}) => {
  const category = `${PREFIX} kategoria`;
  const categoryId = await insertCategory(category);
  const description = `${PREFIX} wycofana`;
  const [id] = await insertSuggested(categoryId, [
    { description, day: "17", amountMinor: -444n },
  ]);
  const rowName = `${description} (17.04.2025)`;
  await signIn(page);

  await page.goto(`/transactions?state=unclassified&${MONTH_FILTER}`);
  await sheetButton(page, rowName).click();
  await expect(sheet(page).getByText(category, { exact: true })).toBeVisible();

  // The suggestion goes away while the sheet still shows it.
  await database().delete(categorySuggestions).where(eq(categorySuggestions.transactionId, id));
  await sheet(page).getByRole("button", { name: /^Zatwierdź podpowiedź: / }).click();

  // The row stays unclassified, so the sheet stays open without the suggestion,
  // and the refusal comes as a toast.
  await expectToast(page, "Tej podpowiedzi już nie ma.", { type: "error" });
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page).getByRole("button", { name: /^Zatwierdź podpowiedź/ })).toHaveCount(0);

  // The refusal stays until closed, and a tap on its close button closes it
  // without closing the sheet the user still works in.
  await toast(page, "Tej podpowiedzi już nie ma.")
    .getByRole("button", { name: "Zamknij powiadomienie" })
    .click();
  await expect(toast(page, "Tej podpowiedzi już nie ma.")).toHaveCount(0);
  await expect(sheet(page)).toBeVisible();
  const parts = await database()
    .select({ id: transactionParts.id })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, id));
  expect(parts).toHaveLength(0);
});
