import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { rejectProposal } from "../src/lib/chat/proposal-write.ts";
import {
  accounts,
  categories,
  chatProposalItems,
  chatProposals,
  transactionParts,
  transactions,
} from "../src/lib/db/schema.ts";
import type { TransactionId } from "../src/lib/ids.ts";
import { FAKE_ANSWERS } from "./fake-model-server";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { expectRedirectToast, expectToast } from "./toast";

// The proposals of the chat, from the question to the decision, against the
// fake model of `e2e/fake-model-server.ts`: asked to "zaproponuj" a category
// (its ID in the question) for the transactions whose description starts
// with the quoted text, it stores a proposal with a class per transaction
// ("firma" in the description gives the business expense class). Each test
// writes its own made-up transactions into a month no other spec opens (the
// fixtures are booked in 2026, the other specs write into 2025 and open
// 2024-02, 2024-06, 2024-07 and 2024-12), finishes every proposal it makes,
// by applying, rejecting or superseding it (and rejects one left pending by a
// failure), and deletes its transactions afterwards, so no open proposal is
// left for the screenshots of `visual.spec.ts`. Their history entries stay,
// as for any deleted transaction, and are read only through the filter of
// the test's own batch or transaction. Only correct sign-ins here: the
// sign-in throttle is shared by the server.

const MONTH = "2024-09";
const MONTH_CAPTION = "wrzesień 2024, PLN, Łącznie";
const OVERVIEW_URL = `/?month=${MONTH}&currency=PLN&scope=all`;
/** The standard subcategory every proposal of this spec proposes. */
const CATEGORY = "Podkategoria 2";
const CATEGORY_PATH = "Kategoria B / Podkategoria 2";
/** The subcategory a transaction is approved in by hand. */
const OTHER_CATEGORY = "Podkategoria 1";

// Polish amounts group digits and separate the currency with a no-break space.
const NBSP = " ";
const zloty = (text: string) => `${text}${NBSP}zł`;

let pool: pg.Pool;
let created: TransactionId[] = [];

function database() {
  return drizzle({ client: pool });
}

test.beforeAll(() => {
  pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
});

test.afterAll(async () => {
  await pool.end();
});

// Runs after a failed test too: a proposal still pending is rejected, so the
// menu counts none, then the transactions go, with their parts and items.
test.afterEach(async () => {
  if (created.length === 0) {
    return;
  }
  const db = database();
  const pending = await db
    .selectDistinct({ id: chatProposals.id })
    .from(chatProposals)
    .innerJoin(chatProposalItems, eq(chatProposalItems.proposalId, chatProposals.id))
    .where(
      and(eq(chatProposals.status, "pending"), inArray(chatProposalItems.transactionId, created)),
    );
  for (const { id } of pending) {
    await rejectProposal(db, id);
  }
  await db.delete(transactions).where(inArray(transactions.id, created));
  created = [];
});

async function categoryId(name: string) {
  const [category] = await database()
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.name, name), isNotNull(categories.parentId)));
  return category.id;
}

/**
 * Writes a made-up expense of "bank 1" on `day` of the month of this spec,
 * approved in `approvedIn` when given, else without parts.
 */
async function insertTransaction(
  description: string,
  amountMinor: bigint,
  day: number,
  approvedIn?: string,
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
      bookingDate: `${MONTH}-${String(day).padStart(2, "0")}`,
      amountMinor,
      description,
      origin: "legacy_migration",
    })
    .returning({ id: transactions.id });
  created.push(row.id);
  if (approvedIn !== undefined) {
    await db.insert(transactionParts).values({
      transactionId: row.id,
      categoryId: await categoryId(approvedIn),
      amountMinor,
      approved: true,
    });
  }
  return row.id;
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/**
 * Asks the chat for a proposal of `CATEGORY` for the transactions starting
 * with `prefix`, and opens the proposal from the card under the answer, once
 * the page has refreshed its menu with the new open proposal (checked in the
 * sidebar of a wide screen). Gives the card, as it was shown, before the page
 * is left.
 */
async function askForProposal(
  page: Page,
  prefix: string,
  card: (card: Locator) => Promise<void> = async () => {},
): Promise<void> {
  const id = await categoryId(CATEGORY);
  const question = `Zaproponuj kategorię ${id} dla transakcji „${prefix}”`;
  await page.goto("/chat");
  await expect(page.getByRole("heading", { level: 1, name: "Czat" })).toBeVisible();
  await page.getByLabel("Pytanie", { exact: true }).fill(question);
  await page.getByLabel("Pytanie", { exact: true }).press("Enter");
  const answer = page.getByRole("listitem").filter({ hasText: question });
  await expect(answer.getByText(FAKE_ANSWERS.proposal, { exact: true })).toBeVisible();
  const proposal = answer.getByRole("region", { name: "Propozycja zapisana" });
  await expect(proposal).toContainText(CATEGORY_PATH);
  await card(proposal);
  if ((page.viewportSize()?.width ?? 0) >= 768) {
    await expect(proposalsMenuLink(page)).toHaveAccessibleName(/otwarte: [1-9]\d*$/);
  }
  await proposal.getByRole("link", { name: "Zobacz i zatwierdź" }).click();
  await expect(page).toHaveURL(/\/proposals\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Propozycja" })).toBeVisible();
}

function summary(page: Page): Locator {
  return page.getByRole("region", { name: "Podsumowanie propozycji" });
}

function decision(page: Page): Locator {
  return page.getByRole("region", { name: "Decyzja" });
}

/** The transactions of the proposal; at the desktop width of the project they are a table. */
function itemRows(page: Page): Locator {
  return page
    .getByRole("region", { name: "Transakcje propozycji" })
    .getByRole("table")
    .locator("tbody tr");
}

/** The section "Propozycje" of the menu, named with the number of open proposals. */
function proposalsMenuLink(page: Page): Locator {
  return page
    .getByRole("navigation", { name: "Sekcje" })
    .getByRole("link", { name: /^Propozycje/ });
}

function overviewExpenses(page: Page): Locator {
  return page
    .getByRole("region", { name: "Przegląd miesiąca" })
    .locator("dl > div")
    .filter({ has: page.locator("dt").getByText("Wydatki", { exact: true }) })
    .locator("dd");
}

async function expectOverviewExpenses(page: Page, expenses: string): Promise<void> {
  await page.goto(OVERVIEW_URL);
  await expect(
    page.getByRole("region", { name: "Przegląd miesiąca" }).getByText(MONTH_CAPTION, { exact: true }),
  ).toBeVisible();
  await expect(overviewExpenses(page)).toHaveText(expenses);
}

function partsCard(page: Page): Locator {
  return page.getByRole("region", { name: "Części" });
}

test("an approved proposal classifies every transaction with its class, as the overview, the history and the details show", async ({
  page,
}) => {
  const shop = await insertTransaction("Propozycja zatwierdzenia sklep", -1000n, 10);
  const firm = await insertTransaction("Propozycja zatwierdzenia firma", -2000n, 12);

  await signIn(page);
  await expectOverviewExpenses(page, zloty("0,00"));
  await expect(proposalsMenuLink(page)).toHaveAccessibleName("Propozycje");

  await askForProposal(page, "Propozycja zatwierdzenia", async (card) => {
    await expect(card).toContainText("2 transakcje");
  });
  const proposalUrl = page.url();
  await expect(summary(page)).toContainText("Czeka");
  await expect(itemRows(page)).toHaveCount(2);
  await expect(itemRows(page).filter({ hasText: "firma" })).toContainText("Koszt firmowy");
  await expect(itemRows(page).filter({ hasText: "sklep" })).toContainText("Zwykła");
  // The menu counts the open proposal, and the list shows it.
  await expect(proposalsMenuLink(page)).toHaveAccessibleName(/otwarte: 1$/);
  await page.goto("/proposals");
  const listed = page.getByRole("table").locator("tbody tr");
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText(CATEGORY_PATH);
  await expect(listed).toContainText("2 transakcje");
  await expect(listed).toContainText("Czeka");
  await listed.getByRole("link", { name: CATEGORY_PATH }).click();
  await expect(page).toHaveURL(proposalUrl);

  await test.step("Zatwierdź writes both transactions", async () => {
    await decision(page).getByRole("button", { name: "Zatwierdź", exact: true }).click();
    await expect(summary(page)).toContainText("Zatwierdzona");
    // The card left with the answer, which its toast still says.
    await expectToast(page, "Propozycja została zatwierdzona.", { type: "success" });
    await expect(decision(page)).toHaveCount(0);
    await expect(proposalsMenuLink(page)).toHaveAccessibleName("Propozycje");
    await expectOverviewExpenses(page, zloty("30,00"));
  });

  await test.step("the history with the source Czat lists one entry per transaction in one batch", async () => {
    await page.goto(proposalUrl);
    await page.getByRole("link", { name: "Zobacz wpisy w historii zmian" }).click();
    await expect(page).toHaveURL(/\/history\?batch=[0-9a-f-]{36}$/);
    await page.getByLabel("Źródło").selectOption({ label: "Czat" });
    await page.getByRole("button", { name: "Pokaż" }).click();
    await expect(page).toHaveURL(/source=chat/);
    await expect(page).toHaveURL(/batch=[0-9a-f-]{36}/);
    await expect(page.getByText("Liczba wpisów: 2", { exact: true })).toBeVisible();
  });

  await test.step("the details mark the approval from the chat and lead back to the proposal", async () => {
    await page.goto(`/transactions/${firm}`);
    await expect(partsCard(page).getByRole("table")).toContainText("Koszt firmowy");
    await page.goto(`/transactions/${shop}`);
    await expect(partsCard(page).getByRole("table")).toContainText(CATEGORY_PATH);
    await expect(partsCard(page).getByRole("table")).toContainText("Zwykła");
    await expect(partsCard(page).getByText("Zatwierdzono z propozycji czatu")).toBeVisible();
    await partsCard(page).getByRole("link", { name: "Zobacz propozycję" }).click();
    await expect(page).toHaveURL(proposalUrl);
  });
});

test("a rejected proposal leaves its transactions as they were", async ({ page }) => {
  const id = await insertTransaction("Propozycja odrzucenia sklep", -1250n, 14);

  await signIn(page);
  await askForProposal(page, "Propozycja odrzucenia");
  const proposalUrl = page.url();
  await decision(page).getByRole("button", { name: "Odrzuć", exact: true }).click();
  await expect(summary(page)).toContainText("Odrzucona");
  await expectToast(page, "Propozycja została odrzucona.", { type: "success" });
  await expect(decision(page)).toHaveCount(0);

  await page.goto(`/transactions/${id}`);
  await expect(partsCard(page).getByText("Transakcja nie ma części.")).toBeVisible();
  await expect(partsCard(page).getByText("Zatwierdzono z propozycji czatu")).toHaveCount(0);

  // Gone from the open proposals, listed among the finished ones.
  await page.goto("/proposals");
  await expect(
    page.getByText("Brak propozycji — poproś czat o propozycję kategorii"),
  ).toBeVisible();
  await page.getByRole("link", { name: "Zakończone" }).click();
  await expect(page).toHaveURL("/proposals?status=finished");
  const row = page
    .getByRole("table")
    .locator("tbody tr")
    .filter({ has: page.locator(`a[href="${new URL(proposalUrl).pathname}"]`) });
  await expect(row).toContainText("Odrzucona");
});

test("a transaction approved by hand makes the proposal stale, and Odśwież makes a new one", async ({
  page,
}) => {
  const changed = await insertTransaction("Propozycja odświeżenia sklep", -1500n, 16);
  await insertTransaction("Propozycja odświeżenia firma", -2500n, 17);

  await signIn(page);
  await askForProposal(page, "Propozycja odświeżenia");
  const staleUrl = page.url();

  await test.step("approved by hand on its details", async () => {
    await page.goto(`/transactions/${changed}`);
    await partsCard(page).getByRole("combobox", { name: "Kategoria" }).click();
    await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill(OTHER_CATEGORY);
    await page
      .getByRole("listbox", { name: "Kategorie" })
      .getByRole("option", { name: `Kategoria B / ${OTHER_CATEGORY}`, exact: true })
      .click();
    await partsCard(page).getByRole("button", { name: "Zatwierdź kategorię", exact: true }).click();
    await expectToast(page, "Klasyfikacja została zatwierdzona.", { type: "success" });
  });

  await page.goto(staleUrl);
  await expect(summary(page)).toContainText("Nieaktualna");
  await expect(summary(page)).toContainText("Propozycja jest nieaktualna");
  await expect(itemRows(page).filter({ hasText: "zmieniona" })).toHaveCount(1);
  await expect(itemRows(page).filter({ hasText: "zmieniona" })).toContainText("sklep");
  await expect(decision(page).getByRole("button", { name: "Zatwierdź", exact: true })).toHaveCount(0);
  await expect(decision(page).getByRole("button", { name: "Usuń", exact: true })).toBeVisible();

  await decision(page).getByRole("button", { name: "Odśwież", exact: true }).click();
  await expect(page).not.toHaveURL(staleUrl);
  await expect(page).toHaveURL(/\/proposals\/[0-9a-f-]{36}$/);
  // The new proposal says it was refreshed, once: a reload shows it no more.
  await expectRedirectToast(page, "Odświeżono propozycję.", { type: "success" });
  await expect(summary(page)).toContainText("Czeka");
  await expect(itemRows(page)).toHaveCount(2);
  await expect(itemRows(page).filter({ hasText: "zmieniona" })).toHaveCount(0);
  // The transaction approved by hand is an approved item now, so it needs the confirmation.
  await expect(
    decision(page).getByRole("checkbox", { name: "Tak, zmień także 1 zatwierdzoną transakcję" }),
  ).toBeVisible();

  // Finished: the new one rejected, the old one superseded by it.
  await decision(page).getByRole("button", { name: "Odrzuć", exact: true }).click();
  await expect(summary(page)).toContainText("Odrzucona");
  await page.goto(staleUrl);
  await expect(summary(page)).toContainText("Zastąpiona");
  await expect(page.getByRole("link", { name: "Otwórz nowszą propozycję" })).toBeVisible();
});

test("a proposal that changes an approved transaction is approved only after the confirmation", async ({
  page,
}) => {
  await insertTransaction("Propozycja potwierdzenia sklep", -1100n, 18);
  const approved = await insertTransaction(
    "Propozycja potwierdzenia zatwierdzona",
    -2200n,
    19,
    OTHER_CATEGORY,
  );

  await signIn(page);
  await askForProposal(page, "Propozycja potwierdzenia", async (card) => {
    await expect(card).toContainText("Już zatwierdzone: 1");
  });
  await expect(summary(page)).toContainText("zawiera 1 zatwierdzoną");

  const apply = decision(page).getByRole("button", { name: "Zatwierdź", exact: true });
  const confirm = decision(page).getByRole("checkbox", {
    name: "Tak, zmień także 1 zatwierdzoną transakcję",
  });
  await expect(apply).toBeDisabled();
  await confirm.check();
  await expect(apply).toBeEnabled();
  await confirm.uncheck();
  await expect(apply).toBeDisabled();
  await confirm.check();
  await apply.click();
  await expect(summary(page)).toContainText("Zatwierdzona");

  await page.goto(`/transactions/${approved}`);
  await expect(partsCard(page).getByRole("table")).toContainText(CATEGORY_PATH);
  await expect(partsCard(page).getByText("Zatwierdzono z propozycji czatu")).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the card, the menu count, the proposal and its approval fit the screen", async ({
    page,
  }) => {
    const id = await insertTransaction("Propozycja telefon sklep", -900n, 20);

    await signIn(page);
    await askForProposal(page, "Propozycja telefon", async () => {
      // The phone menu counts the open proposal too, once the chat has refreshed it.
      await page.getByRole("button", { name: "Menu" }).click();
      await expect(
        page.getByRole("dialog").getByRole("link", { name: /^Propozycje/ }),
      ).toHaveAccessibleName(/otwarte: 1$/);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });
    // The transactions are cards on a phone.
    const cards = page.getByRole("list", { name: "Transakcje propozycji" });
    await expect(cards.getByRole("listitem")).toHaveCount(1);
    await expect(cards).toContainText("Propozycja telefon sklep");
    await expect(cards).toContainText("Zwykła");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await decision(page).getByRole("button", { name: "Zatwierdź", exact: true }).click();
    await expect(summary(page)).toContainText("Zatwierdzona");
    await expectToast(page, "Propozycja została zatwierdzona.", { type: "success" });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await page.goto(`/transactions/${id}`);
    await expect(partsCard(page).getByText("Zatwierdzono z propozycji czatu")).toBeVisible();
  });
});
