import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { accounts, categories, transactionParts, transactions } from "../src/lib/db/schema.ts";
import type { CategoryId, TransactionId } from "../src/lib/ids.ts";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";

// The split of a transaction into parts in the split editor of its parts
// card, and the reporting class of the quick form, from the details to the
// month overview and the history. Each test writes its own made-up
// transaction into a month no other spec opens (the fixtures are booked in
// 2026-01…2026-04, the approvals in 2025-11, the history in 2025-10), and its
// own categories, so its labels stay out of the fixture categories and since
// the fixtures have no transfer category. It removes all of them afterwards, the transaction first
// (its parts go with it) and the categories then, so the exact category tree
// of the other specs never sees them: Playwright runs one test at a time. The
// history entries stay, as they do for any deleted transaction, so the history
// is read only with the filter of the test's own transaction.
// Only correct sign-ins here: the sign-in throttle is shared by the server.

const MONTH = "2025-09";
const MONTH_CAPTION = "wrzesień 2025, PLN, Łącznie";
const OVERVIEW_URL = `/?month=${MONTH}&currency=PLN&scope=all`;

/** Unique among the fixtures and the other specs. */
const DESCRIPTION = "Próba podziału transakcji";

// Root categories without subcategories, so each can be chosen. Their names
// are unique among the fixtures, and their positions follow the fixture roots.
const EXPENSE_CATEGORY = "Wydatki podziału";
const LABELED_CATEGORY = "Podatki podziału";
const TRANSFER_CATEGORY = "Przelewy podziału";
const TEST_CATEGORIES = [
  { name: EXPENSE_CATEGORY, kind: "expense", type: "standard", position: 90 },
  { name: LABELED_CATEGORY, kind: "expense", type: "labeled", position: 91 },
  { name: TRANSFER_CATEGORY, kind: "transfer", type: "standard", position: 92 },
] as const;
type TestCategory = (typeof TEST_CATEGORIES)[number]["name"];

// Polish amounts group digits and separate the currency with a no-break space.
const NBSP = " ";
const zl = (amount: string) => `${amount}${NBSP}zł`;

const SAVED_MESSAGE = "Podział został zapisany i zatwierdzony.";
const UNCHANGED_MESSAGE = "Bez zmian: ten podział jest już zatwierdzony.";
const MERGED_MESSAGE = "Połączono części.";
const REGROUPED_MESSAGE = "Zapisano nowy układ części. Klasyfikacja się nie zmieniła.";
const KINDS_MIXED_MESSAGE = "Podział nie może łączyć przychodu z wydatkiem ani zawierać transferu.";
const STALE_MESSAGE = "Transakcja zmieniła się w międzyczasie. Odśwież stronę.";
const TOO_PRECISE_MESSAGE = "Kwota może mieć najwyżej 2 miejsca po przecinku.";
const APPROVED_MESSAGE = "Klasyfikacja została zatwierdzona.";
const REFUND_WARNING = "Jeśli to zwrot, wybierz „Zwroty”.";
const NO_HISTORY = "Ta transakcja nie ma jeszcze wpisów w historii";

let pool: pg.Pool;
let transactionIds: TransactionId[] = [];
let categoryIds = new Map<TestCategory, CategoryId>();

function database() {
  return drizzle({ client: pool });
}

test.beforeAll(() => {
  pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
});

test.afterAll(async () => {
  await pool.end();
});

test.beforeEach(async () => {
  for (const category of TEST_CATEGORIES) {
    const [row] = await database()
      .insert(categories)
      .values(category)
      .returning({ id: categories.id });
    categoryIds.set(category.name, row.id);
  }
});

// Runs after a failed test too, and after a failed `beforeEach`: the parts go
// with the transactions, and a category is deleted only once no part is in it
// (the foreign key restricts it). A category left behind would change the
// category tree of the other specs.
test.afterEach(async () => {
  const db = database();
  if (transactionIds.length > 0) {
    await db.delete(transactions).where(inArray(transactions.id, transactionIds));
    transactionIds = [];
  }
  if (categoryIds.size > 0) {
    await db.delete(categories).where(inArray(categories.id, [...categoryIds.values()]));
    categoryIds = new Map();
  }
});

function categoryId(name: TestCategory): CategoryId {
  const id = categoryIds.get(name);
  if (id === undefined) {
    throw new Error(`The category ${name} of the test was not written`);
  }
  return id;
}

/** A made-up transaction of the test in bank 1, without parts. */
async function addTransaction(amountMinor: bigint): Promise<TransactionId> {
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
      amountMinor,
      description: DESCRIPTION,
      origin: "legacy_migration",
    })
    .returning({ id: transactions.id });
  transactionIds.push(row.id);
  return row.id;
}

type PartRow = {
  category: TestCategory;
  amountMinor: bigint;
  label?: string;
  reportingClass?: "standard" | "business_tax" | "business_expense" | "savings_investment";
};

/** Approved parts in this order, written without a history entry. */
async function addApprovedParts(transactionId: TransactionId, parts: readonly PartRow[]) {
  await database()
    .insert(transactionParts)
    .values(
      parts.map((part) => ({
        transactionId,
        categoryId: categoryId(part.category),
        amountMinor: part.amountMinor,
        label: part.label ?? null,
        reportingClass: part.reportingClass ?? "standard",
        approved: true,
      })),
    );
}

/** The parts as stored, in the order of their IDs. */
async function storedParts(transactionId: TransactionId) {
  return database()
    .select({
      categoryId: transactionParts.categoryId,
      amountMinor: transactionParts.amountMinor,
      label: transactionParts.label,
      reportingClass: transactionParts.reportingClass,
      approved: transactionParts.approved,
    })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, transactionId))
    .orderBy(asc(transactionParts.id));
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

// The overview, as in month-overview.spec.ts. A role query skips hidden
// elements, and Next keeps a page left by client navigation hidden in the DOM.

function overview(page: Page): Locator {
  return page.getByRole("region", { name: "Przegląd miesiąca" });
}

type Metric =
  | "Wydatki"
  | "Podatki firmowe"
  | "Oszczędności i inwestycje"
  | "Wydatki bez podatków firmowych"
  | "Wydatki bez podatków firmowych i oszczędności";

async function expectOverview(page: Page, expected: Record<Metric, string>): Promise<void> {
  await page.goto(OVERVIEW_URL);
  await expect(overview(page).getByText(MONTH_CAPTION, { exact: true })).toBeVisible();
  for (const [name, value] of Object.entries(expected)) {
    const metric = overview(page)
      .locator("dl > div")
      .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
      .locator("dd");
    await expect(metric, name).toHaveText(value);
  }
}

// The details. Only the visible ones, for the same reason as above.

function field(page: Page, name: string): Locator {
  return page
    .locator("dl > div")
    .filter({ visible: true })
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
    .locator("dd");
}

function partsCard(page: Page): Locator {
  return page.getByRole("region", { name: "Części" });
}

/** The cells of the parts table, row after row. */
function partCells(page: Page): Locator {
  return partsCard(page).getByRole("table").locator("tbody tr").getByRole("cell");
}

/**
 * The message of the card about a save that went through. It outlasts the
 * editor, which closes then and takes its own statuses with it.
 */
async function expectSaved(page: Page, message: string): Promise<void> {
  await expect(editor(page)).toHaveCount(0);
  await expect(partsCard(page).getByRole("status")).toHaveText(message);
}

function editor(page: Page): Locator {
  return partsCard(page).getByRole("form", { name: "Podział na części" });
}

function part(page: Page, number: number): Locator {
  return editor(page).getByRole("group", { name: `Część ${number}`, exact: true });
}

/** The amount left to split, the first status of the editor. */
function remaining(page: Page): Locator {
  return editor(page).getByRole("status").first();
}

function saveButton(page: Page): Locator {
  return editor(page).getByRole("button", { name: "Zapisz i zatwierdź", exact: true });
}

async function openEditor(page: Page, button: "Podziel" | "Zmień podział"): Promise<void> {
  await partsCard(page).getByRole("button", { name: button, exact: true }).click();
  await expect(editor(page)).toBeVisible();
}

/**
 * Chooses a category in `scope` (a part of the editor or the quick form) by
 * typing its name, and waits for the list to close: while the popover fades
 * out, a second one opened at once would show a second search field.
 */
async function chooseCategory(page: Page, scope: Locator, name: string): Promise<void> {
  await scope.getByRole("combobox", { name: "Kategoria" }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill(name);
  await page
    .getByRole("listbox", { name: "Kategorie" })
    .getByRole("option", { name, exact: true })
    .click();
  await expect(page.getByRole("listbox", { name: "Kategorie" })).toHaveCount(0);
  await expect(scope.getByRole("combobox", { name: "Kategoria" })).toContainText(name);
}

function amountField(scope: Locator): Locator {
  return scope.getByLabel("Kwota", { exact: true });
}

function labelField(scope: Locator): Locator {
  return scope.getByLabel("Etykieta", { exact: true });
}

function classField(scope: Locator): Locator {
  return scope.getByLabel("Klasa", { exact: true });
}

// The history of the transaction, from the link of its parts card. At the
// desktop width of the project the entries are a table.

async function openHistoryFromDetails(page: Page, transactionId: TransactionId): Promise<void> {
  await partsCard(page).getByRole("link", { name: "Historia tej transakcji", exact: true }).click();
  await expect(page).toHaveURL(`/history?transaction=${transactionId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Historia zmian" })).toBeVisible();
}

function historyRows(page: Page): Locator {
  return page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
    .locator("tbody tr");
}

async function expectNoHistory(page: Page, transactionId: TransactionId): Promise<void> {
  await page.goto(`/transactions/${transactionId}`);
  await openHistoryFromDetails(page, transactionId);
  await expect(page.getByText(NO_HISTORY, { exact: true })).toBeVisible();
  await expect(historyRows(page)).toHaveCount(0);
}

test("an unclassified expense split into two parts counts each part in the month overview", async ({
  page,
}) => {
  const id = await addTransaction(-10000n);
  await signIn(page);
  await expectOverview(page, {
    Wydatki: zl("0,00"),
    "Podatki firmowe": zl("0,00"),
    "Oszczędności i inwestycje": zl("0,00"),
    "Wydatki bez podatków firmowych": zl("0,00"),
    "Wydatki bez podatków firmowych i oszczędności": zl("0,00"),
  });

  await page.goto(`/transactions/${id}`);
  await expect(field(page, "Stan")).toHaveText("Niesklasyfikowana");
  await openEditor(page, "Podziel");
  // One part with the whole amount, without a sign.
  await expect(part(page, 2)).toHaveCount(0);
  await expect(amountField(part(page, 1))).toHaveValue("100,00");
  await expect(remaining(page)).toHaveText("Podzielono całą kwotę.");

  await chooseCategory(page, part(page, 1), EXPENSE_CATEGORY);
  await amountField(part(page, 1)).fill("70,00");
  await expect(remaining(page)).toHaveText(`Pozostało do podziału: ${zl("30,00")}`);
  await expect(saveButton(page)).toBeDisabled();

  // The new part takes the rest.
  await editor(page).getByRole("button", { name: "Dodaj część", exact: true }).click();
  await expect(amountField(part(page, 2))).toHaveValue("30,00");
  await expect(remaining(page)).toHaveText("Podzielono całą kwotę.");
  await chooseCategory(page, part(page, 2), LABELED_CATEGORY);
  await labelField(part(page, 2)).fill("podatek testowy");
  await classField(part(page, 2)).selectOption({ label: "Podatek firmowy" });
  await expect(saveButton(page)).toBeEnabled();
  await saveButton(page).click();

  await expectSaved(page, SAVED_MESSAGE);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  // In the order of the editor.
  await expect(partCells(page)).toHaveText([
    EXPENSE_CATEGORY,
    zl("-70,00"),
    "—",
    "Zwykła",
    "tak",
    LABELED_CATEGORY,
    zl("-30,00"),
    // A label new to the category, with a capital first letter.
    "Podatek testowy",
    "Podatek firmowy",
    "tak",
  ]);
  await expect(
    partsCard(page).getByRole("button", { name: "Zmień podział", exact: true }),
  ).toBeVisible();

  await openHistoryFromDetails(page, id);
  await expect(page.getByText("Liczba wpisów: 1", { exact: true })).toBeVisible();
  await expect(historyRows(page)).toHaveCount(1);
  const cells = historyRows(page).first().getByRole("cell");
  await expect(cells.nth(1)).toHaveText("Zapisano podział");
  await expect(cells.nth(3)).toContainText(`${EXPENSE_CATEGORY} ${zl("-70,00")}`);
  await expect(cells.nth(3)).toContainText(
    `${LABELED_CATEGORY} (Podatek testowy) ${zl("-30,00")} · Podatek firmowy`,
  );

  await expectOverview(page, {
    Wydatki: zl("100,00"),
    "Podatki firmowe": zl("30,00"),
    "Oszczędności i inwestycje": zl("0,00"),
    "Wydatki bez podatków firmowych": zl("70,00"),
    "Wydatki bez podatków firmowych i oszczędności": zl("70,00"),
  });
});

test("a split is saved only once its parts sum exactly to the amount", async ({ page }) => {
  const id = await addTransaction(-10000n);
  await signIn(page);
  await page.goto(`/transactions/${id}`);
  await openEditor(page, "Podziel");
  await chooseCategory(page, part(page, 1), EXPENSE_CATEGORY);

  // More decimal places than the currency has: shown once the field is left.
  await amountField(part(page, 1)).fill("70,505");
  await expect(part(page, 1).getByText(TOO_PRECISE_MESSAGE, { exact: true })).toHaveCount(0);
  await expect(saveButton(page)).toBeDisabled();
  await amountField(part(page, 1)).blur();
  await expect(part(page, 1).getByText(TOO_PRECISE_MESSAGE, { exact: true })).toBeVisible();
  await expect(amountField(part(page, 1))).toHaveAttribute("aria-invalid", "true");

  // Less than the amount.
  await amountField(part(page, 1)).fill("70,00");
  await expect(part(page, 1).getByText(TOO_PRECISE_MESSAGE, { exact: true })).toHaveCount(0);
  await expect(remaining(page)).toHaveText(`Pozostało do podziału: ${zl("30,00")}`);
  await expect(saveButton(page)).toBeDisabled();

  // More than the amount.
  await editor(page).getByRole("button", { name: "Dodaj część", exact: true }).click();
  await chooseCategory(page, part(page, 2), EXPENSE_CATEGORY);
  await amountField(part(page, 2)).fill("40,00");
  await expect(remaining(page)).toHaveText(`Suma części przekracza kwotę o ${zl("10,00")}.`);
  await expect(saveButton(page)).toBeDisabled();

  // Exactly the amount.
  await amountField(part(page, 1)).fill("60,00");
  await expect(remaining(page)).toHaveText("Podzielono całą kwotę.");
  await expect(saveButton(page)).toBeEnabled();

  // Cancelled: nothing saved.
  await editor(page).getByRole("button", { name: "Anuluj", exact: true }).click();
  await expect(editor(page)).toHaveCount(0);
  await expect(field(page, "Stan")).toHaveText("Niesklasyfikowana");
  expect(await storedParts(id)).toEqual([]);
});

test("a split changed back to one part replaces the parts", async ({ page }) => {
  const id = await addTransaction(-10000n);
  await addApprovedParts(id, [
    { category: EXPENSE_CATEGORY, amountMinor: -7000n },
    {
      category: LABELED_CATEGORY,
      amountMinor: -3000n,
      label: "podatek testowy",
      reportingClass: "business_tax",
    },
  ]);
  await signIn(page);
  await page.goto(`/transactions/${id}`);
  await openEditor(page, "Zmień podział");

  // The editor starts at the parts of the split.
  await expect(part(page, 1).getByRole("combobox", { name: "Kategoria" })).toContainText(
    EXPENSE_CATEGORY,
  );
  await expect(amountField(part(page, 1))).toHaveValue("70,00");
  await expect(part(page, 2).getByRole("combobox", { name: "Kategoria" })).toContainText(
    LABELED_CATEGORY,
  );
  await expect(amountField(part(page, 2))).toHaveValue("30,00");
  await expect(labelField(part(page, 2))).toHaveValue("podatek testowy");
  await expect(classField(part(page, 2))).toHaveValue("business_tax");

  await editor(page).getByRole("button", { name: "Usuń część 2", exact: true }).click();
  await expect(part(page, 2)).toHaveCount(0);
  // The last part cannot be removed.
  await expect(
    editor(page).getByRole("button", { name: "Usuń część 1", exact: true }),
  ).toBeDisabled();
  await expect(remaining(page)).toHaveText(`Pozostało do podziału: ${zl("30,00")}`);
  await amountField(part(page, 1)).fill("100,00");
  await saveButton(page).click();

  await expectSaved(page, SAVED_MESSAGE);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  await expect(partCells(page)).toHaveText([
    EXPENSE_CATEGORY,
    zl("-100,00"),
    "—",
    "Zwykła",
    "tak",
  ]);
  // One part again: split anew.
  await expect(partsCard(page).getByRole("button", { name: "Podziel", exact: true })).toBeVisible();

  await openHistoryFromDetails(page, id);
  await expect(historyRows(page)).toHaveCount(1);
  await expect(historyRows(page).first().getByRole("cell").nth(1)).toHaveText(
    "Zapisano podział",
  );
});

test("a split of an expense with a part in a transfer category is refused", async ({ page }) => {
  const id = await addTransaction(-10000n);
  await signIn(page);
  await page.goto(`/transactions/${id}`);
  await openEditor(page, "Podziel");
  await chooseCategory(page, part(page, 1), EXPENSE_CATEGORY);
  await amountField(part(page, 1)).fill("70,00");
  await editor(page).getByRole("button", { name: "Dodaj część", exact: true }).click();
  await chooseCategory(page, part(page, 2), TRANSFER_CATEGORY);
  await saveButton(page).click();

  await expect(editor(page).getByText(KINDS_MIXED_MESSAGE, { exact: true })).toBeVisible();
  await expect(partsCard(page).getByText(SAVED_MESSAGE)).toHaveCount(0);
  // The editor keeps what was typed.
  await expect(amountField(part(page, 1))).toHaveValue("70,00");
  await expect(part(page, 2).getByRole("combobox", { name: "Kategoria" })).toContainText(
    TRANSFER_CATEGORY,
  );
  await expect(field(page, "Stan")).toHaveText("Niesklasyfikowana");
  expect(await storedParts(id)).toEqual([]);
  await expectNoHistory(page, id);
});

test("saving a split without a change saves nothing", async ({ page }) => {
  const id = await addTransaction(-10000n);
  const parts: PartRow[] = [
    { category: EXPENSE_CATEGORY, amountMinor: -7000n },
    { category: LABELED_CATEGORY, amountMinor: -3000n, label: "Podatek testowy" },
  ];
  await addApprovedParts(id, parts);
  const before = await storedParts(id);
  await signIn(page);
  await page.goto(`/transactions/${id}`);
  await openEditor(page, "Zmień podział");
  await expect(saveButton(page)).toBeEnabled();
  await saveButton(page).click();

  await expectSaved(page, UNCHANGED_MESSAGE);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  expect(await storedParts(id)).toEqual(before);
  await expectNoHistory(page, id);
});

test("parts with the same category, label and class change only the layout of the parts", async ({
  page,
}) => {
  const id = await addTransaction(-10000n);
  await addApprovedParts(id, [{ category: EXPENSE_CATEGORY, amountMinor: -10000n }]);
  await signIn(page);
  const details = `/transactions/${id}`;
  await page.goto(details);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");

  await test.step("one part split into two of the same kind", async () => {
    await openEditor(page, "Podziel");
    await expect(part(page, 1).getByRole("combobox", { name: "Kategoria" })).toContainText(
      EXPENSE_CATEGORY,
    );
    await amountField(part(page, 1)).fill("60,00");
    await editor(page).getByRole("button", { name: "Dodaj część", exact: true }).click();
    await expect(amountField(part(page, 2))).toHaveValue("40,00");
    await chooseCategory(page, part(page, 2), EXPENSE_CATEGORY);

    // A warning only: the save stays possible.
    await expect(
      editor(page).getByText(
        "Dwie części mają tę samą kategorię, etykietę i klasę (części 1 i 2) — połącz je.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(saveButton(page)).toBeEnabled();
    await saveButton(page).click();

    await expectSaved(page, REGROUPED_MESSAGE);
    await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
    await expect(partCells(page)).toHaveText([
      EXPENSE_CATEGORY,
      zl("-60,00"),
      "—",
      "Zwykła",
      "tak",
      EXPENSE_CATEGORY,
      zl("-40,00"),
      "—",
      "Zwykła",
      "tak",
    ]);
    await expectNoHistory(page, id);
  });

  await test.step("the two parts merged back into one", async () => {
    await page.goto(details);
    await openEditor(page, "Zmień podział");
    const warning = editor(page).getByText(/— połącz je\.$/);
    await expect(warning).toBeVisible();
    await editor(page).getByRole("button", { name: "Usuń część 2", exact: true }).click();
    await expect(warning).toHaveCount(0);
    await amountField(part(page, 1)).fill("100,00");
    await saveButton(page).click();

    await expectSaved(page, MERGED_MESSAGE);
    await expect(partCells(page)).toHaveText([
      EXPENSE_CATEGORY,
      zl("-100,00"),
      "—",
      "Zwykła",
      "tak",
    ]);
    await expectNoHistory(page, id);
  });
});

test("a split from a tab that shows an older state is refused", async ({ page }) => {
  const id = await addTransaction(-10000n);
  await signIn(page);
  // A second tab of the same browser, signed in with the same session.
  const second = await page.context().newPage();
  const details = `/transactions/${id}`;
  await page.goto(details);
  await second.goto(details);

  // The second tab saves first.
  await openEditor(second, "Podziel");
  await chooseCategory(second, part(second, 1), EXPENSE_CATEGORY);
  await saveButton(second).click();
  await expectSaved(second, SAVED_MESSAGE);
  const saved = await storedParts(id);
  expect(saved).toHaveLength(1);

  // The first tab still shows the transaction without parts.
  await expect(field(page, "Stan")).toHaveText("Niesklasyfikowana");
  await openEditor(page, "Podziel");
  await chooseCategory(page, part(page, 1), EXPENSE_CATEGORY);
  await amountField(part(page, 1)).fill("70,00");
  await editor(page).getByRole("button", { name: "Dodaj część", exact: true }).click();
  await chooseCategory(page, part(page, 2), LABELED_CATEGORY);
  await labelField(part(page, 2)).fill("podatek testowy");
  await saveButton(page).click();
  await expect(editor(page).getByText(STALE_MESSAGE, { exact: true })).toBeVisible();
  await expect(partsCard(page).getByText(SAVED_MESSAGE)).toHaveCount(0);

  // The split of the second tab stands.
  expect(await storedParts(id)).toEqual(saved);
  await page.reload();
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  await expect(partCells(page)).toHaveText([
    EXPENSE_CATEGORY,
    zl("-100,00"),
    "—",
    "Zwykła",
    "tak",
  ]);
  await second.close();
});

test("the reporting class chosen in the quick form changes the month overview", async ({
  page,
}) => {
  const id = await addTransaction(-10000n);
  await signIn(page);
  const details = `/transactions/${id}`;

  await page.goto(details);
  await chooseCategory(page, partsCard(page), EXPENSE_CATEGORY);
  await expect(classField(partsCard(page))).toHaveValue("standard");
  await partsCard(page).getByRole("button", { name: "Zatwierdź kategorię", exact: true }).click();
  await expectSaved(page, APPROVED_MESSAGE);
  await expectOverview(page, {
    Wydatki: zl("100,00"),
    "Podatki firmowe": zl("0,00"),
    "Oszczędności i inwestycje": zl("0,00"),
    "Wydatki bez podatków firmowych": zl("100,00"),
    "Wydatki bez podatków firmowych i oszczędności": zl("100,00"),
  });

  await page.goto(details);
  await partsCard(page).getByRole("button", { name: "Zmień kategorię", exact: true }).click();
  // The form starts at the category and class of the part.
  await expect(partsCard(page).getByRole("combobox", { name: "Kategoria" })).toContainText(
    EXPENSE_CATEGORY,
  );
  await expect(classField(partsCard(page))).toHaveValue("standard");
  await classField(partsCard(page)).selectOption({ label: "Oszczędności i inwestycje" });
  await partsCard(page).getByRole("button", { name: "Zatwierdź kategorię", exact: true }).click();
  await expectSaved(page, APPROVED_MESSAGE);
  await expect(partCells(page)).toHaveText([
    EXPENSE_CATEGORY,
    zl("-100,00"),
    "—",
    "Oszczędności i inwestycje",
    "tak",
  ]);

  await expectOverview(page, {
    Wydatki: zl("100,00"),
    "Podatki firmowe": zl("0,00"),
    "Oszczędności i inwestycje": zl("100,00"),
    "Wydatki bez podatków firmowych": zl("100,00"),
    "Wydatki bez podatków firmowych i oszczędności": zl("0,00"),
  });
});

test("an inflow in an expense category gets the refund warning and is saved", async ({ page }) => {
  const id = await addTransaction(5000n);
  await signIn(page);
  await page.goto(`/transactions/${id}`);

  // In the quick form.
  await expect(partsCard(page).getByText(REFUND_WARNING, { exact: true })).toHaveCount(0);
  await chooseCategory(page, partsCard(page), EXPENSE_CATEGORY);
  await expect(partsCard(page).getByText(REFUND_WARNING, { exact: true })).toBeVisible();

  // In the split editor, at the part.
  await openEditor(page, "Podziel");
  await expect(part(page, 1).getByText(REFUND_WARNING, { exact: true })).toHaveCount(0);
  await chooseCategory(page, part(page, 1), EXPENSE_CATEGORY);
  await expect(part(page, 1).getByText(REFUND_WARNING, { exact: true })).toBeVisible();
  await amountField(part(page, 1)).fill("20,00");
  await editor(page).getByRole("button", { name: "Dodaj część", exact: true }).click();
  await chooseCategory(page, part(page, 2), LABELED_CATEGORY);
  await expect(part(page, 2).getByText(REFUND_WARNING, { exact: true })).toBeVisible();
  await labelField(part(page, 2)).fill("zwrot testowy");
  await expect(saveButton(page)).toBeEnabled();
  await saveButton(page).click();

  await expectSaved(page, SAVED_MESSAGE);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  // The parts take the sign of the inflow.
  await expect(partCells(page)).toHaveText([
    EXPENSE_CATEGORY,
    zl("20,00"),
    "—",
    "Zwykła",
    "tak",
    LABELED_CATEGORY,
    zl("30,00"),
    "Zwrot testowy",
    "Zwykła",
    "tak",
  ]);
});

test("the tax class suggestion never changes the class of an approved part", async ({ page }) => {
  // "VAT" has the business tax class in the labeled category on one
  // transaction, and was approved with the standard class on another.
  const taxed = await addTransaction(-5000n);
  await addApprovedParts(taxed, [
    {
      category: LABELED_CATEGORY,
      amountMinor: -5000n,
      label: "VAT",
      reportingClass: "business_tax",
    },
  ]);
  const id = await addTransaction(-8000n);
  await addApprovedParts(id, [{ category: LABELED_CATEGORY, amountMinor: -8000n, label: "VAT" }]);
  await signIn(page);
  await page.goto(`/transactions/${id}`);

  // In the quick form: the label typed again and the category chosen again.
  await partsCard(page).getByRole("button", { name: "Zmień kategorię", exact: true }).click();
  await expect(classField(partsCard(page))).toHaveValue("standard");
  await labelField(partsCard(page)).fill("VA");
  await labelField(partsCard(page)).fill("VAT");
  await chooseCategory(page, partsCard(page), LABELED_CATEGORY);
  await expect(classField(partsCard(page))).toHaveValue("standard");

  // In the split editor, the same for the approved part.
  await openEditor(page, "Podziel");
  await expect(labelField(part(page, 1))).toHaveValue("VAT");
  await expect(classField(part(page, 1))).toHaveValue("standard");
  await labelField(part(page, 1)).fill("VA");
  await labelField(part(page, 1)).fill("VAT");
  await chooseCategory(page, part(page, 1), LABELED_CATEGORY);
  await expect(classField(part(page, 1))).toHaveValue("standard");

  // A new part still takes the suggestion, and gives it back with the label.
  await editor(page).getByRole("button", { name: "Dodaj część", exact: true }).click();
  await chooseCategory(page, part(page, 2), LABELED_CATEGORY);
  await expect(classField(part(page, 2))).toHaveValue("standard");
  await labelField(part(page, 2)).fill("vat");
  await expect(classField(part(page, 2))).toHaveValue("business_tax");
  await labelField(part(page, 2)).fill("vat 2");
  await expect(classField(part(page, 2))).toHaveValue("standard");
});
