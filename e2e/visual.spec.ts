import { readdirSync } from "node:fs";
import { basename, dirname } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { and, eq, isNotNull, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { applyCategorySuggestions } from "../src/lib/category-suggestions/apply-write.ts";
import {
  accounts,
  categories,
  classificationRules,
  modelSuggestionAttempts,
  tags,
  transactionParts,
  transactions,
} from "../src/lib/db/schema.ts";
import type { TransactionId } from "../src/lib/ids.ts";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { closeToasts } from "./toast";

// The visual gate of the UI contract: the kitchen sink (every component and
// state of the views on the theme, made-up data; the states of the chat, of
// the proposals, of the rules, of the suggestions and of the tags also on
// their own), the chat with an empty conversation, the proposals with none
// open (no spec leaves one open, so no count is in the menu of any capture),
// the transaction list (also filtered, filtered by a tag with its sums in two
// currencies, with tags, the open panel of the tags of a row and the
// confirmation of a change of the tags of two transactions, and the rows with
// a pending suggestion and the confirmation of an approval of suggestions on
// two transactions and a rule the test writes in a month no other spec opens
// and deletes after), the history (also of one transaction and of one batch),
// the month overview (with the plan of its month), the budget of a month (also
// with the editor of its plan open, and with the pool, a root category group
// and the fixed lists folded), the fixed items (their list with the
// occurrences of a month, the page of one, and the details of a transaction
// that paid one), the annual report (with its category matrices unfolded), the
// accounts (also the forms of a new and of an edited account, and the preview
// of a merge), the 404 of a transaction, an account, a category, a person and
// a fixed item, the people and the category tree (also the forms of a new and
// of an edited category, the labels of one with the preview of a rename, and
// the previews of a move and of a merge of a category) with the E2E data, on a
// desktop and on a phone, plus hover and keyboard focus (on the category tree
// with a folded group), and at the narrowest tablet width (next to the
// sidebar) the month overview and the parts table of the details; also the
// form of a new transaction and the details of one added by hand, which the
// test writes in a month no other spec opens and deletes after. The full-page
// captures longer than the screen (desktop and tablet) also show the sidebar
// background down to the bottom of the page. The live toasts of the kitchen
// sink are shot in the window, on a desktop and on a phone.
// Update a baseline (`npx playwright test e2e/visual.spec.ts
// --update-snapshots`) only for an intended visual change, and say in the
// commit what changed.

const PHONE = { width: 390, height: 844 };
// The narrowest width with the sidebar, where the content column is narrowest.
const TABLET = { width: 768, height: 1024 };
// Hover and focus are shown by a fill or ring colour, and a change between two
// theme tokens of similar lightness (an outline button's hover going from muted
// to accent) stays under Playwright's default per-pixel colour threshold of 0.2.
// The screenshots of these states compare colours more strictly; no pixel may
// differ, as everywhere else.
const STATE = { threshold: 0.05 };
// The height of the window the kitchen sink is shot in, one slice at a time.
const KITCHEN_SINK_SLICE = 6000;

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/** Waits until the streamed parts of a page are in and the fonts are loaded. */
async function settled(page: Page, heading: string, currentSection?: string): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  // The sidebar (wide screens only) streams the user and the current section.
  if ((page.viewportSize()?.width ?? 0) >= 768) {
    await expect(page.getByText(`Zalogowano jako ${username}`)).toBeVisible();
    if (currentSection !== undefined) {
      await expect(page.getByRole("link", { name: currentSection, exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
    }
  }
  await page.evaluate(() => document.fonts.ready);
}

/**
 * The days and times on the cards of the banks, by their field: the server
 * counts them from its own clock (the consent from the start of the run, the
 * next automatic download from the hour), so they would change the width of
 * the text from run to run.
 */
const FIXED_BANK_DATES: Record<string, string> = {
  "consent-valid-until": "01.09.2026",
  "last-successful-sync": "15.03.2026 06:00",
  "next-sync-at": "15.03.2026 15:30",
};

/**
 * Puts the fixed text of `FIXED_BANK_DATES`, written as the page writes a
 * date, into the date fields of the cards of the banks, so the frame of the
 * real page stays in the screenshot and the clock does not move it.
 */
async function fixBankDates(page: Page): Promise<void> {
  for (const [testId, text] of Object.entries(FIXED_BANK_DATES)) {
    await page
      .getByTestId(testId)
      .locator("time")
      .evaluateAll((times, fixed) => {
        for (const time of times) {
          time.textContent = fixed;
        }
      }, text);
  }
}

/**
 * Deletes every answer of the model. The app asks the fake model right after
 * an add, a download or a change of the categories, so the specs that ran
 * before leave answers, which the rules page shows with the day of the last
 * one and a smaller number of waiting transactions; without them it shows
 * "Model jeszcze nie odpowiadał" with the number of the fixtures, whichever
 * specs ran before.
 */
async function forgetModelAnswers(): Promise<void> {
  const pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
  try {
    await drizzle({ client: pool }).delete(modelSuggestionAttempts);
  } finally {
    await pool.end();
  }
}

/**
 * Writes a cash expense added by hand with one approved part to the fixture
 * account "Dom", in a month no other spec opens, and gives its ID.
 */
async function insertManualTransaction(pool: pg.Pool): Promise<TransactionId> {
  const db = drizzle({ client: pool });
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.name, "Dom"));
  const [category] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.name, "Podkategoria 1"), isNotNull(categories.parentId)));
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: account.id,
      bookingDate: "2025-07-14",
      amountMinor: -4550n,
      description: "Wydatek gotówką dodany ręcznie",
      origin: "manual",
    })
    .returning({ id: transactions.id });
  await db.insert(transactionParts).values({
    transactionId: row.id,
    categoryId: category.id,
    amountMinor: -4550n,
    approved: true,
  });
  return row.id;
}

/** The description, and the pattern of the rule, of the transactions with a suggestion. */
const SUGGESTED = "Kawiarnia zrzutu ekranu";

/**
 * Writes two expenses without parts on "bank 1", in a month no other spec
 * opens, and a rule that suggests "Kategoria B / Podkategoria 1" for their
 * description only, and runs the suggestions for these two alone.
 */
async function insertSuggestedTransactions(pool: pg.Pool): Promise<void> {
  const db = drizzle({ client: pool });
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.name, "bank 1"));
  const [category] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.name, "Podkategoria 1"), isNotNull(categories.parentId)));
  await db.insert(classificationRules).values({
    kind: "description_pattern",
    origin: "manual",
    pattern: SUGGESTED,
    categoryId: category.id,
  });
  const rows = await db
    .insert(transactions)
    .values(
      [-1890n, -2340n].map((amountMinor, index) => ({
        accountId: account.id,
        bookingDate: `2024-11-1${index}`,
        amountMinor,
        description: `${SUGGESTED} ${index + 1}`,
        origin: "manual" as const,
      })),
    )
    .returning({ id: transactions.id });
  await applyCategorySuggestions(db, { scope: rows.map((row) => row.id), trigger: "manual" });
}

/** Opens the details of a transaction on the first page of the list. */
async function openDetails(page: Page, description: string): Promise<void> {
  await page.goto("/transactions");
  await page.getByRole("link", { name: description, exact: true }).click();
  await settled(page, "Transakcja", "Transakcje");
  await expect(page.getByRole("region", { name: "Możliwy duplikat" })).toBeVisible();
}

/** Chooses `option` in the category field `label`, found by typing `fragment` into its search. */
async function chooseCategory(
  page: Page,
  label: string,
  fragment: string,
  option: string,
): Promise<void> {
  await page.getByRole("combobox", { name: label }).filter({ visible: true }).click();
  await page.getByRole("combobox", { name: "Szukaj kategorii" }).fill(fragment);
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(page.getByRole("combobox", { name: label }).filter({ visible: true })).toContainText(
    option,
  );
}

for (const [name, viewport] of [
  ["desktop", undefined],
  ["phone", PHONE],
] as const) {
  test.describe(name, () => {
    if (viewport !== undefined) {
      test.use({ viewport });
    }

    test("the kitchen sink shows every state", async ({ page }, testInfo) => {
      // Some 30 tall slices on a wide screen and 50 on a phone, each allowed
      // 20 s, and longer while the baselines are written: more than three
      // times the default 30 s of a test on a slow runner.
      test.setTimeout(300_000);
      await signIn(page);
      await page.goto("/kitchen-sink");
      await settled(page, "Stany komponentów");
      // The longest page of the gate, far taller than Chromium paints in one
      // full-page capture: past some height whole columns and controls are
      // left out, and not the same ones each time. It is shot in slices of a
      // tall window instead, scrolled one slice at a time, which together
      // cover the whole page; the last slice ends at the bottom of the page.
      const width = page.viewportSize()?.width ?? 1280;
      await page.setViewportSize({ width, height: KITCHEN_SINK_SLICE });
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      const slices = Math.ceil(height / KITCHEN_SINK_SLICE);
      const shot: string[] = [];
      for (let slice = 0; slice < slices; slice += 1) {
        const top = Math.max(0, Math.min(slice * KITCHEN_SINK_SLICE, height - KITCHEN_SINK_SLICE));
        await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), top);
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(top);
        const number = String(slice + 1).padStart(2, "0");
        const sliceName = `kitchen-sink-${name}-${number}.png`;
        shot.push(basename(testInfo.snapshotPath(sliceName)));
        // A CI runner needs more than the default 5 s for a slice this tall.
        await expect(page).toHaveScreenshot(sliceName, {
          timeout: 20_000,
        });
      }
      // The number of slices follows the height of the page: once it is
      // shorter, the baselines of the slices it no longer has must go too, or
      // they would stay in the repository compared with nothing.
      const baselines = readdirSync(dirname(testInfo.snapshotPath(`kitchen-sink-${name}-01.png`)))
        .filter((file) => file.startsWith(`kitchen-sink-${name}-`))
        .sort();
      expect(baselines, "delete the baselines of slices the page no longer has").toEqual(
        shot.sort(),
      );
    });

    // The states of the chat on made-up turns, apart from the slices of the
    // whole page, so a change of the chat shows in its own baseline.
    test("the states of the chat in the kitchen sink", async ({ page }) => {
      await signIn(page);
      await page.goto("/kitchen-sink");
      await settled(page, "Stany komponentów");
      const chat = page.getByRole("region", { name: "Czat", exact: true });
      await expect(chat.getByRole("heading", { level: 3, name: "Sesja wygasła" })).toBeVisible();
      await expect(chat).toHaveScreenshot(`kitchen-sink-chat-${name}.png`, { timeout: 20_000 });
    });

    // The states of the proposals of the chat on made-up proposals, apart from
    // the slices of the whole page, so a change of them shows in its own baseline.
    test("the states of the proposals in the kitchen sink", async ({ page }) => {
      await signIn(page);
      await page.goto("/kitchen-sink");
      await settled(page, "Stany komponentów");
      const proposals = page.getByRole("region", { name: "Propozycje", exact: true });
      await expect(
        proposals.getByRole("heading", { level: 3, name: "Menu z liczbą otwartych propozycji" }),
      ).toBeVisible();
      await expect(proposals).toHaveScreenshot(`kitchen-sink-proposals-${name}.png`, {
        timeout: 20_000,
      });
    });

    // The rules of the fixtures (`e2e/fixtures/rules.ts`): every spec deletes
    // the rules it adds, so these three are the list. The line of the model
    // is shown without its answers (`forgetModelAnswers`).
    test("the rules", async ({ page }) => {
      await forgetModelAnswers();
      await signIn(page);
      await page.goto("/rules");
      await settled(page, "Reguły", "Reguły");
      await expect(page.getByText("opis zawiera „sklep reguły testowej”").filter({ visible: true })).toBeVisible();
      await expect(page).toHaveScreenshot(`rules-${name}.png`, { fullPage: true });
    });

    test("the rules to fix", async ({ page }) => {
      await forgetModelAnswers();
      await signIn(page);
      await page.goto("/rules?problem=1");
      await settled(page, "Reguły", "Reguły");
      await expect(page.getByText("Tylko reguły do poprawy")).toBeVisible();
      await expect(page).toHaveScreenshot(`rules-problem-${name}.png`, { fullPage: true });
    });

    // The proposals of rules out of the history of the fixtures.
    test("the proposals of rules", async ({ page }) => {
      await signIn(page);
      await page.goto("/rules/proposals");
      await settled(page, "Propozycje z historii", "Reguły");
      await expect(page.getByRole("region", { name: "Propozycje reguł z historii" })).toBeVisible();
      await expect(page).toHaveScreenshot(`rule-proposals-${name}.png`, { fullPage: true });
    });

    test("the form of a new rule", async ({ page }) => {
      await signIn(page);
      await page.goto("/rules/new");
      await settled(page, "Nowa reguła", "Reguły");
      await expect(page.getByRole("button", { name: "Zapisz regułę" })).toBeVisible();
      await expect(page).toHaveScreenshot(`rule-new-${name}.png`, { fullPage: true });
    });

    // The states of the rules on made-up rules, apart from the slices of the
    // whole page, so a change of them shows in its own baseline.
    test("the states of the rules in the kitchen sink", async ({ page }) => {
      await signIn(page);
      await page.goto("/kitchen-sink");
      await settled(page, "Stany komponentów");
      const rules = page.getByRole("region", { name: "Reguły", exact: true });
      await expect(
        rules.getByRole("heading", { level: 3, name: "Historia zmian — karty filtra reguły" }),
      ).toBeVisible();
      await expect(rules).toHaveScreenshot(`kitchen-sink-rules-${name}.png`, { timeout: 20_000 });
    });

    // The suggestions of categories on made-up data (the card on the details,
    // the list with its filter, "Zastosuj reguły", the history entry), apart
    // from the slices of the whole page like the rules.
    test("the states of the suggestions in the kitchen sink", async ({ page }) => {
      await signIn(page);
      await page.goto("/kitchen-sink");
      await settled(page, "Stany komponentów");
      const suggestions = page.getByRole("region", { name: "Podpowiedzi kategorii", exact: true });
      await expect(
        suggestions.getByRole("heading", {
          level: 3,
          name: "Historia zmian — zatwierdzenie z podpowiedzi",
        }),
      ).toBeVisible();
      await expect(suggestions).toHaveScreenshot(`kitchen-sink-suggestions-${name}.png`, {
        timeout: 20_000,
      });
    });

    // The chips of the tags, their field, the card of a transaction, the rows
    // and the panel of the list, and the page "Tagi" with its forms, on made-up
    // tags, apart from the slices of the whole page like the rules.
    test("the states of the tags in the kitchen sink", async ({ page }) => {
      await signIn(page);
      await page.goto("/kitchen-sink");
      await settled(page, "Stany komponentów");
      // The section comes before the cards in it, which have the same name.
      const tags = page.getByRole("region", { name: "Tagi", exact: true }).first();
      await expect(
        tags.getByRole("heading", {
          level: 3,
          name: "Edycja tagu — ładowanie",
        }),
      ).toBeVisible();
      await expect(tags).toHaveScreenshot(`kitchen-sink-tags-${name}.png`, { timeout: 20_000 });
    });

    // The live toasts of the kitchen sink, in the window: at the bottom right
    // on a desktop and on the bottom edge, full width, on a phone. First one
    // refusal long enough to wrap to two lines, then a success, a warning and
    // a refusal stacked, the newest in front. Each capture shows the toasts
    // on the theme's roles, none of sonner's own colours.
    test("the toasts", async ({ page }) => {
      await signIn(page);
      await page.goto("/kitchen-sink");
      await settled(page, "Stany komponentów");
      const demo = page.getByRole("region", { name: "Powiadomienia", exact: true });
      const showError = demo.getByRole("button", { name: "Pokaż błąd", exact: true });
      // The long page shows its server HTML well before React hydrates it,
      // and a press before that fires nothing.
      await expect
        .poll(() =>
          showError.evaluate((element) =>
            Object.keys(element).some((key) => key.startsWith("__reactProps")),
          ),
        )
        .toBe(true);
      const mounted = page.locator('[data-sonner-toast][data-mounted="true"]');

      await showError.click();
      await expect(mounted).toHaveCount(1);
      // Away from the pressed button (no hover) and from the toaster, which a
      // pointer over it would spread out.
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`toast-error-${name}.png`, { animations: "disabled" });

      await closeToasts(page);
      await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);

      // The success closes itself after 5 s, well after the capture.
      await demo.getByRole("button", { name: "Pokaż trzy", exact: true }).click();
      await expect(mounted).toHaveCount(3);
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`toast-stack-${name}.png`, { animations: "disabled" });
      await closeToasts(page);
    });

    // Every spec finishes the proposals it makes, so none is open here.
    test("the proposals with none open", async ({ page }) => {
      await signIn(page);
      await page.goto("/proposals");
      await settled(page, "Propozycje", "Propozycje");
      await expect(
        page.getByText("Brak propozycji — poproś czat o propozycję kategorii"),
      ).toBeVisible();
      await expect(page).toHaveScreenshot(`proposals-${name}.png`, { fullPage: true });
    });

    // The model setting points at the fake model, so the chat is configured.
    test("the chat with an empty conversation", async ({ page }) => {
      await signIn(page);
      await page.goto("/chat");
      await settled(page, "Czat", "Czat");
      await expect(page.getByText("Zapytaj o swoje dane")).toBeVisible();
      await expect(page).toHaveScreenshot(`chat-${name}.png`, { fullPage: true });
    });

    test("the transaction list", async ({ page }) => {
      await signIn(page);
      await page.goto("/transactions?page=2");
      await settled(page, "Transakcje", "Transakcje");
      await expect(page.getByText("Strona 2 z 2")).toBeVisible();
      await expect(page).toHaveScreenshot(`transactions-${name}.png`, { fullPage: true });
    });

    // Two rows of the page chosen, which the bar above the list counts.
    test("the transaction list with a selection", async ({ page }) => {
      await signIn(page);
      await page.goto("/transactions?page=2");
      await settled(page, "Transakcje", "Transakcje");
      const rows = page.getByRole("checkbox", { name: /^Zaznacz: / }).filter({ visible: true });
      await rows.nth(0).check();
      await rows.nth(1).check();
      await expect(page.getByText("Zaznaczone: 2")).toBeVisible();
      await expect(page).toHaveScreenshot(`transactions-selection-${name}.png`, {
        fullPage: true,
      });
    });

    // Every transaction of a filter, an account chosen and what the move changes.
    test("the confirmation of a move to another account", async ({ page }) => {
      await signIn(page);
      await page.goto(`/transactions/move?q=${encodeURIComponent("Ten sam dzień")}&all=1`);
      await settled(page, "Przeniesienie na inne konto", "Transakcje");
      await page
        .getByLabel("Konto docelowe")
        .selectOption({ label: "bank 1 — Prywatne, osoba A" });
      await expect(page.getByText("Do przeniesienia", { exact: true })).toBeVisible();
      await expect(page).toHaveScreenshot(`transaction-move-${name}.png`, { fullPage: true });
    });

    // A tag one of the two transactions has and a new one, chosen to be put
    // on. The view only: nothing is confirmed.
    test("the confirmation of a change of the tags of many transactions", async ({ page }) => {
      await signIn(page);
      await page.goto("/transactions/tags?from=2026-03-05&to=2026-03-06&all=1");
      await settled(page, "Tagi wybranych transakcji", "Transakcje");
      const form = page.getByRole("form", { name: "Tagi wybranych transakcji" });
      const field = form.getByRole("combobox", { name: "Tagi do dodania" });
      await expect(page.getByText("Wybrano 2 transakcje")).toBeVisible();
      // React has hydrated the field once it opens its list.
      await expect(async () => {
        await field.fill("");
        await field.fill("wyjazd A");
        await expect(form.getByRole("listbox")).toBeVisible({ timeout: 500 });
      }).toPass();
      await field.press("Enter");
      await field.pressSequentially("wyjazd C");
      await field.press("Enter");
      await expect(
        form.getByRole("list", { name: "Wybrane tagi" }).getByRole("listitem"),
      ).toHaveText(["wyjazd AZ tym tagiem: 1 z 2", "wyjazd CnowyZ tym tagiem: 0 z 2"]);
      await expect(page).toHaveScreenshot(`transactions-tags-confirm-${name}.png`, {
        fullPage: true,
      });
    });

    // Every pending suggestion of a filter, with its target, count and sum.
    test("the confirmation of an approval of suggestions", async ({ page }) => {
      const pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
      try {
        await insertSuggestedTransactions(pool);
        await signIn(page);
        await page.goto(
          "/transactions/suggestions?from=2024-11-01&to=2024-11-30&suggestion=pending&all=1&action=approve",
        );
        await settled(page, "Zatwierdzenie podpowiedzi", "Transakcje");
        await expect(page.getByText("Wybrano 2 transakcje z podpowiedzią")).toBeVisible();
        await expect(page).toHaveScreenshot(`transaction-suggestions-${name}.png`, {
          fullPage: true,
        });
      } finally {
        const db = drizzle({ client: pool });
        await db.delete(transactions).where(like(transactions.description, `${SUGGESTED}%`));
        await db.delete(classificationRules).where(eq(classificationRules.pattern, SUGGESTED));
        await pool.end();
      }
    });

    // Two rows with a pending suggestion, each with its target and the button
    // that approves it from the row.
    test("the transaction list with a pending suggestion", async ({ page }) => {
      const pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
      try {
        await insertSuggestedTransactions(pool);
        await signIn(page);
        await page.goto("/transactions?from=2024-11-01&to=2024-11-30");
        await settled(page, "Transakcje", "Transakcje");
        await expect(page.getByText("Liczba transakcji: 2")).toBeVisible();
        await expect(
          page
            .getByRole("button", { name: /^Zatwierdź podpowiedź: / })
            .filter({ visible: true }),
        ).toHaveCount(2);
        await expect(page).toHaveScreenshot(`transactions-suggestion-row-${name}.png`, {
          fullPage: true,
        });
      } finally {
        const db = drizzle({ client: pool });
        await db.delete(transactions).where(like(transactions.description, `${SUGGESTED}%`));
        await db.delete(classificationRules).where(eq(classificationRules.pattern, SUGGESTED));
        await pool.end();
      }
    });

    // A chosen state and a filter behind "more filters", which therefore starts open.
    test("the transaction list with filters", async ({ page }) => {
      await signIn(page);
      await page.goto("/transactions?state=needs_review&scope=all");
      await settled(page, "Transakcje", "Transakcje");
      await expect(page.getByText("Liczba transakcji: 1")).toBeVisible();
      await expect(page.getByRole("button", { name: "Więcej filtrów" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      await expect(page).toHaveScreenshot(`transactions-filtered-${name}.png`, { fullPage: true });
    });

    // The sheet of the manual approval open on the fixture row in review,
    // its form at the category of the only part. The view only: nothing is
    // approved.
    test("the quick approval sheet of a row", async ({ page }) => {
      await signIn(page);
      await page.goto("/transactions?state=needs_review");
      await settled(page, "Transakcje", "Transakcje");
      await expect(page.getByText("Liczba transakcji: 1")).toBeVisible();
      await page
        .getByRole("button", { name: /^Zatwierdź: Do sprawdzenia/ })
        .filter({ visible: true })
        .click();
      const sheet = page.getByRole("dialog", { name: "Zatwierdź transakcję" });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole("combobox", { name: "Kategoria" })).toContainText(
        "Kategoria C / Podkategoria 3",
      );
      await expect(page).toHaveScreenshot(`transactions-quick-approval-sheet-${name}.png`);
    });

    // "Zakupy 4" with two tags, first on a desktop among rows without any.
    test("the transaction list with tags", async ({ page }) => {
      await signIn(page);
      await page.goto("/transactions?q=Zakupy+4");
      await settled(page, "Transakcje", "Transakcje");
      await expect(
        page
          .getByRole("list", { name: "Tagi transakcji" })
          .filter({ visible: true })
          .getByRole("listitem"),
      ).toHaveText(["wyjazd A", "wyjazd B 2026"]);
      await expect(page).toHaveScreenshot(`transactions-tags-${name}.png`, { fullPage: true });
    });

    // The list of the tag "wyjazd A": its chip in the filter, and the sums of
    // its transactions in PLN and in EUR.
    test("the transaction list filtered by a tag", async ({ page }) => {
      const pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
      let tagId: string;
      try {
        const [tag] = await drizzle({ client: pool })
          .select({ id: tags.id })
          .from(tags)
          .where(eq(tags.name, "wyjazd A"));
        tagId = tag.id;
      } finally {
        await pool.end();
      }
      await signIn(page);
      await page.goto(`/transactions?tag=${tagId}`);
      await settled(page, "Transakcje", "Transakcje");
      await expect(page.getByText("Liczba transakcji: 3")).toBeVisible();
      await expect(
        page.getByRole("list", { name: "Wybrane tagi" }).getByRole("listitem"),
      ).toHaveText(["wyjazd A"]);
      await expect(
        page.getByRole("list", { name: "Suma listy" }).getByRole("listitem"),
      ).toHaveCount(2);
      await expect(page).toHaveScreenshot(`transactions-tag-filter-${name}.png`, {
        fullPage: true,
      });
    });

    // The panel of the tags open on "Zakupy 4", its field with the focus and
    // no suggestions. The view only: no tag changes.
    test("the panel of the tags of a row", async ({ page }) => {
      await signIn(page);
      await page.goto("/transactions?q=Zakupy+4");
      await settled(page, "Transakcje", "Transakcje");
      await page
        .getByRole("button", { name: /^Tagi: Zakupy 4 \(/ })
        .filter({ visible: true })
        .click();
      const sheet = page.getByRole("dialog", { name: "Tagi transakcji" });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole("combobox", { name: "Dodaj tag" })).toBeFocused();
      await expect(page).toHaveScreenshot(`transactions-tags-sheet-${name}.png`);
    });

    test("the sign-in page", async ({ page }) => {
      await page.goto("/login");
      await expect(page.getByRole("heading", { level: 1, name: "Logowanie" })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`login-${name}.png`, { fullPage: true });
    });

    test("the 404 page inside the app shell", async ({ page }) => {
      await signIn(page);
      await page.goto("/nieistniejaca-sciezka");
      await settled(page, "Nie znaleziono");
      await expect(page).toHaveScreenshot(`not-found-${name}.png`, { fullPage: true });
    });

    test("the transaction details", async ({ page }) => {
      await signIn(page);
      await openDetails(page, "Duplikat z banku");
      await expect(page).toHaveScreenshot(`transaction-details-${name}.png`, { fullPage: true });
    });

    // The transaction of the fixtures with two tags; every spec takes away the
    // tags it makes or puts on.
    test("the details of a transaction with tags", async ({ page }) => {
      await signIn(page);
      await page.goto("/transactions?q=Zakupy+4");
      await page.getByRole("link", { name: "Zakupy 4", exact: true }).click();
      await settled(page, "Transakcja", "Transakcje");
      const tags = page.getByRole("region", { name: "Tagi", exact: true });
      await expect(
        tags.getByRole("list", { name: "Tagi transakcji" }).getByRole("listitem"),
      ).toHaveText(["wyjazd A", "wyjazd B 2026"]);
      await expect(page).toHaveScreenshot(`transaction-tags-${name}.png`, { fullPage: true });
    });

    // Opened on a split of the E2E data and closed unsaved, so the data stays.
    test("the split editor on the transaction details", async ({ page }) => {
      await signIn(page);
      await page.goto("/transactions?q=Zakupy+podzielone");
      await page.getByRole("link", { name: "Zakupy podzielone", exact: true }).click();
      await settled(page, "Transakcja", "Transakcje");
      const parts = page.getByRole("region", { name: "Części" });
      await parts.getByRole("button", { name: "Zmień podział", exact: true }).click();
      await expect(parts.getByRole("group", { name: "Część 2" })).toBeVisible();
      await expect(parts.getByText("Podzielono całą kwotę.", { exact: true })).toBeVisible();
      // Away from the fields, which show a hover state.
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`transaction-split-editor-${name}.png`, {
        fullPage: true,
      });
    });

    test("the 404 of a transaction that does not exist", async ({ page }) => {
      await signIn(page);
      await page.goto("/transactions/abc");
      await settled(page, "Nie znaleziono transakcji", "Transakcje");
      await expect(page).toHaveScreenshot(`transaction-not-found-${name}.png`, { fullPage: true });
    });

    // The 404 of each other record, named for it and leading back to its list.
    for (const record of [
      {
        title: "an account",
        file: "account",
        path: "/accounts/abc/edit",
        heading: "Nie znaleziono konta",
        section: "Konta",
      },
      {
        title: "a category",
        file: "category",
        path: "/categories/abc/edit",
        heading: "Nie znaleziono kategorii",
        section: "Kategorie",
      },
      {
        title: "a person",
        file: "person",
        path: "/people/abc/edit",
        heading: "Nie znaleziono osoby",
        section: "Osoby",
      },
      {
        title: "a bank connection",
        file: "bank-connection",
        path: "/bank-connections/abc",
        heading: "Nie znaleziono połączenia",
        section: "Banki",
      },
      {
        title: "a fixed item",
        file: "fixed-item",
        path: "/fixed-items/abc",
        heading: "Nie znaleziono stałej pozycji",
        section: "Stałe pozycje",
      },
    ]) {
      test(`the 404 of ${record.title} that does not exist`, async ({ page }) => {
        await signIn(page);
        await page.goto(record.path);
        await settled(page, record.heading, record.section);
        await expect(page).toHaveScreenshot(`${record.file}-not-found-${name}.png`, {
          fullPage: true,
        });
      });
    }

    // A fixed period: the entries recorded by other tests have the time of the run.
    test("the history", async ({ page }) => {
      await signIn(page);
      await page.goto("/history?from=2026-01-01&to=2026-01-31");
      await settled(page, "Historia zmian", "Historia zmian");
      await expect(page.getByText("Liczba wpisów: 6")).toBeVisible();
      await expect(page).toHaveScreenshot(`history-${name}.png`, { fullPage: true });
    });

    // The transaction's ID is given by the database, so the history is reached
    // from its details.
    test("the history of one transaction", async ({ page }) => {
      await signIn(page);
      await openDetails(page, "Duplikat z banku");
      await page.getByRole("link", { name: "Historia tej transakcji" }).click();
      await settled(page, "Historia zmian", "Historia zmian");
      await expect(page.getByText("Liczba wpisów: 2")).toBeVisible();
      await expect(page).toHaveScreenshot(`history-transaction-${name}.png`, { fullPage: true });
    });

    // The batch's ID is given by the database, so the batch is reached by its
    // link from the February entries of the fixtures.
    test("the history of one batch", async ({ page }) => {
      await signIn(page);
      await page.goto("/history?from=2026-02-01&to=2026-02-28");
      await settled(page, "Historia zmian", "Historia zmian");
      await page
        .getByRole("link", { name: "Cała partia (2)", exact: true })
        .filter({ visible: true })
        .first()
        .click();
      await expect(page.getByText("Partia: 2 wpisy")).toBeVisible();
      await settled(page, "Historia zmian", "Historia zmian");
      await expect(page.getByText("Liczba wpisów: 2")).toBeVisible();
      // Away from the link just followed, so nothing under the pointer shows a hover state.
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`history-batch-${name}.png`, { fullPage: true });
    });

    test("the month overview", async ({ page }) => {
      await signIn(page);
      // A fixed month: the default one follows the clock.
      await page.goto("/?month=2026-03&currency=PLN&scope=all");
      await settled(page, "Pulpit miesiąca", "Pulpit");
      await expect(page.getByText("Transakcje z możliwym duplikatem: 2")).toBeVisible();
      await expect(page).toHaveScreenshot(`month-overview-${name}.png`, { fullPage: true });
    });

    test("the annual report", async ({ page }) => {
      await signIn(page);
      // A fixed year: the default one follows the clock.
      await page.goto("/annual-report?year=2026&currency=PLN&scope=all");
      await settled(page, "Raport roczny", "Raport roczny");
      await expect(page.getByText("Nie wszystkie transakcje roku są zatwierdzone.")).toBeVisible();
      // Both category matrices unfolded, with their subcategories and labels.
      const unfold = page.getByRole("button", { name: "Rozwiń wszystkie" });
      await expect(unfold).toHaveCount(2);
      await unfold.first().click();
      await expect(unfold).toHaveCount(1);
      await unfold.click();
      await expect(page.getByRole("button", { name: "Zwiń wszystkie" })).toHaveCount(2);
      // Away from the buttons just clicked, so nothing under the pointer shows a hover state.
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`annual-report-${name}.png`, { fullPage: true });
    });

    test("the budget", async ({ page }) => {
      await signIn(page);
      // A fixed month: the default one follows the clock.
      await page.goto("/budget?month=2026-03&currency=PLN");
      await settled(page, "Budżet", "Budżet");
      await expect(page.getByText("Przekroczenie").filter({ visible: true }).first()).toBeVisible();
      await expect(page).toHaveScreenshot(`budget-${name}.png`, { fullPage: true });
    });

    // Folded through the toggles, in the fresh browser of the test, so the
    // cookie of the folds reaches no other capture.
    test("the budget with its parts folded", async ({ page }) => {
      await signIn(page);
      await page.goto("/budget?month=2026-03&currency=PLN");
      await settled(page, "Budżet", "Budżet");
      const budget = page.getByRole("region", { name: "Budżet miesiąca" });
      await budget.getByRole("button", { name: "Zwiń: Pula", exact: true }).click();
      await expect(
        budget.getByRole("button", { name: "Rozwiń: Pula", exact: true }),
      ).toBeVisible();
      const group = budget
        .getByRole("region", { name: "Wydatki", exact: true })
        .getByRole("button", { name: "Kategoria B", exact: true });
      await group.click();
      await expect(group).toHaveAttribute("aria-expanded", "false");
      await budget.getByRole("button", { name: "Ukryj stałe pozycje pod wierszami" }).click();
      await expect(
        budget.getByRole("button", { name: "Pokaż stałe pozycje pod wierszami" }),
      ).toBeVisible();
      // Away from the buttons just clicked, so nothing under the pointer shows a hover state.
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`budget-folded-${name}.png`, { fullPage: true });
    });

    test("the editor of the budget", async ({ page }) => {
      await signIn(page);
      // Only opened: nothing is saved, so the budget of the screenshots stays.
      await page.goto("/budget?month=2026-03&currency=PLN");
      await settled(page, "Budżet", "Budżet");
      await page.getByRole("button", { name: "Edytuj plan" }).click();
      await expect(page.getByRole("heading", { name: "Edycja planu" })).toBeFocused();
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`budget-editor-${name}.png`, { fullPage: true });
    });

    // A month no spec writes in, before every balance of the fixtures: both
    // accounts of the pool show their field open at once.
    test("the pool of the budget without opening balances", async ({ page }) => {
      await signIn(page);
      await page.goto("/budget?month=2024-12&currency=PLN");
      await settled(page, "Budżet", "Budżet");
      const pool = page.getByRole("region", { name: "Pula", exact: true });
      await expect(pool.getByLabel("Saldo na 1. dzień miesiąca (PLN): Dom")).toBeVisible();
      await expect(page).toHaveScreenshot(`budget-pool-missing-${name}.png`, { fullPage: true });
    });

    // A fixed month: the default one follows the clock. The item of the
    // fixtures ended in the past with every occurrence skipped or paid, so
    // nothing here depends on the day; fixed-items.spec.ts deletes the item it
    // adds.
    test("the fixed items", async ({ page }) => {
      await signIn(page);
      await page.goto("/fixed-items?month=2026-03&currency=PLN");
      await settled(page, "Stałe pozycje", "Stałe pozycje");
      await expect(
        page.getByRole("list", { name: "Wystąpienia miesiąca" }).getByText("Czynsz testowy"),
      ).toBeVisible();
      await expect(page).toHaveScreenshot(`fixed-items-${name}.png`, { fullPage: true });
    });

    test("the page of a fixed item", async ({ page }) => {
      await signIn(page);
      await page.goto("/fixed-items?month=2026-03&currency=PLN");
      await settled(page, "Stałe pozycje", "Stałe pozycje");
      await page
        .getByRole("list", { name: "Wystąpienia miesiąca" })
        .getByRole("link", { name: "Czynsz testowy" })
        .click();
      await settled(page, "Stała pozycja", "Stałe pozycje");
      await expect(page.getByRole("heading", { name: "Czynsz testowy" })).toBeVisible();
      await page.mouse.move(0, 0);
      // The month a change works from at first is the current one: it follows the clock.
      await expect(page).toHaveScreenshot(`fixed-item-${name}.png`, {
        fullPage: true,
        mask: [page.getByLabel("Od miesiąca", { exact: true })],
      });
    });

    // A filler of the fixtures that paid the occurrence of February of the
    // item, opened from the latest occurrences of its page.
    test("the details of a transaction that paid a fixed item", async ({ page }) => {
      await signIn(page);
      await page.goto("/fixed-items?month=2026-03&currency=PLN");
      await settled(page, "Stałe pozycje", "Stałe pozycje");
      await page
        .getByRole("list", { name: "Wystąpienia miesiąca" })
        .getByRole("link", { name: "Czynsz testowy" })
        .click();
      await settled(page, "Stała pozycja", "Stałe pozycje");
      await page
        .getByRole("list", { name: "Ostatnie wystąpienia" })
        .getByRole("link", { name: "Zakupy 39", exact: true })
        .click();
      await settled(page, "Transakcja", "Transakcje");
      await expect(page.getByRole("region", { name: "Stała pozycja" })).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`transaction-fixed-item-${name}.png`, {
        fullPage: true,
      });
    });

    test("the accounts", async ({ page }) => {
      await signIn(page);
      await page.goto("/accounts");
      await settled(page, "Konta", "Konta");
      await expect(page.getByText("Dom", { exact: true }).filter({ visible: true })).toBeVisible();
      await expect(page).toHaveScreenshot(`accounts-${name}.png`, { fullPage: true });
    });

    test("the form of a new account", async ({ page }) => {
      await signIn(page);
      await page.goto("/accounts/new");
      await settled(page, "Nowe konto", "Konta");
      // Streamed content waits hidden until it is put in place.
      await expect(
        page.getByLabel("Waluta", { exact: true }).filter({ visible: true }),
      ).toHaveValue("PLN");
      await expect(page).toHaveScreenshot(`account-new-${name}.png`, { fullPage: true });
    });

    test("the form of an account with transactions", async ({ page }) => {
      await signIn(page);
      await page.goto("/accounts");
      await page.getByRole("link", { name: "Edytuj: Dom" }).click();
      await settled(page, "Konto", "Konta");
      await expect(
        page.getByLabel("Waluta", { exact: true }).filter({ visible: true }),
      ).toBeDisabled();
      await expect(page).toHaveScreenshot(`account-edit-${name}.png`, { fullPage: true });
    });

    test("the preview of a merge of accounts", async ({ page }) => {
      await signIn(page);
      await page.goto("/accounts");
      await page.getByRole("link", { name: "Edytuj: Dom" }).click();
      await settled(page, "Konto", "Konta");
      await page.getByRole("link", { name: "Scal z…" }).filter({ visible: true }).click();
      await settled(page, "Scalanie kont", "Konta");
      const choice = page.getByRole("form", { name: "Wybór konta docelowego" });
      await choice
        .getByLabel("Konto docelowe")
        .selectOption({ label: "bank 1 — Prywatne, osoba A" });
      await choice.getByRole("button", { name: "Pokaż skutki" }).click();
      await expect(page).toHaveURL(/\/merge\?target=/);
      // Nothing is merged: the screenshot is of the preview only.
      await expect(
        page.getByRole("button", { name: "Scal konta" }).filter({ visible: true }),
      ).toBeVisible();
      await expect(page).toHaveScreenshot(`account-merge-${name}.png`, { fullPage: true });
    });

    test("the people", async ({ page }) => {
      await signIn(page);
      await page.goto("/people");
      await settled(page, "Osoby", "Osoby");
      await expect(
        page.getByText("Wspólne", { exact: true }).filter({ visible: true }),
      ).toBeVisible();
      await expect(page).toHaveScreenshot(`people-${name}.png`, { fullPage: true });
    });

    test("the tags", async ({ page }) => {
      await signIn(page);
      await page.goto("/tags");
      await settled(page, "Tagi", "Tagi");
      await expect(
        page.getByText("wyjazd B 2026", { exact: true }).filter({ visible: true }),
      ).toBeVisible();
      await expect(page).toHaveScreenshot(`tags-${name}.png`, { fullPage: true });
    });

    // The page of "wyjazd A" with the question of its deletion open. The view
    // only: nothing is saved.
    test("the edit page of a tag", async ({ page }) => {
      await signIn(page);
      await page.goto("/tags");
      await settled(page, "Tagi", "Tagi");
      await page.getByRole("link", { name: "Edytuj: wyjazd A" }).filter({ visible: true }).click();
      await settled(page, "Tag", "Tagi");
      await page.getByRole("button", { name: "Usuń", exact: true }).click();
      await expect(
        page.getByRole("group", { name: "Tag zniknie z 3 transakcji. Usunąć go?" }),
      ).toBeVisible();
      await expect(page).toHaveScreenshot(`tag-edit-${name}.png`, { fullPage: true });
    });

    // The days of the consent, of the last download and of the next automatic
    // one are counted by the server from its own clock, so they get fixed text.
    test("the banks", async ({ page }) => {
      await signIn(page);
      await page.goto("/bank-connections");
      await settled(page, "Banki", "Banki");
      await expect(page.getByRole("link", { name: "Konta banku: bank 1" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Połącz bank" })).toBeVisible();
      await expect(page.getByTestId("next-sync-at")).toBeVisible();
      await fixBankDates(page);
      await expect(page).toHaveScreenshot(`bank-connections-${name}.png`, { fullPage: true });
    });

    test("the accounts of a connected bank", async ({ page }) => {
      await signIn(page);
      await page.goto("/bank-connections");
      await page.getByRole("link", { name: "Konta banku: bank 1" }).click();
      await settled(page, "Połączenie z bankiem", "Banki");
      await expect(page.getByRole("heading", { level: 2, name: "bank 1" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Zapisz przypisanie" })).toBeVisible();
      await fixBankDates(page);
      await expect(page).toHaveScreenshot(`bank-connection-${name}.png`, { fullPage: true });
    });

    test("the form of a new transaction", async ({ page }) => {
      await signIn(page);
      await page.goto("/transactions/new");
      await settled(page, "Nowa transakcja", "Transakcje");
      // The form starts with today; the screenshot with a fixed date.
      const date = page.getByLabel("Data księgowania", { exact: true }).filter({ visible: true });
      await date.fill("2026-03-14");
      await date.blur();
      await expect(page).toHaveScreenshot(`transaction-new-${name}.png`, { fullPage: true });
    });

    test("the details of a transaction added by hand", async ({ page }) => {
      const pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
      try {
        const id = await insertManualTransaction(pool);
        await signIn(page);
        await page.goto(`/transactions/${id}`);
        await settled(page, "Transakcja", "Transakcje");
        await expect(
          page.getByRole("form", { name: "Usuwanie transakcji" }).filter({ visible: true }),
        ).toBeVisible();
        await expect(page).toHaveScreenshot(`transaction-manual-${name}.png`, { fullPage: true });
      } finally {
        await drizzle({ client: pool })
          .delete(transactions)
          .where(eq(transactions.description, "Wydatek gotówką dodany ręcznie"));
        await pool.end();
      }
    });

    test("the category tree", async ({ page }) => {
      await signIn(page);
      await page.goto("/categories");
      await settled(page, "Kategorie", "Kategorie");
      await expect(page.getByRole("list", { name: "Drzewo kategorii" })).toBeVisible();
      await expect(page).toHaveScreenshot(`categories-${name}.png`, { fullPage: true });
    });

    test("the form of a new subcategory", async ({ page }) => {
      await signIn(page);
      await page.goto("/categories");
      await settled(page, "Kategorie", "Kategorie");
      await page.getByRole("button", { name: "Działania: Kategoria C", exact: true }).click();
      await page.getByRole("link", { name: "Dodaj podkategorię" }).click();
      await settled(page, "Nowa kategoria", "Kategorie");
      await expect(
        page.getByLabel("Rodzaj", { exact: true }).filter({ visible: true }),
      ).toHaveValue("income");
      await expect(page).toHaveScreenshot(`category-new-${name}.png`, { fullPage: true });
    });

    test("the form of a labeled category with transactions", async ({ page }) => {
      await signIn(page);
      await page.goto("/categories");
      await settled(page, "Kategorie", "Kategorie");
      await page.getByRole("button", { name: "Działania: Kategoria A", exact: true }).click();
      await page.getByRole("link", { name: "Edytuj" }).click();
      await settled(page, "Kategoria", "Kategorie");
      await expect(
        page.getByRole("button", { name: "Usuń", exact: true }).filter({ visible: true }),
      ).toBeDisabled();
      await expect(page).toHaveScreenshot(`category-edit-${name}.png`, { fullPage: true });
    });

    test("the labels of a category with the preview of a rename", async ({ page }) => {
      await signIn(page);
      await page.goto("/categories");
      await settled(page, "Kategorie", "Kategorie");
      await page.getByRole("button", { name: "Działania: Kategoria A", exact: true }).click();
      await page.getByRole("link", { name: "Etykiety" }).click();
      await settled(page, "Etykiety", "Kategorie");
      await page.getByRole("link", { name: "Zmień nazwę: Etykieta 1" }).click();
      const to = page.getByLabel("Nowa nazwa", { exact: true }).filter({ visible: true });
      await to.fill("Etykieta 2");
      await page.getByRole("button", { name: "Pokaż skutki" }).filter({ visible: true }).click();
      // Nothing is renamed: the screenshot is of the preview only.
      await expect(
        page.getByText("„Etykieta 1” → „Etykieta 2”: 1 część · 1 pozycja planu").filter({ visible: true }),
      ).toBeVisible();
      await expect(page).toHaveScreenshot(`category-labels-${name}.png`, { fullPage: true });
    });

    test("the preview of a move of a category", async ({ page }) => {
      await signIn(page);
      await page.goto("/categories");
      await settled(page, "Kategorie", "Kategorie");
      await page.getByRole("button", { name: "Działania: Podkategoria 3", exact: true }).click();
      await page.getByRole("link", { name: "Przenieś…" }).click();
      await settled(page, "Przenoszenie kategorii", "Kategorie");
      await chooseCategory(page, "Nowe miejsce", "kategoria b", "Kategoria B");
      await page.getByRole("button", { name: "Pokaż skutki" }).filter({ visible: true }).click();
      await expect(page).toHaveURL(/\/move\?parent=/);
      // Nothing is moved: the screenshot is of the preview only.
      await expect(
        page.getByRole("button", { name: "Przenieś kategorię" }).filter({ visible: true }),
      ).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`category-move-${name}.png`, { fullPage: true });
    });

    test("the preview of a merge of categories", async ({ page }) => {
      await signIn(page);
      await page.goto("/categories");
      await settled(page, "Kategorie", "Kategorie");
      await page.getByRole("button", { name: "Działania: Podkategoria 3", exact: true }).click();
      await page.getByRole("link", { name: "Scal z…" }).click();
      await settled(page, "Scalanie kategorii", "Kategorie");
      await chooseCategory(
        page,
        "Kategoria docelowa",
        "podkategoria 1",
        "Kategoria B / Podkategoria 1",
      );
      await page.getByRole("button", { name: "Pokaż skutki" }).filter({ visible: true }).click();
      await expect(page).toHaveURL(/\/merge\?target=/);
      // Nothing is merged: the screenshot is of the preview only.
      await expect(
        page.getByRole("button", { name: "Scal kategorie" }).filter({ visible: true }),
      ).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`category-merge-${name}.png`, { fullPage: true });
    });
  });
}

test("hover and keyboard focus are visible on the transaction list", async ({ page }) => {
  await signIn(page);
  await page.goto("/transactions?page=2");
  await settled(page, "Transakcje", "Transakcje");
  const table = page.getByRole("table");

  await table.getByRole("link").first().hover();
  await expect(table).toHaveScreenshot("transactions-hover.png", STATE);

  // Focus from the keyboard, so that it is :focus-visible.
  await page.mouse.move(0, 0);
  await page.getByRole("link", { name: "Poprzednia" }).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Poprzednia" })).toBeFocused();
  await expect(page.getByRole("navigation", { name: "Strony" })).toHaveScreenshot(
    "transactions-focus.png",
    STATE,
  );
});

test("keyboard focus is visible on the sign-in form", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1, name: "Logowanie" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const card = page.locator("[data-slot=card]");

  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Nazwa użytkownika")).toBeFocused();
  await expect(card).toHaveScreenshot("login-focus-field.png", STATE);

  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Zaloguj się" })).toBeFocused();
  await expect(card).toHaveScreenshot("login-focus-button.png", STATE);
});

test("hover and keyboard focus are visible on the link to a possible duplicate", async ({
  page,
}) => {
  await signIn(page);
  await openDetails(page, "Duplikat z banku");
  const duplicates = page.getByRole("region", { name: "Możliwy duplikat" });
  const link = duplicates.getByRole("link", { name: "Duplikat z arkusza" });

  await link.hover();
  await expect(duplicates).toHaveScreenshot("transaction-details-hover.png", STATE);

  // Focus from the keyboard, so that it is :focus-visible.
  await page.mouse.move(0, 0);
  await link.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await expect(duplicates).toHaveScreenshot("transaction-details-focus.png", STATE);
});

test.describe("tablet", () => {
  test.use({ viewport: TABLET });

  // The amount cards next to the sidebar: every amount keeps its full width.
  // The page is longer than the screen, so the capture also shows the sidebar
  // background reaching the bottom of the page.
  test("the month overview", async ({ page }) => {
    await signIn(page);
    await page.goto("/?month=2026-03&currency=PLN&scope=all");
    await settled(page, "Pulpit miesiąca", "Pulpit");
    await expect(page.getByText("Transakcje z możliwym duplikatem: 2")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(
      TABLET.height,
    );
    await expect(page).toHaveScreenshot("month-overview-tablet.png", { fullPage: true });
  });

  // The parts table: long category paths and labels (made up in the kitchen
  // sink) must wrap between words.
  test("the parts of a transaction keep whole words at tablet width", async ({ page }) => {
    await signIn(page);
    await page.goto("/kitchen-sink");
    await settled(page, "Stany komponentów");
    const details = page.getByRole("region", { name: "Szczegóły transakcji", exact: true });
    await expect(details.getByRole("table")).toBeVisible();
    await expect(details).toHaveScreenshot("transaction-details-tablet.png");
  });
});

test("hover and keyboard focus are visible on the month overview", async ({ page }) => {
  await signIn(page);
  await page.goto("/?month=2026-03&currency=PLN&scope=all");
  await settled(page, "Pulpit miesiąca", "Pulpit");
  const months = page.getByRole("navigation", { name: "Miesiące" });

  await months.getByRole("link", { name: "Następny miesiąc" }).hover();
  await expect(months).toHaveScreenshot("month-overview-hover.png", STATE);

  // Focus from the keyboard, so that it is :focus-visible.
  await page.mouse.move(0, 0);
  const show = page.getByRole("button", { name: "Pokaż" });
  await show.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("combobox", { name: "Ujęcie" })).toBeFocused();
  await expect(
    page.getByRole("region", { name: "Przegląd miesiąca" }).locator("form"),
  ).toHaveScreenshot("month-overview-focus.png", STATE);
});

test("hover, keyboard focus and a folded group are visible on the category tree", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/categories");
  await settled(page, "Kategorie", "Kategorie");
  const tree = page.getByRole("list", { name: "Drzewo kategorii" });
  const root = (name: string) =>
    tree.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 2, name }) });

  await root("Kategoria C").getByRole("button", { name: "Zwiń podkategorie: Kategoria C" }).hover();
  await expect(root("Kategoria C")).toHaveScreenshot("categories-hover.png", STATE);

  // Folded from the keyboard, so that the button keeps a :focus-visible ring.
  await page.mouse.move(0, 0);
  const toggle = page.getByRole("button", { name: "Zwiń podkategorie: Kategoria B" });
  await toggle.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Rozwiń podkategorie: Kategoria B" })).toBeFocused();
  await expect(root("Kategoria B")).toHaveScreenshot("categories-folded-focus.png", STATE);
});

// The explanation of a term of the app on the section "Objaśnienia pojęć" of
// the kitchen sink, open for real (the slices show it closed, and its open
// look drawn in the page): from the keyboard on a desktop, with the focus ring
// of its term, and from a tap on a phone. The panel lies over the section, so
// the capture of the section shows it.
test("keyboard focus opens the explanation of a term in the kitchen sink", async ({ page }) => {
  await signIn(page);
  await page.goto("/kitchen-sink");
  await settled(page, "Stany komponentów");
  const section = page.getByRole("region", { name: "Objaśnienia pojęć", exact: true });
  const term = section.getByRole("button", { name: "Do rozdzielenia", exact: true }).last();
  // The long page shows its server HTML well before React hydrates it, and a
  // focus before that opens nothing.
  await expect
    .poll(() =>
      term.evaluate((element) =>
        Object.keys(element).some((key) => key.startsWith("__reactProps")),
      ),
    )
    .toBe(true);

  // Focus from the keyboard, so that it is :focus-visible.
  await page.mouse.move(0, 0);
  await term.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(term).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Do rozdzielenia", exact: true })).toBeVisible();
  await expect(section).toHaveScreenshot("kitchen-sink-term-focus.png", STATE);
});

test.describe("phone with touch", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("a tap opens the explanation of a term in the kitchen sink", async ({ page }) => {
    await signIn(page);
    await page.goto("/kitchen-sink");
    await settled(page, "Stany komponentów");
    const section = page.getByRole("region", { name: "Objaśnienia pojęć", exact: true });
    const term = section.getByRole("button", { name: "Do rozdzielenia", exact: true }).last();

    await term.tap();
    await expect(page.getByRole("dialog", { name: "Do rozdzielenia", exact: true })).toBeVisible();
    await expect(section).toHaveScreenshot("kitchen-sink-term-open-phone.png");
  });
});
