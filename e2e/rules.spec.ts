import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import {
  accounts,
  categories,
  classificationRules,
  ruleProposalDismissals,
  transactionParts,
  transactions,
} from "../src/lib/db/schema.ts";
import type { TransactionId } from "../src/lib/ids.ts";
import { expectEscapeTakesBack } from "./delete-question";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { closeToasts, expectRedirectToast, expectToast, toast } from "./toast";

// The rules page: a rule "opis zawiera" added after a preview of what it
// matches, a save refused by the keyboard with the focus on the refused
// field, an unsafe expression refused, and the rule deleted, which leaves
// the list and shows in the history of the rule; and a rule made from an
// approved transaction ("Zapamiętaj jako regułę"), whose form starts filled
// from it with a preview of the other transactions and, saved, gives the
// other one a suggestion; and the proposals out of the history, one accepted,
// which gives the transaction without parts a suggestion, and one dismissed. Each test writes its own made-up transactions into
// a month no other spec opens (the fixtures are booked in 2026-01…2026-04),
// with descriptions no fixture has, so the preview counts exactly them, and
// removes them and its rule afterwards: the other specs and the screenshots
// see the rules of the fixtures only. Its history entries stay, as they do for
// any deleted record. Only correct sign-ins here: the sign-in throttle is
// shared by the server.

const MONTH = "2024-05";
const FROM_TRANSACTION_MONTH = "2024-07";
const PROPOSAL_MONTH = "2024-03";

/** Unique among the fixtures and the other specs; the rule matches the three of them. */
const TEXT = "Zakup testowy reguły e2e";
const DESCRIPTIONS = [`${TEXT} 1`, `${TEXT.toUpperCase()} 2`, `Płatność ${TEXT} 3`];

/** Unique too, and like no "Zakupy N" of the fixtures; the rule "opis jest równy" it. */
const FROM_TEXT = "Sklep z transakcji reguły e2e";
const FROM_PATTERN = `^${FROM_TEXT}$`;

/** Unique too, and like no "Zakupy N"; approved twice, it becomes a proposal. */
const PROPOSAL_TEXT = "Apteka propozycji reguły e2e";
const PROPOSAL_PATTERN = `^${PROPOSAL_TEXT}$`;
/** Approved twice too, and dismissed. */
const DISMISSED_TEXT = "Kiosk odrzuconej propozycji e2e";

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
  await db
    .delete(classificationRules)
    .where(inArray(classificationRules.pattern, [TEXT, FROM_PATTERN, PROPOSAL_PATTERN]));
  await db
    .delete(ruleProposalDismissals)
    .where(
      inArray(ruleProposalDismissals.normalizedDescription, [
        PROPOSAL_TEXT.toUpperCase(),
        DISMISSED_TEXT.toUpperCase(),
      ]),
    );
});

/** "bank 1" and "Kategoria B / Podkategoria 1" of the fixtures. */
async function accountAndCategory() {
  const db = database();
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.name, "bank 1"));
  const [category] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.name, "Podkategoria 1"));
  return { account, category };
}

/**
 * The three transactions of the test on "bank 1": two without parts, the
 * last with one approved part in "Kategoria B / Podkategoria 1".
 */
async function insertTransactions(): Promise<void> {
  const db = database();
  const { account, category } = await accountAndCategory();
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
    // The fake model is set up; its address is not shown. It may have answered
    // already: specs that ran before add transactions or change categories,
    // and the app asks the model right after those writes.
    const model = page.getByRole("region", { name: "Model lokalny" });
    await expect(model).toContainText(
      /(Model jeszcze nie odpowiadał|Ostatnia odpowiedź modelu: \d{2}\.\d{2}\.\d{4}); czekają? \d+ transakcj/,
    );
    await expect(model).not.toContainText("127.0.0.1");
    await page.getByRole("link", { name: "Dodaj regułę" }).first().click();
    await expect(page).toHaveURL("/rules/new");
  });

  await test.step("a save refused by the keyboard puts the focus on the first refused field", async () => {
    // Enter on the focused button with an empty text: the refusal arrives
    // from the server, and the focus goes to "Tekst", not to the page.
    await form(page).getByRole("button", { name: "Zapisz regułę" }).focus();
    await page.keyboard.press("Enter");
    await expectToast(page, "Popraw zaznaczone pola.", { type: "error" });
    const text = form(page).getByLabel("Tekst", { exact: true });
    await expect(text).toHaveAttribute("aria-invalid", "true");
    await expect(text).toBeFocused();
  });

  await test.step("an unsafe expression is refused at its field", async () => {
    // The refusal of the save is still open; the next answer of the form takes its place.
    await toast(page, "Popraw zaznaczone pola.").evaluate((element) => {
      element.setAttribute("data-test-first", "");
    });
    await form(page).getByLabel("Sposób").selectOption("regex");
    await form(page).getByLabel("Tekst", { exact: true }).fill("(a+)+b");
    await form(page).getByRole("button", { name: "Sprawdź dopasowania" }).click();
    await expect(page.locator("[data-test-first]")).toHaveCount(0);
    await expect(toast(page, "Popraw zaznaczone pola.")).toHaveCount(1);
    await expectToast(page, "Popraw zaznaczone pola.", { type: "error" });
    const text = form(page).getByLabel("Tekst", { exact: true });
    await expect(text).toHaveAttribute("aria-invalid", "true");
    await expect(text).toHaveAccessibleDescription(/Wyrażenie mogłoby działać bardzo długo/);
    // Nothing was written.
    const written = await database()
      .select({ id: classificationRules.id })
      .from(classificationRules)
      .where(eq(classificationRules.pattern, "(a+)+b"));
    expect(written).toEqual([]);
    // A refusal stays until it is closed, and would cover the buttons of the list later.
    await closeToasts(page);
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
    await expectRedirectToast(page, "Dodano regułę.", { type: "success" });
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
    const ask = page.getByRole("button", { name: `Usuń regułę: ${match}` }).filter({ visible: true });
    const question = page.getByRole("form", { name: `Usuń regułę: ${match}` }).filter({ visible: true });
    await expectEscapeTakesBack({
      page,
      ask,
      takeBack: question.getByRole("button", { name: "Anuluj" }),
      question,
    });
    await ask.click();
    await question.getByRole("button", { name: "Usuń regułę", exact: true }).click();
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

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // The rules show as cards here, each with a delete question of its own,
  // apart from the table's. The question of a fixture rule is only opened and
  // taken back, so nothing is deleted.
  test("the delete question of a rule card closes with Escape", async ({ page }) => {
    await signIn(page);
    await page.goto("/rules");
    const name = "Usuń regułę: opis zawiera „zwrot reguły testowej”";
    const question = page.getByRole("form", { name }).filter({ visible: true });
    await expectEscapeTakesBack({
      page,
      ask: page.getByRole("button", { name }).filter({ visible: true }),
      takeBack: question.getByRole("button", { name: "Anuluj" }),
      question,
    });
  });
});

/**
 * Two transactions "FROM_TEXT" on "bank 1": the first approved in "Kategoria
 * B / Podkategoria 1", the second without parts. Returns their IDs.
 */
async function insertFromTransactions(): Promise<[TransactionId, TransactionId]> {
  const db = database();
  const { account, category } = await accountAndCategory();
  const ids: TransactionId[] = [];
  for (const index of [0, 1]) {
    const amountMinor = -2345n - BigInt(index);
    const [row] = await db
      .insert(transactions)
      .values({
        accountId: account.id,
        bookingDate: `${FROM_TRANSACTION_MONTH}-1${index}`,
        amountMinor,
        description: FROM_TEXT,
        origin: "legacy_migration",
      })
      .returning({ id: transactions.id });
    addedTransactions.push(row.id);
    ids.push(row.id);
    if (index === 0) {
      await db.insert(transactionParts).values({
        transactionId: row.id,
        categoryId: category.id,
        amountMinor,
        approved: true,
      });
    }
  }
  return [ids[0], ids[1]];
}

test("a rule made from an approved transaction gives the other one a suggestion", async ({
  page,
}) => {
  const [approved, other] = await insertFromTransactions();
  await signIn(page);

  await test.step("the details of the approved transaction lead to the form filled from it", async () => {
    await page.goto(`/transactions/${approved}`);
    await page
      .getByRole("region", { name: "Części" })
      .getByRole("link", { name: "Zapamiętaj jako regułę" })
      .click();
    await expect(page).toHaveURL(`/rules/new?from=${approved}`);
    await expect(form(page).getByLabel("Sposób")).toHaveValue("equals");
    await expect(form(page).getByLabel("Tekst", { exact: true })).toHaveValue(FROM_TEXT);
    await expect(form(page).getByRole("combobox", { name: "Kategoria" })).toContainText(
      "Kategoria B / Podkategoria 1",
    );
    await expect(form(page).getByLabel("Kierunek")).toHaveValue("expense");
    await expect(form(page).getByLabel("Konto")).toHaveValue("");
  });

  await test.step("the preview counts the other transaction", async () => {
    const preview = page.getByRole("region", { name: "Dopasowania" });
    await expect(preview.getByRole("heading", { name: "Pasuje: 2 transakcje" })).toBeVisible();
    await expect(preview).toContainText("Obejmie jeszcze 1 transakcję, w tym 1 bez części.");
    await expect(preview).not.toContainText("Zatwierdzone z innym celem:");
  });

  await test.step("saved, the form shows the result and the rule points at the transaction", async () => {
    await form(page).getByRole("button", { name: "Zapisz regułę" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Zapisano regułę" })).toHaveText(
      "Zapisano regułę, nowe podpowiedzi: 1.",
    );
    const [rule] = await database()
      .select({
        origin: classificationRules.origin,
        sourceTransactionId: classificationRules.sourceTransactionId,
      })
      .from(classificationRules)
      .where(eq(classificationRules.pattern, FROM_PATTERN));
    expect(rule).toEqual({ origin: "transaction", sourceTransactionId: approved });
  });

  await test.step("the other transaction has the suggestion", async () => {
    await page.getByRole("link", { name: "Pokaż transakcje z podpowiedzią" }).click();
    await expect(page).toHaveURL(/\/transactions\?suggestion=pending$/);
    const rows = page.getByRole("table").filter({ visible: true }).locator("tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(FROM_TEXT);
    await expect(rows).toContainText("Podpowiedź: Kategoria B / Podkategoria 1");

    await page.goto(`/transactions/${other}`);
    const suggestion = page
      .getByRole("region", { name: "Części" })
      .getByRole("region", { name: "Podpowiedź", exact: true });
    await expect(suggestion).toContainText(`Podpowiedź z reguły: opis jest równy „${FROM_TEXT}” (priorytet 100)`);
  });
});

/**
 * On "bank 1": three expenses `PROPOSAL_TEXT`, the two older approved in
 * "Kategoria B / Podkategoria 1" and the newest without parts, and two
 * expenses `DISMISSED_TEXT`, both approved there. Returns the one without
 * parts.
 */
async function insertProposalTransactions(): Promise<TransactionId> {
  const db = database();
  const { account, category } = await accountAndCategory();
  const rows = [
    { description: PROPOSAL_TEXT, approved: true },
    { description: PROPOSAL_TEXT, approved: true },
    { description: PROPOSAL_TEXT, approved: false },
    { description: DISMISSED_TEXT, approved: true },
    { description: DISMISSED_TEXT, approved: true },
  ];
  let unclassified: TransactionId | undefined;
  for (const [index, { description, approved }] of rows.entries()) {
    const amountMinor = -3456n - BigInt(index);
    const [row] = await db
      .insert(transactions)
      .values({
        accountId: account.id,
        bookingDate: `${PROPOSAL_MONTH}-1${index}`,
        amountMinor,
        description,
        origin: "legacy_migration",
      })
      .returning({ id: transactions.id });
    addedTransactions.push(row.id);
    if (approved) {
      await db.insert(transactionParts).values({
        transactionId: row.id,
        categoryId: category.id,
        amountMinor,
        approved: true,
      });
    } else {
      unclassified = row.id;
    }
  }
  if (unclassified === undefined) {
    throw new Error("The proposal of the test has no transaction without parts.");
  }
  return unclassified;
}

/** The proposal of `text` in the list of a wide screen. */
function proposalRow(page: Page, text: string): Locator {
  return page
    .getByRole("table")
    .filter({ visible: true })
    .locator("tbody tr")
    .filter({ hasText: `opis jest równy „${text}”` });
}

test("a proposal out of the history becomes a rule, and another one is dismissed", async ({
  page,
}) => {
  const unclassified = await insertProposalTransactions();
  await signIn(page);

  await test.step("the rules page leads to the proposals", async () => {
    await page.goto("/rules");
    const link = page.getByRole("link", { name: /^Propozycje z historii \(\d+\)$/ });
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL("/rules/proposals");
    await expect(page.getByRole("heading", { level: 1, name: "Propozycje z historii" })).toBeVisible();
  });

  await test.step("the proposal says how often it was approved and what it would cover", async () => {
    const row = proposalRow(page, PROPOSAL_TEXT);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Kategoria B / Podkategoria 1");
    await expect(row).toContainText("kierunek: wydatek");
    await expect(row).toContainText("zatwierdzony 2 razy");
    await expect(row).toContainText("obejmie 1 bez kategorii");
  });

  await test.step("a dismissed proposal leaves the list for good", async () => {
    await page
      .getByRole("button", { name: `Odrzuć propozycję: opis jest równy „${DISMISSED_TEXT}”` })
      .filter({ visible: true })
      .click();
    await expect(proposalRow(page, DISMISSED_TEXT)).toHaveCount(0);
    await page.reload();
    await expect(proposalRow(page, PROPOSAL_TEXT)).toHaveCount(1);
    await expect(proposalRow(page, DISMISSED_TEXT)).toHaveCount(0);
  });

  await test.step("the accepted proposal becomes a rule and gives a suggestion", async () => {
    await page
      .getByRole("button", { name: `Utwórz regułę: opis jest równy „${PROPOSAL_TEXT}”` })
      .filter({ visible: true })
      .click();
    // The same address again, with a toast of what the rule gave, once: a
    // reload shows it no more.
    await expect(page).toHaveURL("/rules/proposals");
    await expectRedirectToast(page, "Utworzono regułę, nowe podpowiedzi: 1.", { type: "success" });
    await expect(proposalRow(page, PROPOSAL_TEXT)).toHaveCount(0);
    const [rule] = await database()
      .select({ origin: classificationRules.origin, direction: classificationRules.direction })
      .from(classificationRules)
      .where(eq(classificationRules.pattern, PROPOSAL_PATTERN));
    expect(rule).toEqual({ origin: "history_proposal", direction: "expense" });

    await page.goto(`/transactions/${unclassified}`);
    const suggestion = page
      .getByRole("region", { name: "Części" })
      .getByRole("region", { name: "Podpowiedź", exact: true });
    await expect(suggestion).toContainText(
      `Podpowiedź z reguły: opis jest równy „${PROPOSAL_TEXT}” (priorytet 100)`,
    );
  });
});
