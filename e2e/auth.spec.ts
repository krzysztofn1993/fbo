import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";
import { expectToast, toast } from "./toast";

// The scenarios run in order: the sign-in throttle is shared by the whole
// server, so the number of failed attempts before each success matters.
// Never add a third wrong attempt in a row: the throttle starts after three.
test.describe.configure({ mode: "serial" });

const SESSION_COOKIE = "__Host-kn_session";
const INVALID_CREDENTIALS = "Nieprawidłowa nazwa użytkownika lub hasło.";

async function submitLogin(page: Page, user: string, secret: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(user);
  await page.getByLabel("Hasło").fill(secret);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
}

async function signIn(page: Page): Promise<void> {
  await submitLogin(page, username, password);
  await expect(page).toHaveURL("/");
  await expect(page.getByText(`Zalogowano jako ${username}`)).toBeVisible();
}

async function sessionCookie(context: BrowserContext) {
  const cookies = await context.cookies();
  return cookies.find((cookie) => cookie.name === SESSION_COOKIE);
}

test("the browser stores the __Host- Secure session cookie on http://localhost", async ({
  page,
  context,
}) => {
  await signIn(page);

  const cookie = await sessionCookie(context);
  expect(cookie, `${SESSION_COOKIE} was not stored`).toBeDefined();
  expect(cookie?.secure).toBe(true);
});

test("a request without a session gets a redirect and no protected content", async ({
  request,
  baseURL,
}) => {
  const response = await request.get("/", { maxRedirects: 0 });

  expect(response.status()).toBe(307);
  const location = response.headers()["location"];
  expect(location).toBeDefined();
  expect(new URL(location ?? "", baseURL).pathname).toBe("/login");
  expect(await response.text()).not.toContain("Zalogowano jako");
});

test("visiting any path without a session ends on /login", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL("/login");

  await page.goto("/nieistniejaca-sciezka");
  await expect(page).toHaveURL("/login");
});

test("the icons of the app load without a session, and no path like theirs does", async ({
  request,
  baseURL,
}) => {
  const login = await request.get("/login", { maxRedirects: 0 });
  expect(login.status()).toBe(200);
  const html = await login.text();
  const links = html.match(/<link\b[^>]*\brel="(?:icon|apple-touch-icon)"[^>]*>/g) ?? [];
  const icons = links.map((link) => {
    const href = /\bhref="([^"]+)"/.exec(link)?.[1] ?? "";
    return href.replaceAll("&amp;", "&");
  });
  expect(icons.map((icon) => new URL(icon, baseURL).pathname).sort()).toEqual([
    "/apple-icon.png",
    "/favicon.ico",
    "/icon.svg",
  ]);

  for (const icon of icons) {
    const response = await request.get(icon, { maxRedirects: 0 });
    expect(response.status(), icon).toBe(200);
    expect(response.headers()["content-type"], icon).toMatch(/^image\//);
    expect(response.headers()["set-cookie"], icon).toBeUndefined();
  }

  for (const path of ["/icon.svgx", "/icon.svg/x", "/favicon.icox", "/apple-icon.pngx"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(new URL(response.headers()["location"] ?? "", baseURL).pathname, path).toBe("/login");
  }
});

/** Expects the refusal of a sign-in as a toast, with neither field marked invalid. */
async function expectRefused(page: Page): Promise<void> {
  await expectToast(page, INVALID_CREDENTIALS, { type: "error" });
  await expect(page).toHaveURL("/login");
  for (const label of ["Nazwa użytkownika", "Hasło"]) {
    await expect(page.getByLabel(label)).not.toHaveAttribute("aria-invalid", /.*/);
  }
}

test("a wrong username and a wrong password give the same message", async ({ page }) => {
  await submitLogin(page, "wrong-user", password);
  await expectRefused(page);

  await submitLogin(page, username, "wrong-password-0123");
  await expectRefused(page);

  // Corrected on the same page, the sign-in opens the home page, and the
  // refusal does not stay over it.
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByText(`Zalogowano jako ${username}`)).toBeVisible();
  await expect(toast(page, INVALID_CREDENTIALS)).toHaveCount(0);
});

test("signing in opens the home page with a strict session cookie", async ({ page, context }) => {
  await signIn(page);

  const cookie = await sessionCookie(context);
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Strict" });
});

test("a signed-in user visiting /login lands on the home page", async ({ page }) => {
  await signIn(page);

  await page.goto("/login");
  await expect(page).toHaveURL("/");
  await expect(page.getByText(`Zalogowano jako ${username}`)).toBeVisible();
});

test("signing out removes the session", async ({ page, context }) => {
  await signIn(page);

  await page.getByRole("button", { name: "Wyloguj" }).click();
  await expect(page).toHaveURL("/login");
  expect(await sessionCookie(context)).toBeUndefined();

  await page.goto("/");
  await expect(page).toHaveURL("/login");
});
