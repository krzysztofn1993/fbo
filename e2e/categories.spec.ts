import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import {
  accounts,
  budgetItems,
  budgets,
  categories,
  transactionParts,
  transactions,
} from "../src/lib/db/schema.ts";
import { insertRootCategory } from "../src/lib/db/test-rows.ts";
import type { BudgetId, CategoryId, TransactionId } from "../src/lib/ids.ts";
import { expectEscapeTakesBack } from "./delete-question";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { expectRedirectToast, expectToast } from "./toast";

// Editing the category tree: a root and its subcategories added, moved and
// deleted through the pages; the labels of a category turned on and off; a
// label renamed and joined with another one; and a category moved to another
// place (its list of places naming why a root takes no subcategory) and merged
// into another category; a label only the budget of the
// fixtures uses renamed and named back; a root with an item of a budget
// refusing a subcategory. The tests that need
// transactions or budgets write their own made-up categories, transactions
// and budgets into a month no other spec opens (the fixtures are booked in
// 2026-01…2026-04) and remove them afterwards, as they remove every category
// they add, and a rename of a label of the fixtures is named back at its end,
// so the other files and the screenshots see the fixtures only; their history
// entries stay, as they do for any deleted record. Only correct sign-ins here:
// the sign-in throttle is shared by the server. A page left by a link stays in
// the document, hidden, so every locator takes the visible element.

const MONTH = "2025-06";

/** The roots of the fixtures, in their order. */
const FIXTURE_ROOTS = ["Zwroty", "Kategoria B", "Kategoria A", "Kategoria C"];

let pool: pg.Pool;
/** A label of the budget of March 2026 of the fixtures that no part uses, and its name in the rename test. */
const PLAN_LABEL = "Etykieta 2";
const RENAMED_PLAN_LABEL = "Etykieta planu testowa";
const addedTransactions: TransactionId[] = [];
const addedBudgets: BudgetId[] = [];
const addedCategories: string[] = [];

function database() {
  return drizzle({ client: pool });
}

test.beforeAll(() => {
  pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
});

test.afterAll(async () => {
  await pool.end();
});

// Runs after a failed test too: whatever a test added and did not delete goes,
// the parts with their transactions, the budgets with their items, the
// subcategories before their roots, and a label of the plan renamed by a test
// gets its name of the fixtures back.
test.afterEach(async () => {
  const db = database();
  await db
    .update(budgetItems)
    .set({ label: PLAN_LABEL })
    .where(eq(budgetItems.label, RENAMED_PLAN_LABEL));
  if (addedTransactions.length > 0) {
    await db.delete(transactions).where(inArray(transactions.id, addedTransactions.splice(0)));
  }
  if (addedBudgets.length > 0) {
    await db.delete(budgets).where(inArray(budgets.id, addedBudgets.splice(0)));
  }
  const names = addedCategories.splice(0);
  if (names.length > 0) {
    const roots = await db
      .select({ id: categories.id })
      .from(categories)
      .where(inArray(categories.name, names));
    const ids = roots.map((row) => row.id);
    if (ids.length > 0) {
      await db.delete(categories).where(inArray(categories.parentId, ids));
      await db.delete(categories).where(inArray(categories.id, ids));
    }
  }
});

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

function field(page: Page, name: string): Locator {
  return page.getByLabel(name, { exact: true }).filter({ visible: true });
}

function button(page: Page, name: string): Locator {
  return page.getByRole("button", { name, exact: true }).filter({ visible: true });
}

function tree(page: Page): Locator {
  return page.getByRole("list", { name: "Drzewo kategorii" }).filter({ visible: true });
}

function rootHeadings(page: Page): Locator {
  return tree(page).getByRole("heading", { level: 2 });
}

function root(page: Page, name: string): Locator {
  return tree(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { level: 2, name, exact: true }) });
}

/** The rows of the parts table of the details of a transaction. */
function partCells(page: Page): Locator {
  return page.getByRole("table").filter({ visible: true }).locator("tbody tr").getByRole("cell");
}

/**
 * The tree after a write that changed it: it says what the run of the
 * suggestions after the change did, and how many transactions went to the
 * local model right after.
 */
const TREE_AFTER_CHANGE =
  /\/categories\?suggestions=\d+&replaced=\d+&conflicts=\d+&withdrawn=\d+(&model=\d+)?$/;

/** Opens the menu of a category in the tree and follows one of its links. */
async function openFromMenu(page: Page, category: string, link: string): Promise<void> {
  const trigger = button(page, `Działania: ${category}`);
  // The tree is shown again once more after a save sent the browser to it,
  // which closes a menu opened in between or scrolls the page back while it
  // stays open (and locks the scrolling): then it is closed and opened again,
  // with its button in the middle of the window, so the menu has room under
  // it (a notice above the tree moves the last categories to the bottom edge).
  await expect(async () => {
    if ((await trigger.getAttribute("aria-expanded")) === "true") {
      await page.keyboard.press("Escape");
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
    }
    await trigger.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await trigger.click();
    await page.getByRole("link", { name: link, exact: true }).click({ timeout: 2000 });
  }).toPass();
}

/** Chooses `option` in the choice field `label`, found by typing `fragment` into its search. */
async function choose(page: Page, label: string, fragment: string, option: string): Promise<void> {
  await page.getByRole("combobox", { name: label }).filter({ visible: true }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill(fragment);
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(page.getByRole("combobox", { name: label }).filter({ visible: true })).toContainText(
    option,
  );
}

/** The rows of the history list, newest first. */
function historyRows(page: Page): Locator {
  return page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
    .filter({ visible: true })
    .locator("tbody tr");
}

/** Adds a root category of the test after the roots there are, and gives its ID. */
async function insertRoot(name: string, type: "standard" | "labeled"): Promise<CategoryId> {
  addedCategories.push(name);
  return insertRootCategory(database(), { name, kind: "expense", type });
}

/** Adds an approved expense of the test with one part of `label` in `categoryId`. */
async function insertPart(
  categoryId: CategoryId,
  label: string | null,
  description: string,
): Promise<TransactionId> {
  const db = database();
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.name, "bank 1"));
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: account.id,
      bookingDate: `${MONTH}-14`,
      amountMinor: -1000n,
      description,
      origin: "legacy_migration",
    })
    .returning({ id: transactions.id });
  addedTransactions.push(row.id);
  await db
    .insert(transactionParts)
    .values({ transactionId: row.id, categoryId, amountMinor: -1000n, label, approved: true });
  return row.id;
}

/** Adds a budget of PLN for the month of the tests with one item of 1,00 in `categoryId`. */
async function insertBudgetItem(categoryId: CategoryId): Promise<void> {
  const db = database();
  const [budget] = await db
    .insert(budgets)
    .values({ month: `${MONTH}-01`, currency: "PLN" })
    .returning({ id: budgets.id });
  addedBudgets.push(budget.id);
  await db.insert(budgetItems).values({ budgetId: budget.id, categoryId, plannedAmountMinor: 100n });
}

test("a root category and its subcategories are added, reordered and deleted", async ({
  page,
}) => {
  addedCategories.push("Kategoria testowa");
  await signIn(page);
  await page.goto("/categories");

  await test.step("a root is added at the end of the roots", async () => {
    await page.getByRole("link", { name: "Dodaj kategorię główną" }).click();
    await expect(page).toHaveURL("/categories/new");
    await expect(field(page, "Rodzaj")).toHaveValue("expense");
    await field(page, "Nazwa").fill("  Kategoria testowa ");
    await field(page, "Rodzaj").selectOption({ label: "Przychód" });
    await button(page, "Dodaj kategorię").click();
    await expect(page).toHaveURL(TREE_AFTER_CHANGE);
    // The suggestions were counted again after the change; a category of
    // income lets the fake model be asked about the incomes of the fixtures:
    // at most 3 of them at once, right after the change, and the others wait
    // (none when no more than 3 waited). At least one of the two lines shows,
    // since the change makes transactions wait for the model again.
    // A short toast says so, and the box under the header gives the numbers.
    await expectToast(page, "Podpowiedzi zaktualizowane.", { type: "success" });
    const notice = page.getByText(/^Podpowiedzi policzone od nowa/).locator("..");
    await expect(notice).toContainText("Podpowiedzi policzone od nowa po zmianie kategorii: nowe 0.");
    const noticeText = await notice.innerText();
    expect(noticeText).toMatch(/Do modelu lokalnego wysłano teraz|Na model lokalny czek/);
    if (noticeText.includes("Do modelu lokalnego")) {
      expect(noticeText).toMatch(/Do modelu lokalnego wysłano teraz: [0-3]\./);
    }
    if (noticeText.includes("Na model lokalny")) {
      expect(noticeText).toMatch(/Na model lokalny czek(a|ają) jeszcze \d+ transakcj/);
    }
    await expect(rootHeadings(page)).toHaveText([...FIXTURE_ROOTS, "Kategoria testowa"]);
    await expect(root(page, "Kategoria testowa")).toContainText("Przychód · Bez podkategorii");
  });

  await test.step("subcategories take the kind of their root and go at the end", async () => {
    for (const name of ["Podkategoria testowa 1", "Podkategoria testowa 2"]) {
      await openFromMenu(page, "Kategoria testowa", "Dodaj podkategorię");
      await expect(page).toHaveURL(/\/categories\/new\?parent=/);
      await expect(
        page.getByText("Podkategoria kategorii „Kategoria testowa”").filter({ visible: true }),
      ).toBeVisible();
      await expect(field(page, "Rodzaj")).toHaveValue("income");
      await field(page, "Nazwa").fill(name);
      await button(page, "Dodaj kategorię").click();
      await expect(page).toHaveURL(TREE_AFTER_CHANGE);
    }
    await expect(root(page, "Kategoria testowa").getByRole("listitem")).toHaveText([
      /^Podkategoria testowa 1\s*Przychód$/,
      /^Podkategoria testowa 2\s*Przychód$/,
    ]);
  });

  await test.step("a name taken among the siblings, in any case, is refused", async () => {
    await openFromMenu(page, "Kategoria testowa", "Dodaj podkategorię");
    await field(page, "Nazwa").fill("PODKATEGORIA TESTOWA 1");
    await button(page, "Dodaj kategorię").click();
    await expect(field(page, "Nazwa")).toHaveAttribute("aria-invalid", "true");
    await expect(field(page, "Nazwa")).toHaveAccessibleDescription(
      /^Na tym poziomie jest już kategoria o tej nazwie/,
    );
    await expectToast(page, /Na tym poziomie jest już kategoria o tej nazwie/, { type: "error" });
    await expect(field(page, "Nazwa")).toHaveValue("PODKATEGORIA TESTOWA 1");
    await page.getByRole("link", { name: "Anuluj" }).filter({ visible: true }).click();
    await expect(page).toHaveURL("/categories");
  });

  await test.step("the order buttons move a category and keep the focus", async () => {
    // Submit buttons of a form, so they move the category before the script has loaded too.
    const form = page.getByRole("form", { name: "Kolejność: Podkategoria testowa 2" });
    await expect(form.getByRole("button", { name: "W górę: Podkategoria testowa 2" })).toHaveAttribute(
      "type",
      "submit",
    );
    const subcategories = root(page, "Kategoria testowa").getByRole("listitem");
    await button(page, "W górę: Podkategoria testowa 2").click();
    await expect(subcategories).toHaveText([
      /^Podkategoria testowa 2/,
      /^Podkategoria testowa 1/,
    ]);
    // First now: it moves no further up, so the focus is on "W dół".
    await expect(button(page, "W górę: Podkategoria testowa 2")).toBeDisabled();
    await expect(button(page, "W dół: Podkategoria testowa 2")).toBeFocused();

    await button(page, "W górę: Kategoria testowa").click();
    await expect(rootHeadings(page)).toHaveText([
      "Zwroty",
      "Kategoria B",
      "Kategoria A",
      "Kategoria testowa",
      "Kategoria C",
    ]);
    await expect(button(page, "W górę: Kategoria testowa")).toBeFocused();
    await button(page, "W dół: Kategoria testowa").click();
    await expect(rootHeadings(page)).toHaveText([...FIXTURE_ROOTS, "Kategoria testowa"]);
    // The last root moves no further down.
    await expect(button(page, "W dół: Kategoria testowa")).toBeDisabled();
    await expect(button(page, "W górę: Kategoria testowa")).toBeFocused();
  });

  await test.step("a root is deleted only after its subcategories", async () => {
    await openFromMenu(page, "Kategoria testowa", "Edytuj");
    await expect(page.getByRole("heading", { level: 1, name: "Kategoria" })).toBeVisible();
    await expect(field(page, "Nazwa")).toHaveValue("Kategoria testowa");
    const remove = button(page, "Usuń");
    await expect(remove).toBeDisabled();
    await expect(remove).toHaveAccessibleDescription(
      "Kategoria ma podkategorie, więc nie można jej usunąć. Najpierw usuń je.",
    );
    // A root with subcategories takes no labels.
    await expect(
      page.getByRole("checkbox", { name: "Etykiety zamiast podkategorii" }),
    ).toBeDisabled();

    for (const name of ["Podkategoria testowa 1", "Podkategoria testowa 2", "Kategoria testowa"]) {
      await page.goto("/categories");
      await openFromMenu(page, name, "Edytuj");
      await expect(field(page, "Nazwa")).toHaveValue(name);
      await expectEscapeTakesBack({
        page,
        ask: button(page, "Usuń"),
        takeBack: button(page, "Nie usuwaj"),
        question: page
          .getByRole("group", { name: `Usunąć kategorię „${name}”? Tego nie można cofnąć.` })
          .filter({ visible: true }),
      });
      await button(page, "Usuń").click();
      await expect(
        page.getByText(`Usunąć kategorię „${name}”? Tego nie można cofnąć.`),
      ).toBeVisible();
      await button(page, "Tak, usuń kategorię").click();
      await expect(page).toHaveURL(TREE_AFTER_CHANGE);
    }
    await expect(rootHeadings(page)).toHaveText(FIXTURE_ROOTS);
  });
});

test("turning the labels of a category on gives its parts a label, and off takes it away in any case", async ({
  page,
}) => {
  const category = await insertRoot("Kategoria do etykiet", "standard");
  const transaction = await insertPart(category, null, "Wydatek do etykiet");
  await signIn(page);

  await test.step("on: the part gets the label for parts without one", async () => {
    await page.goto(`/categories/${category}/edit`);
    const labeled = page.getByRole("checkbox", { name: "Etykiety zamiast podkategorii" });
    await expect(labeled).not.toBeChecked();
    await expect(labeled).toHaveAccessibleDescription(
      "Włączenie etykiet nada etykietę „Bez etykiety” 1 części tej kategorii.",
    );
    await labeled.check();
    await button(page, "Zapisz").click();
    await expect(page).toHaveURL(TREE_AFTER_CHANGE);
    await expect(root(page, "Kategoria do etykiet")).toContainText("Z etykietami");

    await page.goto(`/transactions/${transaction}`);
    await expect(partCells(page).nth(2)).toHaveText("Bez etykiety");
  });

  await test.step("the label renamed to another case", async () => {
    await page.goto(`/categories/${category}/labels`);
    await page.getByRole("link", { name: "Zmień nazwę: Bez etykiety" }).click();
    await field(page, "Nowa nazwa").fill("BEZ ETYKIETY");
    await button(page, "Pokaż skutki").click();
    await expect(page.getByText("„Bez etykiety” → „BEZ ETYKIETY”: 1 część")).toBeVisible();
    await button(page, "Zapisz").click();
    await expect(page).toHaveURL(`/categories/${category}/labels`);
    await expect(
      page.getByRole("list", { name: "Etykiety: Kategoria do etykiet" }).filter({ visible: true }),
    ).toContainText("BEZ ETYKIETY");
  });

  await test.step("off: the label goes, whatever its case", async () => {
    await page.goto(`/categories/${category}/edit`);
    const labeled = page.getByRole("checkbox", { name: "Etykiety zamiast podkategorii" });
    await expect(labeled).toBeChecked();
    await expect(labeled).toHaveAccessibleDescription(
      "Wyłączenie etykiet usunie etykietę „Bez etykiety” z 1 części tej kategorii.",
    );
    await labeled.uncheck();
    await button(page, "Zapisz").click();
    await expect(page).toHaveURL(TREE_AFTER_CHANGE);
    await expect(root(page, "Kategoria do etykiet")).not.toContainText("Z etykietami");

    await page.goto(`/transactions/${transaction}`);
    await expect(partCells(page).nth(0)).toHaveText("Kategoria do etykiet");
    await expect(partCells(page).nth(2)).not.toHaveText("BEZ ETYKIETY");
  });
});

test("a label is renamed and then joined with another label of its category", async ({
  page,
}) => {
  const category = await insertRoot("Kategoria z etykietami testowa", "labeled");
  const renamed = await insertPart(category, "Etykieta próbna", "Wydatek z etykietą 1");
  await insertPart(category, "Etykieta próbna", "Wydatek z etykietą 2");
  const other = await insertPart(category, "Etykieta druga", "Wydatek z etykietą 3");
  const labels = page
    .getByRole("list", { name: "Etykiety: Kategoria z etykietami testowa" })
    .filter({ visible: true })
    .getByRole("listitem");
  const history = page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
    .filter({ visible: true })
    .locator("tbody tr");
  await signIn(page);

  await test.step("a rename gives every part of the label the new name", async () => {
    await page.goto("/categories");
    await openFromMenu(page, "Kategoria z etykietami testowa", "Etykiety");
    await expect(page).toHaveURL(`/categories/${category}/labels`);
    await expect(labels).toHaveText([/^Etykieta druga\s*1 część/, /^Etykieta próbna\s*2 części/]);

    await page.getByRole("link", { name: "Zmień nazwę: Etykieta próbna" }).click();
    await expect(field(page, "Nowa nazwa")).toHaveValue("Etykieta próbna");
    await field(page, "Nowa nazwa").fill("etykieta nowa");
    await button(page, "Pokaż skutki").click();
    await expect(page.getByText("„Etykieta próbna” → „Etykieta nowa”: 2 części")).toBeVisible();
    await button(page, "Zapisz").click();
    await expect(page).toHaveURL(`/categories/${category}/labels`);
    // The save goes back to the page it was sent from, which shows its toast
    // once: a reload shows it no more.
    await expectRedirectToast(page, "Zmieniono etykietę na „Etykieta nowa”.", { type: "success" });
    await expect(labels).toHaveText([/^Etykieta druga\s*1 część/, /^Etykieta nowa\s*2 części/]);

    await page.goto(`/transactions/${renamed}`);
    await expect(partCells(page).nth(2)).toHaveText("Etykieta nowa");

    await page.goto(`/history?subject=category:${category}`);
    await expect(history.first().getByRole("cell").nth(1)).toHaveText("Zmieniono nazwę etykiety");
    await expect(history.first()).toContainText("Etykieta próbna → Etykieta nowa (2 części)");
  });

  await test.step("a rename to the name of another label joins the two", async () => {
    await page.goto(`/categories/${category}/labels`);
    await page.getByRole("link", { name: "Zmień nazwę: Etykieta nowa" }).click();
    await field(page, "Nowa nazwa").fill("ETYKIETA DRUGA");
    await button(page, "Pokaż skutki").click();
    await expect(
      page.getByText("Połączy z etykietą „Etykieta druga” (1 część) — razem 2 + 1."),
    ).toBeVisible();
    await button(page, "Zapisz").click();
    await expect(page).toHaveURL(`/categories/${category}/labels`);
    await expect(labels).toHaveText([/^ETYKIETA DRUGA\s*3 części/]);

    await page.goto(`/transactions/${other}`);
    await expect(partCells(page).nth(2)).toHaveText("ETYKIETA DRUGA");

    await page.goto(`/history?subject=category:${category}`);
    await expect(history.first()).toContainText(
      "Etykieta nowa i Etykieta druga → ETYKIETA DRUGA (2 + 1 części)",
    );
  });
});

test("a category is moved under another root and back to the level of the roots", async ({
  page,
}) => {
  const moved = await insertRoot("Kategoria przenoszona testowa", "standard");
  const parent = await insertRoot("Kategoria nadrzędna testowa", "standard");
  const transaction = await insertPart(moved, null, "Wydatek w przenoszonej kategorii");
  await signIn(page);

  await test.step("a root with transactions goes under another root", async () => {
    await page.goto("/categories");
    await openFromMenu(page, "Kategoria przenoszona testowa", "Przenieś…");
    await expect(page).toHaveURL(`/categories/${moved}/move`);
    await choose(page, "Nowe miejsce", "nadrzędna testowa", "Kategoria nadrzędna testowa");
    await button(page, "Pokaż skutki").click();
    await expect(page).toHaveURL(`/categories/${moved}/move?parent=${parent}`);
    await expect(
      page
        .getByText(
          "„Kategoria przenoszona testowa”: poziom główny → kategoria „Kategoria nadrzędna testowa”",
        )
        .filter({ visible: true }),
    ).toBeVisible();
    await button(page, "Przenieś kategorię").click();
    await expect(page).toHaveURL(TREE_AFTER_CHANGE);
    await expect(rootHeadings(page)).toHaveText([...FIXTURE_ROOTS, "Kategoria nadrzędna testowa"]);
    await expect(root(page, "Kategoria nadrzędna testowa").getByRole("listitem")).toHaveText([
      /^Kategoria przenoszona testowa\s*Wydatek$/,
    ]);

    await page.goto(`/transactions/${transaction}`);
    await expect(partCells(page).nth(0)).toHaveText(
      "Kategoria nadrzędna testowa / Kategoria przenoszona testowa",
    );
  });

  await test.step("a root that holds the category now is no place for another root", async () => {
    await page.goto(`/categories/${parent}/move`);
    await expect(page.getByText("Kategoria ma podkategorie").filter({ visible: true })).toBeVisible();
  });

  await test.step("the subcategory goes back to the level of the roots", async () => {
    await page.goto("/categories");
    await openFromMenu(page, "Kategoria przenoszona testowa", "Przenieś…");
    await choose(page, "Nowe miejsce", "poziom", "Poziom główny");
    await button(page, "Pokaż skutki").click();
    await expect(page).toHaveURL(`/categories/${moved}/move?parent=`);
    await expect(
      page.getByText("Stanie się kategorią główną, ostatnią na liście.", { exact: false }).filter({
        visible: true,
      }),
    ).toBeVisible();
    await button(page, "Przenieś kategorię").click();
    await expect(page).toHaveURL(TREE_AFTER_CHANGE);
    await expect(rootHeadings(page)).toHaveText([
      ...FIXTURE_ROOTS,
      "Kategoria nadrzędna testowa",
      "Kategoria przenoszona testowa",
    ]);

    await page.goto(`/history?subject=category:${moved}`);
    await expect(historyRows(page).first().getByRole("cell").nth(1)).toHaveText(
      "Przeniesiono kategorię",
    );
    await expect(historyRows(page).first()).toContainText(
      "pod „Kategoria nadrzędna testowa” → poziom główny",
    );
  });
});

// "Podkategoria 3" is under "Kategoria C" of the fixtures, so its list of
// places holds the other roots in the order of the tree: the built-in
// "Zwroty" (labeled), "Kategoria B", "Kategoria A" (labeled, with parts of its
// own and items of the budget of March 2026) and the root the test adds, with
// an item of a budget only.
test("the list of places shows the roots that take no subcategory with their reasons", async ({
  page,
}) => {
  const planned = await insertRoot("Kategoria z planem testowa", "standard");
  await insertBudgetItem(planned);
  await signIn(page);
  await page.goto("/categories");
  await openFromMenu(page, "Podkategoria 3", "Przenieś…");
  const placeField = page.getByRole("combobox", { name: "Nowe miejsce" }).filter({ visible: true });
  await placeField.click();
  const list = page.getByRole("listbox", { name: "Kategorie" }).filter({ visible: true });
  const options = list.getByRole("option");

  await test.step("every other root is listed in tree order, with its reasons", async () => {
    await expect(options).toHaveText([
      /^Poziom główny$/,
      /^Zwroty\s*ma etykiety$/,
      /^Kategoria B$/,
      /^Kategoria A\s*ma etykiety, własne transakcje i pozycje planu$/,
      /^Kategoria z planem testowa\s*ma pozycje planu$/,
    ]);
    await expect(options.nth(0)).toHaveAttribute("aria-disabled", "false");
    await expect(options.nth(1)).toHaveAttribute("aria-disabled", "true");
    await expect(options.nth(2)).toHaveAttribute("aria-disabled", "false");
    await expect(options.nth(3)).toHaveAttribute("aria-disabled", "true");
    await expect(options.nth(4)).toHaveAttribute("aria-disabled", "true");
    await expect(options.nth(1)).toHaveAccessibleName("Zwroty: ma etykiety");
    await expect(options.nth(3)).toHaveAccessibleName(
      "Kategoria A: ma etykiety, własne transakcje i pozycje planu",
    );
    await expect(options.nth(4)).toHaveAccessibleName(
      "Kategoria z planem testowa: ma pozycje planu",
    );
  });

  await test.step("a click on an unavailable root chooses nothing", async () => {
    // The row takes no pointer events: the click lands on what is under it, as a tap does.
    await options.nth(3).click({ force: true });
    await expect(list).toBeVisible();
    await expect(placeField).toHaveAttribute("aria-expanded", "true");
    await expect(placeField).toContainText("Poziom główny");
  });

  await test.step("the arrow keys skip the unavailable roots", async () => {
    const highlighted = list.getByRole("option", { selected: true });
    await page.getByRole("combobox", { name: "Szukaj kategorii" }).focus();
    await expect(highlighted).toHaveText("Poziom główny");
    for (let press = 0; press < 5; press += 1) {
      await page.keyboard.press("ArrowDown");
      await expect(highlighted).toHaveCount(1);
      await expect(highlighted).toHaveAttribute("aria-disabled", "false");
    }
    await expect(highlighted).toHaveText("Kategoria B");
    await page.keyboard.press("ArrowUp");
    await expect(highlighted).toHaveText("Poziom główny");
  });

  await test.step("a root that takes the category is still chosen", async () => {
    await list.getByRole("option", { name: "Kategoria B", exact: true }).click();
    await expect(list).toBeHidden();
    await expect(placeField).toContainText("Kategoria B");
  });
});

test("a category merged into a labeled one gives its parts its name as a label", async ({
  page,
}) => {
  const source = await insertRoot("Subskrypcja testowa", "standard");
  const target = await insertRoot("Kategoria docelowa z etykietami", "labeled");
  const moved = await insertPart(source, null, "Wydatek w scalanej kategorii");
  await insertPart(target, "Etykieta stała", "Wydatek w kategorii docelowej");
  await signIn(page);

  await test.step("the preview shows the label the parts get, and the merge removes the category", async () => {
    await page.goto("/categories");
    await openFromMenu(page, "Subskrypcja testowa", "Scal z…");
    await expect(page).toHaveURL(`/categories/${source}/merge`);
    await choose(page, "Kategoria docelowa", "docelowa z", "Kategoria docelowa z etykietami");
    await button(page, "Pokaż skutki").click();
    await expect(page).toHaveURL(`/categories/${source}/merge?target=${target}`);
    await expect(
      page
        .getByText(
          "Części bez etykiety (1) dostaną etykietę „Subskrypcja testowa”, z nazwy scalanej kategorii.",
        )
        .filter({ visible: true }),
    ).toBeVisible();
    await button(page, "Scal kategorie").click();
    await expect(page).toHaveURL(TREE_AFTER_CHANGE);
    await expect(rootHeadings(page)).toHaveText([
      ...FIXTURE_ROOTS,
      "Kategoria docelowa z etykietami",
    ]);

    await page.goto(`/transactions/${moved}`);
    await expect(partCells(page).nth(0)).toHaveText("Kategoria docelowa z etykietami");
    await expect(partCells(page).nth(2)).toHaveText("Subskrypcja testowa");
  });

  await test.step("the list filtered by the target shows the transactions of both", async () => {
    await page.goto(`/transactions?category=${target}&from=${MONTH}-01&to=${MONTH}-30`);
    for (const description of ["Wydatek w scalanej kategorii", "Wydatek w kategorii docelowej"]) {
      await expect(page.getByText(description).filter({ visible: true }).first()).toBeVisible();
    }
  });

  await test.step("the old address of the merged category shows the history of the target", async () => {
    await page.goto(`/history?subject=category:${source}`);
    await expect(historyRows(page).first().getByRole("cell").nth(1)).toHaveText(
      "Scalono kategorie",
    );
    await expect(historyRows(page).first()).toContainText(
      "Kategoria: Subskrypcja testowa → Kategoria docelowa z etykietami",
    );
  });
});

test("a label only a budget uses is listed, renamed in the budget and named back", async ({
  page,
}) => {
  // "Etykieta 2" of "Kategoria A" is planned in the budget of March 2026 of
  // the fixtures and used by no part. The rename is named back at the end, so
  // the budget and the screenshots see the fixtures again.
  const labels = page
    .getByRole("list", { name: "Etykiety: Kategoria A" })
    .filter({ visible: true })
    .getByRole("listitem");
  const expenseLabel = (name: string) =>
    page
      .getByRole("region", { name: "Budżet miesiąca" })
      .getByRole("region", { name: "Wydatki", exact: true })
      .getByRole("rowheader", { name: new RegExp(`^${name}`) });
  const rename = async (from: string, to: string) => {
    await page.goto("/categories");
    await openFromMenu(page, "Kategoria A", "Etykiety");
    await page.getByRole("link", { name: `Zmień nazwę: ${from}` }).click();
    await field(page, "Nowa nazwa").fill(to);
    await button(page, "Pokaż skutki").click();
    await expect(page.getByText(`„${from}” → „${to}”: 0 części · 1 pozycja planu`)).toBeVisible();
    await button(page, "Zapisz").click();
    await expect(page).toHaveURL(/\/categories\/[^/]+\/labels$/);
  };
  await signIn(page);

  await test.step("the labels page lists the label with its item of the plan", async () => {
    await page.goto("/categories");
    await openFromMenu(page, "Kategoria A", "Etykiety");
    await expect(labels.filter({ hasText: /^Etykieta 2/ })).toHaveText(
      /^Etykieta 2\s*0 części · 1 pozycja planu/,
    );
  });

  await test.step("a rename shows in the budget", async () => {
    await rename("Etykieta 2", "Etykieta planu testowa");
    await expect(labels.filter({ hasText: /^Etykieta planu testowa/ })).toHaveText(
      /^Etykieta planu testowa\s*0 części · 1 pozycja planu/,
    );
    await page.goto("/budget?month=2026-03&currency=PLN");
    await expect(expenseLabel("Etykieta planu testowa")).toBeVisible();
    await expect(expenseLabel("Etykieta 2")).toHaveCount(0);
  });

  await test.step("the label is named back", async () => {
    await rename("Etykieta planu testowa", "Etykieta 2");
    await page.goto("/budget?month=2026-03&currency=PLN");
    await expect(expenseLabel("Etykieta 2")).toBeVisible();
  });
});

test("a root with an item of a budget takes no subcategory", async ({ page }) => {
  const planned = await insertRoot("Kategoria planowana testowa", "standard");
  await insertBudgetItem(planned);
  await signIn(page);

  await page.goto("/categories");
  await openFromMenu(page, "Kategoria planowana testowa", "Dodaj podkategorię");
  await expect(page).toHaveURL(`/categories/new?parent=${planned}`);
  await expect(
    page
      .getByRole("alert")
      .filter({ visible: true })
      .filter({ hasText: "Ta kategoria ma w planie 1 pozycję budżetu" }),
  ).toBeVisible();
  await expect(button(page, "Dodaj kategorię")).toBeDisabled();
});

// The rule of the fixtures (`e2e/fixtures/rules.ts`) narrowed to "bank 1"
// suggests "Kategoria B / Podkategoria 2": the delete names it and leads to
// the rules of the category.
test("a category a rule suggests is not deleted and leads to its rules", async ({ page }) => {
  await signIn(page);
  await page.goto("/categories");
  await openFromMenu(page, "Podkategoria 2", "Edytuj");
  await expect(field(page, "Nazwa")).toHaveValue("Podkategoria 2");
  const remove = button(page, "Usuń");
  await expect(remove).toBeDisabled();
  await expect(remove).toHaveAccessibleDescription(
    "Kategorię wskazuje 1 reguła, więc nie można jej usunąć. Najpierw usuń te reguły.",
  );

  await page.getByRole("link", { name: "Pokaż reguły", exact: true }).click();
  await expect(page).toHaveURL(/\/rules\?category=[0-9a-f-]+$/);
  await expect(page.getByText("Reguły kategorii: Kategoria B / Podkategoria 2")).toBeVisible();
  const rules = page.getByRole("table").filter({ visible: true }).locator("tbody tr");
  await expect(rules).toHaveCount(1);
  await expect(rules.first()).toContainText("opis zawiera „sklep reguły testowej”");
  await expect(rules.first()).toContainText("kierunek: wydatek · konto: bank 1");
});
