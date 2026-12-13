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
  classificationRules,
  transactionParts,
  transactions,
} from "../src/lib/db/schema.ts";
import { insertRootCategory } from "../src/lib/db/test-rows.ts";
import type { CategoryId, TransactionId } from "../src/lib/ids.ts";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";

// The approval of a suggestion straight from a row of the transaction list:
// one click approves the target the row shows, the row leaves the filter of
// the pending suggestions, the notice above the list says which, focus moves
// to the button of the row now in its place, a row checked before stays
// checked, the history holds the approval with the suggestion, and the month
// overview counts it. A suggestion whose target a merge of categories changed
// since the list was read is refused, and the transaction stays unapproved.
// Each test writes its own made-up transactions in April 2025, a month no
// other spec writes or opens, with two categories and a rule of its own, and
// removes them afterwards; it never approves, merges or changes a fixture row
// or category. Its history entries stay, as for any deleted record, and are
// read only through the filter of the test's own transaction. Only correct
// sign-ins here: the sign-in throttle is shared by the server.

const MONTH = "2025-04";
const LIST_URL = `/transactions?from=${MONTH}-01&to=${MONTH}-30&suggestion=pending`;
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
  if (categoryIds.length > 0) {
    await db.delete(categories).where(inArray(categories.id, categoryIds));
    categoryIds = [];
  }
});

/** A root expense category of the test, without labels. */
async function insertCategory(name: string): Promise<CategoryId> {
  const id = await insertRootCategory(database(), { name, kind: "expense" });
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
    await expect(
      page.getByRole("status").filter({ hasText: `Zatwierdzono: ${firstName}` }),
    ).toBeVisible();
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
  await expect(page.getByRole("alert").filter({ hasText: TARGET_CHANGED })).toBeVisible();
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
