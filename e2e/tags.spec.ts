import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { eq, notInArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { tags, transactions, transactionTags } from "../src/lib/db/schema.ts";
import { fixtureTags } from "./fixtures/tags";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { expectToast } from "./toast";

// The tags of a transaction: the card "Tagi" of its details, on the fixture
// "Zakupy 7", which has none, with the tags of e2e/fixtures/tags.ts. Each test
// takes away the tags it puts on or makes, in a `finally` and straight in the
// database, so the other files and the screenshots see the fixtures only; the
// history entries stay, recorded today, outside the months the other files
// open. Only correct sign-ins here: the sign-in throttle is shared by the
// server. A page left by a link stays in the document, hidden, so the locators
// take the visible one.

const DESCRIPTION = "Zakupy 7";

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/** The card "Tagi" of the details. */
function card(page: Page): Locator {
  return page.getByRole("region", { name: "Tagi", exact: true }).filter({ visible: true });
}

function field(page: Page): Locator {
  return card(page).getByRole("combobox", { name: "Dodaj tag" });
}

function suggestions(page: Page): Locator {
  return card(page).getByRole("listbox", { name: "Podpowiedzi tagów" });
}

/** The chips of the transaction, by their names. */
function chips(page: Page): Locator {
  return card(page).getByRole("list", { name: "Tagi transakcji" }).getByRole("listitem");
}

/**
 * Waits until React has hydrated the field: a press or a text before that
 * would not open its list. It reads the private field React puts on each
 * element it has hydrated, as `e2e/term.spec.ts` does.
 */
async function hydrated(page: Page): Promise<void> {
  await expect
    .poll(() =>
      field(page).evaluate((element) =>
        Object.keys(element).some((key) => key.startsWith("__reactProps")),
      ),
    )
    .toBe(true);
}

/** Opens the details of "Zakupy 7", which starts without tags. */
async function openDetails(page: Page): Promise<void> {
  await signIn(page);
  await page.goto("/transactions?q=Zakupy+7");
  await page.getByRole("link", { name: DESCRIPTION, exact: true }).click();
  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]{36}/);
  await expect(card(page).getByText("Transakcja nie ma tagów.")).toBeVisible();
  await hydrated(page);
}

/** Takes every tag off "Zakupy 7" and deletes the tags that are not of the fixtures. */
async function restoreTags(): Promise<void> {
  const pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
  const db = drizzle({ client: pool });
  try {
    const [transaction] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.description, DESCRIPTION));
    await db.delete(transactionTags).where(eq(transactionTags.transactionId, transaction.id));
    await db.delete(tags).where(
      notInArray(
        tags.name,
        fixtureTags.map((tag) => tag.name),
      ),
    );
  } finally {
    await pool.end();
  }
}

for (const [name, viewport] of [
  ["at 1280 px", { width: 1280, height: 800 }],
  ["at 390 px", { width: 390, height: 844 }],
] as const) {
  test.describe(name, () => {
    test.use({ viewport });

    test("a tag found by a fragment is put on with Enter, and a removed one stays gone", async ({
      page,
    }) => {
      try {
        await openDetails(page);
        await field(page).pressSequentially("jazd");
        await expect(suggestions(page).getByRole("option")).toHaveText([
          "wyjazd A",
          "wyjazd B 2026",
          "Utwórz tag „jazd”",
        ]);
        await expect(card(page).getByRole("status")).toHaveText("Podpowiedzi: 3");
        await page.keyboard.press("Enter");
        await expectToast(page, "Dodano tag „wyjazd A”.", { type: "success" });
        await expect(chips(page)).toHaveText(["wyjazd A"]);

        // Ready for the next tag: empty, with the focus and without a list.
        await expect(field(page)).toBeFocused();
        await expect(field(page)).toHaveValue("");
        await expect(suggestions(page)).toHaveCount(0);

        await page.reload();
        await expect(chips(page)).toHaveText(["wyjazd A"]);
        await hydrated(page);
        await card(page).getByRole("button", { name: "Zdejmij tag „wyjazd A”" }).click();
        await expectToast(page, "Zdjęto tag „wyjazd A”.", { type: "success" });
        await expect(chips(page)).toHaveCount(0);
        await expect(field(page)).toBeFocused();

        await page.reload();
        await expect(card(page).getByText("Transakcja nie ma tagów.")).toBeVisible();
      } finally {
        await restoreTags();
      }
    });

    test("a new name makes a tag, which is suggested from then on", async ({ page }) => {
      try {
        await openDetails(page);
        await field(page).pressSequentially("  Wyjazd   Ł ");
        const create = suggestions(page).getByRole("option", { name: "Utwórz tag „Wyjazd Ł”" });
        await create.click();
        await expectToast(page, "Dodano tag „Wyjazd Ł”.", { type: "success" });
        await expect(chips(page)).toHaveText(["Wyjazd Ł"]);

        // The same name without its case and diacritics is that tag, chosen already.
        await field(page).pressSequentially("wyjazd l");
        await expect(suggestions(page)).toHaveCount(0);
        await expect(card(page).getByText("Ten tag jest już wybrany.")).toBeVisible();

        // Another transaction can take it.
        await page.goto("/transactions?q=Zakupy+8");
        await page.getByRole("link", { name: "Zakupy 8", exact: true }).click();
        await expect(card(page).getByText("Transakcja nie ma tagów.")).toBeVisible();
        await hydrated(page);
        await field(page).pressSequentially("wyjazd l");
        await expect(suggestions(page).getByRole("option")).toHaveText(["Wyjazd Ł"]);
      } finally {
        await restoreTags();
      }
    });
  });
}

test("a comment typed but not saved survives the saving of a tag", async ({ page }) => {
  try {
    await openDetails(page);
    const comment = page
      .getByRole("form", { name: "Ustawienia transakcji" })
      .filter({ visible: true })
      .getByLabel("Komentarz", { exact: true });
    await comment.fill("Notatka w trakcie pisania");

    await field(page).pressSequentially("mont");
    await page.keyboard.press("Enter");
    await expectToast(page, "Dodano tag „remont”.", { type: "success" });
    await expect(chips(page)).toHaveText(["remont"]);
    await expect(comment).toHaveValue("Notatka w trakcie pisania");

    // The tag did not move the version of the transaction, so the form still saves.
    await comment.fill("");
    await page.getByRole("button", { name: "Zapisz ustawienia" }).click();
    await expectToast(page, "Bez zmian: ustawienia transakcji są takie same.");
  } finally {
    await restoreTags();
  }
});

test("the list opens on typing, a click or the down arrow, and Escape closes it", async ({
  page,
}) => {
  try {
    await openDetails(page);
    // Not on the focus alone.
    await field(page).focus();
    await expect(field(page)).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("ArrowDown");
    await expect(suggestions(page).getByRole("option")).toHaveText([
      "remont",
      "wyjazd A",
      "wyjazd B 2026",
    ]);
    await page.keyboard.press("Escape");
    await expect(suggestions(page)).toHaveCount(0);
    await field(page).click();
    await expect(suggestions(page)).toBeVisible();

    // The arrows move past the tag that Enter would take first.
    await field(page).pressSequentially("wyj");
    await expect(suggestions(page).getByRole("option", { selected: true })).toHaveText("wyjazd A");
    await page.keyboard.press("ArrowDown");
    await expect(suggestions(page).getByRole("option", { selected: true })).toHaveText(
      "wyjazd B 2026",
    );
    // Escape keeps the text, and Enter then opens the list again and sends nothing.
    await page.keyboard.press("Escape");
    await expect(suggestions(page)).toHaveCount(0);
    await expect(field(page)).toHaveValue("wyj");
    await page.keyboard.press("Enter");
    await expect(suggestions(page)).toBeVisible();
    await expect(chips(page)).toHaveCount(0);
  } finally {
    await restoreTags();
  }
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the button that takes a tag off is 44 px in both directions, apart from the next one", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto("/transactions?q=Zakupy+4");
    await page.getByRole("link", { name: "Zakupy 4", exact: true }).click();
    await expect(chips(page)).toHaveText(["wyjazd A", "wyjazd B 2026"]);

    for (const tag of ["wyjazd A", "wyjazd B 2026"]) {
      const button = card(page).getByRole("button", { name: `Zdejmij tag „${tag}”` });
      await button.scrollIntoViewIfNeeded();
      // The size of the area whose presses reach the button, counted from its
      // middle in steps of a pixel, so up to one pixel less than it is.
      const size = await button.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const hits = (dx: number, dy: number) => {
          const hit = document.elementFromPoint(x + dx, y + dy);
          return hit !== null && element.contains(hit);
        };
        const reach = (dx: number, dy: number) => {
          let steps = 0;
          while (steps < 60 && hits(dx * (steps + 1), dy * (steps + 1))) {
            steps += 1;
          }
          return steps;
        };
        return { width: reach(-1, 0) + reach(1, 0) + 1, height: reach(0, -1) + reach(0, 1) + 1 };
      });
      expect(size.width).toBeGreaterThanOrEqual(43);
      expect(size.height).toBeGreaterThanOrEqual(43);
    }
  });
});
