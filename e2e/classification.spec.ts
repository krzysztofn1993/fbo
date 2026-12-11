import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { accounts, categories, transactionParts, transactions } from "../src/lib/db/schema.ts";
import type { TransactionId } from "../src/lib/ids.ts";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";

// The approval of a classification and its withdrawal, from the month overview
// to the details and back. Each test writes its own made-up transaction into a
// month no other spec opens (the fixtures are booked in 2026-01…2026-04) and
// removes it afterwards, so it does not depend on the order of the spec files,
// and the counts of the other specs never see it: Playwright runs one test at a
// time. Its history entries stay, as they do for any deleted transaction, so
// the history is read only with the filter of the test's own transaction.
// Only correct sign-ins here: the sign-in throttle is shared by the server.

const MONTH = "2025-11";
const MONTH_CAPTION = "listopad 2025, PLN, Łącznie";
const OVERVIEW_URL = `/?month=${MONTH}&currency=PLN&scope=all`;
const REVIEW_LIST_URL = `/transactions?from=${MONTH}-01&to=${MONTH}-30&currency=PLN&scope=all&state=needs_review`;

/** Unique among the fixtures and the other specs. */
const DESCRIPTION = "Próba zatwierdzenia klasyfikacji";
const AMOUNT_MINOR = -24680n;

// Polish amounts group digits and separate the currency with a no-break space.
const NBSP = " ";
const EXPENSE = `246,80${NBSP}zł`;
const AMOUNT = `-${EXPENSE}`;
const ZERO = `0,00${NBSP}zł`;

const SAVED_MESSAGE = "Klasyfikacja została zatwierdzona.";
const WITHDRAWN_MESSAGE = "Zatwierdzenie zostało cofnięte.";
const STALE_MESSAGE = "Transakcja zmieniła się w międzyczasie. Odśwież stronę.";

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

test.beforeEach(async () => {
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
      amountMinor: AMOUNT_MINOR,
      description: DESCRIPTION,
      origin: "legacy_migration",
    })
    .returning({ id: transactions.id });
  transactionId = row.id;
});

// Runs after a failed test too; the parts go with the transaction.
test.afterEach(async () => {
  if (transactionId !== undefined) {
    await database().delete(transactions).where(eq(transactions.id, transactionId));
    transactionId = undefined;
  }
});

function insertedId(): TransactionId {
  if (transactionId === undefined) {
    throw new Error("The transaction of the test was not written");
  }
  return transactionId;
}

/** One part, on the whole amount unless given, written without a history entry. */
async function addPart(
  subcategory: string,
  approved: boolean,
  label: string | null,
  amountMinor: bigint = AMOUNT_MINOR,
): Promise<void> {
  const db = database();
  const [category] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.name, subcategory));
  await db.insert(transactionParts).values({
    transactionId: insertedId(),
    categoryId: category.id,
    amountMinor,
    label,
    approved,
  });
}

/** One part on the whole amount, not approved: a transaction to review. */
async function addPartToReview(subcategory: string, label: string | null = null): Promise<void> {
  await addPart(subcategory, false, label);
}

/** One approved part on the whole amount: an approved transaction. */
async function addApprovedPart(subcategory: string): Promise<void> {
  await addPart(subcategory, true, null);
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

function overviewText(page: Page, value: string): Locator {
  return overview(page).getByText(value, { exact: true });
}

function metric(page: Page, name: "Wydatki" | "Wynik"): Locator {
  return overview(page)
    .locator("dl > div")
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
    .locator("dd");
}

async function expectOverview(
  page: Page,
  expected: {
    expenses: string;
    result: string;
    approved: string;
    percent: string;
    needsReview: number;
    unclassified: number;
  },
): Promise<void> {
  await expect(overviewText(page, MONTH_CAPTION)).toBeVisible();
  await expect(metric(page, "Wydatki")).toHaveText(expected.expenses);
  await expect(metric(page, "Wynik")).toHaveText(expected.result);
  await expect(overviewText(page, `Zatwierdzone: ${expected.approved}`)).toBeVisible();
  await expect(overviewText(page, expected.percent)).toBeVisible();
  await expect(overviewText(page, `Do przeglądu: ${expected.needsReview}`)).toBeVisible();
  await expect(overviewText(page, `Niesklasyfikowane: ${expected.unclassified}`)).toBeVisible();
  const items = [
    ["Transakcje do przeglądu", expected.needsReview],
    ["Transakcje niesklasyfikowane", expected.unclassified],
  ] as const;
  for (const [item, count] of items) {
    if (count > 0) {
      await expect(overviewText(page, `${item}: ${count}`)).toBeVisible();
    } else {
      await expect(overview(page).getByText(`${item}:`)).toHaveCount(0);
    }
  }
  // The month has no budget, so "Wymaga uwagi" always says so, as it counts
  // the rule to fix of the fixtures (`e2e/fixtures/rules.ts`) in every month;
  // once the transactions are decided, that is all it says.
  const attentionItems = overview(page)
    .locator('[data-slot="card"]')
    .filter({ has: page.getByRole("heading", { name: "Wymaga uwagi" }) })
    .getByRole("listitem");
  if (expected.needsReview === 0 && expected.unclassified === 0) {
    await expect(attentionItems).toHaveCount(2);
    await expect(attentionItems.filter({ hasText: "Brak budżetu na ten miesiąc" })).toHaveCount(1);
    await expect(attentionItems.filter({ hasText: "Reguły do poprawy: 1" })).toHaveCount(1);
  } else {
    await expect(overviewText(page, "Brak budżetu na ten miesiąc")).toBeVisible();
  }
  await expect(overviewText(page, "Nic nie wymaga uwagi.")).toHaveCount(0);
}

const BEFORE_APPROVAL_UNCLASSIFIED = {
  expenses: ZERO,
  result: ZERO,
  approved: "0 z 1",
  percent: "0,00%",
  needsReview: 0,
  unclassified: 1,
};

const AFTER_APPROVAL = {
  expenses: EXPENSE,
  result: AMOUNT,
  approved: "1 z 1",
  percent: "100,00%",
  needsReview: 0,
  unclassified: 0,
};

const TO_REVIEW = {
  expenses: ZERO,
  result: ZERO,
  approved: "0 z 1",
  percent: "0,00%",
  needsReview: 1,
  unclassified: 0,
};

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

function partRows(page: Page): Locator {
  return partsCard(page).getByRole("table").locator("tbody tr");
}

/** Chooses a category in the approval form by typing a fragment of its name. */
async function chooseCategory(page: Page, fragment: string, option: string): Promise<void> {
  await partsCard(page).getByRole("combobox", { name: "Kategoria" }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill(fragment);
  await page
    .getByRole("listbox", { name: "Kategorie" })
    .getByRole("option", { name: option, exact: true })
    .click();
  await expect(partsCard(page).getByRole("combobox", { name: "Kategoria" })).toContainText(option);
}

function approveCategoryButton(page: Page): Locator {
  return partsCard(page).getByRole("button", { name: "Zatwierdź kategorię", exact: true });
}

function approveButton(page: Page): Locator {
  return partsCard(page).getByRole("button", { name: "Zatwierdź", exact: true });
}

function withdrawButton(page: Page): Locator {
  return partsCard(page).getByRole("button", { name: "Cofnij zatwierdzenie", exact: true });
}

/** The category whose approval "Zatwierdź" offers for a single part to review. */
function suggestedCategory(page: Page): Locator {
  return partsCard(page)
    .locator("p")
    .filter({ has: page.getByText("Podpowiedziana kategoria", { exact: true }) })
    .locator("span")
    .nth(1);
}

// The history of the transaction, from the link of its parts card. At the
// desktop width of the project the entries are a table; the cards of a phone
// are hidden, so role queries do not see them.

async function openHistoryFromDetails(page: Page): Promise<void> {
  await partsCard(page).getByRole("link", { name: "Historia tej transakcji", exact: true }).click();
  await expect(page).toHaveURL(`/history?transaction=${insertedId()}`);
  await expect(page.getByRole("heading", { level: 1, name: "Historia zmian" })).toBeVisible();
}

function historyRows(page: Page): Locator {
  return page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
    .locator("tbody tr");
}

/** The kind and the change of an entry, newest first. */
async function expectEntries(
  page: Page,
  entries: readonly (readonly [string, string])[],
): Promise<void> {
  await expect(page.getByText(`Liczba wpisów: ${entries.length}`, { exact: true })).toBeVisible();
  await expect(historyRows(page)).toHaveCount(entries.length);
  for (const [index, [kind, change]] of entries.entries()) {
    const cells = historyRows(page).nth(index).getByRole("cell");
    await expect(cells.nth(1)).toHaveText(kind);
    await expect(cells.nth(3)).toHaveText(change);
  }
}

test("a transaction without parts approved in a category counts in the month overview", async ({
  page,
}) => {
  await signIn(page);
  await page.goto(OVERVIEW_URL);
  await expectOverview(page, BEFORE_APPROVAL_UNCLASSIFIED);

  // Opened directly, the details lead back to the whole list.
  await page.goto(`/transactions/${insertedId()}`);
  await expect(page.getByRole("link", { name: "← Transakcje" })).toHaveAttribute(
    "href",
    "/transactions",
  );
  await expect(field(page, "Stan")).toHaveText("Niesklasyfikowana");
  await expect(partsCard(page).getByText("Transakcja nie ma części.")).toBeVisible();
  await expect(approveButton(page)).toHaveCount(0);

  await chooseCategory(page, "podkategoria 1", "Kategoria B / Podkategoria 1");
  await approveCategoryButton(page).click();

  // The message outlasts the card turning from its empty state into the table.
  await expect(partsCard(page).getByRole("status")).toHaveText(SAVED_MESSAGE);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  await expect(partsCard(page).getByText("Transakcja nie ma części.")).toHaveCount(0);
  await expect(partRows(page).getByRole("cell")).toHaveText([
    "Kategoria B / Podkategoria 1",
    AMOUNT,
    "—",
    "Zwykła",
    "tak",
  ]);
  await expect(
    partsCard(page).getByRole("button", { name: "Zmień kategorię", exact: true }),
  ).toBeVisible();

  await page.goto(OVERVIEW_URL);
  await expectOverview(page, AFTER_APPROVAL);
});

test("a transaction to review approved from the review queue leaves the queue and counts", async ({
  page,
}) => {
  await addPartToReview("Podkategoria 2");
  await signIn(page);
  await page.goto(OVERVIEW_URL);
  await expectOverview(page, TO_REVIEW);

  await overview(page).getByRole("link", { name: "Pokaż do przeglądu", exact: true }).click();
  await expect(page).toHaveURL(REVIEW_LIST_URL);
  await expect(page.getByText("Liczba transakcji: 1")).toBeVisible();
  await page
    .getByRole("table")
    .locator("tbody tr")
    .getByRole("link", { name: DESCRIPTION, exact: true })
    .click();

  // The address of the details carries the filters of the queue.
  const query = REVIEW_LIST_URL.slice(REVIEW_LIST_URL.indexOf("?"));
  await expect(page).toHaveURL(`/transactions/${insertedId()}${query}`);
  await expect(field(page, "Stan")).toHaveText("Do przeglądu");
  await expect(partsCard(page).getByText("Kategoria B / Podkategoria 2").first()).toBeVisible();
  await expect(
    partsCard(page).getByRole("heading", { name: "Zmień kategorię", exact: true }),
  ).toBeVisible();

  await approveButton(page).click();

  await expect(partsCard(page).getByRole("status")).toHaveText(SAVED_MESSAGE);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  await expect(approveButton(page)).toHaveCount(0);
  await expect(partRows(page).getByRole("cell")).toHaveText([
    "Kategoria B / Podkategoria 2",
    AMOUNT,
    "—",
    "Zwykła",
    "tak",
  ]);
  // An approval does not navigate: the address keeps the filters.
  await expect(page).toHaveURL(`/transactions/${insertedId()}${query}`);

  // Back to the queue, now without the approved transaction. A filtered list
  // with no results shows no count.
  await page.getByRole("link", { name: "← Transakcje" }).click();
  await expect(page).toHaveURL(REVIEW_LIST_URL);
  await expect(page.getByText("Brak transakcji dla tych filtrów")).toBeVisible();
  await expect(page.getByRole("link", { name: DESCRIPTION, exact: true })).toHaveCount(0);

  await page.goto(OVERVIEW_URL);
  await expectOverview(page, AFTER_APPROVAL);
});

test("a labeled category needs a label before it is approved", async ({ page }) => {
  await signIn(page);
  await page.goto(`/transactions/${insertedId()}`);

  await chooseCategory(page, "kategoria a", "Kategoria A");
  const label = partsCard(page).getByLabel("Etykieta", { exact: true });
  await expect(label).toHaveValue("");
  await approveCategoryButton(page).click();

  await expect(partsCard(page).getByText("Podaj etykietę.", { exact: true })).toBeVisible();
  await expect(label).toHaveAttribute("aria-invalid", "true");
  await expect(partsCard(page).getByText(SAVED_MESSAGE)).toHaveCount(0);
  await expect(field(page, "Stan")).toHaveText("Niesklasyfikowana");
  await expect(partsCard(page).getByText("Transakcja nie ma części.")).toBeVisible();

  // A refused label stays in the field, though React resets the form after
  // its action.
  await label.fill("   ");
  await approveCategoryButton(page).click();
  await expect(partsCard(page).getByText("Podaj etykietę.", { exact: true })).toBeVisible();
  await expect(label).toHaveValue("   ");
  await expect(field(page, "Stan")).toHaveText("Niesklasyfikowana");

  await label.fill("etykieta testowa");
  await approveCategoryButton(page).click();

  await expect(partsCard(page).getByRole("status")).toHaveText(SAVED_MESSAGE);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  // A label new to the category, with a capital first letter.
  await expect(partRows(page).getByRole("cell")).toHaveText([
    "Kategoria A",
    AMOUNT,
    "Etykieta testowa",
    "Zwykła",
    "tak",
  ]);
});

test("a label of the old version that is too long is shortened before the approval", async ({
  page,
}) => {
  // Longer than the 200 characters a label may have now.
  const tooLong = "bardzo długa etykieta ze starej wersji ".repeat(6).trim();
  await addPartToReview("Kategoria A", tooLong);
  await signIn(page);
  await page.goto(`/transactions/${insertedId()}`);

  await expect(field(page, "Stan")).toHaveText("Do przeglądu");
  await expect(
    partsCard(page).getByText(
      "Etykieta jest dłuższa niż 200 znaków. Skróć ją w polu „Etykieta” i zatwierdź kategorię.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(approveButton(page)).toHaveCount(0);
  const label = partsCard(page).getByLabel("Etykieta", { exact: true });
  await expect(label).toHaveValue(tooLong);

  await label.fill("etykieta skrócona");
  await approveCategoryButton(page).click();

  await expect(partsCard(page).getByRole("status")).toHaveText(SAVED_MESSAGE);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  await expect(partRows(page).getByRole("cell")).toHaveText([
    "Kategoria A",
    AMOUNT,
    "Etykieta skrócona",
    "Zwykła",
    "tak",
  ]);
});

test("an approval from a tab that shows an older state is refused", async ({ page }) => {
  await signIn(page);
  // A second tab of the same browser, signed in with the same session.
  const second = await page.context().newPage();
  const details = `/transactions/${insertedId()}`;
  await page.goto(details);
  await second.goto(details);
  await expect(approveCategoryButton(second)).toBeVisible();

  await chooseCategory(page, "podkategoria 1", "Kategoria B / Podkategoria 1");
  await approveCategoryButton(page).click();
  await expect(partsCard(page).getByRole("status")).toHaveText(SAVED_MESSAGE);

  // The second tab still shows the transaction without parts.
  await expect(field(second, "Stan")).toHaveText("Niesklasyfikowana");
  await chooseCategory(second, "podkategoria 3", "Kategoria C / Podkategoria 3");
  await approveCategoryButton(second).click();
  await expect(partsCard(second).getByText(STALE_MESSAGE, { exact: true })).toBeVisible();
  await expect(partsCard(second).getByText(SAVED_MESSAGE)).toHaveCount(0);

  // The category of the first tab stays.
  await second.reload();
  await expect(field(second, "Stan")).toHaveText("Zatwierdzona");
  await expect(partRows(second).getByRole("cell").first()).toHaveText(
    "Kategoria B / Podkategoria 1",
  );
  await second.close();
});

test("an approval sent after signing out leads to the sign-in page and changes nothing", async ({
  page,
}) => {
  await addPartToReview("Podkategoria 1");
  await signIn(page);
  // A second tab of the same browser shows the transaction to review.
  const second = await page.context().newPage();
  await second.goto(`/transactions/${insertedId()}`);
  await expect(approveButton(second)).toBeVisible();

  // The first tab signs out, which ends the session of the whole browser.
  await page.getByRole("button", { name: "Wyloguj" }).click();
  await expect(page).toHaveURL("/login");

  // The second tab still shows the form and sends it without a session.
  await approveButton(second).click();
  await expect(second).toHaveURL("/login");
  await expect(second.getByRole("heading", { level: 1, name: "Logowanie" })).toBeVisible();
  await expect(second.getByText("Coś poszło nie tak")).toHaveCount(0);

  // The part is still waiting for review.
  const parts = await database()
    .select({ approved: transactionParts.approved })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, insertedId()));
  expect(parts).toEqual([{ approved: false }]);
  await second.close();
});

test("a withdrawn approval sends the transaction back to review until it is approved again", async ({
  page,
}) => {
  const category = "Kategoria B / Podkategoria 1";
  const withdrawn = ["Cofnięto zatwierdzenie", `${category} ${AMOUNT}`] as const;
  await addApprovedPart("Podkategoria 1");
  await signIn(page);
  await page.goto(OVERVIEW_URL);
  await expectOverview(page, AFTER_APPROVAL);

  const details = `/transactions/${insertedId()}`;
  await page.goto(details);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  await withdrawButton(page).click();

  // The message outlasts the card turning from the approved parts into the
  // form that approves them again.
  await expect(partsCard(page).getByRole("status")).toHaveText(WITHDRAWN_MESSAGE);
  await expect(field(page, "Stan")).toHaveText("Do przeglądu");
  await expect(withdrawButton(page)).toHaveCount(0);
  await expect(suggestedCategory(page)).toHaveText(category);
  await expect(approveButton(page)).toBeVisible();
  // The part stays, only its approval goes.
  await expect(partRows(page).getByRole("cell")).toHaveText([
    category,
    AMOUNT,
    "—",
    "Zwykła",
    "nie",
  ]);

  await page.goto(OVERVIEW_URL);
  await expectOverview(page, TO_REVIEW);

  await page.goto(details);
  await openHistoryFromDetails(page);
  await expectEntries(page, [withdrawn]);

  await page.goto(details);
  await expect(field(page, "Stan")).toHaveText("Do przeglądu");
  await approveButton(page).click();
  await expect(partsCard(page).getByRole("status")).toHaveText(SAVED_MESSAGE);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  await expect(withdrawButton(page)).toBeVisible();

  await page.goto(OVERVIEW_URL);
  await expectOverview(page, AFTER_APPROVAL);

  await page.goto(details);
  await openHistoryFromDetails(page);
  await expectEntries(page, [
    ["Zatwierdzono podpowiedź", `${category} (podpowiedź) → ${category}`],
    withdrawn,
  ]);
});

test("a withdrawal from a tab that shows an older state is refused", async ({ page }) => {
  const category = "Kategoria B / Podkategoria 1";
  await addApprovedPart("Podkategoria 1");
  await signIn(page);
  // A second tab of the same browser, signed in with the same session.
  const second = await page.context().newPage();
  const details = `/transactions/${insertedId()}`;
  await page.goto(details);
  await second.goto(details);
  await expect(withdrawButton(second)).toBeVisible();

  await withdrawButton(page).click();
  await expect(partsCard(page).getByRole("status")).toHaveText(WITHDRAWN_MESSAGE);

  // The second tab still shows the approved transaction.
  await expect(field(second, "Stan")).toHaveText("Zatwierdzona");
  await withdrawButton(second).click();
  await expect(partsCard(second).getByText(STALE_MESSAGE, { exact: true })).toBeVisible();
  await expect(partsCard(second).getByText(WITHDRAWN_MESSAGE)).toHaveCount(0);

  // The one withdrawal of the first tab stands.
  await second.reload();
  await expect(field(second, "Stan")).toHaveText("Do przeglądu");
  await expect(suggestedCategory(second)).toHaveText(category);
  await openHistoryFromDetails(second);
  await expectEntries(second, [["Cofnięto zatwierdzenie", `${category} ${AMOUNT}`]]);
  await second.close();
});

test("a withdrawal sent after signing out leads to the sign-in page and changes nothing", async ({
  page,
}) => {
  await addApprovedPart("Podkategoria 1");
  await signIn(page);
  // A second tab of the same browser shows the approved transaction.
  const second = await page.context().newPage();
  await second.goto(`/transactions/${insertedId()}`);
  await expect(withdrawButton(second)).toBeVisible();

  // The first tab signs out, which ends the session of the whole browser.
  await page.getByRole("button", { name: "Wyloguj" }).click();
  await expect(page).toHaveURL("/login");

  // The second tab still shows the button and sends it without a session.
  await withdrawButton(second).click();
  await expect(second).toHaveURL("/login");
  await expect(second.getByRole("heading", { level: 1, name: "Logowanie" })).toBeVisible();
  await expect(second.getByText("Coś poszło nie tak")).toHaveCount(0);

  // The part is still approved.
  const parts = await database()
    .select({ approved: transactionParts.approved })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, insertedId()));
  expect(parts).toEqual([{ approved: true }]);
  await second.close();
});

test("a withdrawn approval of a split keeps its parts and one approval brings it back", async ({
  page,
}) => {
  const first = "Kategoria B / Podkategoria 1";
  const second = "Kategoria B / Podkategoria 2";
  const firstAmount = `-200,00${NBSP}zł`;
  const secondAmount = `-46,80${NBSP}zł`;
  await addPart("Podkategoria 1", true, null, -20000n);
  await addPart("Podkategoria 2", true, null, AMOUNT_MINOR + 20000n);
  await signIn(page);
  await page.goto(OVERVIEW_URL);
  await expectOverview(page, AFTER_APPROVAL);

  const details = `/transactions/${insertedId()}`;
  await page.goto(details);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  await expect(partsCard(page).getByRole("button", { name: "Zmień podział" })).toBeVisible();
  await withdrawButton(page).click();

  await expect(partsCard(page).getByRole("status")).toHaveText(WITHDRAWN_MESSAGE);
  await expect(field(page, "Stan")).toHaveText("Do przeglądu");
  await expect(withdrawButton(page)).toHaveCount(0);
  // Both parts stay, in their order, only their approval goes.
  await expect(partRows(page)).toHaveCount(2);
  await expect(partRows(page).nth(0).getByRole("cell")).toHaveText([
    first,
    firstAmount,
    "—",
    "Zwykła",
    "nie",
  ]);
  await expect(partRows(page).nth(1).getByRole("cell")).toHaveText([
    second,
    secondAmount,
    "—",
    "Zwykła",
    "nie",
  ]);
  await expect(approveButton(page)).toBeVisible();
  await expect(partsCard(page).getByRole("button", { name: "Zmień podział" })).toBeVisible();

  await page.goto(OVERVIEW_URL);
  await expectOverview(page, TO_REVIEW);

  await page.goto(details);
  await openHistoryFromDetails(page);
  await expect(page.getByText("Liczba wpisów: 1", { exact: true })).toBeVisible();
  const withdrawn = historyRows(page).first().getByRole("cell");
  await expect(withdrawn.nth(1)).toHaveText("Cofnięto zatwierdzenie");
  await expect(withdrawn.nth(3).getByRole("listitem")).toHaveText([
    `${first} ${firstAmount}`,
    `${second} ${secondAmount}`,
  ]);

  await page.goto(details);
  await approveButton(page).click();
  await expect(partsCard(page).getByRole("status")).toHaveText(SAVED_MESSAGE);
  await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
  await expect(partRows(page)).toHaveCount(2);
  await expect(withdrawButton(page)).toBeVisible();

  await page.goto(OVERVIEW_URL);
  await expectOverview(page, AFTER_APPROVAL);
});
