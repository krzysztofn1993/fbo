import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import {
  accounts,
  categories,
  classificationRules,
  transactionParts,
  transactions,
} from "../src/lib/db/schema.ts";
import type { TransactionId } from "../src/lib/ids.ts";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";

// The rules page: a rule "opis zawiera" added after a preview of what it
// matches, an unsafe expression refused, and the rule deleted, which leaves
// the list and shows in the history of the rule. The test writes its own
// made-up transactions into a month no other spec opens (the fixtures are
// booked in 2026-01…2026-04), with descriptions no fixture has, so the
// preview counts exactly them, and removes them and its rule afterwards: the
// other specs and the screenshots see the rules of the fixtures only. Its
// history entries stay, as they do for any deleted record. Only correct
// sign-ins here: the sign-in throttle is shared by the server.

const MONTH = "2024-05";

/** Unique among the fixtures and the other specs; the rule matches the three of them. */
const TEXT = "Zakup testowy reguły e2e";
const DESCRIPTIONS = [`${TEXT} 1`, `${TEXT.toUpperCase()} 2`, `Płatność ${TEXT} 3`];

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

// Runs after a failed test too: the transactions with their parts, and the
// rule of the test, deleted or not.
test.afterEach(async () => {
  const db = database();
  if (addedTransactions.length > 0) {
    await db.delete(transactions).where(inArray(transactions.id, addedTransactions.splice(0)));
  }
  await db.delete(classificationRules).where(eq(classificationRules.pattern, TEXT));
});

/**
 * The three transactions of the test on "bank 1": two without parts, the
 * last with one approved part in "Kategoria B / Podkategoria 1".
 */
async function insertTransactions(): Promise<void> {
  const db = database();
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.name, "bank 1"));
  const [category] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.name, "Podkategoria 1"));
  for (const [index, description] of DESCRIPTIONS.entries()) {
    const [row] = await db
      .insert(transactions)
      .values({
        accountId: account.id,
        bookingDate: `${MONTH}-1${index}`,
        amountMinor: -1234n - BigInt(index),
        description,
        origin: "legacy_migration",
      })
      .returning({ id: transactions.id });
    addedTransactions.push(row.id);
    if (index === DESCRIPTIONS.length - 1) {
      await db.insert(transactionParts).values({
        transactionId: row.id,
        categoryId: category.id,
        amountMinor: -1234n - BigInt(index),
        approved: true,
      });
    }
  }
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

function form(page: Page): Locator {
  return page.getByRole("form", { name: "Nowa reguła" });
}

/** Chooses `option` in the category field, found by typing `fragment` into its search. */
async function chooseCategory(page: Page, fragment: string, option: string): Promise<void> {
  await form(page).getByRole("combobox", { name: "Kategoria" }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill(fragment);
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(form(page).getByRole("combobox", { name: "Kategoria" })).toContainText(option);
}

/** The rows of the list of rules on a wide screen. */
function ruleRows(page: Page): Locator {
  return page.getByRole("table").filter({ visible: true }).locator("tbody tr");
}

test("a rule is added after its preview, refused when unsafe, and deleted", async ({ page }) => {
  await insertTransactions();
  await signIn(page);

  await test.step("the page leads to the form of a new rule", async () => {
    await page.goto("/rules");
    await expect(page.getByRole("heading", { level: 1, name: "Reguły" })).toBeVisible();
    await page.getByRole("link", { name: "Dodaj regułę" }).first().click();
    await expect(page).toHaveURL("/rules/new");
  });

  await test.step("an unsafe expression is refused at its field", async () => {
    await form(page).getByLabel("Sposób").selectOption("regex");
    await form(page).getByLabel("Tekst", { exact: true }).fill("(a+)+b");
    await form(page).getByRole("button", { name: "Sprawdź dopasowania" }).click();
    await expect(form(page).getByRole("status")).toContainText("Popraw zaznaczone pola.");
    const text = form(page).getByLabel("Tekst", { exact: true });
    await expect(text).toHaveAttribute("aria-invalid", "true");
    await expect(text).toHaveAccessibleDescription(/Wyrażenie mogłoby działać bardzo długo/);
    // Nothing was written.
    const written = await database()
      .select({ id: classificationRules.id })
      .from(classificationRules)
      .where(eq(classificationRules.pattern, "(a+)+b"));
    expect(written).toEqual([]);
  });

  await test.step("the preview counts the transactions of the test", async () => {
    await form(page).getByLabel("Sposób").selectOption("contains");
    await form(page).getByLabel("Tekst", { exact: true }).fill(TEXT);
    await chooseCategory(page, "podkategoria 1", "Kategoria B / Podkategoria 1");
    await form(page).getByRole("button", { name: "Sprawdź dopasowania" }).click();
    const preview = page.getByRole("region", { name: "Dopasowania" });
    await expect(preview.getByRole("heading", { name: "Pasuje: 3 transakcje" })).toBeVisible();
    await expect(preview.getByRole("term")).toHaveText([
      "Bez kategorii",
      "Do sprawdzenia",
      "Zatwierdzone z tym samym celem",
      "Zatwierdzone z innym celem",
    ]);
    await expect(preview.getByRole("definition")).toHaveText(["2", "0", "1", "0"]);
    await expect(preview.getByRole("table").filter({ visible: true }).locator("tbody tr")).toHaveCount(3);
  });

  await test.step("the rule is saved and listed in words", async () => {
    await form(page).getByRole("button", { name: "Zapisz regułę" }).click();
    await expect(page).toHaveURL("/rules");
    const row = ruleRows(page).filter({ hasText: `opis zawiera „${TEXT}”` });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Kategoria B / Podkategoria 1");
    // Saved, the rule suggested its category to the two transactions of the
    // test without parts: two uses, the last one today.
    await expect(row.locator("td").nth(4)).toHaveText("2");
    await expect(row).not.toContainText("nigdy");
  });

  await test.step("the rule is deleted after a confirmation and shows in its history", async () => {
    const match = `opis zawiera „${TEXT}”`;
    await page.getByRole("button", { name: `Usuń regułę: ${match}` }).filter({ visible: true }).click();
    await page
      .getByRole("form", { name: `Usuń regułę: ${match}` })
      .filter({ visible: true })
      .getByRole("button", { name: "Usuń regułę", exact: true })
      .click();
    await expect(ruleRows(page).filter({ hasText: match })).toHaveCount(0);

    const [rule] = await database()
      .select({ id: classificationRules.id })
      .from(classificationRules)
      .where(eq(classificationRules.pattern, TEXT));
    await page.goto(`/history?subject=classification_rule:${rule.id}`);
    const history = page.getByRole("table").filter({ visible: true }).locator("tbody tr");
    await expect(history).toHaveCount(2);
    await expect(history.nth(0)).toContainText("Usunięto regułę");
    await expect(history.nth(1)).toContainText("Dodano regułę");
  });
});
