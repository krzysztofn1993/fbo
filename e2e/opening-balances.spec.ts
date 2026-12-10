import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";

// The opening balances edited in the "Pula" card of the budget page, reached
// from the items of "Wymaga uwagi" of the month overview where they lead
// there, on the made-up balances of e2e/fixtures/balances.ts: 2024-06 has no
// balance;
// 2026-06 and 2026-08 have a difference of "bank 1" that waits for a decision,
// 2026-10 a balance of "bank 1" entered by hand. Every save appends a history
// entry about "bank 1" or "Dom", so these tests live in a file of their own
// that runs, in name order, after the specs that count the entries of those
// accounts (history-batches.spec.ts) and after the read tests of the month
// overview; no spec after it reads these months. The balances entered are
// deleted again. Only correct sign-ins here: the sign-in throttle is shared by
// the server.

// Polish amounts group digits and separate the currency with a no-break space.
const NBSP = "\u00a0";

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

/** The card "Wymaga uwagi" of the month overview. */
function attention(page: Page): Locator {
  return page
    .getByRole("region", { name: "Przegląd miesiąca" })
    .locator('[data-slot="card"]')
    .filter({ has: page.getByRole("heading", { name: "Wymaga uwagi" }) });
}

/** The budget of the page, the region the pool belongs to. */
function budget(page: Page): Locator {
  return page.getByRole("region", { name: "Budżet miesiąca" });
}

function pool(page: Page): Locator {
  return budget(page).getByRole("region", { name: "Pula", exact: true });
}

/** The value of a line of the sums of the pool. */
function poolValue(page: Page, name: string): Locator {
  return pool(page)
    .getByRole("term")
    .filter({ hasText: new RegExp(`^${name}$`) })
    .locator("xpath=following-sibling::dd[1]");
}

function poolAccount(page: Page, account: string): Locator {
  return pool(page)
    .getByRole("listitem")
    .filter({ has: page.getByText(account, { exact: true }) });
}

/** The amount field of an account in the pool, named with the account. */
function balanceField(page: Page, account: string): Locator {
  return pool(page).getByLabel(`Saldo na 1. dzień miesiąca (PLN): ${account}`, { exact: true });
}


/** Deletes the balance of an account entered by hand, after its question. */
async function deleteBalance(page: Page, account: string, question: string): Promise<void> {
  const row = poolAccount(page, account);
  await row.getByRole("button", { name: `Popraw: ${account}` }).click();
  await row.getByRole("button", { name: "Usuń saldo" }).click();
  await row
    .getByRole("group", { name: question })
    .getByRole("button", { name: "Usuń", exact: true })
    .click();
  await expect(row.getByRole("status")).toHaveText("Usunięto wpisane saldo otwarcia.");
}

test("balances entered in the pool of a month without any are counted in what is left to share out", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/?month=2024-06&currency=PLN&scope=all");

  await test.step("the item of the overview leads to the pool of the budget", async () => {
    const item = attention(page)
      .getByRole("listitem")
      .filter({ hasText: /^Brak salda otwarcia: 2 konta/ });
    const link = item.getByRole("link", { name: "Wpisz w budżecie", exact: true });
    await expect(link).toHaveAttribute("href", "/budget?month=2024-06&currency=PLN#pula");
    await link.click();
    await expect(page).toHaveURL("/budget?month=2024-06&currency=PLN#pula");
  });

  const bank = poolAccount(page, "bank 1");
  const home = poolAccount(page, "Dom");
  await expect(balanceField(page, "bank 1")).toBeVisible();
  await expect(balanceField(page, "Dom")).toBeVisible();
  await expect(poolValue(page, "Do rozdzielenia")).toHaveText("—");

  await test.step("an amount that cannot be read is refused on its field", async () => {
    await balanceField(page, "bank 1").fill("12,34,56");
    await bank.getByRole("button", { name: "Zapisz", exact: true }).click();
    await expect(bank.getByRole("alert")).toHaveText(
      "Wpisz kwotę salda, np. 1 234,56 albo -250,00.",
    );
    await expect(balanceField(page, "bank 1")).toHaveAttribute("aria-invalid", "true");
    await expect(balanceField(page, "bank 1")).toHaveValue("12,34,56");
    await expect(bank.getByText("brak salda", { exact: true })).toBeVisible();
  });

  await test.step("with one balance, what is left stays unknown and names the other account", async () => {
    await balanceField(page, "bank 1").fill("1 234,56");
    await bank.getByRole("button", { name: "Zapisz", exact: true }).click();
    await expect(bank.getByRole("status")).toHaveText("Zapisano saldo otwarcia.");
    // The field went away with the first balance: the focus goes to the button that opens it.
    await expect(bank.getByRole("button", { name: "Popraw: bank 1" })).toBeFocused();
    await expect(bank.getByText("wpisane", { exact: true })).toBeVisible();
    await expect(bank.getByText(zl("1 234,56"), { exact: true })).toBeVisible();
    await expect(poolValue(page, "Do rozdzielenia")).toHaveText("—");
    await expect(
      pool(page).getByText("Brak salda na 1. dzień: konto Dom", { exact: true }),
    ).toBeVisible();
  });

  await test.step("with both, what is left is their sum, as the month has no plan", async () => {
    await balanceField(page, "Dom").fill("100,00");
    await home.getByRole("button", { name: "Zapisz", exact: true }).click();
    await expect(home.getByRole("status")).toHaveText("Zapisano saldo otwarcia.");
    await expect(poolValue(page, "Saldo na 1. dzień")).toHaveText(zl("1 334,56"));
    await expect(poolValue(page, "Do rozdzielenia")).toHaveText(zl("1 334,56"));
    await expect(pool(page).getByText(/^Brak salda/)).toHaveCount(0);
  });

  await test.step("deleted after their question, the accounts are without a balance again", async () => {
    const question = "Usunąć wpisane saldo? Konto będzie bez salda.";
    await deleteBalance(page, "bank 1", question);
    // The field is open again, empty, and takes the focus of the vanished "Usuń".
    await expect(balanceField(page, "bank 1")).toBeFocused();
    await expect(balanceField(page, "bank 1")).toHaveValue("");
    await expect(poolValue(page, "Do rozdzielenia")).toHaveText("—");
    await deleteBalance(page, "Dom", question);
    await expect(balanceField(page, "Dom")).toBeFocused();
    await expect(home.getByText("brak salda", { exact: true })).toBeVisible();
    await expect(poolValue(page, "Saldo na 1. dzień")).toHaveText("—");
    await expect(poolValue(page, "Do rozdzielenia")).toHaveText("—");
  });
});

test("\"Zostaw wpisane\" in the pool keeps the stored balance and its difference", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/?month=2026-06&currency=PLN&scope=all");
  await attention(page)
    .getByRole("link", { name: "Rozstrzygnij w budżecie: bank 1", exact: true })
    .click();
  await expect(page).toHaveURL("/budget?month=2026-06&currency=PLN#pula");

  const bank = poolAccount(page, "bank 1");
  await expect(bank).toContainText(
    `Wyliczone: ${zl("16 491,44")}, różnica: ${zl("-491,44")}. Różnica czeka na decyzję.`,
  );
  await expect(
    pool(page).getByText("1 konto ma nierozstrzygniętą różnicę salda", { exact: true }),
  ).toBeVisible();

  await bank.getByRole("button", { name: "Zostaw wpisane: bank 1" }).click();
  // The buttons went away: the row says what was decided and takes the focus.
  const status = bank.getByRole("status");
  await expect(status).toHaveText("Zostawiono wpisane saldo.");
  await expect(status).toBeFocused();
  await expect(bank.getByRole("button", { name: /^Przyjmij wyliczone/ })).toHaveCount(0);
  await expect(bank).toContainText("Różnica zostawiona.");
  await expect(bank.getByText(zl("16 000,00"), { exact: true })).toBeVisible();
  await expect(pool(page).getByText(/nierozstrzygniętą różnicę salda/)).toHaveCount(0);
});

test("\"Przyjmij wyliczone\" in the pool takes the computed balance as the stored one", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/budget?month=2026-08&currency=PLN");

  const bank = poolAccount(page, "bank 1");
  await expect(bank.getByText(zl("17 000,00"), { exact: true })).toBeVisible();
  await expect(bank).toContainText(`Wyliczone: ${zl("16 000,00")}`);

  await bank.getByRole("button", { name: "Przyjmij wyliczone: bank 1" }).click();
  const status = bank.getByRole("status");
  await expect(status).toHaveText("Przyjęto wyliczone saldo.");
  await expect(status).toBeFocused();
  await expect(bank.getByText("wpisane", { exact: true })).toBeVisible();
  await expect(bank.getByText(zl("16 000,00"), { exact: true })).toBeVisible();
  await expect(bank).not.toContainText("Wyliczone:");
  await expect(pool(page).getByText(/nierozstrzygniętą różnicę salda/)).toHaveCount(0);
});

test("a balance entered by hand is deleted in the pool after its question and computed again", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/budget?month=2026-10&currency=PLN");

  const bank = poolAccount(page, "bank 1");
  await expect(bank.getByText("wpisane", { exact: true })).toBeVisible();
  await expect(bank.getByText(zl("15 000,00"), { exact: true })).toBeVisible();
  const before = await poolValue(page, "Do rozdzielenia").textContent();

  await bank.getByRole("button", { name: "Popraw: bank 1" }).click();
  await bank.getByRole("button", { name: "Usuń saldo" }).click();
  const question = bank.getByRole("group", {
    name: "Usunąć wpisane saldo? Saldo będzie wyliczane z sierpnia 2026.",
  });
  // The question takes the focus to "Anuluj", which keeps the balance and
  // gives the focus back to "Usuń saldo".
  await expect(question.getByRole("button", { name: "Anuluj" })).toBeFocused();
  await question.getByRole("button", { name: "Anuluj" }).click();
  await expect(question).toHaveCount(0);
  await expect(bank.getByRole("button", { name: "Usuń saldo" })).toBeFocused();
  await bank.getByRole("button", { name: "Usuń saldo" }).click();
  await question.getByRole("button", { name: "Usuń", exact: true }).click();

  await expect(bank.getByRole("status")).toHaveText("Usunięto wpisane saldo otwarcia.");
  await expect(bank.getByText("wyliczone z sierpnia 2026", { exact: true })).toBeVisible();
  await expect(bank.getByRole("button", { name: "Wpisz saldo: bank 1" })).toBeFocused();
  await expect(poolValue(page, "Do rozdzielenia")).not.toHaveText(before ?? "");
});
