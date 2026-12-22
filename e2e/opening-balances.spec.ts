import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { openingBalances } from "../src/lib/db/schema.ts";
import { expectEscapeTakesBack } from "./delete-question";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { expectToast, toast } from "./toast";

// The opening balances edited in the "Pula" card of the budget page, reached
// from the items of "Wymaga uwagi" of the month overview where they lead
// there, on the made-up balances of e2e/fixtures/balances.ts: 2024-03 and
// 2024-06 have no balance (2024-03 also no plan, for the open plan editor);
// 2026-06 and 2026-08 have a difference of "bank 1" that waits for a decision,
// 2026-10 a balance of "bank 1" entered by hand. Every save appends a history
// entry about "bank 1" or "Dom", so these tests live in a file of their own
// that runs, in name order, after the specs that count the entries of those
// accounts (history-batches.spec.ts) and after the read tests of the month
// overview; no spec after it reads these months. The balances entered are
// deleted again, and after each test, failed or not, the balances of the
// months without any in the fixtures are deleted in the database, so a test
// that fails midway leaves no balance that turns the later months of 2024
// into computed ones for the screenshots. Only correct sign-ins here: the
// sign-in throttle is shared by the server.

/** The months the tests enter balances in; the fixtures have none there. */
const ENTERED_MONTHS = ["2024-03-01", "2024-06-01"];

let databasePool: pg.Pool | undefined;

test.afterEach(async () => {
  databasePool ??= new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
  await drizzle(databasePool)
    .delete(openingBalances)
    .where(inArray(openingBalances.monthStart, ENTERED_MONTHS));
});

test.afterAll(async () => {
  await databasePool?.end();
});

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

/** The editor of the plan, once open. */
function editor(page: Page): Locator {
  return budget(page).getByRole("form", { name: "Edycja planu" });
}

/** An item of the editor, by its place in the draft. */
function item(page: Page, number: number): Locator {
  return editor(page).getByRole("group", { name: `Pozycja ${number}`, exact: true });
}

/** Chooses `option` in the category field of `row`, found by typing `fragment` into its search. */
async function chooseCategory(row: Locator, fragment: string, option: string): Promise<void> {
  const page = row.page();
  await row.getByRole("combobox", { name: /^Kategoria/ }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill(fragment);
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(row.getByRole("combobox", { name: /^Kategoria/ })).toContainText(option);
}

/** Adds an item in the section `name` of the editor: the next number in the draft. */
async function addItem(page: Page, name: "Wpływy" | "Wydatki"): Promise<void> {
  await editor(page)
    .getByRole("region", { name, exact: true })
    .getByRole("button", { name: "Dodaj pozycję" })
    .click();
}

/**
 * Expects a success toast with `text`, which may also be the toast of another
 * account's form still open from a moment ago: each form has its own toast.
 */
async function expectSuccessToast(page: Page, text: string): Promise<void> {
  const found = toast(page, text).first();
  await expect(found).toBeVisible();
  await expect(found).toHaveAttribute("data-type", "success");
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
  await expectSuccessToast(page, "Usunięto wpisane saldo otwarcia.");
}

/** The links of the month overview that lead to the "Pula" card of the budget. */
const POOL_LINKS = [
  { overview: "/?month=2026-03&currency=PLN&scope=all", name: "Edytuj salda w budżecie" },
  { overview: "/?month=2024-06&currency=PLN&scope=all", name: "Wpisz w budżecie" },
  { overview: "/?month=2026-06&currency=PLN&scope=all", name: "Rozstrzygnij w budżecie: bank 1" },
] as const;

/** How far below the top of the viewport the card may start: its scroll margin and a little. */
const NEAR_TOP = 48;

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 720 },
]) {
  test(`each link to the pool ends with the card at the top, at ${viewport.width} px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await signIn(page);
    for (const link of POOL_LINKS) {
      await test.step(link.name, async () => {
        await page.goto(link.overview);
        const month = new URL(link.overview, "http://x").searchParams.get("month");
        await page.getByRole("link", { name: link.name, exact: true }).click();
        await expect(page).toHaveURL(`/budget?month=${month}&currency=PLN#pula`);
        await expect(pool(page)).toBeInViewport();
        // Polled until a smooth scroll ends; the browser alone stops at the end of the skeleton.
        await expect
          .poll(async () => (await pool(page).boundingBox())?.y ?? -1)
          .toBeGreaterThanOrEqual(0);
        await expect
          .poll(async () => (await pool(page).boundingBox())?.y ?? -1)
          .toBeLessThanOrEqual(NEAR_TOP);
      });
    }
  });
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
    await expect(pool(page)).toBeInViewport();
  });

  const bank = poolAccount(page, "bank 1");
  const home = poolAccount(page, "Dom");
  await expect(balanceField(page, "bank 1")).toBeVisible();
  await expect(balanceField(page, "Dom")).toBeVisible();
  await expect(poolValue(page, "Do rozdzielenia")).toHaveText("—");

  await test.step("an amount that cannot be read is refused on its field", async () => {
    await balanceField(page, "bank 1").fill("12,34,56");
    await bank.getByRole("button", { name: "Zapisz", exact: true }).click();
    await expect(
      bank.getByText("Wpisz kwotę salda, np. 1 234,56 albo -250,00.", { exact: true }),
    ).toBeVisible();
    await expect(balanceField(page, "bank 1")).toHaveAccessibleDescription(
      /^Wpisz kwotę salda, np\. 1 234,56 albo -250,00\./,
    );
    await expectToast(page, "Wpisz kwotę salda, np. 1 234,56 albo -250,00.", { type: "error" });
    await expect(balanceField(page, "bank 1")).toHaveAttribute("aria-invalid", "true");
    await expect(balanceField(page, "bank 1")).toHaveValue("12,34,56");
    await expect(bank.getByText("brak salda", { exact: true })).toBeVisible();
  });

  await test.step("with one balance, what is left stays unknown and names the other account", async () => {
    await balanceField(page, "bank 1").fill("1 234,56");
    await bank.getByRole("button", { name: "Zapisz", exact: true }).click();
    await expectToast(page, "Zapisano saldo otwarcia.", { type: "success" });
    // The field went away with the first balance: the focus goes to the button that opens it.
    await expect(bank.getByRole("button", { name: "Popraw: bank 1" })).toBeFocused();
    await expect(bank.getByText("wpisane", { exact: true })).toBeVisible();
    await expect(bank.getByText(zl("1 234,56"), { exact: true })).toBeVisible();
    await expect(poolValue(page, "Do rozdzielenia")).toHaveText("—");
    await expect(
      pool(page).getByText("Brak salda na 1. dzień: konto Dom", { exact: true }),
    ).toBeVisible();
  });

  await test.step("the next month is computed from it", async () => {
    await page.goto("/budget?month=2024-07&currency=PLN");
    await expect(bank.getByText("wyliczone z czerwca 2024", { exact: true })).toBeVisible();
    await expect(bank.getByText(zl("1 234,56"), { exact: true })).toBeVisible();
    await page.goto("/budget?month=2024-06&currency=PLN");
    await expect(bank.getByText("wpisane", { exact: true })).toBeVisible();
  });

  await test.step("with both, what is left is their sum, as the month has no plan", async () => {
    await balanceField(page, "Dom").fill("100,00");
    await home.getByRole("button", { name: "Zapisz", exact: true }).click();
    await expectToast(page, "Zapisano saldo otwarcia.", { type: "success" });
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
  await expect(pool(page)).toBeInViewport();

  const bank = poolAccount(page, "bank 1");
  await expect(bank).toContainText(
    `Wyliczone: ${zl("16 491,44")}, różnica: ${zl("-491,44")}. Różnica czeka na decyzję.`,
  );
  await expect(
    pool(page).getByText("1 konto ma nierozstrzygniętą różnicę salda", { exact: true }),
  ).toBeVisible();

  await bank.getByRole("button", { name: "Zostaw wpisane: bank 1" }).click();
  // The buttons went away: a toast says what was decided and the name of the
  // account takes the focus.
  await expectToast(page, "Zostawiono wpisane saldo.", { type: "success" });
  await expect(bank.getByText("bank 1", { exact: true })).toBeFocused();
  await expect(bank.getByRole("button", { name: /^Przyjmij wyliczone/ })).toHaveCount(0);
  await expect(bank).toContainText("Różnica zostawiona.");
  await expect(bank.getByText(zl("16 000,00"), { exact: true })).toBeVisible();
  await expect(pool(page).getByText(/nierozstrzygniętą różnicę salda/)).toHaveCount(0);

  // The overview no longer asks about it.
  await page.goto("/?month=2026-06&currency=PLN&scope=all");
  await expect(attention(page)).toBeVisible();
  await expect(
    attention(page).getByRole("link", { name: "Rozstrzygnij w budżecie: bank 1" }),
  ).toHaveCount(0);
});

test("a balance moved over from the old version is corrected in the pool, never deleted", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/budget?month=2026-03&currency=PLN");

  const bank = poolAccount(page, "bank 1");
  await expect(bank.getByText("przeniesione", { exact: true })).toBeVisible();
  await bank.getByRole("button", { name: "Popraw: bank 1" }).click();
  await expect(balanceField(page, "bank 1")).toHaveValue("9750,00");
  await expect(bank.getByRole("button", { name: "Usuń saldo" })).toHaveCount(0);
  await bank.getByRole("button", { name: "Anuluj" }).click();
  await expect(balanceField(page, "bank 1")).toHaveCount(0);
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
  await expectToast(page, "Przyjęto wyliczone saldo.", { type: "success" });
  await expect(bank.getByText("bank 1", { exact: true })).toBeFocused();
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
  // Escape takes it back as "Anuluj" does.
  await expectEscapeTakesBack({
    page,
    ask: bank.getByRole("button", { name: "Usuń saldo" }),
    takeBack: question.getByRole("button", { name: "Anuluj" }),
    question,
  });
  await bank.getByRole("button", { name: "Usuń saldo" }).click();
  await question.getByRole("button", { name: "Usuń", exact: true }).click();

  await expectToast(page, "Usunięto wpisane saldo otwarcia.", { type: "success" });
  await expect(bank.getByText("wyliczone z sierpnia 2026", { exact: true })).toBeVisible();
  await expect(bank.getByRole("button", { name: "Wpisz saldo: bank 1" })).toBeFocused();
  await expect(poolValue(page, "Do rozdzielenia")).not.toHaveText(before ?? "");
});

test("balances saved in the pool of the open plan editor keep the draft and count it", async ({
  page,
}) => {
  // A balance form keeps the draft: no question of the app or the browser
  // may come before its save. One that comes is dismissed and fails the test.
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await signIn(page);
  // No balance of either account comes before 2025, and the month has no plan.
  await page.goto("/budget?month=2024-03&currency=PLN");

  await test.step("a changed draft", async () => {
    await budget(page).getByRole("button", { name: "Zaplanuj" }).click();
    await expect(budget(page).getByRole("heading", { name: "Edycja planu" })).toBeFocused();
    await addItem(page, "Wydatki");
    await chooseCategory(item(page, 1), "podkategoria 1", "Kategoria B / Podkategoria 1");
    await item(page, 1).getByLabel("Kwota planu").fill("300,00");
    await expect(pool(page)).toContainText("Liczona ze szkicu");
    await expect(poolValue(page, "Plan wydatków")).toHaveText(zl("-300,00"));
    await expect(poolValue(page, "Do rozdzielenia")).toHaveText("—");
  });

  await test.step("both balances saved in the pool of the draft", async () => {
    await balanceField(page, "bank 1").fill("1 000,00");
    await poolAccount(page, "bank 1").getByRole("button", { name: "Zapisz", exact: true }).click();
    await expectToast(page, "Zapisano saldo otwarcia.", { type: "success" });
    await balanceField(page, "Dom").fill("200,00");
    await poolAccount(page, "Dom").getByRole("button", { name: "Zapisz", exact: true }).click();
    await expectSuccessToast(page, "Zapisano saldo otwarcia.");
  });

  await test.step("the pool counts the new balances with the draft, which is kept", async () => {
    await expect(poolValue(page, "Saldo na 1. dzień")).toHaveText(zl("1 200,00"));
    await expect(poolValue(page, "Plan wpływów")).toHaveText(zl("0,00"));
    await expect(poolValue(page, "Plan wydatków")).toHaveText(zl("-300,00"));
    // 1 200,00 + 0,00 − 300,00 zł, the expense of the draft.
    await expect(poolValue(page, "Do rozdzielenia")).toHaveText(zl("900,00"));
    await expect(item(page, 1).getByLabel("Kwota planu")).toHaveValue("300,00");
    await expect(item(page, 1).getByRole("combobox", { name: /^Kategoria/ })).toContainText(
      "Kategoria B / Podkategoria 1",
    );
    expect(dialogs).toEqual([]);
  });

  await test.step("deleted in the same pool, then the editor is cancelled", async () => {
    const question = "Usunąć wpisane saldo? Konto będzie bez salda.";
    await deleteBalance(page, "bank 1", question);
    await deleteBalance(page, "Dom", question);
    await expect(poolValue(page, "Do rozdzielenia")).toHaveText("—");
    await expect(item(page, 1).getByLabel("Kwota planu")).toHaveValue("300,00");
    await editor(page).getByRole("button", { name: "Anuluj" }).click();
    await expect(editor(page)).toHaveCount(0);
    await expect(poolValue(page, "Plan wydatków")).toHaveText(zl("0,00"));
    await expect(poolValue(page, "Do rozdzielenia")).toHaveText("—");
    expect(dialogs).toEqual([]);
  });
});
