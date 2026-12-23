import { expect, test } from "@playwright/test";
import type { Locator, Page, Route } from "@playwright/test";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { transactions } from "../src/lib/db/schema.ts";
import { expectEscapeCloses, expectEscapeTakesBack } from "./delete-question";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { expectRedirectToast, expectToast } from "./toast";

// A transaction added by hand on the fixture cash account "Dom": with a
// category it is approved at once and counted in the month overview, without
// one it waits for its classification; its amount is corrected in its
// settings, and it is deleted from its details. Each test books its
// transactions in a month no other spec opens (the fixtures are booked in
// 2026-01…2026-04, the approvals in 2025-11, the history in 2025-10, the
// splits in 2025-09) and deletes whatever it left afterwards, so the other
// specs and the screenshots see the fixtures only; the history entries stay,
// recorded today, as they do for any deleted transaction. Only correct
// sign-ins here: the sign-in throttle is shared by the server. A page left by
// a link stays in the document, hidden, so the locators take the visible one.

const MONTH = "2025-08";
const MONTH_CAPTION = "sierpień 2025, PLN, Łącznie";
const OVERVIEW_URL = `/?month=${MONTH}&currency=PLN&scope=all`;

/** Unique among the fixtures and the other specs. */
const WITH_CATEGORY = "Ręczny wydatek gotówką";
const WITHOUT_CATEGORY = "Ręczny wpływ bez kategorii";
const TO_DELETE = "Ręczny wydatek do usunięcia";
const DESCRIPTIONS = [WITH_CATEGORY, WITHOUT_CATEGORY, TO_DELETE];

const CATEGORY = "Kategoria B / Podkategoria 1";

// Polish amounts group digits and separate the currency with a no-break space.
const NBSP = " ";
const zl = (amount: string) => `${amount}${NBSP}zł`;

let pool: pg.Pool;

test.beforeAll(() => {
  pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
});

test.afterAll(async () => {
  await pool.end();
});

test.afterEach(async () => {
  // Their parts go with them.
  await drizzle({ client: pool })
    .delete(transactions)
    .where(inArray(transactions.description, DESCRIPTIONS));
});

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

function newForm(page: Page): Locator {
  return page.getByRole("form", { name: "Nowa transakcja" }).filter({ visible: true });
}

function settings(page: Page): Locator {
  return page.getByRole("form", { name: "Ustawienia transakcji" }).filter({ visible: true });
}

/** The value of a field of the summary, by its exact name. */
function detailsField(page: Page, name: string): Locator {
  return page
    .locator("dl > div")
    .filter({ visible: true })
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
    .locator("dd");
}

/** Chooses "Wydatek" or "Wpływ": the radio buttons are drawn as one switch of their labels. */
async function chooseDirection(form: Locator, name: "Wydatek" | "Wpływ"): Promise<void> {
  await form.locator("label").filter({ hasText: new RegExp(`^${name}$`) }).click();
  await expect(form.getByRole("radio", { name })).toBeChecked();
}

/** Chooses a category of the form by typing a fragment of its name. */
async function chooseCategory(page: Page, form: Locator, fragment: string, name: string) {
  await form.getByRole("combobox", { name: "Kategoria" }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill(fragment);
  await page
    .getByRole("listbox", { name: "Kategorie" })
    .getByRole("option", { name, exact: true })
    .click();
  await expect(page.getByRole("listbox", { name: "Kategorie" })).toHaveCount(0);
  await expect(form.getByRole("combobox", { name: "Kategoria" })).toContainText(name);
}

/** Opens the form from the list and fills the account, date, amount and description. */
async function startNew(
  page: Page,
  values: { date: string; amount: string; description: string },
): Promise<Locator> {
  await page.goto("/transactions");
  await page.getByRole("link", { name: "Dodaj transakcję", exact: true }).click();
  await expect(page).toHaveURL("/transactions/new");
  const form = newForm(page);
  await form.getByLabel("Konto", { exact: true }).selectOption({ label: "Dom (PLN)" });
  await form.getByLabel("Data księgowania", { exact: true }).fill(values.date);
  await form.getByLabel("Kwota", { exact: true }).fill(values.amount);
  await form.getByLabel("Opis", { exact: true }).fill(values.description);
  return form;
}

async function addAndOpen(form: Locator, page: Page): Promise<void> {
  await form.getByRole("button", { name: "Dodaj transakcję", exact: true }).click();
  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]{36}$/);
  await expectToast(page, "Dodano transakcję.", { type: "success" });
}

async function expectMonthExpenses(page: Page, amount: string): Promise<void> {
  await page.goto(OVERVIEW_URL);
  const overview = page.getByRole("region", { name: "Przegląd miesiąca" });
  await expect(overview.getByText(MONTH_CAPTION, { exact: true })).toBeVisible();
  await expect(
    overview
      .locator("dl > div")
      .filter({ has: page.locator("dt").getByText("Wydatki", { exact: true }) })
      .locator("dd"),
  ).toHaveText(zl(amount));
}

test("a cash expense with a category is approved at once, counted in the month and corrected", async ({
  page,
}) => {
  await signIn(page);
  await expectMonthExpenses(page, "0,00");

  const form = await startNew(page, {
    date: `${MONTH}-12`,
    amount: "0",
    description: WITH_CATEGORY,
  });
  await chooseDirection(form, "Wydatek");
  await chooseCategory(page, form, "Podkategoria 1", CATEGORY);

  // Zero is refused, and the typed text and the choices stay.
  await form.getByRole("button", { name: "Dodaj transakcję", exact: true }).click();
  await expect(form.getByText("Kwota nie może być równa 0.")).toBeVisible();
  await expect(form.getByLabel("Kwota", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(form.getByLabel("Opis", { exact: true })).toHaveValue(WITH_CATEGORY);
  await expect(form.getByLabel("Konto", { exact: true })).toHaveValue(/.+/);
  await expect(form.getByRole("combobox", { name: "Kategoria" })).toContainText(CATEGORY);

  await form.getByLabel("Kwota", { exact: true }).fill("45,50");
  await addAndOpen(form, page);
  await expect(detailsField(page, "Opis")).toHaveText(WITH_CATEGORY);
  await expect(detailsField(page, "Stan")).toHaveText("Zatwierdzona");
  await expect(detailsField(page, "Źródło")).toHaveText("Dodana ręcznie");
  await expect(detailsField(page, "Konto")).toContainText("Dom");
  const details = page.url();

  await expectMonthExpenses(page, "45,50");

  // A new amount moves onto the one part, so it stays approved.
  await page.goto(details);
  await settings(page).getByLabel("Kwota", { exact: true }).fill("50");
  await settings(page).getByRole("button", { name: "Zapisz ustawienia" }).click();
  await expectToast(page, "Zapisano ustawienia transakcji.", { type: "success" });
  await expect(detailsField(page, "Stan")).toHaveText("Zatwierdzona");
  await expect(settings(page).getByLabel("Kwota", { exact: true })).toHaveValue("50,00");

  await expectMonthExpenses(page, "50,00");
});

test("an inflow without a category waits for its classification", async ({ page }) => {
  await signIn(page);
  const form = await startNew(page, {
    date: `${MONTH}-13`,
    amount: "0",
    description: WITHOUT_CATEGORY,
  });
  await chooseDirection(form, "Wpływ");
  // A refusal keeps the direction: an inflow never becomes an expense.
  await form.getByRole("button", { name: "Dodaj transakcję", exact: true }).click();
  await expect(form.getByText("Kwota nie może być równa 0.")).toBeVisible();
  await expect(form.getByRole("radio", { name: "Wpływ" })).toBeChecked();
  await form.getByLabel("Kwota", { exact: true }).fill("120");
  await addAndOpen(form, page);

  await expect(detailsField(page, "Opis")).toHaveText(WITHOUT_CATEGORY);
  await expect(detailsField(page, "Stan")).toHaveText("Niesklasyfikowana");
  await expect(detailsField(page, "Źródło")).toHaveText("Dodana ręcznie");

  // The same in its settings, and a save shows the direction saved.
  await expect(settings(page).getByRole("radio", { name: "Wpływ" })).toBeChecked();
  await chooseDirection(settings(page), "Wydatek");
  await settings(page).getByLabel("Kwota", { exact: true }).fill("0");
  await settings(page).getByRole("button", { name: "Zapisz ustawienia" }).click();
  await expect(settings(page).getByText("Kwota nie może być równa 0.")).toBeVisible();
  await expect(settings(page).getByRole("radio", { name: "Wydatek" })).toBeChecked();
  await settings(page).getByLabel("Kwota", { exact: true }).fill("120");
  await settings(page).getByRole("button", { name: "Zapisz ustawienia" }).click();
  await expectToast(page, "Zapisano ustawienia transakcji.", { type: "success" });
  await expect(settings(page).getByRole("radio", { name: "Wydatek" })).toBeChecked();
  await page.reload();
  await expect(settings(page).getByRole("radio", { name: "Wydatek" })).toBeChecked();

  await expectMonthExpenses(page, "0,00");
});

test("a transaction added by hand is deleted from its details, the entry kept in the history", async ({
  page,
}) => {
  await signIn(page);
  const form = await startNew(page, {
    date: `${MONTH}-14`,
    amount: "9,99",
    description: TO_DELETE,
  });
  await addAndOpen(form, page);

  const deletion = page.getByRole("form", { name: "Usuwanie transakcji" }).filter({ visible: true });
  const ask = deletion.getByRole("button", { name: "Usuń transakcję", exact: true });
  const keep = deletion.getByRole("button", { name: "Nie usuwaj" });
  const question = deletion.getByRole("group", {
    name: `Usunąć transakcję „${TO_DELETE}”? Tego nie można cofnąć.`,
  });
  await expectEscapeTakesBack({ page, ask, takeBack: keep, question });

  // The same transaction changes in another page, so this one holds an old
  // version and its delete fails.
  const other = await page.context().newPage();
  await other.goto(page.url());
  await settings(other).getByLabel("Kwota", { exact: true }).fill("10");
  await settings(other).getByRole("button", { name: "Zapisz ustawienia" }).click();
  await expectToast(other, "Zapisano ustawienia transakcji.", { type: "success" });
  await other.close();

  // While the delete is held, Escape leaves the question open. In Chromium
  // the focus has left the disabled buttons during the delete, so the pressed
  // Escape reaches <body> and proves only what the user sees; the Escape sent
  // straight to the question reaches its key handler and proves that the
  // handler ignores it while the delete runs (for a browser that keeps the
  // focus on a disabled button).
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const hold = async (route: Route) => {
    const request = route.request();
    if (request.method() === "POST" && request.headers()["next-action"] !== undefined) {
      await released;
    }
    await route.fallback();
  };
  await page.route("**/*", hold);
  await ask.click();
  await deletion.getByRole("button", { name: "Tak, usuń transakcję" }).click();
  await expect(deletion.getByRole("button", { name: "Usuwanie…" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await question.dispatchEvent("keydown", { key: "Escape" });
  await expect(question).toBeVisible();
  release();

  // The failed delete keeps the question, answers with a toast and gives the
  // focus back to "Nie usuwaj", so Escape still takes the question back.
  await expectToast(page, "Transakcja zmieniła się w międzyczasie. Odśwież stronę.", {
    type: "error",
  });
  await expect(question).toBeVisible();
  await page.unroute("**/*", hold);
  await expect(keep).toBeFocused();
  await expectEscapeCloses({ page, ask, question });

  await page.reload();
  await ask.click();
  await expect(deletion.getByText(`Usunąć transakcję „${TO_DELETE}”?`)).toBeVisible();
  await deletion.getByRole("button", { name: "Tak, usuń transakcję" }).click();

  await expect(page).toHaveURL("/transactions");
  // The list says it was deleted, once: a reload shows it no more.
  await expectRedirectToast(page, "Usunięto transakcję.", { type: "success" });
  await page.goto(`/transactions?q=${encodeURIComponent(TO_DELETE)}`);
  await expect(page.getByRole("link", { name: TO_DELETE, exact: true })).toHaveCount(0);

  await page.goto("/history?kind=transaction_deleted");
  await expect(
    page
      .getByRole("table")
      .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
      .locator("tbody tr")
      .first(),
  ).toContainText("Konto: Dom");
});
