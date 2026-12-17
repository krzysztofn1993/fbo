import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { transactions } from "../src/lib/db/schema.ts";
import { FAKE_CATEGORY_REASON } from "./fake-model-server";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";

// The question the app asks the local model right after a transaction is
// added by hand without a category: the details show the mark of the
// question, then, without a reload, the suggestion of the model, or the note
// that the model did not answer. The fake model of `e2e/fake-model-server.ts`
// answers a description with "Lot próbny" after 1.5 s with its first offered
// category, and one with "Awaria modelu" after 1.5 s with an HTTP 500. The
// transactions are booked in a month no other spec opens and deleted after
// each test, with their suggestions and the answers of the model, so the
// other specs and the screenshots see the fixtures only; the history entries
// of the adds stay, as for any deleted transaction. Only correct sign-ins
// here: the sign-in throttle is shared by the server.

const MONTH = "2023-07";

/** Unique among the fixtures and the other specs. */
const SUGGESTED = "Lot próbny 1";
const FAILED = "Awaria modelu 1";
const DESCRIPTIONS = [SUGGESTED, FAILED];

const PENDING_TEXT = "Model lokalny szuka kategorii…";
const FAILED_TEXT =
  "Model lokalny nie odpowiedział. Zapyta ponownie przy najbliższym automatycznym pobieraniu z banków (8:00, 15:30, 23:00).";

// The job of an earlier spec may still hold the model queue, so the swap may
// take more than one answer of the fake model.
const SWAP_TIMEOUT_MS = 30_000;

let pool: pg.Pool;

test.beforeAll(() => {
  pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
});

test.afterAll(async () => {
  await pool.end();
});

test.afterEach(async () => {
  // Their suggestions and the answers of the model go with them.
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

function partsCard(page: Page): Locator {
  return page.getByRole("region", { name: "Części" });
}

/** The state of the question to the model, in the one status of the card of the parts. */
function modelStatus(page: Page, text: string): Locator {
  return partsCard(page).getByRole("status").filter({ hasText: text });
}

/** Adds an expense of 15,00 zł on "Dom" without a category and opens its details. */
async function addExpense(page: Page, description: string, day: string): Promise<void> {
  await page.goto("/transactions/new");
  const form = page.getByRole("form", { name: "Nowa transakcja" }).filter({ visible: true });
  await form.getByLabel("Konto", { exact: true }).selectOption({ label: "Dom (PLN)" });
  await form.locator("label").filter({ hasText: /^Wydatek$/ }).click();
  await expect(form.getByRole("radio", { name: "Wydatek" })).toBeChecked();
  await form.getByLabel("Data księgowania", { exact: true }).fill(`${MONTH}-${day}`);
  await form.getByLabel("Kwota", { exact: true }).fill("15");
  await form.getByLabel("Opis", { exact: true }).fill(description);
  await form.getByRole("button", { name: "Dodaj transakcję", exact: true }).click();
  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]{36}$/);
}

/** Counts the full loads of the page from now on; a refresh of the router is none. */
function countLoads(page: Page): () => number {
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  return () => loads;
}

test("the details show the mark of the question, then the suggestion of the model without a reload", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await signIn(page);
  await addExpense(page, SUGGESTED, "10");
  const loads = countLoads(page);

  await expect(modelStatus(page, PENDING_TEXT)).toBeVisible();

  const suggestion = partsCard(page).getByRole("region", { name: "Podpowiedź", exact: true });
  await expect(suggestion).toBeVisible({ timeout: SWAP_TIMEOUT_MS });
  await expect(
    suggestion.getByText(`Podpowiedź z modelu (ocena 80\u00a0%): ${FAKE_CATEGORY_REASON}`, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(suggestion.getByRole("button", { name: "Zatwierdź podpowiedź" })).toBeVisible();
  await expect(partsCard(page).getByText(PENDING_TEXT)).toHaveCount(0);
  expect(loads()).toBe(0);
});

test("the details show the mark of the question, then the note that the model did not answer", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await signIn(page);
  await addExpense(page, FAILED, "11");
  const loads = countLoads(page);

  await expect(modelStatus(page, PENDING_TEXT)).toBeVisible();
  await expect(modelStatus(page, FAILED_TEXT)).toBeVisible({ timeout: SWAP_TIMEOUT_MS });
  await expect(partsCard(page).getByText(PENDING_TEXT)).toHaveCount(0);
  await expect(partsCard(page).getByRole("region", { name: "Podpowiedź", exact: true })).toHaveCount(0);
  expect(loads()).toBe(0);
});
