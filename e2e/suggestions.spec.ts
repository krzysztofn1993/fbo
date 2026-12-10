import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { eq, inArray, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { accounts, categories, classificationRules, transactions } from "../src/lib/db/schema.ts";
import type { TransactionId } from "../src/lib/ids.ts";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";

// The suggestions of categories from the rules: a rule added on the rules page
// gives its transactions a suggestion, which the filter "Podpowiedź" of the
// list finds and the details show with its rule; a rejected suggestion does
// not come back with "Zastosuj reguły", an approved one counts in the month
// overview and its history entry says it came from a suggestion; and two
// rules of one priority with different targets give a conflict. The test
// writes its own made-up transactions into a month no other spec opens (the
// fixtures are booked in 2026-01…2026-04), with descriptions no fixture has,
// and removes them and its rules afterwards; the suggestions go with the
// transactions. Its history entries stay, as they do for any deleted record,
// so the history is read only with the filter of the test's own transaction.
// Only correct sign-ins here: the sign-in throttle is shared by the server.

const MONTH = "2024-08";
const MONTH_CAPTION = "sierpień 2024, PLN, Łącznie";
const OVERVIEW_URL = `/?month=${MONTH}&currency=PLN&scope=all`;
const SUGGESTION_LIST_URL = `/transactions?from=${MONTH}-01&to=${MONTH}-31&suggestion=pending`;

/** Unique among the fixtures and the other specs; every rule of the test starts with it. */
const PREFIX = "Podpowiedź testowa e2e";
const TEXT = `${PREFIX} kawiarnia`;
const DESCRIPTIONS = [`${TEXT} 1`, `${TEXT} 2`];
const CONFLICT_DESCRIPTION = `${PREFIX} sprzeczna`;
const TARGET = "Kategoria B / Podkategoria 1";

// Polish amounts group digits and separate the currency with a no-break space.
const NBSP = " ";
const SECOND_EXPENSE = `13,57${NBSP}zł`;

let pool: pg.Pool;
const addedTransactions: TransactionId[] = [];

function database() {
  return drizzle({ client: pool });
}

test.beforeAll(() => {
  pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
});

test.afterAll(async () => {
  await pool.end();
});

// Runs after a failed test too: the transactions with their suggestions, and
// the rules of the test, deleted or not.
test.afterEach(async () => {
  const db = database();
  if (addedTransactions.length > 0) {
    await db.delete(transactions).where(inArray(transactions.id, addedTransactions.splice(0)));
  }
  await db.delete(classificationRules).where(like(classificationRules.pattern, `${PREFIX}%`));
});

/** Transactions of the test on "bank 1", without parts, in the order given. */
async function insertTransactions(
  rows: readonly { description: string; amountMinor: bigint }[],
): Promise<TransactionId[]> {
  const db = database();
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.name, "bank 1"));
  const ids: TransactionId[] = [];
  for (const [index, row] of rows.entries()) {
    const [inserted] = await db
      .insert(transactions)
      .values({
        accountId: account.id,
        bookingDate: `${MONTH}-1${index}`,
        amountMinor: row.amountMinor,
        description: row.description,
        origin: "manual",
      })
      .returning({ id: transactions.id });
    addedTransactions.push(inserted.id);
    ids.push(inserted.id);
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

function ruleForm(page: Page): Locator {
  return page.getByRole("form", { name: "Nowa reguła" });
}

/** Adds the rule "opis zawiera `text`" into `TARGET` on the form of a new rule. */
async function addRule(page: Page, text: string): Promise<void> {
  await page.goto("/rules/new");
  await ruleForm(page).getByLabel("Tekst", { exact: true }).fill(text);
  await ruleForm(page).getByRole("combobox", { name: "Kategoria" }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill("podkategoria 1");
  await page.getByRole("option", { name: TARGET, exact: true }).click();
  await ruleForm(page).getByRole("button", { name: "Zapisz regułę" }).click();
  await expect(page).toHaveURL("/rules");
}

function partsCard(page: Page): Locator {
  return page.getByRole("region", { name: "Części" });
}

function suggestionCard(page: Page): Locator {
  return partsCard(page).getByRole("region", { name: "Podpowiedź", exact: true });
}

async function applyRules(page: Page): Promise<void> {
  await page.goto("/rules");
  await page.getByRole("button", { name: "Zastosuj reguły" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Reguły zastosowane." })).toBeVisible();
}

function listRows(page: Page): Locator {
  return page.getByRole("table").filter({ visible: true }).locator("tbody tr");
}

test("a rule suggests a category, which is found, rejected for good or approved", async ({
  page,
}) => {
  const [first, second] = await insertTransactions([
    { description: DESCRIPTIONS[0], amountMinor: -2468n },
    { description: DESCRIPTIONS[1], amountMinor: -1357n },
  ]);
  await signIn(page);

  await test.step("a new rule gives both transactions a suggestion", async () => {
    await addRule(page, TEXT);
    await page.goto(SUGGESTION_LIST_URL);
    await expect(page.getByRole("combobox", { name: "Podpowiedź" })).toHaveValue("pending");
    await expect(listRows(page)).toHaveCount(2);
    await expect(listRows(page).nth(0)).toContainText(DESCRIPTIONS[1]);
    await expect(listRows(page).nth(0)).toContainText(`Podpowiedź: ${TARGET}`);
    await expect(listRows(page).nth(1)).toContainText(DESCRIPTIONS[0]);
  });

  await test.step("the details show where the suggestion comes from", async () => {
    await page.goto(`/transactions/${first}`);
    await expect(suggestionCard(page)).toContainText(
      `Podpowiedź z reguły: opis zawiera „${TEXT}” (priorytet 100)`,
    );
    await expect(suggestionCard(page)).toContainText(`Cel: ${TARGET}`);
    await expect(suggestionCard(page).getByRole("link", { name: "Zobacz reguły" })).toHaveAttribute(
      "href",
      "/rules",
    );
  });

  await test.step("a rejected suggestion goes and does not come back", async () => {
    await suggestionCard(page).getByRole("button", { name: "Odrzuć" }).click();
    await expect(partsCard(page).getByRole("status").first()).toHaveText(
      "Podpowiedź odrzucona. Ta sama podpowiedź już nie wróci.",
    );
    await expect(suggestionCard(page)).toHaveCount(0);

    await applyRules(page);
    await page.goto(`/transactions/${first}`);
    await expect(partsCard(page).getByText("Transakcja nie ma części.")).toBeVisible();
    await expect(suggestionCard(page)).toHaveCount(0);
    await page.goto(SUGGESTION_LIST_URL);
    await expect(listRows(page)).toHaveCount(1);
    await expect(listRows(page)).toContainText(DESCRIPTIONS[1]);
  });

  await test.step("an approved suggestion counts in the month overview", async () => {
    await page.goto(`/transactions/${second}`);
    await suggestionCard(page).getByRole("button", { name: "Zatwierdź podpowiedź" }).click();
    await expect(partsCard(page).getByRole("status").first()).toHaveText(
      "Zatwierdzono podpowiedź.",
    );
    await expect(suggestionCard(page)).toHaveCount(0);
    await expect(partsCard(page).getByText("Transakcja nie ma części.")).toHaveCount(0);

    await page.goto(OVERVIEW_URL);
    const overview = page.getByRole("region", { name: "Przegląd miesiąca" });
    await expect(overview.getByText(MONTH_CAPTION, { exact: true })).toBeVisible();
    await expect(
      overview
        .locator("dl > div")
        .filter({ has: page.locator("dt").getByText("Wydatki", { exact: true }) })
        .locator("dd"),
    ).toHaveText(SECOND_EXPENSE);
  });

  await test.step("its history entry says it came from a suggestion", async () => {
    await page.goto(`/history?transaction=${second}`);
    const rows = page
      .getByRole("table")
      .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
      .locator("tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0)).toContainText(TARGET);
    await expect(rows.nth(0)).toContainText("z podpowiedzi: reguła opisu");
  });
});

test("two rules of one priority with different targets give a conflict", async ({ page }) => {
  const [id] = await insertTransactions([{ description: CONFLICT_DESCRIPTION, amountMinor: -999n }]);
  // Plain rows, as rules added on the rules page would be: two patterns that
  // both match, the same priority, different categories.
  const db = database();
  const targets = await db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(inArray(categories.name, ["Podkategoria 1", "Podkategoria 2"]));
  expect(targets).toHaveLength(2);
  for (const [index, target] of targets.entries()) {
    await db.insert(classificationRules).values({
      kind: "description_pattern",
      origin: "manual",
      pattern: index === 0 ? `${PREFIX} sprz` : CONFLICT_DESCRIPTION,
      categoryId: target.id,
      priority: 100,
    });
  }
  await signIn(page);

  await applyRules(page);
  await page.goto(`/transactions?from=${MONTH}-01&to=${MONTH}-31&suggestion=conflict`);
  await expect(listRows(page)).toHaveCount(1);
  await expect(listRows(page)).toContainText("Sprzeczne reguły");

  await page.goto(`/transactions/${id}`);
  const warning = partsCard(page).getByRole("region", {
    name: "Sprzeczne reguły — wybierz kategorię ręcznie",
  });
  await expect(warning).toBeVisible();
  await expect(warning.getByRole("listitem")).toHaveCount(2);
  await expect(warning).toContainText("Kategoria B / Podkategoria 1");
  await expect(warning).toContainText("Kategoria B / Podkategoria 2");
  await expect(partsCard(page).getByRole("button", { name: "Zatwierdź podpowiedź" })).toHaveCount(0);
  // The form below still picks a category by hand.
  await expect(partsCard(page).getByRole("combobox", { name: "Kategoria" })).toBeVisible();
});
