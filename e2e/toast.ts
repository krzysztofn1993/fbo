import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

// The toasts that answer a save (`src/components/ui/sonner.tsx`), found, checked
// and closed the same way in every test. A refusal or a warning stays until
// its close button is pressed, so a test that checks for no toast closes the
// open ones first.

/**
 * The live region of the toaster. sonner names it "Powiadomienia" followed by
 * its keyboard shortcut ("Powiadomienia alt+T"), which also keeps it apart
 * from the kitchen-sink section named "Powiadomienia".
 */
function toastRegion(page: Page): Locator {
  return page.getByRole("region", { name: /^Powiadomienia / });
}

/** A toast still open: a closed one stays in the page for its exit animation. */
const OPEN_TOAST = '[data-sonner-toast]:not([data-removed="true"])';

/** The open toast with `text` in the toaster's region. */
export function toast(page: Page, text: string | RegExp): Locator {
  return toastRegion(page).locator(OPEN_TOAST).filter({ hasText: text });
}

/**
 * Expects the toast with `text` visible and in the viewport, and of `type`
 * (its `data-type`) when given.
 */
export async function expectToast(
  page: Page,
  text: string | RegExp,
  { type }: { type?: "success" | "error" | "warning" } = {},
): Promise<void> {
  const found = toast(page, text);
  await expect(found).toBeVisible();
  await expect(found).toBeInViewport();
  if (type !== undefined) {
    await expect(found).toHaveAttribute("data-type", type);
  }
}

/** Presses the close button of every open toast, front first, until none is left. */
export async function closeToasts(page: Page): Promise<void> {
  const closeButtons = toastRegion(page)
    .locator(OPEN_TOAST)
    .getByRole("button", { name: "Zamknij powiadomienie" });
  let count = await closeButtons.count();
  while (count > 0) {
    await closeButtons.first().click();
    count -= 1;
    await expect(closeButtons).toHaveCount(count);
  }
}

/** How long a reload is watched for a toast that must not come back, in milliseconds. */
const NO_TOAST_WATCH_MS = 750;

/** The one-shot cookie that carries the toast of a save across its redirect. */
const REDIRECT_NOTICE_COOKIE = "fbo_notice";

/**
 * Expects the toast with `text` that a save left for the page it redirected
 * to, then that the page deleted its cookie, and that a reload shows it no
 * more.
 */
export async function expectRedirectToast(
  page: Page,
  text: string | RegExp,
  options: { type?: "success" | "error" | "warning" } = {},
): Promise<void> {
  await expectToast(page, text, options);
  await expect
    .poll(async () =>
      (await page.context().cookies()).some((cookie) => cookie.name === REDIRECT_NOTICE_COOKIE),
    )
    .toBe(false);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  // The heading is in the static shell; the toast would come from the part
  // of the shell that streams in and fires once the page is hydrated. Wait
  // for the stream and the scripts, then watch for a moment: a check made at
  // once would pass before that part could fire.
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(NO_TOAST_WATCH_MS);
  await expect(toast(page, text)).toHaveCount(0);
}
