import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

// The keyboard of a delete question (`src/components/delete-question.ts`),
// the same check in the test of every question: the open button shows the
// question with the focus on its take-back button, and Escape takes it back
// and gives the focus to the open button again. Each test passes its own
// locators, scoped as it scopes the rest.

/**
 * Clicks `ask`, expects `takeBack` focused, presses Escape, then expects
 * `question` gone and `ask` focused.
 */
export async function expectEscapeTakesBack({
  page,
  ask,
  takeBack,
  question,
}: {
  page: Page;
  ask: Locator;
  takeBack: Locator;
  question: Locator;
}): Promise<void> {
  await ask.click();
  await expect(takeBack).toBeFocused();
  await expectEscapeCloses({ page, ask, question });
}

/** Presses Escape in an open question, then expects `question` gone and `ask` focused. */
export async function expectEscapeCloses({
  page,
  ask,
  question,
}: {
  page: Page;
  ask: Locator;
  question: Locator;
}): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(ask).toBeFocused();
}
