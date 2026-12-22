import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import {
  accounts,
  categories,
  historyEntries,
  openingBalances,
  transactions,
} from "../src/lib/db/schema.ts";
import type { PartSnapshot } from "../src/lib/history/entries.ts";
import { historyEntryValues } from "../src/lib/history/write.ts";
import type { TransactionId } from "../src/lib/ids.ts";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { expectToast, toast } from "./toast";

// The history of decisions, from an approval in the details to the history of
// that transaction and back. The test writes its own made-up transaction into
// a month no other spec opens (the fixtures are booked in 2026-01…2026-04, the
// approvals in 2025-11) and removes it afterwards; its history entries stay,
// as they do for any deleted transaction. The steps depend on each other (each
// one needs the entries of the steps before it), so they are one test.
// Only correct sign-ins here: the sign-in throttle is shared by the server.

const MONTH = "2025-10";
/** The booking date as the history and its filter show it. */
const BOOKING_DATE = "14.10.2025";

/** Unique among the fixtures and the other specs. */
const DESCRIPTION = "Próba historii decyzji";
const AMOUNT_MINOR = -13579n;
// Polish amounts separate the currency with a no-break space.
const AMOUNT = "-135,79\u00a0zł";

const FIRST_CATEGORY = "Kategoria B / Podkategoria 1";
/** A valid UUIDv7 that no transaction and no history entry has. */
const NEVER_EXISTED = "019a1b2c-3d4e-7f00-8a00-0000000000d9";
const SECOND_CATEGORY = "Kategoria B / Podkategoria 2";

const SAVED_MESSAGE = "Klasyfikacja została zatwierdzona.";
const UNCHANGED_MESSAGE = "Bez zmian: ta kategoria jest już zatwierdzona.";

/** The time of an entry: its day and time in Poland. */
const RECORDED_AT = /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/;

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

// Runs after a failed test too; the parts go with the transaction, the
// history entries stay (they have no foreign key).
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

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

// The details, as in classification.spec.ts. Only the visible ones: a role
// query skips hidden elements, and Next keeps a page left by client navigation
// hidden in the DOM.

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

/**
 * Opens the form that changes the category of an approved transaction. Next
 * keeps the state of a page left by client navigation, so details reached
 * again by a link may show the form still open from the last visit.
 */
async function openCategoryChange(page: Page): Promise<void> {
  const trigger = partsCard(page).getByRole("button", { name: "Zmień kategorię", exact: true });
  if ((await trigger.getAttribute("aria-expanded")) !== "true") {
    await trigger.click();
  }
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(approveCategoryButton(page)).toBeVisible();
}

// The history. At the desktop width of the project the entries are a table;
// the cards of a phone are hidden, so role queries do not see them.

const historyUrl = (query: string) => `/history${query === "" ? "" : `?${query}`}`;

function historyRows(page: Page): Locator {
  return page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
    .locator("tbody tr");
}

/** The link to the transaction in the description of the transaction filter. */
function filteredTransactionLink(page: Page): Locator {
  return page.getByRole("link", { name: `Transakcja z ${BOOKING_DATE}`, exact: true });
}

async function openHistoryFromDetails(page: Page): Promise<void> {
  await partsCard(page).getByRole("link", { name: "Historia tej transakcji", exact: true }).click();
  await expect(page).toHaveURL(historyUrl(`transaction=${insertedId()}`));
  await expect(page.getByRole("heading", { level: 1, name: "Historia zmian" })).toBeVisible();
  // The filter names the transaction by its date, account and amount.
  const description = page.locator("p").filter({ has: filteredTransactionLink(page) });
  await expect(description).toHaveText(`Transakcja z ${BOOKING_DATE} · bank 1 · ${AMOUNT}`);
}

/** An entry about the transaction of the test: its time, kind, transaction and change. */
async function expectEntry(row: Locator, kind: string, change: string): Promise<void> {
  const cells = row.getByRole("cell");
  await expect(cells).toHaveCount(4);
  await expect(cells.nth(0)).toHaveText(RECORDED_AT);
  await expect(cells.nth(0).locator("time")).toHaveAttribute("datetime", /Z$/);
  await expect(cells.nth(1)).toHaveText(kind);
  await expect(cells.nth(2).getByRole("link")).toHaveText(BOOKING_DATE);
  await expect(cells.nth(2)).toContainText("bank 1");
  await expect(cells.nth(2)).toContainText(AMOUNT);
  await expect(cells.nth(3)).toHaveText(change);
}

/** Back to the details from the description of the transaction filter. */
/**
 * Expects the newest toast (sonner puts it first) to be a success with
 * `text`. The links between the details and the history keep the page, so
 * the toast of the save before may still be open with the same text.
 */
async function expectNewestSuccess(page: Page, text: string): Promise<void> {
  const newest = toast(page, text).first();
  await expect(newest).toBeVisible();
  await expect(newest).toHaveAttribute("data-type", "success");
}

async function backToDetails(page: Page): Promise<void> {
  await filteredTransactionLink(page).click();
  await expect(page).toHaveURL(`/transactions/${insertedId()}`);
  await expect(partsCard(page)).toBeVisible();
}

test("the decisions about a transaction are recorded in its history", async ({ page }) => {
  await signIn(page);
  await page.goto(`/transactions/${insertedId()}`);

  await test.step("an assigned category is the one entry of the transaction", async () => {
    await expect(field(page, "Stan")).toHaveText("Niesklasyfikowana");
    await chooseCategory(page, "podkategoria 1", FIRST_CATEGORY);
    await approveCategoryButton(page).click();
    await expectNewestSuccess(page, SAVED_MESSAGE);
    await expect(field(page, "Stan")).toHaveText("Zatwierdzona");

    await openHistoryFromDetails(page);
    await expect(page.getByText("Liczba wpisów: 1", { exact: true })).toBeVisible();
    await expect(historyRows(page)).toHaveCount(1);
    await expectEntry(historyRows(page).first(), "Przypisano kategorię", FIRST_CATEGORY);
  });

  await test.step("a changed category adds the newest entry", async () => {
    await backToDetails(page);
    await openCategoryChange(page);
    await chooseCategory(page, "podkategoria 2", SECOND_CATEGORY);
    await approveCategoryButton(page).click();
    await expectNewestSuccess(page, SAVED_MESSAGE);

    await openHistoryFromDetails(page);
    await expect(page.getByText("Liczba wpisów: 2", { exact: true })).toBeVisible();
    await expect(historyRows(page)).toHaveCount(2);
    await expectEntry(
      historyRows(page).nth(0),
      "Zmieniono klasyfikację",
      `${FIRST_CATEGORY} → ${SECOND_CATEGORY}`,
    );
    await expectEntry(historyRows(page).nth(1), "Przypisano kategorię", FIRST_CATEGORY);
  });

  await test.step("approving the same category again adds no entry", async () => {
    await backToDetails(page);
    await openCategoryChange(page);
    // The form starts at the category the transaction has.
    await expect(partsCard(page).getByRole("combobox", { name: "Kategoria" })).toContainText(
      SECOND_CATEGORY,
    );
    await approveCategoryButton(page).click();
    await expectNewestSuccess(page, UNCHANGED_MESSAGE);
    await expect(field(page, "Stan")).toHaveText("Zatwierdzona");

    await openHistoryFromDetails(page);
    await expect(page.getByText("Liczba wpisów: 2", { exact: true })).toBeVisible();
    await expect(historyRows(page)).toHaveCount(2);
  });

  await test.step("the kind filter narrows the history of the transaction", async () => {
    const filters = page.getByRole("search", { name: "Filtry historii" });
    // The field searches its options by a fragment, as the category field does.
    await filters.getByRole("combobox", { name: "Operacja" }).click();
    await page.getByRole("combobox", { name: "Szukaj operacji" }).fill("przypisano");
    await page
      .getByRole("listbox", { name: "Operacje" })
      .getByRole("option", { name: "Przypisano kategorię", exact: true })
      .click();
    await expect(filters.getByRole("combobox", { name: "Operacja" })).toHaveText(
      "Przypisano kategorię",
    );
    await filters.getByRole("button", { name: "Pokaż", exact: true }).click();
    await expect(page).toHaveURL(
      historyUrl(`transaction=${insertedId()}&kind=classification_assigned`),
    );
    await expect(page.getByText("Liczba wpisów: 1", { exact: true })).toBeVisible();
    await expect(historyRows(page)).toHaveCount(1);
    await expectEntry(historyRows(page).first(), "Przypisano kategorię", FIRST_CATEGORY);
  });

  await test.step("the whole history drops the transaction filter", async () => {
    await page.getByRole("link", { name: "Pokaż całą historię", exact: true }).click();
    await expect(page).toHaveURL(historyUrl(""));
    await expect(filteredTransactionLink(page)).toHaveCount(0);
    await expect(
      page.getByRole("search", { name: "Filtry historii" }).getByRole("combobox", {
        name: "Operacja",
      }),
    ).toHaveText("Wszystkie operacje");
    // Both entries of the transaction are among the newest.
    const own = historyRows(page).filter({
      has: page.getByRole("link", { name: BOOKING_DATE, exact: true }),
    });
    await expect(own).toHaveCount(2);
  });

  await test.step("on a phone the links to the transaction are touch targets", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(historyUrl(`transaction=${insertedId()}`));
    // On a phone the entries are cards; the table is hidden.
    const cardLinks = page
      .getByRole("list", { name: "Wpisy historii" })
      .getByRole("link", { name: BOOKING_DATE, exact: true });
    await expect(cardLinks).toHaveCount(2);
    for (const link of [filteredTransactionLink(page), cardLinks.first()]) {
      await link.scrollIntoViewIfNeeded();
      // A tap 21 px above or below the middle of the text still lands on the link.
      const hits = await link.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const middle = box.top + box.height / 2;
        return [-21, 21].map(
          (offset) => document.elementFromPoint(x, middle + offset)?.closest("a") === element,
        );
      });
      expect(hits).toEqual([true, true]);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(historyUrl(""));
  });

  await test.step("the transaction of an entry leads to its details", async () => {
    await historyRows(page)
      .getByRole("link", { name: BOOKING_DATE, exact: true })
      .first()
      .click();
    await expect(page).toHaveURL(`/transactions/${insertedId()}`);
    await expect(field(page, "Stan")).toHaveText("Zatwierdzona");
    await expect(partsCard(page).getByText(SECOND_CATEGORY).first()).toBeVisible();
  });
});

// A transaction that is gone. Its entries stay and show without amounts, as
// the currency comes from the transaction; an ID without a transaction or an
// entry is not taken for a deleted transaction.

test("the history tells a deleted transaction from one that never existed", async ({ page }) => {
  const id = insertedId();
  const [category] = await database()
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.name, "Podkategoria 1"));
  const historyPart = (amountMinor: bigint): PartSnapshot => ({
    categoryId: category.id,
    amountMinor,
    label: null,
    reportingClass: "standard",
    approved: true,
  });
  // Only the amount of the part changed, written as appendHistoryEntry would.
  await database()
    .insert(historyEntries)
    .values(
      historyEntryValues({
        kind: "classification_changed",
        source: "manual",
        transactionId: id,
        details: {
          before: [historyPart(AMOUNT_MINOR - 100n)],
          after: [historyPart(AMOUNT_MINOR)],
        },
      }),
    );
  await database().delete(transactions).where(eq(transactions.id, id));
  transactionId = undefined;

  await signIn(page);

  await test.step("a deleted transaction keeps its entries, its changed amount noted", async () => {
    await page.goto(historyUrl(`transaction=${id}`));
    await expect(page.getByText("Transakcja usunięta", { exact: true }).first()).toBeVisible();
    await expect(historyRows(page)).toHaveCount(1);
    const cells = historyRows(page).first().getByRole("cell");
    await expect(cells.nth(1)).toHaveText("Zmieniono klasyfikację");
    await expect(cells.nth(2)).toHaveText("Transakcja usunięta");
    // Not "A → A": the part once, and that its amount changed.
    await expect(cells.nth(3)).toHaveText(`${FIRST_CATEGORY} · zmieniono kwotę`);
  });

  await test.step("an ID of no transaction and no entry is unknown", async () => {
    await page.goto(historyUrl(`transaction=${NEVER_EXISTED}`));
    // Named so in the filter and in the empty state, which is not a heading.
    await expect(page.getByText("Nie ma takiej transakcji", { exact: true })).toHaveCount(2);
    await expect(page.getByText("Sprawdź adres albo pokaż całą historię.")).toBeVisible();
    await expect(page.getByText("Transakcja usunięta", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Ta transakcja nie ma jeszcze wpisów w historii")).toHaveCount(0);
  });
});

// An opening balance entered in the pool of the budget, in a month no other spec
// opens and before every balance of the fixtures, so it moves no computed
// balance another spec reads; deleted afterwards, its entry stays.

const BALANCE_MONTH = "2024-02";

test("an opening balance entered in the budget is an entry with its account", async ({
  page,
}) => {
  await signIn(page);
  try {
    await page.goto(`/budget?month=${BALANCE_MONTH}&currency=PLN`);
    const row = page
      .getByRole("region", { name: "Pula", exact: true })
      .getByRole("listitem")
      .filter({ has: page.getByText("bank 1", { exact: true }) });
    // The account has no balance: its field is open at once.
    await row
      .getByLabel("Saldo na 1. dzień miesiąca (PLN): bank 1", { exact: true })
      .fill("-250,5");
    await row.getByRole("button", { name: "Zapisz", exact: true }).click();
    await expectToast(page, "Zapisano saldo otwarcia.", { type: "success" });

    // The newest entry of its kind.
    await page.goto(historyUrl("kind=opening_balance_set"));
    const cells = historyRows(page).first().getByRole("cell");
    await expect(cells.nth(0)).toHaveText(RECORDED_AT);
    await expect(cells.nth(1)).toHaveText("Wpisano saldo otwarcia");
    await expect(cells.nth(3)).toContainText("Konto: bank 1");
    await expect(cells.nth(3)).toContainText("Miesiąc: luty 2024");
    await expect(cells.nth(3)).toContainText("Saldo: brak → -250,50\u00a0zł");
  } finally {
    const [account] = await database()
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.name, "bank 1"));
    await database()
      .delete(openingBalances)
      .where(
        and(
          eq(openingBalances.accountId, account.id),
          eq(openingBalances.monthStart, `${BALANCE_MONTH}-01`),
        ),
      );
  }
});
