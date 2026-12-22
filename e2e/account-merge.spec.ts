import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";
import { expectToast } from "./toast";

// The merge of one account into another of the same currency. The test adds
// two accounts of its own, moves one fixture of "Dom" to the first, merges it
// into the second and checks where the transaction and the history went; then
// it moves the fixture back to "Dom" and deletes the account it merged into,
// so the other files and the screenshots see the fixtures only. The history
// entries stay, recorded today, outside the months the other files open. Only
// correct sign-ins here: the sign-in throttle is shared by the server. A page
// left by a link stays in the document, hidden, so the locators take the
// visible one.

const SOURCE = "Konto do scalenia";
const TARGET = "Konto po scaleniu";
/** A fixture of "Dom", approved. */
const MOVED = "Ten sam dzień, wcześniej w źródle";
const MOVED_LIST = `/transactions?q=${encodeURIComponent(MOVED)}`;

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/** The field labelled `label` on the page shown. */
function field(page: Page, label: string): Locator {
  return page.getByLabel(label, { exact: true }).filter({ visible: true });
}

/** The rows of the table of accounts, below its header. */
function accountRows(page: Page): Locator {
  return page
    .getByRole("table")
    .filter({ visible: true })
    .getByRole("row")
    .filter({ has: page.getByRole("cell") });
}

/** The account of the moved fixture in the table of transactions. */
function movedAccount(page: Page): Locator {
  return page
    .getByRole("table")
    .locator("tbody tr")
    .filter({ has: page.getByRole("link", { name: MOVED, exact: true }) })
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

/** Adds a personal bank account in PLN of `person`. */
async function addAccount(page: Page, name: string, person: string): Promise<void> {
  await page.goto("/accounts/new");
  await field(page, "Nazwa").fill(name);
  await field(page, "Osoba").selectOption({ label: person });
  await page.getByRole("button", { name: "Dodaj konto" }).click();
  await expect(page).toHaveURL("/accounts");
  await expect(accountRows(page).filter({ hasText: name })).toHaveCount(1);
}

/** Moves the fixture to `target` (an option of the confirmation of a move). */
async function moveFixture(page: Page, target: string): Promise<void> {
  await page.goto(MOVED_LIST);
  await page.getByRole("button", { name: "Wszystkie z filtra (1)" }).click();
  await page.getByRole("link", { name: "Przenieś na konto…" }).click();
  const form = page.getByRole("form", { name: "Przeniesienie na inne konto" });
  await form.getByLabel("Konto docelowe").selectOption({ label: target });
  await form.getByRole("button", { name: "Przenieś", exact: true }).click();
  await expectToast(page, /^Przeniesiono/, { type: "success" });
}

/** Deletes the account `name` when it is there; it must have no transactions. */
async function deleteAccountIfThere(page: Page, name: string): Promise<void> {
  await page.goto("/accounts");
  await expect(page.getByRole("heading", { level: 1, name: "Konta" })).toBeVisible();
  await expect(accountRows(page).first()).toBeVisible();
  if ((await accountRows(page).filter({ hasText: name }).count()) === 0) {
    return;
  }
  await page.getByRole("link", { name: `Edytuj: ${name}` }).click();
  await page.getByRole("button", { name: "Usuń", exact: true }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "Tak, usuń konto" }).click();
  await expect(page).toHaveURL("/accounts");
  await expect(accountRows(page).filter({ hasText: name })).toHaveCount(0);
}

test("an account merged into another leaves its transactions and its history to it", async ({
  page,
}) => {
  await signIn(page);
  try {
    await addAccount(page, SOURCE, "Wspólne");
    await addAccount(page, TARGET, "osoba B");
    await moveFixture(page, `${SOURCE} — Prywatne, Wspólne`);
    await expect(movedAccount(page)).toHaveText(SOURCE);

    // From the edit page of the account to its merge page.
    await page.goto("/accounts");
    await page.getByRole("link", { name: `Edytuj: ${SOURCE}` }).click();
    await page.getByRole("link", { name: "Scal z…" }).click();
    await expect(page).toHaveURL(/\/accounts\/[0-9a-f-]{36}\/merge$/);
    await expect(page.getByRole("heading", { level: 1, name: "Scalanie kont" })).toBeVisible();

    // Only the other accounts in PLN; the preview comes with the choice.
    const choice = page.getByRole("form", { name: "Wybór konta docelowego" });
    const target = choice.getByLabel("Konto docelowe");
    await expect(target.locator("option")).toHaveText([
      "Wybierz konto…",
      "bank 1 — Prywatne, osoba A",
      "Dom — Prywatne, Wspólne",
      `${TARGET} — Prywatne, osoba B`,
    ]);
    await target.selectOption({ label: `${TARGET} — Prywatne, osoba B` });
    await choice.getByRole("button", { name: "Pokaż skutki" }).click();
    await expect(page).toHaveURL(/\/merge\?target=[0-9a-f-]{36}$/);

    const merge = page.getByRole("form", { name: "Scalenie kont" });
    const count = (name: string) =>
      merge
        .locator("dl > div")
        .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
        .locator("dd");
    await expect(count("Do przeniesienia")).toHaveText("1");
    await expect(count("Zatwierdzone")).toHaveText("1");
    await expect(count("Przyjmą zakres „Prywatne”")).toHaveText("0");
    await expect(count("Przyjmą osobę „osoba B”")).toHaveText("1");
    await expect(merge.getByText("Scalenia nie da się cofnąć")).toBeVisible();
    await merge.getByRole("button", { name: "Scal konta" }).click();

    // The source is gone from the accounts, and its transaction is on the target.
    await expect(page).toHaveURL("/accounts");
    await expectToast(page, `Połączono konto „${SOURCE}” z „${TARGET}”.`, { type: "success" });
    await expect(accountRows(page).filter({ hasText: TARGET })).toHaveCount(1);
    await expect(accountRows(page).filter({ hasText: SOURCE })).toHaveCount(0);
    await page.goto(MOVED_LIST);
    await expect(movedAccount(page)).toHaveText(TARGET);

    // One entry for the merge; the history names the target for the source.
    await page.goto("/history?kind=account_merged");
    const entry = historyRows(page).first();
    await expect(entry.getByText(`Konto: ${SOURCE} → ${TARGET}`)).toBeVisible();
    await expect(entry.getByText("Przeniesione transakcje: 1")).toBeVisible();
    await expect(entry.getByRole("link", { name: /^Konto: / })).toHaveText([`Konto: ${TARGET}`]);
    await entry.getByRole("link", { name: `Konto: ${TARGET}` }).click();
    await expect(page).toHaveURL(/\/history\?subject=account(%3A|:)[0-9a-f-]{36}$/);
    // The move to the source, from before the merge, is in the history of the target.
    await expect(
      historyRows(page).filter({ hasText: "Przeniesiono na inne konto" }).first(),
    ).toContainText(`Konto: Dom → ${TARGET}`);
  } finally {
    await page.goto(MOVED_LIST);
    if ((await movedAccount(page).textContent()) !== "Dom") {
      await moveFixture(page, "Dom — Prywatne, Wspólne");
    }
    await deleteAccountIfThere(page, TARGET);
    await deleteAccountIfThere(page, SOURCE);
  }
  await page.goto(MOVED_LIST);
  await expect(movedAccount(page)).toHaveText("Dom");
});
