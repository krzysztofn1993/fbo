import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";
import { expectRedirectToast, expectToast } from "./toast";

// The move of transactions to another account of the same currency: many from
// the list (chosen on its page, or every one of its filter) after the
// confirmation page, and one in the settings card of its details. The fixtures
// moved are on the personal account "Dom" of the starter person "Wspólne";
// each test puts them back on it, so the other files and the screenshots see
// the fixtures only. The history entries of the moves stay, recorded today,
// outside the months the other files open. Only correct sign-ins here: the
// sign-in throttle is shared by the server. A page left by a link stays in the
// document, hidden, so the locators take the visible one.

/** The two fixtures booked on 2026-03-15 on "Dom", both approved. */
const SAME_DAY = "Ten sam dzień";
const SAME_DAY_LIST = `/transactions?q=${encodeURIComponent(SAME_DAY)}`;
const EARLIER = "Ten sam dzień, wcześniej w źródle";
const LATER = "Ten sam dzień, później w źródle";
const BACK_HOME = "Dom — Prywatne, Wspólne";

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/** The checkbox of a transaction on the list, by its description. */
function rowCheckbox(page: Page, description: string): Locator {
  return page
    .getByRole("checkbox", { name: new RegExp(`^Zaznacz: ${description} \\(`) })
    .filter({ visible: true });
}

/** The account of a transaction in the table, by its description. */
function rowAccount(page: Page, description: string): Locator {
  return page
    .getByRole("table")
    .locator("tbody tr")
    .filter({ has: page.getByRole("link", { name: description, exact: true }) })
    .getByRole("cell")
    .nth(3);
}

/** The entries of the history at the desktop width, where they are a table. */
function historyRows(page: Page): Locator {
  return page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
    .locator("tbody tr");
}

function confirmation(page: Page): Locator {
  return page.getByRole("form", { name: "Przeniesienie na inne konto" });
}

/**
 * Moves every transaction of the list at `listUrl` to `target` (an option of
 * the confirmation) and waits for the list with its toast.
 */
async function moveAllOfFilter(page: Page, listUrl: string, target: string): Promise<void> {
  await page.goto(listUrl);
  await page.getByRole("button", { name: /^Wszystkie z filtra \(\d+\)$/ }).click();
  await page.getByRole("link", { name: "Przenieś na konto…" }).click();
  await expect(page).toHaveURL(/\/transactions\/move\?.*all=1$/);
  await confirmation(page).getByLabel("Konto docelowe").selectOption({ label: target });
  await confirmation(page).getByRole("button", { name: "Przenieś", exact: true }).click();
  await expectToast(page, /^Przeniesiono/, { type: "success" });
}

test("transactions chosen on the list, then every one of the filter, move to another account", async ({
  page,
}) => {
  await signIn(page);
  try {
    await page.goto(SAME_DAY_LIST);
    await expect(page.getByText("Liczba transakcji: 2")).toBeVisible();
    const bar = page.getByRole("group", { name: "Zaznaczone transakcje" });
    await expect(bar.getByRole("link", { name: "Przenieś na konto…" })).toHaveCount(0);
    await expect(bar.getByRole("button", { name: "Przenieś na konto…" })).toBeDisabled();

    await rowCheckbox(page, EARLIER).check();
    await rowCheckbox(page, LATER).check();
    await expect(bar.getByText("Zaznaczone: 2")).toBeVisible();
    await bar.getByRole("link", { name: "Przenieś na konto…" }).click();

    await expect(page).toHaveURL(/\/transactions\/move\?q=.*&id=[0-9a-f-]{36}&id=[0-9a-f-]{36}$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Przeniesienie na inne konto" }),
    ).toBeVisible();
    await expect(page.getByText("Wybrano 2 transakcje")).toBeVisible();
    const target = confirmation(page).getByLabel("Konto docelowe");
    // Only the accounts of the currency of the transactions.
    await expect(target.locator("option")).toHaveText([
      "Wybierz konto…",
      "bank 1 — Prywatne, osoba A",
      "Dom — Prywatne, Wspólne",
    ]);
    await target.selectOption({ label: "bank 1 — Prywatne, osoba A" });
    const impact = (name: string) =>
      confirmation(page)
        .locator("dl > div")
        .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
        .locator("dd");
    await expect(impact("Do przeniesienia")).toHaveText("2");
    await expect(impact("Przyjmą osobę „osoba A”")).toHaveText("2");
    await expect(impact("Przyjmą zakres „Prywatne”")).toHaveText("0");
    await expect(
      confirmation(page).getByText(
        "Sumy zatwierdzonych miesięcy się nie zmienią: żadna zatwierdzona transakcja nie zmieni zakresu.",
      ),
    ).toBeVisible();
    await confirmation(page).getByRole("button", { name: "Przenieś", exact: true }).click();

    // Back on the list with its filter only, and a toast says what was moved,
    // once: a reload shows it no more.
    await expect(page).toHaveURL(/\/transactions\?q=[^&]*$/);
    await expectRedirectToast(page, "Przeniesiono 2 transakcje na konto „bank 1”.", {
      type: "success",
    });
    await expect(rowAccount(page, EARLIER)).toHaveText("bank 1");
    await expect(rowAccount(page, LATER)).toHaveText("bank 1");

    // Each moved transaction has its entry, both in one batch.
    await page.getByRole("link", { name: EARLIER, exact: true }).click();
    await page.getByRole("link", { name: "Historia tej transakcji" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Historia zmian" })).toBeVisible();
    const latest = historyRows(page).first();
    await expect(latest.getByRole("cell").nth(1)).toContainText("Przeniesiono na inne konto");
    await expect(latest.getByText("Konto: Dom → bank 1")).toBeVisible();
    await expect(latest.getByRole("link", { name: "Cała partia (2)" })).toBeVisible();

    // Every transaction of the filter goes back.
    await moveAllOfFilter(page, SAME_DAY_LIST, BACK_HOME);
    await expectToast(page, "Przeniesiono 2 transakcje na konto „Dom”.", { type: "success" });
    await expect(rowAccount(page, EARLIER)).toHaveText("Dom");
    await expect(rowAccount(page, LATER)).toHaveText("Dom");
  } finally {
    // Only when a step failed before they were back: with all of them on "Dom" there is nothing to move.
    await page.goto(SAME_DAY_LIST);
    const accounts = await page
      .getByRole("table")
      .locator("tbody tr td:nth-child(4)")
      .allTextContents();
    if (accounts.some((account) => account !== "Dom")) {
      await moveAllOfFilter(page, SAME_DAY_LIST, BACK_HOME);
    }
  }
  await expect(rowAccount(page, EARLIER)).toHaveText("Dom");
  await expect(rowAccount(page, LATER)).toHaveText("Dom");
});

test("an account chosen for some transactions and cancelled does not wait for others", async ({
  page,
}) => {
  await signIn(page);
  await page.goto(SAME_DAY_LIST);
  const bar = page.getByRole("group", { name: "Zaznaczone transakcje" }).filter({ visible: true });
  const target = confirmation(page).filter({ visible: true }).getByLabel("Konto docelowe");
  await rowCheckbox(page, EARLIER).check();
  await bar.getByRole("link", { name: "Przenieś na konto…" }).click();
  await expect(page).toHaveURL(/\/transactions\/move\?/);
  await target.selectOption({ label: "bank 1 — Prywatne, osoba A" });
  await expect(confirmation(page).getByText("Do przeniesienia")).toBeVisible();
  await page.getByRole("link", { name: "Anuluj" }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/transactions\?q=[^&]*$/);

  await rowCheckbox(page, EARLIER).uncheck();
  await rowCheckbox(page, LATER).check();
  await bar.getByRole("link", { name: "Przenieś na konto…" }).click();
  await expect(page).toHaveURL(/\/transactions\/move\?/);
  await expect(target).toHaveValue("");
  await expect(
    confirmation(page).filter({ visible: true }).getByRole("button", { name: "Przenieś", exact: true }),
  ).toBeDisabled();
});

test("a selection in two currencies is not moved, and the page narrows it to each", async ({
  page,
}) => {
  await signIn(page);
  // "Wydatek w euro" (EUR) and "Do sprawdzenia" (PLN).
  await page.goto("/transactions/move?from=2026-03-05&to=2026-03-06&all=1");
  await expect(page.getByText("Wybrane transakcje mają różne waluty: EUR, PLN")).toBeVisible();
  await expect(confirmation(page)).toHaveCount(0);
  await page.getByRole("link", { name: "Pokaż tylko PLN (1)" }).click();
  await expect(page).toHaveURL("/transactions?from=2026-03-05&to=2026-03-06&currency=PLN");
  await expect(page.getByText("Liczba transakcji: 1")).toBeVisible();
});

/** The value of a field of the summary of the details, by its exact name. */
function detailsField(page: Page, name: string): Locator {
  return page
    .locator("dl > div")
    .filter({ visible: true })
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
    .locator("dd");
}

function settings(page: Page): Locator {
  return page.getByRole("form", { name: "Ustawienia transakcji" }).filter({ visible: true });
}

const REFUND = "Zwrot za zakupy";

async function openRefund(page: Page): Promise<void> {
  await page.goto(`/transactions?q=${encodeURIComponent(REFUND)}`);
  await page.getByRole("link", { name: REFUND, exact: true }).click();
  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]{36}\?q=/);
  await expect(detailsField(page, "Opis")).toHaveText(REFUND);
}

test("one transaction moves to another account in its settings", async ({ page }) => {
  await signIn(page);
  await openRefund(page);
  await expect(detailsField(page, "Konto")).toHaveText("Dom (Prywatne)");
  const account = settings(page).getByLabel("Konto", { exact: true });

  try {
    // Only the accounts of its currency; "Jak konto" follows the account chosen.
    await expect(account.locator("option")).toHaveText(["bank 1", "Dom"]);
    await account.selectOption({ label: "bank 1" });
    await expect(
      settings(page).getByLabel("Osoba", { exact: true }).locator("option").first(),
    ).toHaveText("Jak konto (osoba A)");
    await settings(page).getByRole("button", { name: "Zapisz ustawienia" }).click();
    await expectToast(page, "Zapisano ustawienia transakcji.", { type: "success" });
    await expect(detailsField(page, "Konto")).toHaveText("bank 1 (Prywatne)");
    await expect(detailsField(page, "Osoba")).toHaveText("osoba A (jak konto)");

    await page.getByRole("link", { name: "Historia tej transakcji" }).click();
    const latest = historyRows(page).first();
    await expect(latest.getByRole("cell").nth(1)).toContainText("Przeniesiono na inne konto");
    await expect(latest.getByText("Konto: Dom → bank 1")).toBeVisible();
    await expect(latest.getByRole("link", { name: /^Cała partia/ })).toHaveCount(0);
  } finally {
    await openRefund(page);
    await settings(page).getByLabel("Konto", { exact: true }).selectOption({ label: "Dom" });
    await settings(page).getByRole("button", { name: "Zapisz ustawienia" }).click();
    await expectToast(page, /^(Zapisano ustawienia transakcji\.|Bez zmian)/, { type: "success" });
  }
  await expect(detailsField(page, "Konto")).toHaveText("Dom (Prywatne)");
});
