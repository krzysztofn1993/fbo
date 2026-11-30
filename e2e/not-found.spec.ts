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

test("an unknown address shows the 404 page inside the app shell", async ({ page }) => {
  await signIn(page);

  const response = await page.goto("/nieistniejaca/sciezka");
  expect(response?.status()).toBe(404);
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
