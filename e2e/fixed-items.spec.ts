import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";

// The pages of fixed items on the made-up data of e2e/fixtures/. The server
// has no test clock, so the test adds its own item from today (in Poland),
// checks the states that depend on the day on it, and deletes it at its end
// (allowed: it starts in the current month), so the screenshot of the list
// shows only the item of the fixtures. It writes in the current month and the
// next one, which no other spec or screenshot opens with a plan. Only correct
// sign-ins here: the sign-in throttle is shared by the server.

const NBSP = " ";
const NAME = "Pozycja testowa E2E";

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

/** The row of "Podkategoria 2" among the expenses of the budget of `month`. */
async function budgetRow(page: Page, month: string): Promise<Locator> {
  await page.goto(`/budget?month=${month}&currency=PLN`);
  const budget = page.getByRole("region", { name: "Budżet miesiąca" });
  return budget
    .getByRole("region", { name: "Wydatki", exact: true })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: /^Podkategoria 2/ }) });
}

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
    page.getByText("Tej pozycji nie można usunąć, bo miała wystąpienia przed bieżącym miesiącem."),
  ).toBeVisible();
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
    await expect(change.getByRole("status")).toHaveText("Zmiana zapisana.");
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
    await expect(end.getByRole("status")).toHaveText("Data końca zapisana.");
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
    await remove.getByRole("button", { name: "Usuń pozycję", exact: true }).click();
    await remove.getByRole("button", { name: "Tak, usuń pozycję" }).click();
    await expect(page).toHaveURL("/fixed-items");
    await expect(page.getByRole("link", { name: NAME })).toHaveCount(0);

    await page.goto(itemUrl);
    await expect(
      page.getByRole("heading", { name: "Nie znaleziono stałej pozycji" }),
    ).toBeVisible();
  });
});
