import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";

// Only a signed-in user reaches a 404 (Proxy sends everyone else to /login),
// so the 404 page keeps the app shell. Only correct sign-ins here: the sign-in
// throttle is shared by the server.

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

// The HTML the server sent, without its scripts: what the browser shows
// before any JavaScript runs (the RSC payload in the scripts also carries the
// text, so it must not count).
function markup(html: string): string {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "");
}

test("an unknown address shows the 404 page inside the app shell", async ({ page }) => {
  await signIn(page);

  // The catch-all route renders the not-found content itself, so the server
  // sends the shell and the text as HTML, and the response answers 200.
  const html = await page.request.get("/nieistniejaca/sciezka");
  expect(html.status()).toBe(200);
  const sent = markup(await html.text());
  expect(sent).toContain('<nav aria-label="Sekcje">');
  expect(sent).toMatch(/<h1\b[^>]*>Nie znaleziono<\/h1>/);
  expect(sent).toContain("Wróć na pulpit");

  const response = await page.goto("/nieistniejaca/sciezka");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: "Nie znaleziono" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Sekcje" })).toBeVisible();
  await expect(page.getByText(`Zalogowano jako ${username}`)).toBeVisible();

  await page.getByRole("link", { name: "Wróć na pulpit" }).click();
  await expect(page).toHaveURL("/");
});

test("a transaction that does not exist keeps the app shell", async ({ page }) => {
  await signIn(page);

  await page.goto("/transactions/01900000-0000-7000-8000-000000000000");
  await expect(page.getByRole("heading", { level: 1, name: "Nie znaleziono" })).toBeVisible();
  // The page title of the details is replaced, so the 404 heading is the only one.
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await page.getByRole("navigation", { name: "Sekcje" }).getByRole("link", { name: "Konta" }).click();
  await expect(page).toHaveURL("/accounts");
});
