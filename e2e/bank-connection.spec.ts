import { expect, test } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import {
  bankAuthorizations,
  bankConnectionAccounts,
  bankConnections,
  bankHeldRecords,
  bankSyncRuns,
  transactionBankSources,
  transactions,
} from "../src/lib/db/schema.ts";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";

// The connection to a bank, with the fake intermediary of
// `e2e/fake-bank-provider.ts` on 127.0.0.1: another site than the app on
// localhost, as a real bank is, so the return from the bank is a cross-site
// navigation that leaves out the `SameSite=Strict` session cookie. The bounce
// (`/bank-connections/callback`) answers without a session and sends the
// browser on to `/bank-connections/authorize` on the app's own site, where the
// cookie is sent again. The fixtures connect "bank 1"; these tests connect
// "bank 2", download its one operation, booked in March 2025, a month no other
// spec opens, and delete what they added afterwards (the downloaded
// transaction with its source, the operations waiting for a decision, the
// downloads, its connection, the accounts of the bank and the sign-ins), so
// the other specs and the screenshots see the fixtures only; the history
// entries stay, recorded today. Only correct sign-ins here: the sign-in
// throttle is shared by the server.

const BANK = "bank 2";
// 43 characters of base64url, the shape of a state.
const STATE = "A".repeat(42) + "_";

let pool: pg.Pool;

test.beforeAll(() => {
  pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
});

test.afterAll(async () => {
  await pool.end();
});

test.afterEach(async () => {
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

  // A refusal at the bank comes back as a message.
  await page.route("http://127.0.0.1:*/fake-bank/authorize/*", (route) =>
    route.continue({ url: `${route.request().url()}?deny=1` }),
  );
  await connect(page, "2", BANK);
  await expect(page).toHaveURL("/bank-connections?error=bank-denied");
  await expect(
    page.getByRole("alert").filter({ hasText: "Bank nie potwierdził połączenia." }),
  ).toBeVisible();
  await page.unroute("http://127.0.0.1:*/fake-bank/authorize/*");

  await connect(page, "2", BANK);
  await expect(page).toHaveURL(/\/bank-connections\/[0-9a-f-]{36}$/);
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
  await expect(page.getByRole("status")).toHaveText("Zapisano przypisanie kont.");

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
  await expect(page.getByRole("status")).toHaveText("Zapisano przypisanie kont.");

  const downloads = page.getByRole("list", { name: "Ostatnie pobrania" });
  await expect(page.getByText("Nie było jeszcze pobrań z tego połączenia.")).toBeVisible();
  await page.getByRole("button", { name: `Pobierz teraz: ${BANK}` }).click();
  await expect(page.getByTestId("sync-result")).toHaveText(
    "Pobrano: 1 nowa, 0 już było, 0 do decyzji, 0 pominiętych",
  );
  await expect(downloads.getByTestId("sync-run")).toHaveCount(1);
  await expect(downloads.getByTestId("sync-run")).toContainText("Udane");
  await expect(downloads.getByTestId("sync-run")).toContainText("Przycisk");

  // A second download asks only from two weeks before the first one ended,
  // long after the operation, so it adds nothing.
  await page.getByRole("button", { name: `Pobierz teraz: ${BANK}` }).click();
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
