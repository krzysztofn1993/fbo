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
