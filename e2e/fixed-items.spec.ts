import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { fixedPlanItems, transactions } from "../src/lib/db/schema.ts";
import { expectEscapeTakesBack } from "./delete-question";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { expectRedirectToast, expectToast } from "./toast";

// The pages of fixed items on the made-up data of e2e/fixtures/. The server
// has no test clock, so the test adds its own item from today (in Poland),
// checks the states that depend on the day on it, and deletes it at its end
// (allowed: it starts in the current month), so the screenshot of the list
// shows only the item of the fixtures. It writes in the current month and the
// next one, which no other spec or screenshot opens with a plan. Only correct
// sign-ins here: the sign-in throttle is shared by the server.

const NBSP = " ";
const NAME = "Pozycja testowa E2E";
const MATCHED_NAME = "Pozycja dopasowana E2E";
const PAYMENT_A = "Płatność A E2E";
const PAYMENT_B = "Płatność B E2E";

function zl(amount: string): string {
  return `${amount.replaceAll(" ", NBSP)}${NBSP}zł`;
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/** Today in Poland as `YYYY-MM-DD`, as the server takes it. */
function today(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw" }).format(new Date());
}

/** The month `n` months after the month of `date`, as `YYYY-MM`. */
function monthAfter(date: string, n: number): string {
  const index = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + n;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** A date as the pages show it: `DD.MM.YYYY`. */
function shown(date: string): string {
  return `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`;
}

/** Adds a cash expense of today without a category on "Dom" and opens it; gives its address. */
async function addPayment(page: Page, amount: string, description: string): Promise<string> {
  await page.goto("/transactions/new");
  const form = page.getByRole("form", { name: "Nowa transakcja" }).filter({ visible: true });
  await form.getByLabel("Konto", { exact: true }).selectOption({ label: "Dom (PLN)" });
  await form.getByLabel("Data księgowania", { exact: true }).fill(today());
  await form.getByLabel("Kwota", { exact: true }).fill(amount);
  await form.getByLabel("Opis", { exact: true }).fill(description);
  await form.getByRole("button", { name: "Dodaj transakcję", exact: true }).click();
  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]{36}$/);
  return new URL(page.url()).pathname;
}

/** Deletes the transaction added by hand at `url` from its details. */
async function deletePayment(page: Page, url: string): Promise<void> {
  await page.goto(url);
  const deletion = page.getByRole("form", { name: "Usuwanie transakcji" }).filter({ visible: true });
  await deletion.getByRole("button", { name: "Usuń transakcję", exact: true }).click();
  await deletion.getByRole("button", { name: "Tak, usuń transakcję" }).click();
  await expect(page).toHaveURL("/transactions");
}

/**
 * The row of "Podkategoria 2" among the expenses of the budget of `month`, once
 * it is shown. The budget streams behind `<Suspense>`, and React reveals a
 * streamed boundary on a timer that may run after `page.goto` resolves, so a
 * read that does not wait could find no row yet.
 */
async function budgetRow(page: Page, month: string): Promise<Locator> {
  await page.goto(`/budget?month=${month}&currency=PLN`);
  const budget = page.getByRole("region", { name: "Budżet miesiąca" });
  const row = budget
    .getByRole("region", { name: "Wydatki", exact: true })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: /^Podkategoria 2/ }) });
  await expect(row).toBeVisible();
  await expect(row.getByRole("cell")).not.toHaveCount(0);
  return row;
}

let pool: pg.Pool;

test.beforeAll(() => {
  pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
});

test.afterAll(async () => {
  await pool.end();
});

// Runs after a failed test too: a test deletes what it added in its last
// steps, and this deletes what a test that stopped before them left, so the
// specs after this one and the screenshots see the fixtures only. The items
// take their terms, occurrences and matches with them.
test.afterEach(async () => {
  const db = drizzle({ client: pool });
  await db.delete(transactions).where(inArray(transactions.description, [PAYMENT_A, PAYMENT_B]));
  await db.delete(fixedPlanItems).where(inArray(fixedPlanItems.name, [NAME, MATCHED_NAME]));
});

test("the fixed items need a session", async ({ page }) => {
  await page.goto("/fixed-items");
  await expect(page).toHaveURL("/login");
});

test("the menu leads to the fixed items, with the ended item of the fixtures", async ({ page }) => {
  await signIn(page);
  await page
    .getByRole("link", { name: "Stałe pozycje", exact: true })
    .filter({ visible: true })
    .click();
  await expect(page).toHaveURL("/fixed-items");
  await expect(page.getByRole("heading", { name: "Stałe pozycje", level: 1 })).toBeVisible();

  const list = page.getByRole("region", { name: "Pozycje" });
  await list.getByRole("tab", { name: /^Zakończone/ }).click();
  await list.getByRole("link", { name: "Czynsz testowy" }).click();
  await expect(page.getByRole("heading", { name: "Czynsz testowy" })).toBeVisible();
  // It had occurrences before the current month: it stays, ended, and cannot be deleted.
  await expect(
    page.getByText(
      "Tej pozycji nie można usunąć, bo miała wystąpienia przed bieżącym miesiącem albo ma zapłacone wystąpienie.",
    ),
  ).toBeVisible();
  // Its occurrences of January and February are paid by two transactions of the fixtures.
  const occurrences = page.getByRole("list", { name: "Ostatnie wystąpienia" });
  await expect(occurrences.getByRole("listitem")).toHaveCount(3);
  const february = occurrences.getByRole("listitem").filter({ hasText: "10.02.2026" });
  await expect(february).toContainText("zapłacone 03.02.2026");
  await expect(february.getByRole("link", { name: "Zakupy 39" })).toBeVisible();
});

test("a fixed expense from today plans the budget, changes, skips, ends and is deleted", async ({
  page,
}) => {
  const day = today();
  const month = day.slice(0, 7);
  const next = monthAfter(day, 1);
  await signIn(page);

  await test.step("a monthly expense from today is added", async () => {
    await page.goto("/fixed-items");
    await page.getByRole("button", { name: "Dodaj stałą pozycję" }).click();
    const form = page.getByRole("region", { name: "Nowa stała pozycja" });
    await form.getByLabel("Nazwa", { exact: true }).fill(NAME);
    await form.getByLabel("Kwota", { exact: true }).fill("250,00");
    await form.getByRole("combobox", { name: /^Kategoria/ }).click();
    await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill("podkategoria 2");
    await page.getByRole("option", { name: "Kategoria B / Podkategoria 2", exact: true }).click();
    await expect(form.getByLabel("Od (pierwszy termin)")).toHaveValue(day);
    await form.getByRole("button", { name: "Dodaj stałą pozycję" }).click();
    await expect(page).toHaveURL(/\/fixed-items\/[0-9a-f-]{36}$/);
    // Its page says it was added, once: a reload shows it no more.
    await expectRedirectToast(page, `Dodano stałą pozycję „${NAME}”.`, { type: "success" });
    await expect(page.getByRole("heading", { name: NAME })).toBeVisible();
  });
  const itemUrl = new URL(page.url()).pathname;

  await test.step("the budget of the month shows it as its fixed plan", async () => {
    const row = await budgetRow(page, month);
    await expect(row.getByRole("cell").nth(0)).toHaveText(zl("250,00"));
    await expect(row.getByRole("cell").nth(2)).toHaveText(zl("250,00"));
    await expect(row.getByRole("link", { name: NAME })).toHaveAttribute("href", itemUrl);
    await expect(
      page.getByRole("link", { name: "Spodziewane jeszcze w tym miesiącu: 1" }),
    ).toBeVisible();
  });

  await test.step("a new amount from next month leaves the current month as it was", async () => {
    await page.goto(itemUrl);
    const change = page.getByRole("region", { name: "Zmień od miesiąca" });
    await expect(change.getByLabel("Od miesiąca", { exact: true })).toHaveValue(month);
    await change.getByLabel("Od miesiąca", { exact: true }).fill(next);
    await change.getByLabel("Kwota", { exact: true }).fill("300,00");
    await change.getByRole("button", { name: "Zapisz zmianę" }).click();
    await expectToast(page, "Zmiana zapisana.", { type: "success" });
    await expect(
      page.getByRole("region", { name: "Historia warunków" }).getByText(zl("300,00")).first(),
    ).toBeVisible();

    await expect((await budgetRow(page, month)).getByRole("cell").nth(0)).toHaveText(zl("250,00"));
    await expect((await budgetRow(page, next)).getByRole("cell").nth(0)).toHaveText(zl("300,00"));
  });

  await test.step("a skipped occurrence lowers the plan", async () => {
    await page.goto(`/fixed-items?month=${month}&currency=PLN`);
    const occurrences = page.getByRole("list", { name: "Wystąpienia miesiąca" });
    const occurrence = occurrences.getByRole("listitem").filter({ hasText: NAME });
    await occurrence
      .getByRole("button", { name: `Pomiń w tym miesiącu: ${NAME}, ${shown(day)}` })
      .click();
    await expect(occurrence.getByRole("button", { name: /^Przywróć/ })).toBeVisible();
    await expect(occurrence.getByText("pominięte", { exact: true })).toBeVisible();

    const row = await budgetRow(page, month);
    await expect(row.getByRole("cell").nth(0)).toHaveText(zl("0,00"));
    await expect(
      page.getByRole("link", { name: /^Spodziewane jeszcze w tym miesiącu/ }),
    ).toHaveCount(0);
  });

  await test.step("the item ends", async () => {
    await page.goto(itemUrl);
    const end = page.getByRole("region", { name: "Zakończ", exact: true });
    await end.getByLabel("Data końca").fill(day);
    await end.getByRole("button", { name: "Zakończ pozycję" }).click();
    await expectToast(page, "Data końca zapisana.", { type: "success" });
    await expect(page.getByRole("definition").filter({ hasText: shown(day) }).first()).toBeVisible();
  });

  await test.step("its history shows its entries", async () => {
    await page.getByRole("main").getByRole("link", { name: "Historia zmian", exact: true }).click();
    await expect(page).toHaveURL(/\/history\?.*subject=fixed_plan_item/);
    for (const kind of [
      "Dodano stałą pozycję",
      "Zmieniono stałą pozycję",
      "Zmieniono wystąpienie stałej pozycji",
      "Zakończono stałą pozycję",
    ]) {
      await expect(page.getByText(kind, { exact: true }).filter({ visible: true }).first()).toBeVisible();
    }
  });

  await test.step("it is deleted, as it starts in the current month", async () => {
    await page.goto(itemUrl);
    const remove = page.getByRole("region", { name: "Usuń pozycję", exact: true });
    const ask = remove.getByRole("button", { name: "Usuń pozycję", exact: true });
    await expectEscapeTakesBack({
      page,
      ask,
      takeBack: remove.getByRole("button", { name: "Nie usuwaj" }),
      question: remove.getByRole("group", {
        name: `Usunąć stałą pozycję „${NAME}”? Tego nie można cofnąć.`,
      }),
    });
    await ask.click();
    await remove.getByRole("button", { name: "Tak, usuń pozycję" }).click();
    await expect(page).toHaveURL("/fixed-items");
    await expectToast(page, `Usunięto stałą pozycję „${NAME}”.`, { type: "success" });
    await expect(page.getByRole("link", { name: NAME })).toHaveCount(0);

    await page.goto(itemUrl);
    await expect(
      page.getByRole("heading", { name: "Nie znaleziono stałej pozycji" }),
    ).toBeVisible();
  });
});

test("a payment of today is matched to an occurrence due today, undone, turned down and deleted", async ({
  page,
}) => {
  const day = today();
  const month = day.slice(0, 7);
  const label = `${MATCHED_NAME}, ${shown(day)}`;
  await signIn(page);

  await test.step("a monthly expense from today and two payments of today are added", async () => {
    await page.goto("/fixed-items");
    await page.getByRole("button", { name: "Dodaj stałą pozycję" }).click();
    const form = page.getByRole("region", { name: "Nowa stała pozycja" });
    await form.getByLabel("Nazwa", { exact: true }).fill(MATCHED_NAME);
    await form.getByLabel("Kwota", { exact: true }).fill("250,00");
    await form.getByRole("combobox", { name: /^Kategoria/ }).click();
    await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill("podkategoria 2");
    await page.getByRole("option", { name: "Kategoria B / Podkategoria 2", exact: true }).click();
    // The account of both payments, so each candidate carries the badge "konto pozycji".
    await form.getByLabel("Konto (opcjonalnie)", { exact: true }).selectOption({ label: "Dom" });
    await form.getByRole("button", { name: "Dodaj stałą pozycję" }).click();
    await expect(page.getByRole("heading", { name: MATCHED_NAME })).toBeVisible();
  });
  const itemUrl = new URL(page.url()).pathname;
  const paymentA = await addPayment(page, "260,00", PAYMENT_A);
  const paymentB = await addPayment(page, "275,00", PAYMENT_B);
  const budgetBefore = await (await budgetRow(page, month)).getByRole("cell").allTextContents();

  /** The occurrence of the item in the list of the month. */
  const occurrence = async () => {
    await page.goto(`/fixed-items?month=${month}&currency=PLN`);
    return page
      .getByRole("list", { name: "Wystąpienia miesiąca" })
      .getByRole("listitem")
      .filter({ hasText: MATCHED_NAME });
  };

  await test.step("the closer payment is suggested, the other one is in the list of others", async () => {
    const row = await occurrence();
    await expect(row).toContainText("Pasuje:");
    await expect(row).toContainText(PAYMENT_A);
    await expect(row).toContainText(`(o ${zl("10,00")} więcej)`);
    await row.getByRole("button", { name: `Inna…: ${label}` }).click();
    const sheet = page.getByRole("dialog", { name: "Transakcje do dopasowania" });
    const candidates = sheet.getByRole("list", { name: "Transakcje do dopasowania" });
    await expect(candidates.getByRole("listitem")).toHaveCount(2);
    await expect(candidates.getByRole("listitem").nth(1)).toContainText(PAYMENT_B);

    // The badge of a candidate opens its explanation in the sheet; Escape
    // closes the explanation first and leaves the sheet open.
    const badge = candidates
      .getByRole("listitem")
      .first()
      .getByRole("button", { name: "konto pozycji", exact: true });
    await badge.click();
    const explanation = page.getByRole("dialog", { name: "konto pozycji", exact: true });
    await expect(explanation).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(explanation).toHaveCount(0);
    await expect(sheet).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
  });

  await test.step("confirmed, the occurrence is paid and the budget stays the same", async () => {
    const row = await occurrence();
    await row.getByRole("button", { name: `Potwierdź: ${label}` }).click();
    await expectToast(page, "Dopasowano. Wystąpienie jest zapłacone.", { type: "success" });
    await expect(row.getByText(`zapłacone ${shown(day)}`)).toBeVisible();
    await expect(row).toContainText(`(o ${zl("10,00")} więcej)`);
    await expect(row).toContainText("w terminie");
    await expect(row.getByRole("button", { name: `Cofnij dopasowanie: ${label}` })).toBeVisible();
    await expect((await budgetRow(page, month)).getByRole("cell")).toHaveText(budgetBefore);
  });

  await test.step("the payment shows the item and suggests its category, and undoes the match", async () => {
    const row = await occurrence();
    await row.getByRole("link", { name: PAYMENT_A }).click();
    await expect(page).toHaveURL(paymentA);
    const card = page.getByRole("region", { name: "Stała pozycja" });
    await expect(card.getByRole("link", { name: MATCHED_NAME })).toHaveAttribute("href", itemUrl);
    await expect(card).toContainText(`(o ${zl("10,00")} więcej)`);
    await expect(page.getByText("podpowiedź ze stałej pozycji")).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Części" })
        .getByRole("combobox", { name: /^Kategoria/ })
        .filter({ visible: true }),
    ).toHaveText("Kategoria B / Podkategoria 2");
    await card.getByRole("button", { name: "Cofnij dopasowanie" }).click();
    await expectToast(page, "Cofnięto dopasowanie.", { type: "success" });
    await expect(page.getByRole("region", { name: "Stała pozycja" })).toHaveCount(0);
    await expect(page.getByText("podpowiedź ze stałej pozycji")).toHaveCount(0);
  });

  await test.step("turned down, the first payment gives way to the other", async () => {
    const row = await occurrence();
    await expect(row).toContainText(PAYMENT_A);
    await row.getByRole("button", { name: `Odrzuć: ${label}` }).click();
    await expect(row).toContainText(PAYMENT_B);
    await expect(row).not.toContainText(PAYMENT_A);
    await row.getByRole("button", { name: `Potwierdź: ${label}` }).click();
    await expect(row.getByText(`zapłacone ${shown(day)}`)).toBeVisible();
  });

  await test.step("the paid payment deleted, the occurrence is expected again", async () => {
    await deletePayment(page, paymentB);
    const row = await occurrence();
    await expect(row.getByText("spodziewane", { exact: true })).toBeVisible();
    await expect(row).not.toContainText("Pasuje:");
  });

  await test.step("the history of the item shows the matches", async () => {
    await page.goto(itemUrl);
    await page.getByRole("main").getByRole("link", { name: "Historia zmian", exact: true }).click();
    for (const kind of [
      "Dopasowano transakcję do stałej pozycji",
      "Cofnięto dopasowanie do stałej pozycji",
      "Odrzucono podpowiedź do stałej pozycji",
      "Usunięto transakcję",
    ]) {
      await expect(
        page.getByText(kind, { exact: true }).filter({ visible: true }).first(),
      ).toBeVisible();
    }
  });

  await test.step("the payment left and the item are deleted", async () => {
    await deletePayment(page, paymentA);
    await page.goto(itemUrl);
    const remove = page.getByRole("region", { name: "Usuń pozycję", exact: true });
    await remove.getByRole("button", { name: "Usuń pozycję", exact: true }).click();
    await remove.getByRole("button", { name: "Tak, usuń pozycję" }).click();
    await expect(page).toHaveURL("/fixed-items");
  });
});
