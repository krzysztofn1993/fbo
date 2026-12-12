import { expect, test } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";

import { e2ePort, fakeModelPort } from "./e2e-env";
import { BROKEN_QUERY, FAKE_ANSWERS, MARCH_EXPENSE_QUERY } from "./fake-model-server";
import { password, username } from "./fixtures/test-account";

// The chat page against the fake model of `e2e/fake-model-server.ts`, through
// the real Route Handler, answer loop and chat role on the made-up data of
// the fixtures. Read-only: the questions write nothing. The fake answers by a
// keyword of the question: "wydaliśmy" runs a query of the expense of March
// 2026 by currency, "błędem" a query that fails and its correction, "sumy"
// the month totals, "rozbieżność" the query of March with an amount that is
// not in its result in every rewrite, "popraw" such an amount that the
// rewrite after the check replaces with the amount of the result, "środki" a
// 402 of a provider out of credits.
// Only correct sign-ins here: the sign-in throttle is shared by the server.

const EXPENSE_QUESTION = "Ile wydaliśmy w marcu 2026?";
const TABLE_SCROLLS_HINT = "Tabela jest szersza niż ekran — przesuń ją w bok, by zobaczyć resztę kolumn.";
const MODEL_URL = `http://127.0.0.1:${fakeModelPort(e2ePort())}`;

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/** The number of requests the fake model has received. */
async function modelCalls(request: APIRequestContext): Promise<number> {
  const response = await request.get(`${MODEL_URL}/calls`);
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { calls: number }).calls;
}

async function openChat(page: Page): Promise<void> {
  await page.goto("/chat");
  await expect(page.getByRole("heading", { level: 1, name: "Czat" })).toBeVisible();
}

/** Types a question and sends it with Enter. */
async function ask(page: Page, question: string): Promise<void> {
  await page.getByLabel("Pytanie", { exact: true }).fill(question);
  await page.getByLabel("Pytanie", { exact: true }).press("Enter");
}

/** The question and its answer in the conversation. */
function turn(page: Page, question: string) {
  return page.getByRole("listitem").filter({ hasText: question });
}

/** The expense of March 2026 in PLN in the view "Łącznie", as the month overview shows it. */
async function overviewExpense(page: Page): Promise<string> {
  await page.goto("/?month=2026-03&currency=PLN&scope=all");
  const card = page
    .getByRole("region", { name: "Przegląd miesiąca" })
    .locator("dl > div")
    .filter({ has: page.locator("dt").getByText("Wydatki", { exact: true }) });
  const value = (await card.locator("dd").first().textContent()) ?? "";
  expect(value).not.toBe("");
  return value;
}

test("a question shows its progress, then the answer with the query and a table that equals the month overview", async ({
  page,
}) => {
  await signIn(page);
  const expected = await overviewExpense(page);

  await openChat(page);
  await ask(page, EXPENSE_QUESTION);
  const answer = turn(page, EXPENSE_QUESTION);
  // The question is shown at once, and a step while the model works.
  await expect(answer.getByText(EXPENSE_QUESTION, { exact: true })).toBeVisible();
  await expect(answer.getByRole("status")).toHaveText("Model pisze zapytanie");
  await expect(page.getByRole("button", { name: "Przerwij" })).toBeVisible();

  await expect(answer.getByText(FAKE_ANSWERS.expense, { exact: true })).toBeVisible();
  // The step is gone with the answer complete; its live region stays, empty and hidden.
  await expect(answer.getByRole("status", { includeHidden: true })).toBeEmpty();
  await expect(page.getByRole("button", { name: "Przerwij" })).toHaveCount(0);

  // The evidence is folded until opened, and its SQL until "Pokaż SQL".
  await expect(answer.locator("pre")).toHaveCount(0);
  await answer.getByRole("button", { name: "Jak policzono" }).click();
  const table = answer.getByRole("table");
  await expect(table).toBeVisible();
  await expect(answer.locator("pre")).toHaveCount(0);
  await answer.getByRole("button", { name: "Pokaż SQL" }).click();
  await expect(answer.locator("pre")).toHaveText(MARCH_EXPENSE_QUERY);
  await expect(answer.getByRole("button", { name: "Ukryj SQL" })).toBeVisible();
  // The columns of the views get Polish headings; an amount heading sits on
  // the right, over its amounts.
  await expect(table.getByRole("columnheader")).toHaveText(["Waluta", "Wydatki"]);
  await expect(table.getByRole("columnheader", { name: "Wydatki" })).toHaveCSS("text-align", "right");
  await expect(table.getByRole("columnheader", { name: "Waluta" })).toHaveCSS("text-align", "left");
  // The answer names no amount, so it gets no warning.
  await expect(answer.getByText("Liczby w odpowiedzi różnią się od wyników:")).toHaveCount(0);
  const pln = table.getByRole("row").filter({ has: page.getByRole("cell", { name: "PLN", exact: true }) });
  await expect(pln.getByRole("cell").nth(1)).toHaveText(expected);
});

test("a corrected query and the month totals are shown under the answer", async ({ page }) => {
  await signIn(page);
  await openChat(page);

  const corrected = "Zapytanie z błędem o marzec 2026";
  await ask(page, corrected);
  const first = turn(page, corrected);
  await expect(first.getByText(FAKE_ANSWERS.corrected, { exact: true })).toBeVisible();
  await first.getByRole("button", { name: "Jak policzono" }).click();
  // Each query has its own SQL button.
  const showSql = first.getByRole("button", { name: "Pokaż SQL" });
  await expect(showSql).toHaveCount(2);
  await showSql.first().click();
  await expect(showSql).toHaveCount(1);
  await showSql.click();
  await expect(first.locator("pre")).toHaveText([BROKEN_QUERY, MARCH_EXPENSE_QUERY]);
  await expect(first.getByText("Zapytanie się nie udało, model je poprawił albo pominął:")).toBeVisible();
  await expect(first.getByRole("table")).toHaveCount(1);

  // The next question goes with the first one and its answer as the conversation.
  const totals = "Sumy marca 2026";
  await ask(page, totals);
  const second = turn(page, totals);
  await expect(second.getByText(FAKE_ANSWERS.totals, { exact: true })).toBeVisible();
  await second.getByRole("button", { name: "Jak policzono" }).click();
  const region = second.getByRole("region", { name: "Sumy miesięcy" });
  await expect(region.getByRole("row").nth(1).getByRole("cell").first()).toHaveText("2026-03");

  await page.getByRole("button", { name: "Nowa rozmowa" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: corrected })).toHaveCount(0);
  await expect(page.getByText("Zapytaj o swoje dane")).toBeVisible();
});

test("an answer with an amount not in its results is rewritten before the page shows it", async ({
  page,
}) => {
  await signIn(page);
  const expected = (await overviewExpense(page)).replace(/[\u00a0\u202f]/g, " ");
  await openChat(page);
  const question = "Popraw kwotę wydatków w marcu 2026";
  await ask(page, question);
  const answer = turn(page, question);
  // The check sends the answer back; the page shows its step, never the wrong draft.
  await expect(answer.getByRole("status")).toHaveText("Sprawdzam kwoty i waluty odpowiedzi");
  await expect(answer.getByText(FAKE_ANSWERS.mismatch)).toHaveCount(0);
  // The rewrite copies the PLN expense of the result, the amount of the month overview.
  await expect(answer.getByText(FAKE_ANSWERS.rewritten(expected), { exact: true })).toBeVisible();
  await expect(answer.getByText("987 654,32 zł")).toHaveCount(0);
  await expect(answer.getByText("Liczby w odpowiedzi różnią się od wyników:")).toHaveCount(0);
  await expect(answer.getByRole("status", { includeHidden: true })).toBeEmpty();
});

test("an amount still wrong after the rewrites gets a warning", async ({ page }) => {
  await signIn(page);
  await openChat(page);
  const question = "Rozbieżność wydatków w marcu 2026";
  await ask(page, question);
  const answer = turn(page, question);
  await expect(answer.getByText(FAKE_ANSWERS.mismatch, { exact: true })).toBeVisible();
  const warning = answer.getByText("Liczby w odpowiedzi różnią się od wyników:");
  await expect(warning).toBeVisible();
  await expect(warning).toContainText("987 654,32 zł");
  await expect(warning).toContainText("sprawdź „Jak policzono”.");
});

test("a provider out of credits shows its message", async ({ page }) => {
  await signIn(page);
  await openChat(page);
  const question = "Czy mamy jeszcze środki na koncie modelu?";
  await ask(page, question);
  await expect(
    turn(page, question).getByText("Skończyły się tokeny lub środki u dostawcy modelu.", {
      exact: true,
    }),
  ).toBeVisible();
});

test("a question without a session gets no stream and never reaches the model", async ({
  page,
  context,
  request,
}) => {
  const before = await modelCalls(request);

  // Posted straight to the handler: sent to the sign-in page, never a stream.
  const answer = await page.request.post("/api/chat", {
    data: { question: EXPENSE_QUESTION, history: [] },
    maxRedirects: 0,
  });
  expect(answer.status()).toBe(307);
  expect(new URL(answer.headers().location ?? "", "http://localhost").pathname).toBe("/login");
  expect(answer.headers()["content-type"] ?? "").not.toContain("application/x-ndjson");

  // From the page, after the session is gone: the page says so and leads to the sign-in.
  await signIn(page);
  await openChat(page);
  await context.clearCookies();
  await ask(page, EXPENSE_QUESTION);
  const expired = turn(page, EXPENSE_QUESTION);
  await expect(expired.getByText("Sesja wygasła — zaloguj się ponownie")).toBeVisible();
  await expect(expired.getByRole("link", { name: "Zaloguj się" })).toHaveAttribute("href", "/login");

  expect(await modelCalls(request)).toBe(before);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the question, the answer and its table fit the screen", async ({ page }) => {
    await signIn(page);
    await openChat(page);
    // An example question fills in the field.
    await page.getByRole("button", { name: EXPENSE_QUESTION }).click();
    await expect(page.getByLabel("Pytanie", { exact: true })).toHaveValue(EXPENSE_QUESTION);
    await page.getByRole("button", { name: "Wyślij" }).click();

    const answer = turn(page, EXPENSE_QUESTION);
    await expect(answer.getByText(FAKE_ANSWERS.expense, { exact: true })).toBeVisible();
    await answer.getByRole("button", { name: "Jak policzono" }).click();
    await expect(answer.getByRole("table")).toBeVisible();
    // Only the table scrolls sideways, never the page.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    // A table that fits gets no hint.
    await expect(answer.getByText(TABLE_SCROLLS_HINT)).toHaveCount(0);

    // The month totals are wider than the screen: a hint says the table scrolls.
    const totals = "Sumy marca 2026";
    await ask(page, totals);
    const second = turn(page, totals);
    await expect(second.getByText(FAKE_ANSWERS.totals, { exact: true })).toBeVisible();
    await second.getByRole("button", { name: "Jak policzono" }).click();
    const region = second.getByRole("region", { name: "Sumy miesięcy" });
    await expect(region.getByText(TABLE_SCROLLS_HINT)).toBeVisible();
    // The amount headings sit over their amounts, on the right.
    await expect(region.getByRole("columnheader", { name: "Wydatki" })).toHaveCSS(
      "text-align",
      "right",
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
});
