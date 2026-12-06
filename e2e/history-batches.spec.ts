import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { fixtureAccounts, fixtureCategories } from "./fixtures/catalog";
import { fixtureHistoryEntries } from "./fixtures/history";
import { password, username } from "./fixtures/test-account";
import { fixtureTransactions } from "./fixtures/transactions";

// The history beyond one transaction, on the E2E data alone: the entry of the
// data migration under its area, a batch of entries made by one decision, and
// an entry about an account instead of a transaction. The IDs of the batch and
// of the account are given by the database, so they are reached by links.
// Only correct sign-ins here: the sign-in throttle is shared by the server.

/** The February entries of the fixtures: the batch and the entry about an account. */
const FEBRUARY = "/history?from=2026-02-01&to=2026-02-28";

/** A valid UUIDv7 that no batch has. */
const NO_BATCH = "019a1b2c-3d4e-7f00-8a00-0000000000b7";

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

// At the desktop width of the project the entries are a table; the cards of a
// phone are hidden, so role queries do not see them.

function historyRows(page: Page): Locator {
  return page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
    .locator("tbody tr");
}

function filterForm(page: Page): Locator {
  return page.getByRole("search", { name: "Filtry historii" });
}

/** The number of entries the page counts. */
async function entryCount(page: Page): Promise<number> {
  const text = await page.getByText(/^Liczba wpisów: \d+$/).textContent();
  return Number(text?.replace(/\D/g, ""));
}

test("the migration area, a batch and an account narrow the history", async ({ page }) => {
  await signIn(page);
  await page.goto("/history");

  await test.step("the migration area shows the one entry of the data migration", async () => {
    await filterForm(page).getByRole("combobox", { name: "Operacja" }).click();
    await page.getByRole("combobox", { name: "Szukaj operacji" }).fill("migr");
    // Found by the name of its area, whose group alone is left.
    await page
      .getByRole("group", { name: "Migracja" })
      .getByRole("option", { name: "Wszystkie w tym obszarze", exact: true })
      .click();
    await expect(filterForm(page).getByRole("combobox", { name: "Operacja" })).toHaveText(
      "Migracja",
    );
    await filterForm(page).getByRole("button", { name: "Pokaż", exact: true }).click();
    await expect(page).toHaveURL("/history?area=migration");

    await expect(historyRows(page)).toHaveCount(1);
    const cells = historyRows(page).first().getByRole("cell");
    // The kind, and its source under it.
    await expect(cells.nth(1)).toContainText("Przeniesiono dane ze starej wersji");
    await expect(cells.nth(1)).toContainText("Migracja");
    await expect(cells.nth(2)).toHaveText("—");
    const categories = fixtureCategories.reduce(
      (sum, root) => sum + 1 + (root.children?.length ?? 0),
      0,
    );
    await expect(cells.nth(3)).toHaveText(
      `Konta: ${fixtureAccounts.length}, kategorie: ${categories}, transakcje: ${fixtureTransactions.length}`,
    );
  });

  await test.step("the link of a batch shows its entries alone", async () => {
    await page.goto(FEBRUARY);
    const batchLinks = historyRows(page).getByRole("link", { name: "Cała partia (2)", exact: true });
    await expect(batchLinks).toHaveCount(2);
    await batchLinks.first().click();
    await expect(page).toHaveURL(/^[^?]*\/history\?batch=[0-9a-f-]{36}$/);
    await expect(page.getByText("Partia: 2 wpisy", { exact: true })).toBeVisible();
    await expect(page.getByText("Liczba wpisów: 2", { exact: true })).toBeVisible();
    await expect(historyRows(page)).toHaveCount(2);
    for (const row of await historyRows(page).all()) {
      await expect(row.getByRole("cell").nth(1)).toContainText("Zatwierdzono podpowiedź");
    }
    await expect(historyRows(page).getByText("bank 1", { exact: true })).toHaveCount(1);
    await expect(historyRows(page).getByText("Dom", { exact: true })).toHaveCount(1);
  });

  await test.step("the whole history drops the batch filter", async () => {
    await page.getByRole("link", { name: "Pokaż całą historię", exact: true }).click();
    await expect(page).toHaveURL("/history");
    await expect(page.getByText("Partia: 2 wpisy", { exact: true })).toHaveCount(0);
    expect(await entryCount(page)).toBeGreaterThanOrEqual(fixtureHistoryEntries.length);
  });

  await test.step("a batch no entry has is named so, without clearing the filters", async () => {
    await page.goto(`/history?batch=${NO_BATCH}`);
    // In the card and as the title of the empty state.
    await expect(page.getByText("Nie ma takiej partii", { exact: true })).toHaveCount(2);
    await expect(
      page.getByText("Historia nie ma wpisów z tej partii. Sprawdź adres albo pokaż całą historię."),
    ).toBeVisible();
    // Only the one of the form: the empty state offers none.
    await expect(page.getByRole("link", { name: "Wyczyść filtry", exact: true })).toHaveCount(1);
    await expect(filterForm(page).getByRole("link", { name: "Wyczyść filtry" })).toHaveCount(1);
  });

  await test.step("an entry about an account leads to the history of the account", async () => {
    await page.goto(FEBRUARY);
    const row = historyRows(page).filter({
      has: page.getByRole("link", { name: "Konto: bank 1", exact: true }),
    });
    await expect(row).toHaveCount(1);
    await expect(row.getByRole("cell").nth(1)).toHaveText("Zmieniono klasyfikację");
    await row.getByRole("link", { name: "Konto: bank 1", exact: true }).click();
    await expect(page).toHaveURL(/^[^?]*\/history\?subject=account%3A[0-9a-f-]{36}$/);
    await expect(page.locator("p").filter({ hasText: /^Konto: bank 1$/ })).toBeVisible();
    await expect(page.getByText("Liczba wpisów: 1", { exact: true })).toBeVisible();
    await expect(historyRows(page)).toHaveCount(1);
  });
});
