import { expect, test } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
import { eq, inArray, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import {
  bankAuthorizations,
  bankConnectionAccounts,
  bankConnections,
  bankHeldRecords,
  bankSyncRuns,
  classificationRules,
  transactionBankSources,
  transactions,
} from "../src/lib/db/schema.ts";
import { SUCCESS_TOAST_DURATION_MS } from "../src/lib/answer-toast.ts";
import { fakeTransaction } from "../src/lib/banking/fake-provider.ts";
import type { BankTransaction } from "../src/lib/banking/provider.ts";
import { expectEscapeTakesBack } from "./delete-question";
import { e2ePort, fakeBankPort } from "./e2e-env";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { expectRedirectToast, expectToast, toast } from "./toast";

// The connection to a bank, with the fake intermediary of
// `e2e/fake-bank-provider.ts` on 127.0.0.1: another site than the app on
// localhost, as a real bank is, so the return from the bank is a cross-site
// navigation that leaves out the `SameSite=Strict` session cookie. The bounce
// (`/bank-connections/callback`) answers without a session and sends the
// browser on to `/bank-connections/authorize` on the app's own site, where the
// cookie is sent again. The fixtures connect "bank 1"; these tests connect
// "bank 2", download its one operation, booked in March 2025, a month no other
// spec opens, renew its consent through "Połącz ponownie", remove the
// connection of "bank 2" (never the one of the fixtures), and delete what
// they added afterwards (the downloaded
// transaction with its source, the transaction added by hand, the operations
// waiting for a decision, the downloads, its connection, the accounts of the
// bank and the sign-ins), so the other specs and the screenshots see the
// fixtures only; the history entries stay, recorded today. The tests of the
// operations to decide on give the fake other transactions of "konto 2" while
// it runs, and every test takes those of its scenario back. "Pobierz teraz"
// runs the suggestions of categories for every transaction, so a download may
// also give an operation a suggestion from the approved history of the
// fixtures; the test of the suggestions counts only on the rule it adds
// itself, for a description no fixture has, and deletes that rule afterwards
// (the suggestions go with the transactions). Only correct sign-ins here: the
// sign-in throttle is shared by the server.

const BANK = "bank 2";
/** The account of "bank 2" that the tests download onto "Dom". */
const BANK_ACCOUNT = "fake-bank-2-account-1";
/** A transaction added by hand, unique among the fixtures and the other specs. */
const MANUAL = "Ręczny wydatek przed bankiem";
const CATEGORY = "Kategoria B / Podkategoria 1";
/** The text of the rule of the suggestions test: unique among the fixtures and the other specs. */
const RULE_TEXT = "Pobranie testowe e2e z regułą";
const FAKE_BANK_URL = `http://127.0.0.1:${fakeBankPort(e2ePort())}`;
// 43 characters of base64url, the shape of a state.
const STATE = "A".repeat(42) + "_";

let pool: pg.Pool;

test.beforeAll(() => {
  pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
});

test.afterAll(async () => {
  await pool.end();
});

/** Tells the fake intermediary to change its data, as `e2e/fake-bank-provider.ts` reads it. */
async function controlFake(
  path: "transactions" | "fail" | "reset",
  body: unknown = {},
): Promise<void> {
  const response = await fetch(`${FAKE_BANK_URL}/fake-bank/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
}

/** From now on "konto 2" of "bank 2" gives `transactions`, whatever dates are asked. */
async function bankGives(transactions: BankTransaction[]): Promise<void> {
  await controlFake("transactions", {
    identificationHash: BANK_ACCOUNT,
    transactions,
    wholeHistory: true,
  });
}

test.afterEach(async () => {
  await controlFake("reset");
  const db = drizzle({ client: pool });
  const added = db
    .select({ id: bankConnections.id })
    .from(bankConnections)
    .where(eq(bankConnections.aspspName, BANK));
  const addedAccounts = db
    .select({ id: bankConnectionAccounts.id })
    .from(bankConnectionAccounts)
    .where(inArray(bankConnectionAccounts.connectionId, added));
  await db.delete(bankAuthorizations).where(eq(bankAuthorizations.aspspName, BANK));
  // The sources go with their transactions.
  await db
    .delete(transactions)
    .where(
      inArray(
        transactions.id,
        db
          .select({ id: transactionBankSources.transactionId })
          .from(transactionBankSources)
          .where(inArray(transactionBankSources.connectionId, added)),
      ),
    );
  await db
    .delete(bankHeldRecords)
    .where(inArray(bankHeldRecords.connectionAccountId, addedAccounts));
  await db.delete(bankSyncRuns).where(inArray(bankSyncRuns.connectionId, added));
  await db.delete(bankConnectionAccounts).where(inArray(bankConnectionAccounts.connectionId, added));
  await db.delete(bankConnections).where(eq(bankConnections.aspspName, BANK));
  // Its parts go with it.
  await db.delete(transactions).where(eq(transactions.description, MANUAL));
  await db.delete(classificationRules).where(like(classificationRules.pattern, `${RULE_TEXT}%`));
});

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/** Asks for the bounce as the bank's redirect would, and checks its answer. */
async function expectBounce(request: APIRequestContext): Promise<void> {
  const response = await request.get(
    `/bank-connections/callback?code=code-1&state=${STATE}&extra=other`,
    { maxRedirects: 0 },
  );
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(response.headers()["referrer-policy"]).toBe("no-referrer");
  expect(response.headers()["content-type"]).toContain("text/html");
  expect(response.headers()["set-cookie"]).toBeUndefined();
  const html = await response.text();
  const target = `/bank-connections/authorize?code=code-1&amp;state=${STATE}`;
  expect(html).toContain(`<meta http-equiv="refresh" content="0;url=${target}">`);
  expect(html).toContain('<meta name="referrer" content="no-referrer">');
  // Only the code and the state go on.
  expect(html).not.toContain("extra");
}

/** Chooses `bank` in the form "Połącz bank" by a fragment of its name and starts. */
async function connect(page: Page, fragment: string, bank: string): Promise<void> {
  await page.getByRole("combobox", { name: /^Bank/ }).click();
  await page.getByRole("combobox", { name: "Szukaj banku" }).fill(fragment);
  await page.getByRole("option", { name: bank, exact: true }).click();
  await page.getByRole("button", { name: "Połącz bank" }).click();
}

test("the bounce answers without and with a session, and the authorization needs one", async ({
  page,
  playwright,
  baseURL,
}) => {
  const anonymous = await playwright.request.newContext({ baseURL });
  await expectBounce(anonymous);

  const authorize = await anonymous.get(`/bank-connections/authorize?code=code-1&state=${STATE}`, {
    maxRedirects: 0,
  });
  expect(authorize.status()).toBeGreaterThanOrEqual(300);
  expect(authorize.status()).toBeLessThan(400);
  expect(new URL(authorize.headers().location ?? "", baseURL).pathname).toBe("/login");
  await anonymous.dispose();

  // Signed in, the bounce answers the same, with no redirect to the home page.
  await signIn(page);
  await expectBounce(page.request);
});

test("connects a bank through the bank's site and saves its accounts", async ({ page }) => {
  await signIn(page);
  await page.getByRole("link", { name: "Banki" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Banki" })).toBeVisible();
  // The connection of the fixtures.
  await expect(page.getByRole("link", { name: "Konta banku: bank 1" })).toBeVisible();

  // A refusal at the bank comes back as an error toast, with no box on the
  // page and nothing in the address, and a reload shows it no more.
  await page.route("http://127.0.0.1:*/fake-bank/authorize/*", (route) =>
    route.continue({ url: `${route.request().url()}?deny=1` }),
  );
  await connect(page, "2", BANK);
  await expect(page).toHaveURL("/bank-connections");
  await expect(page.getByRole("main").getByText("Bank nie potwierdził połączenia.")).toHaveCount(0);
  await expectRedirectToast(page, "Bank nie potwierdził połączenia.", { type: "error" });
  await page.unroute("http://127.0.0.1:*/fake-bank/authorize/*");

  await connect(page, "2", BANK);
  await expect(page).toHaveURL(/\/bank-connections\/[0-9a-f-]{36}$/);
  await expectToast(page, `Połączono z bankiem „${BANK}”.`, { type: "success" });
  await expect(page.getByRole("heading", { level: 2, name: BANK })).toBeVisible();
  const pln = page.getByRole("listitem").filter({ hasText: "konto 2" });
  const eur = page.getByRole("listitem").filter({ hasText: "konto 3" });
  await expect(pln).toContainText("PLN");
  await expect(eur).toContainText("EUR");
  // Only the accounts of the currency of the account of the bank are offered.
  await expect(eur.getByRole("option", { name: "Ćwiczebne konto" })).toHaveCount(1);
  await expect(eur.getByRole("option", { name: "Dom" })).toHaveCount(0);

  // "Dom" holds transactions moved over from the old version, none of this
  // bank, so it needs the first day to take.
  await pln.getByLabel("Pobieraj na konto").selectOption({ label: "Dom" });
  const from = pln.getByLabel("Pobieraj od");
  await expect(from).toHaveAccessibleDescription(/^Wymagane: konto ma transakcje ze starej wersji/);
  await from.fill("2025-03-01");
  await eur.getByLabel("Pobieraj na konto").selectOption({ label: "Nie pobieraj" });
  await page.getByRole("button", { name: "Zapisz przypisanie" }).click();
  await expectToast(page, "Zapisano przypisanie kont.", { type: "success" });

  await page.reload();
  await expect(pln.getByLabel("Pobieraj na konto")).toHaveValue(/^[0-9a-f-]{36}$/);
  await expect(pln.getByLabel("Pobieraj na konto").locator("option:checked")).toHaveText("Dom");
  await expect(pln.getByLabel("Pobieraj od")).toHaveValue("2025-03-01");
  await expect(eur.getByLabel("Pobieraj na konto").locator("option:checked")).toHaveText(
    "Nie pobieraj",
  );

  // The bank is connected, so it is no longer offered.
  await page.getByRole("link", { name: "← Banki" }).click();
  await expect(page.getByRole("link", { name: `Konta banku: ${BANK}` })).toBeVisible();
  await page.getByRole("combobox", { name: /^Bank/ }).click();
  await page.getByRole("combobox", { name: "Szukaj banku" }).fill("2");
  await expect(page.getByRole("option", { name: BANK, exact: true })).toHaveCount(0);
});

test("downloads the operations of a connected bank now and shows where they came from", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/bank-connections");
  await connect(page, "2", BANK);
  await expect(page).toHaveURL(/\/bank-connections\/[0-9a-f-]{36}$/);
  const connectionPage = page.url();
  const pln = page.getByRole("listitem").filter({ hasText: "konto 2" });
  const eur = page.getByRole("listitem").filter({ hasText: "konto 3" });
  await pln.getByLabel("Pobieraj na konto").selectOption({ label: "Dom" });
  await pln.getByLabel("Pobieraj od").fill("2025-03-01");
  await eur.getByLabel("Pobieraj na konto").selectOption({ label: "Nie pobieraj" });
  await page.getByRole("button", { name: "Zapisz przypisanie" }).click();
  await expectToast(page, "Zapisano przypisanie kont.", { type: "success" });

  const downloads = page.getByRole("list", { name: "Ostatnie pobrania" });
  await expect(page.getByText("Nie było jeszcze pobrań z tego połączenia.")).toBeVisible();
  await page.getByRole("button", { name: `Pobierz teraz: ${BANK}` }).click();
  // The result in one line in a toast, and in numbers under the button.
  await expectToast(page, "Pobrano 1 operację.", { type: "success" });
  await expect(page.getByTestId("sync-result")).toHaveText(
    "Pobrano: 1 nowa, 0 już było, 0 do decyzji, 0 pominiętych",
  );
  await expect(downloads.getByTestId("sync-run")).toHaveCount(1);
  await expect(downloads.getByTestId("sync-run")).toContainText("Udane");
  await expect(downloads.getByTestId("sync-run")).toContainText("Przycisk");
  // "Pobierz teraz" read the balance of the account downloaded, and of no other.
  await expect(pln.getByTestId("bank-balance")).toHaveText(
    "W banku: 250,00 zł z dnia 31.03.2025 (księgowe)",
  );
  await expect(eur.getByTestId("bank-balance")).toHaveCount(0);

  // A second download asks only from two weeks before the first one ended,
  // long after the operation, so it adds nothing.
  await page.getByRole("button", { name: `Pobierz teraz: ${BANK}` }).click();
  await expectToast(page, "Pobrano 0 operacji.", { type: "success" });
  await expect(page.getByTestId("sync-result")).toHaveText(
    "Pobrano: 0 nowych, 0 już było, 0 do decyzji, 0 pominiętych",
  );
  await expect(downloads.getByTestId("sync-run")).toHaveCount(2);

  // The new transaction is on the list, unclassified, and its details say where it came from.
  await page.goto("/transactions?from=2025-03-01&to=2025-03-31");
  const link = page.getByRole("link", { name: "zakupy 2 · sklep 2" }).filter({ visible: true });
  await expect(link).toHaveCount(1);
  await link.click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // "Źródło".
  await expect(
    page.getByRole("definition").filter({ hasText: /^Połączenie z bankiem$/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Szczegóły techniczne" }).click();
  const trace = page.getByRole("definition").filter({ hasText: "Pobrana z banku" });
  await expect(trace).toBeVisible();
  await expect(page.getByRole("term").filter({ hasText: /^Pobrano$/ })).toBeVisible();
  await expect(page.getByRole("term").filter({ hasText: /^Pochodzenie$/ })).toBeVisible();

  // One entry in the history for the download that added it; the second added nothing.
  await page.goto("/history?kind=bank_sync_completed");
  const rows = page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
    .locator("tbody tr");
  await expect(rows.first()).toContainText(
    "1 nowa, 0 uzupełnionych kontrahentów, 0 do decyzji; uruchomione przyciskiem",
  );
  await expect(rows.first()).toContainText("Dom");

  await page.goto(connectionPage);
  await expect(downloads.getByTestId("sync-run")).toHaveCount(2);
});

/**
 * Connects "bank 2" with "konto 2" downloaded onto "Dom" from 2025-03-01 and
 * "konto 3" not downloaded, and gives the address of the page of the connection.
 */
async function connectBank2(page: Page): Promise<string> {
  await page.goto("/bank-connections");
  await connect(page, "2", BANK);
  await expect(page).toHaveURL(/\/bank-connections\/[0-9a-f-]{36}$/);
  const pln = page.getByRole("listitem").filter({ hasText: "konto 2" });
  const eur = page.getByRole("listitem").filter({ hasText: "konto 3" });
  await pln.getByLabel("Pobieraj na konto").selectOption({ label: "Dom" });
  await pln.getByLabel("Pobieraj od").fill("2025-03-01");
  await eur.getByLabel("Pobieraj na konto").selectOption({ label: "Nie pobieraj" });
  await page.getByRole("button", { name: "Zapisz przypisanie" }).click();
  await expectToast(page, "Zapisano przypisanie kont.", { type: "success" });
  return page.url();
}

test.describe("on a phone", () => {
  // Short enough that the top of the form is above the screen when its button is on it.
  test.use({ viewport: { width: 390, height: 500 }, hasTouch: true, isMobile: true });

  test("each answer of the save of the assignment is a toast in view", async ({ page }) => {
    await signIn(page);
    await page.goto("/bank-connections");
    await connect(page, "2", BANK);
    await expect(page).toHaveURL(/\/bank-connections\/[0-9a-f-]{36}$/);
    const pln = page.getByRole("listitem").filter({ hasText: "konto 2" });
    const eur = page.getByRole("listitem").filter({ hasText: "konto 3" });
    await pln.getByLabel("Pobieraj na konto").selectOption({ label: "Dom" });
    await pln.getByLabel("Pobieraj od").fill("2025-03-01");
    await eur.getByLabel("Pobieraj na konto").selectOption({ label: "Nie pobieraj" });

    const save = page.getByRole("button", { name: "Zapisz przypisanie" });
    const form = page.locator("form").filter({ has: save });
    /**
     * Brings the button to the middle of the screen, above where a toast
     * shows on a phone, checks that the top of the form is out of view, and
     * taps.
     */
    async function tapSave(): Promise<void> {
      await save.evaluate((button) => {
        button.scrollIntoView({ block: "center" });
      });
      const box = await form.boundingBox();
      expect(box).not.toBeNull();
      expect(box?.y ?? 0).toBeLessThan(0);
      await save.tap();
    }

    await tapSave();
    await expectToast(page, "Zapisano przypisanie kont.", { type: "success" });
    await expect(save).toBeFocused();

    // Nothing changed: the other answer.
    await tapSave();
    await expectToast(page, "Nic się nie zmieniło.", { type: "success" });
    await expect(save).toBeFocused();

    // An account of the bank that is no ID: a refusal of the whole form.
    await page
      .locator('input[type="hidden"][name="connectionAccountId"]')
      .first()
      .evaluate((input: HTMLInputElement) => {
        input.value = "not-an-id";
      });
    await tapSave();
    await expectToast(page, "Nie ma już tego konta. Odśwież stronę i wybierz jeszcze raz.", {
      type: "error",
    });
    await expect(save).toBeFocused();

    // An account of the app in another currency for "konto 2": a refusal
    // tied to its card, said under its field too. The chosen option of "Dom"
    // is given the ID of the EUR account offered to "konto 3".
    const currency = "Wybierz konto w walucie tego konta banku.";
    const eurId = await eur.getByRole("option", { name: "Ćwiczebne konto" }).getAttribute("value");
    expect(eurId).toMatch(/^[0-9a-f-]{36}$/);
    const choice = pln.getByLabel("Pobieraj na konto");
    async function chooseOtherCurrency(): Promise<void> {
      await choice.evaluate((select: HTMLSelectElement, id: string) => {
        const chosen = select.selectedOptions[0];
        if (chosen !== undefined) {
          chosen.value = id;
        }
      }, eurId ?? "");
    }
    await chooseOtherCurrency();
    await tapSave();
    await expectToast(page, currency, { type: "error" });
    await expect(save).toBeFocused();
    await expect(pln.getByText(currency)).toBeVisible();
    await expect(choice).toHaveAccessibleDescription(currency);
    // A refusal stays after the time a success would have closed.
    await page.waitForTimeout(SUCCESS_TOAST_DURATION_MS + 1000);
    await expectToast(page, currency, { type: "error" });

    // The same refusal again: a new toast in place of the first, so it is
    // seen and announced again.
    await toast(page, currency).evaluate((element) => {
      element.setAttribute("data-test-first", "");
    });
    await chooseOtherCurrency();
    await tapSave();
    await expect(page.locator("[data-test-first]")).toHaveCount(0);
    await expect(toast(page, currency)).toHaveCount(1);
    await expectToast(page, currency, { type: "error" });
    await expect(save).toBeFocused();
    await expect(pln.getByText(currency)).toBeVisible();
  });
});

/** "Pobierz teraz", with its one-line toast `summary` and its numbers `result` under the button. */
async function syncNow(page: Page, summary: string, result: string): Promise<void> {
  await page.getByRole("button", { name: `Pobierz teraz: ${BANK}` }).click();
  await expectToast(page, summary, { type: "success" });
  await expect(page.getByTestId("sync-result")).toHaveText(result);
}

/** Adds the rule "opis zawiera `text`" into `CATEGORY` on the form of a new rule. */
async function addRule(page: Page, text: string): Promise<void> {
  await page.goto("/rules/new");
  const form = page.getByRole("form", { name: "Nowa reguła" });
  await form.getByLabel("Tekst", { exact: true }).fill(text);
  await form.getByRole("combobox", { name: "Kategoria" }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill("podkategoria 1");
  await page.getByRole("option", { name: CATEGORY, exact: true }).click();
  await form.getByRole("button", { name: "Zapisz regułę" }).click();
  await expect(page).toHaveURL("/rules");
}

test("a new operation of the bank gets the suggestion of a rule with the download", async ({
  page,
}) => {
  await signIn(page);
  await addRule(page, RULE_TEXT);
  await bankGives([
    fakeTransaction({
      entryReference: "fake-bank-2-entry-suggested",
      amount: { currency: "PLN", amount: "31.40" },
      bookingDate: "2025-03-12",
      remittanceInformation: [`${RULE_TEXT} 1`],
    }),
  ]);
  await connectBank2(page);
  await syncNow(
    page,
    "Pobrano 1 operację.",
    "Pobrano: 1 nowa, 0 już było, 0 do decyzji, 0 pominiętych",
  );
  // At least the one of the rule; the history may suggest for others too.
  await expect(page.getByTestId("sync-suggestions")).toHaveText(/^Nowe podpowiedzi: [1-9]\d*$/);

  // The operation has the suggestion of the rule, without "Zastosuj reguły".
  await page.goto("/transactions?from=2025-03-01&to=2025-03-31");
  const link = page.getByRole("link", { name: `${RULE_TEXT} 1` }).filter({ visible: true });
  await expect(link).toHaveCount(1);
  await link.click();
  const card = page
    .getByRole("region", { name: "Części" })
    .getByRole("region", { name: "Podpowiedź", exact: true });
  await expect(card).toContainText(
    `Podpowiedź z reguły: opis zawiera „${RULE_TEXT}” (priorytet 100)`,
  );
  await expect(card).toContainText(`Cel: ${CATEGORY}`);
});

/** The item of "Wymaga uwagi" of the home page for the operations to decide on, if any. */
async function expectHeldOnOverview(page: Page, count: number): Promise<void> {
  await page.goto("/");
  const item = page.getByText(/^Operacje z banku do decyzji: \d+$/);
  if (count === 0) {
    await expect(page.getByText("Wymaga uwagi", { exact: true })).toBeVisible();
    await expect(item).toHaveCount(0);
  } else {
    await expect(item).toHaveText(`Operacje z banku do decyzji: ${count}`);
    await expect(page.getByRole("link", { name: "Pokaż banki" })).toHaveAttribute(
      "href",
      "/bank-connections",
    );
  }
}

test("an operation the bank changed waits for a decision until the saved one is kept", async ({
  page,
}) => {
  await signIn(page);
  // Two operations, so a decision leaves one on the list.
  const first = { entryReference: "fake-bank-2-entry-1", bookingDate: "2025-03-10" };
  const second = { entryReference: "fake-bank-2-entry-4", bookingDate: "2025-03-11" };
  await bankGives([
    fakeTransaction({
      ...first,
      amount: { currency: "PLN", amount: "19.99" },
      remittanceInformation: ["zakupy 2"],
      creditorName: "sklep 2",
    }),
    fakeTransaction({
      ...second,
      amount: { currency: "PLN", amount: "12.50" },
      remittanceInformation: ["zakupy 4"],
      creditorName: "sklep 4",
    }),
  ]);
  const connectionPage = await connectBank2(page);
  await syncNow(
    page,
    "Pobrano 2 operacje.",
    "Pobrano: 2 nowe, 0 już było, 0 do decyzji, 0 pominiętych",
  );

  // The bank now gives the same operations with other amounts.
  await bankGives([
    fakeTransaction({
      ...first,
      amount: { currency: "PLN", amount: "21.99" },
      remittanceInformation: ["zakupy 2"],
      creditorName: "sklep 2",
    }),
    fakeTransaction({
      ...second,
      amount: { currency: "PLN", amount: "13.50" },
      remittanceInformation: ["zakupy 4"],
      creditorName: "sklep 4",
    }),
  ]);
  await syncNow(
    page,
    "Pobrano 0 operacji.",
    "Pobrano: 0 nowych, 0 już było, 2 do decyzji, 0 pominiętych",
  );
  const held = page.getByTestId("held-record");
  await expect(held).toHaveCount(2);
  const changed = held.filter({ hasText: "zakupy 2" });
  await expect(changed).toContainText("Zmieniona przez bank");
  await expect(changed.getByTestId("held-bank")).toContainText("21,99");
  await expect(changed.getByTestId("held-saved")).toContainText("19,99");
  await expect(changed.getByRole("link", { name: "Szczegóły transakcji" })).toHaveAttribute(
    "href",
    /^\/transactions\/[0-9a-f-]{36}$/,
  );

  await expectHeldOnOverview(page, 2);

  await page.goto(connectionPage);
  await changed.getByRole("button", { name: /^Zostaw zapisaną:/ }).click();
  await expectToast(page, "Zostawiono zapisaną transakcję.", { type: "success" });
  await expect(held).toHaveCount(1);
  // The pressed button is gone with its operation: the heading of the card takes the focus.
  await expect(page.getByRole("heading", { level: 2, name: /^Do decyzji: 1/ })).toBeFocused();

  // The last one: the card goes, and the heading of the connection takes the focus.
  await held.getByRole("button", { name: /^Przyjmij zmianę banku:/ }).click();
  await expectToast(page, "Przyjęto zmianę banku.", { type: "success" });
  await expect(held).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: BANK })).toBeFocused();
  await expectHeldOnOverview(page, 0);

  // The kept transaction kept its amount, and the other one took the new amount of the bank.
  await page.goto("/transactions?from=2025-03-01&to=2025-03-31");
  const row = page.getByRole("row").filter({ hasText: "zakupy 2 · sklep 2" }).filter({ visible: true });
  await expect(row).toContainText("19,99");
  const applied = page
    .getByRole("row")
    .filter({ hasText: "zakupy 4 · sklep 4" })
    .filter({ visible: true });
  await expect(applied).toContainText("13,50");
});

test("an operation like one added by hand replaces it and takes its category", async ({ page }) => {
  await signIn(page);

  // An expense of 64,30 zł added by hand on "Dom", with a category.
  await page.goto("/transactions/new");
  const form = page.getByRole("form", { name: "Nowa transakcja" }).filter({ visible: true });
  await form.getByLabel("Konto", { exact: true }).selectOption({ label: "Dom (PLN)" });
  await form.getByLabel("Data księgowania", { exact: true }).fill("2025-03-14");
  await form.getByLabel("Kwota", { exact: true }).fill("64,30");
  await form.getByLabel("Opis", { exact: true }).fill(MANUAL);
  await form.locator("label").filter({ hasText: /^Wydatek$/ }).click();
  await form.getByRole("combobox", { name: "Kategoria" }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill("Podkategoria 1");
  await page
    .getByRole("listbox", { name: "Kategorie" })
    .getByRole("option", { name: CATEGORY, exact: true })
    .click();
  await form.getByRole("button", { name: "Dodaj transakcję", exact: true }).click();
  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]{36}$/);

  // The bank gives the same amount a day later.
  await bankGives([
    fakeTransaction({
      entryReference: "fake-bank-2-entry-3",
      amount: { currency: "PLN", amount: "64.30" },
      bookingDate: "2025-03-15",
      remittanceInformation: ["zakupy 7"],
      creditorName: "sklep 7",
    }),
  ]);
  const connectionPage = await connectBank2(page);
  await syncNow(
    page,
    "Pobrano 0 operacji.",
    "Pobrano: 0 nowych, 0 już było, 1 do decyzji, 0 pominiętych",
  );
  const held = page.getByTestId("held-record");
  await expect(held).toHaveCount(1);
  await expect(held).toContainText("Podobna do ręcznej");
  await expect(held.getByTestId("held-saved")).toContainText(MANUAL);
  await expectHeldOnOverview(page, 1);

  await page.goto(connectionPage);
  await held.getByRole("button", { name: /^Zastąp ręczną:/ }).click();
  await expectToast(page, "Ręczna transakcja została zastąpiona operacją z banku.", {
    type: "success",
  });
  await expect(held).toHaveCount(0);
  // The pressed button is gone with the card: the heading of the connection takes the focus.
  await expect(page.getByRole("heading", { level: 2, name: BANK })).toBeFocused();
  await expectHeldOnOverview(page, 0);

  // One transaction is left: the one of the bank, with the category of the one added by hand.
  await page.goto("/transactions?from=2025-03-01&to=2025-03-31");
  await expect(page.getByText(MANUAL)).toHaveCount(0);
  const link = page.getByRole("link", { name: "zakupy 7 · sklep 7" }).filter({ visible: true });
  await expect(link).toHaveCount(1);
  await link.click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText(CATEGORY).filter({ visible: true }).first()).toBeVisible();
  await expect(
    page
      .locator("dl > div")
      .filter({ visible: true })
      .filter({ has: page.locator("dt").getByText("Stan", { exact: true }) })
      .locator("dd"),
  ).toHaveText("Zatwierdzona");
  await expect(
    page.getByRole("definition").filter({ hasText: /^Połączenie z bankiem$/ }),
  ).toBeVisible();
});

/** Today in Poland as the pages show a date: "DD.MM.YYYY". */
function todayShown(): string {
  return new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date());
}

/** The rows of the list of the history of decisions. */
function historyRows(page: Page) {
  return page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader", { name: "Zmiana", exact: true }) })
    .locator("tbody tr");
}

/** The section "Usunięte" of the page of banks, unfolded, with `bank` in it. */
async function expectDeleted(page: Page, bank: string): Promise<void> {
  await expect(page).toHaveURL("/bank-connections");
  await expect(page.getByRole("link", { name: `Konta banku: ${bank}` })).toHaveCount(0);
  await page.getByRole("button", { name: /^Usunięte \(\d+\)$/ }).click();
  const item = page.getByTestId("deleted-connection").filter({ hasText: bank });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText(`Usunięte ${todayShown()}`);
}

test("removes a connection after a question in its card, and the trace keeps the day", async ({
  page,
}) => {
  await signIn(page);
  const connectionPage = await connectBank2(page);
  await syncNow(
    page,
    "Pobrano 1 operację.",
    "Pobrano: 1 nowa, 0 już było, 0 do decyzji, 0 pominiętych",
  );

  // The first button only asks, in the same card; the question can be taken back.
  const card = page.getByTestId("disconnect-card");
  const ask = card.getByRole("button", { name: `Usuń połączenie: ${BANK}` });
  await ask.click();
  const confirm = card.getByRole("button", { name: "Tak, usuń połączenie" });
  const keep = card.getByRole("button", { name: "Nie usuwaj" });
  const question = card.getByRole("group", { name: `Usunąć połączenie z bankiem „${BANK}”?` });
  await expect(keep).toBeFocused();
  await expect(question).toBeVisible();
  await expect(confirm).toHaveAccessibleDescription("Transakcje i ich kategorie zostaną.");
  await keep.click();
  await expect(confirm).toHaveCount(0);
  await expect(ask).toBeFocused();
  // Escape takes it back too.
  await expectEscapeTakesBack({ page, ask, takeBack: keep, question });

  await ask.click();
  await confirm.click();
  await expectToast(page, `Usunięto połączenie z bankiem „${BANK}”.`, { type: "success" });
  await expectDeleted(page, BANK);
  // The bank can be connected again.
  await page.getByRole("combobox", { name: /^Bank/ }).click();
  await page.getByRole("combobox", { name: "Szukaj banku" }).fill("2");
  await expect(page.getByRole("option", { name: BANK, exact: true })).toHaveCount(1);
  await page.keyboard.press("Escape");

  // The page of the deleted connection stays, without anything that changes it.
  await page.goto(connectionPage);
  await expect(page.getByRole("heading", { level: 2, name: BANK })).toBeVisible();
  await expect(page.getByTestId("connection-deleted-at")).toHaveText(todayShown());
  await expect(page.getByRole("button", { name: `Pobierz teraz: ${BANK}` })).toHaveCount(0);
  await expect(page.getByTestId("disconnect-card")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Zapisz przypisanie" })).toHaveCount(0);

  // The downloaded transaction stays, and its trace names the day of the removal.
  await page.goto("/transactions?from=2025-03-01&to=2025-03-31");
  const link = page.getByRole("link", { name: "zakupy 2 · sklep 2" }).filter({ visible: true });
  await expect(link).toHaveCount(1);
  await link.click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Szczegóły techniczne" }).click();
  await expect(page.getByTestId("bank-source-deleted")).toHaveText(
    `${BANK} (usunięte ${todayShown()})`,
  );

  // One entry in the history, with the name of the bank and about "Dom".
  await page.goto("/history?kind=bank_connection_removed");
  const rows = historyRows(page);
  await expect(rows.first()).toContainText(`Usunięto połączenie z bankiem: ${BANK}`);
  await expect(rows.first()).toContainText("Dom");
});

test("a removal the intermediary did not confirm waits for a retry", async ({ page }) => {
  await signIn(page);
  await connectBank2(page);
  await controlFake("fail", {
    operation: "deleteSession",
    status: 400,
    code: "WRONG_REQUEST_PARAMETERS",
  });

  const card = page.getByTestId("disconnect-card");
  await card.getByRole("button", { name: `Usuń połączenie: ${BANK}` }).click();
  await card.getByRole("button", { name: "Tak, usuń połączenie" }).click();
  await expect(card.getByTestId("revocation-failed")).toContainText(
    "Odwołanie zgody nie powiodło się",
  );
  // The pressed "Tak, usuń połączenie" is gone: its place takes the focus.
  await expect(card.getByRole("button", { name: `Spróbuj ponownie: ${BANK}` })).toBeFocused();
  // The connection is not used any more.
  await expect(page.getByRole("button", { name: `Pobierz teraz: ${BANK}` })).toHaveCount(0);

  await card.getByRole("button", { name: `Spróbuj ponownie: ${BANK}` }).click();
  await expectToast(page, `Usunięto połączenie z bankiem „${BANK}”.`, { type: "success" });
  await expectDeleted(page, BANK);

  // Two entries: the try the intermediary did not confirm, then the removal.
  await page.goto("/history?kind=bank_connection_removed");
  const rows = historyRows(page);
  await expect(rows.nth(0)).toContainText(`Usunięto połączenie z bankiem: ${BANK}`);
  await expect(rows.nth(1)).toContainText(
    "Nie udało się odwołać zgody — połączenie nie jest używane",
  );
});

/** The day of `moment` in Poland as the pages show a date: "DD.MM.YYYY". */
function dayShown(moment: Date): string {
  return new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(moment);
}

/** Sets the state and the end of the consent of the connection of "bank 2", as time would. */
async function setConsent(
  status: "active" | "reconnect_required",
  consentValidUntil: Date,
): Promise<void> {
  const db = drizzle({ client: pool });
  await db
    .update(bankConnections)
    .set({ status, consentValidUntil })
    .where(eq(bankConnections.aspspName, BANK));
}

test("a consent close to its end warns, and a new sign-in renews the same connection", async ({
  page,
}) => {
  const DAY = 86_400_000;
  await signIn(page);
  const connectionPage = await connectBank2(page);
  await syncNow(
    page,
    "Pobrano 1 operację.",
    "Pobrano: 1 nowa, 0 już było, 0 do decyzji, 0 pominiętych",
  );
  const card = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: `Konta banku: ${BANK}` }) });
  const overviewItem = (text: string) => page.getByText(new RegExp(`^${text}: \\d+$`));

  // The consent ends in 10 days: within the warning of 14.
  const ends = new Date(Date.now() + 10 * DAY);
  await setConsent("active", ends);
  await page.goto("/bank-connections");
  await expect(card.getByTestId("consent-warning")).toHaveText(
    `Zgoda wygasa ${dayShown(ends)} — połącz ponownie`,
  );
  await expect(card.getByRole("button", { name: `Połącz ponownie: ${BANK}` })).toBeVisible();
  await expect(card.getByRole("button", { name: `Pobierz teraz: ${BANK}` })).toBeVisible();
  // The connection of the fixtures has a consent far from its end.
  await expect(page.getByTestId("consent-warning")).toHaveCount(1);
  await page.goto("/");
  await expect(overviewItem("Zgody banków wygasające w ciągu 14 dni")).toHaveText(
    "Zgody banków wygasające w ciągu 14 dni: 1",
  );
  await expect(overviewItem("Banki do ponownego połączenia")).toHaveCount(0);

  // The consent ended, and a download found out.
  await setConsent("reconnect_required", new Date(Date.now() - DAY));
  await page.goto("/bank-connections");
  await expect(card.getByText("Wymaga ponownego połączenia", { exact: true })).toBeVisible();
  await expect(card.getByTestId("reconnect-required")).toBeVisible();
  await expect(card.getByRole("button", { name: `Pobierz teraz: ${BANK}` })).toHaveCount(0);
  await page.goto("/");
  await expect(overviewItem("Banki do ponownego połączenia")).toHaveText(
    "Banki do ponownego połączenia: 1",
  );
  await expect(overviewItem("Zgody banków wygasające w ciągu 14 dni")).toHaveCount(0);

  // A new sign-in at the bank, through the fake, renews the same connection.
  await page.goto("/bank-connections");
  await card.getByRole("button", { name: `Połącz ponownie: ${BANK}` }).click();
  await expect(page).toHaveURL(connectionPage);
  await expect(page.getByRole("heading", { level: 2, name: BANK })).toBeVisible();
  await expect(page.getByText("Aktywne", { exact: true })).toBeVisible();
  const pln = page.getByRole("listitem").filter({ hasText: "konto 2" });
  await expect(pln.getByLabel("Pobieraj na konto").locator("option:checked")).toHaveText("Dom");
  await expect(pln.getByLabel("Pobieraj od")).toHaveValue("2025-03-01");
  await expect(page.getByTestId("account-missing-in-bank")).toHaveCount(0);

  // The next download finds the same operation again and inserts nothing.
  await bankGives([
    fakeTransaction({
      entryReference: "fake-bank-2-entry-1",
      amount: { currency: "PLN", amount: "19.99" },
      bookingDate: "2025-03-10",
      remittanceInformation: ["zakupy 2"],
      creditorName: "sklep 2",
    }),
  ]);
  await syncNow(
    page,
    "Pobrano 0 operacji.",
    "Pobrano: 0 nowych, 1 już była, 0 do decyzji, 0 pominiętych",
  );

  // Nothing needs attention any more.
  await page.goto("/bank-connections");
  await expect(card.getByTestId("consent-attention")).toHaveCount(0);
  await page.goto("/");
  await expect(page.getByText("Wymaga uwagi", { exact: true })).toBeVisible();
  await expect(overviewItem("Banki do ponownego połączenia")).toHaveCount(0);
  await expect(overviewItem("Zgody banków wygasające w ciągu 14 dni")).toHaveCount(0);

  // One entry in the history, about "Dom".
  await page.goto("/history?kind=bank_connection_renewed");
  const rows = historyRows(page);
  await expect(rows.first()).toContainText(
    "Odnowiono zgodę. Konta banku: bez zmian 2, nowe 0, brak w banku 0",
  );
  await expect(rows.first()).toContainText("Dom");
});
