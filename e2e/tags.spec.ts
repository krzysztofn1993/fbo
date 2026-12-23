import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { eq, like, notInArray } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";

import { accounts, tags, transactions, transactionTags } from "../src/lib/db/schema.ts";
import { insertTag } from "../src/lib/db/test-rows.ts";
import { type TagId, TagIdSchema } from "../src/lib/ids.ts";
import type { TagColor } from "../src/lib/tags/colors.ts";
import { expectEscapeTakesBack } from "./delete-question";
import { fixtureTags } from "./fixtures/tags";
import { password, username } from "./fixtures/test-account";
import { e2eDatabaseUrl } from "./global-setup";
import { closeToasts, expectRedirectToast, expectToast } from "./toast";

// The tags of a transaction: the card "Tagi" of its details, on the fixture
// "Zakupy 7", which has none, with the tags of e2e/fixtures/tags.ts, and the
// panel "Tagi" of its row on the list. What the panel and the focus do when
// the row leaves the list, by a search or by the tag the list is filtered by,
// is tested on transactions the test writes in a month no other file opens and
// deletes after. The confirmation of a change of the tags of many transactions
// is tested on "Ten sam dzień" with a new tag, and on the test's own
// transactions. The filter by tags and the sums of the list are tested on the
// fixtures. The page "Tagi" shows the fixtures too, but renames, recolours and
// deletes only a tag the test wrote. Each test takes away the tags it puts on
// or makes, in a `finally` and straight in the database, so the other files
// and the screenshots see the fixtures only; the
// history entries stay, recorded today, outside the months the other files
// open. Only correct sign-ins here: the sign-in throttle is shared by the
// server. A page left by a link stays in the document, hidden, so the locators
// take the visible one.

const DESCRIPTION = "Zakupy 7";

// Polish amounts separate the currency with a no-break space.
const NBSP = "\u00a0";

/** The transactions a test writes itself, all in September 2023. */
const OWN = "Tagi z wiersza e2e";
const OWN_LIST = `/transactions?${new URLSearchParams({ q: OWN })}`;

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
 * Waits until React has hydrated the field, or another control: a press or a text before that
 * would not open its list. It reads the private field React puts on each
 * element it has hydrated, as `e2e/term.spec.ts` does.
 */
async function hydrated(page: Page, control: Locator = field(page)): Promise<void> {
  await expect
    .poll(() =>
      control.evaluate((element) =>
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

/** Takes every tag off "Zakupy 7", and deletes the test's own transactions and the tags that are not of the fixtures. */
async function restoreTags(): Promise<void> {
  const pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
  const db = drizzle({ client: pool });
  try {
    const [transaction] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.description, DESCRIPTION));
    await db.delete(transactionTags).where(eq(transactionTags.transactionId, transaction.id));
    await db.delete(transactions).where(like(transactions.description, `${OWN}%`));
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

/** The button "Tagi" of the row or the card of `description`, whichever is shown. */
function rowButton(page: Page, description: string): Locator {
  return page
    .getByRole("button", { name: `Tagi: ${description} (`, exact: false })
    .filter({ visible: true });
}

/** The tags the row of `description` shows: the row of the table, or the card of a phone. */
function rowChips(page: Page, description: string): Locator {
  return page
    .locator("tbody tr, ul[aria-label=Transakcje] > li")
    .filter({ visible: true, has: page.getByRole("link", { name: description, exact: true }) })
    .getByRole("list", { name: "Tagi transakcji" })
    .getByRole("listitem");
}

function panel(page: Page): Locator {
  return page.getByRole("dialog", { name: "Tagi transakcji", exact: true });
}

function panelField(page: Page): Locator {
  return panel(page).getByRole("combobox", { name: "Dodaj tag" });
}

function panelChips(page: Page): Locator {
  return panel(page).getByRole("list", { name: "Tagi transakcji" }).getByRole("listitem");
}

function panelSuggestions(page: Page): Locator {
  return panel(page).getByRole("listbox", { name: "Podpowiedzi tagów" });
}

/** The box around the list, which takes the focus when no row is left. */
function listBox(page: Page): Locator {
  return page.getByRole("group", { name: "Transakcje", exact: true });
}

/** Opens the panel of the row of `description`, its field with the focus and no list open. */
async function openPanel(page: Page, description: string): Promise<void> {
  await hydrated(page, rowButton(page, description));
  await rowButton(page, description).click();
  await expect(panel(page)).toBeVisible();
  await expect(panelField(page)).toBeFocused();
  await expect(panelField(page)).toHaveAttribute("aria-expanded", "false");
}

/** The form of the filters of the list. */
function filterForm(page: Page): Locator {
  return page.getByRole("search", { name: "Filtry transakcji" }).filter({ visible: true });
}

function filterField(page: Page): Locator {
  return filterForm(page).getByRole("combobox", { name: "Tagi", exact: true });
}

/** The tags chosen in the filter, by their names. */
function filterChips(page: Page): Locator {
  return filterForm(page).getByRole("list", { name: "Wybrane tagi" }).getByRole("listitem");
}

/** The lines of "Suma listy", one per currency. */
function sums(page: Page): Locator {
  return page
    .getByRole("list", { name: "Suma listy" })
    .filter({ visible: true })
    .getByRole("listitem");
}

/** The descriptions the list shows, in its order: the rows of the table, or the cards of a phone. */
function shownDescriptions(page: Page): Locator {
  return page
    .locator("tbody tr, ul[aria-label=Transakcje] > li")
    .filter({ visible: true })
    .getByRole("link");
}

/** The values of `tag` in the address of the page. */
function tagParams(page: Page): string[] {
  return new URL(page.url()).searchParams.getAll("tag");
}

/** The IDs of the tags of the fixtures, by name. */
async function fixtureTagIds(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  await onDatabase(async (db) => {
    for (const row of await db.select({ id: tags.id, name: tags.name }).from(tags)) {
      ids.set(row.name, row.id);
    }
  });
  return ids;
}

/** The address of the list filtered by "remont", which no transaction of the fixtures has. */
async function repairList(): Promise<string> {
  return `/transactions?tag=${(await fixtureTagIds()).get("remont")}`;
}

/** Puts "remont" on every transaction the test wrote. */
async function tagOwn(): Promise<void> {
  const tagId = (await fixtureTagIds()).get("remont");
  if (tagId === undefined) {
    throw new Error('No fixture tag "remont"');
  }
  await onDatabase(async (db) => {
    const own = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(like(transactions.description, `${OWN}%`));
    await db
      .insert(transactionTags)
      .values(own.map(({ id }) => ({ transactionId: id, tagId: TagIdSchema.parse(tagId) })));
  });
}

/** Runs `write` on the database of the browser tests. */
async function onDatabase(write: (db: NodePgDatabase) => Promise<unknown>) {
  const pool = new pg.Pool({ connectionString: e2eDatabaseUrl(), max: 1 });
  try {
    await write(drizzle({ client: pool }));
  } finally {
    await pool.end();
  }
}

/** Writes `count` transactions "<OWN> 1", "<OWN> 2"…, which the list shows in this order. */
async function insertOwn(count: number): Promise<void> {
  await onDatabase(async (db) => {
    const [account] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.name, "bank 1"));
    for (let n = 1; n <= count; n += 1) {
      await db.insert(transactions).values({
        accountId: account.id,
        bookingDate: `2023-09-${20 - n}`,
        amountMinor: -1000n,
        description: `${OWN} ${n}`,
        origin: "manual",
      });
    }
  });
}

/**
 * Renames the transaction "<OWN> n", so it leaves the search of the list with
 * the next answer that refreshes the page, as a row leaves a filter.
 */
async function takeOutOfList(n: number): Promise<void> {
  await onDatabase((db) =>
    db
      .update(transactions)
      .set({ description: `Poza listą: tagi ${n}` })
      .where(eq(transactions.description, `${OWN} ${n}`)),
  );
}

/** Deletes the transactions `takeOutOfList` renamed, and restores the rest. */
async function restoreOwn(): Promise<void> {
  await onDatabase((db) =>
    db.delete(transactions).where(like(transactions.description, "Poza listą: tagi %")),
  );
  await restoreTags();
}

/** Holds the answers of the server to writes until the returned function is called. */
async function holdAnswers(page: Page): Promise<() => void> {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/transactions?*", async (route) => {
    if (route.request().method() === "POST") {
      await released;
    }
    await route.continue();
  });
  return release;
}

/**
 * Writes the tag `name` straight to the database, on the first `count`
 * transactions the test wrote, without an entry in the history.
 */
async function insertOwnTag(name: string, color: TagColor, count: number): Promise<TagId> {
  let id: TagId | undefined;
  await onDatabase(async (db) => {
    id = await insertTag(db, name, color);
  });
  if (id === undefined) {
    throw new Error("The tag of the test was not written");
  }
  for (let n = 1; n <= count; n += 1) {
    await putOnOwn(id, n);
  }
  return id;
}

/** Puts the tag `tagId` on the transaction "<OWN> n". */
async function putOnOwn(tagId: TagId, n: number): Promise<void> {
  await onDatabase(async (db) => {
    const [row] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.description, `${OWN} ${n}`));
    await db.insert(transactionTags).values({ transactionId: row.id, tagId });
  });
}

/** The checkbox of the row or the card of `description`, whichever is shown. */
function rowCheckbox(page: Page, description: string): Locator {
  return page
    .getByRole("checkbox", { name: new RegExp(`^Zaznacz: ${description} \\(`) })
    .filter({ visible: true });
}

/** The bar above the list. */
function bar(page: Page): Locator {
  return page.getByRole("group", { name: "Zaznaczone transakcje" }).filter({ visible: true });
}

/** The confirmation of a change of the tags of the chosen transactions. */
function bulkForm(page: Page): Locator {
  return page.getByRole("form", { name: "Tagi wybranych transakcji" }).filter({ visible: true });
}

function bulkField(page: Page): Locator {
  return bulkForm(page).getByRole("combobox", { name: /^Tagi do (dodania|zdjęcia)$/ });
}

function bulkOptions(page: Page): Locator {
  return bulkForm(page).getByRole("listbox", { name: "Podpowiedzi tagów" }).getByRole("option");
}

/** The tags chosen in the confirmation, each with the number of transactions that have it. */
function bulkChosen(page: Page): Locator {
  return bulkForm(page).getByRole("list", { name: "Wybrane tagi" }).getByRole("listitem");
}

/** Chooses "Dodaj" or "Zdejmij", whose radio button lies under its label. */
async function chooseChange(page: Page, change: "Dodaj" | "Zdejmij"): Promise<void> {
  await bulkForm(page).getByRole("radio", { name: change, exact: true }).check({ force: true });
}

/** Opens the confirmation for every transaction of the list at `listUrl`. */
async function openBulkOfFilter(page: Page, listUrl: string): Promise<void> {
  await page.goto(listUrl);
  const all = bar(page).getByRole("button", { name: /^Wszystkie z filtra \(\d+\)$/ });
  await hydrated(page, all);
  await all.click();
  await bar(page).getByRole("link", { name: "Tagi…", exact: true }).click();
  await expect(page).toHaveURL(/\/transactions\/tags\?.*all=1$/);
  await hydrated(page, bulkField(page));
}

/** Ticks the transactions "<OWN> n" on the list shown and opens the confirmation for them. */
async function openBulkOfRows(page: Page, numbers: readonly number[]): Promise<void> {
  await hydrated(page, rowCheckbox(page, `${OWN} ${numbers[0]}`));
  for (const n of numbers) {
    await rowCheckbox(page, `${OWN} ${n}`).check();
  }
  await bar(page).getByRole("link", { name: "Tagi…", exact: true }).click();
  await expect(page).toHaveURL(/\/transactions\/tags\?.*&id=[0-9a-f-]{36}$/);
  await hydrated(page, bulkField(page));
}

/** The rows of the page "Tagi": of its table, or its cards on a phone. */
function tagRows(page: Page): Locator {
  return page.locator("tbody tr, ul[aria-label=Tagi] > li").filter({ visible: true });
}

/** The row of the tag `name` alone. */
function tagRow(page: Page, name: string): Locator {
  return tagRows(page).filter({
    has: page.getByRole("link", { name: `Edytuj: ${name}`, exact: true }),
  });
}

/** Opens the page of the tag `name` from the list, ready for the keyboard. */
async function openTag(page: Page, name: string): Promise<void> {
  await tagRow(page, name).getByRole("link", { name: `Edytuj: ${name}`, exact: true }).click();
  await expect(page).toHaveURL(/\/tags\/[0-9a-f-]{36}\/edit$/);
  await expect(nameField(page)).toHaveValue(name);
  await hydrated(page, nameField(page));
}

/** One of the forms of the page of a tag, by its title. */
function tagForm(page: Page, title: "Nazwa tagu" | "Kolor tagu" | "Usuń tag"): Locator {
  return page.getByRole("form", { name: title, exact: true }).filter({ visible: true });
}

function nameField(page: Page): Locator {
  return tagForm(page, "Nazwa tagu").getByLabel("Nazwa", { exact: true });
}

function colorRadio(page: Page, name: string): Locator {
  return tagForm(page, "Kolor tagu").getByRole("radio", { name, exact: true });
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

    test("a tag is put on and taken off in the panel of a row", async ({ page }) => {
      try {
        await signIn(page);
        await page.goto("/transactions?q=Zakupy+7");
        await expect(rowChips(page, DESCRIPTION)).toHaveCount(0);
        await openPanel(page, DESCRIPTION);
        await expect(page).toHaveURL("/transactions?q=Zakupy+7");
        await expect(panel(page).getByRole("region", { name: "Transakcja" })).toContainText(
          DESCRIPTION,
        );

        await panelField(page).pressSequentially("mont");
        await page.keyboard.press("Enter");
        await expectToast(page, "Dodano tag „remont”.", { type: "success" });
        await expect(panelChips(page)).toHaveText(["remont"]);
        await expect(panelField(page)).toBeFocused();

        // The first Escape closes the suggestions, the second the panel.
        await panelField(page).pressSequentially("wyj");
        await expect(panelSuggestions(page)).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(panelSuggestions(page)).toHaveCount(0);
        await expect(panel(page)).toBeVisible();
        await expect(panelField(page)).toHaveValue("wyj");
        await page.keyboard.press("Escape");
        await expect(panel(page)).toHaveCount(0);
        await expect(rowButton(page, DESCRIPTION)).toBeFocused();
        await expect(rowChips(page, DESCRIPTION)).toHaveText(["remont"]);

        // The panel opens again with the tag of the row, and takes it off.
        await openPanel(page, DESCRIPTION);
        await panel(page).getByRole("button", { name: "Zdejmij tag „remont”" }).click();
        await expectToast(page, "Zdjęto tag „remont”.", { type: "success" });
        await expect(panel(page).getByText("Transakcja nie ma tagów.")).toBeVisible();
        await panel(page).getByRole("button", { name: "Zamknij" }).click();
        await expect(panel(page)).toHaveCount(0);
        await expect(rowButton(page, DESCRIPTION)).toBeFocused();
        await expect(rowChips(page, DESCRIPTION)).toHaveCount(0);
      } finally {
        await restoreTags();
      }
    });

    test("the panel outlives its row, and the focus goes to the nearest row, then to the list", async ({
      page,
    }) => {
      try {
        await insertOwn(2);
        await signIn(page);
        await page.goto(OWN_LIST);
        await openPanel(page, `${OWN} 2`);
        await takeOutOfList(2);
        await panelField(page).pressSequentially("mont");
        await page.keyboard.press("Enter");
        await expectToast(page, "Dodano tag „remont”.", { type: "success" });
        await expect(page.getByText("Liczba transakcji: 1")).toBeAttached();

        // Still about its transaction, and it still saves.
        await expect(panel(page).getByText(`${OWN} 2`, { exact: true })).toBeVisible();
        await expect(panelChips(page)).toHaveText(["remont"]);
        await expect(panelField(page)).toBeFocused();
        await panelField(page).pressSequentially("jazd a");
        await page.keyboard.press("Enter");
        await expect(panelChips(page)).toHaveText(["remont", "wyjazd A"]);
        await page.keyboard.press("Escape");
        await expect(panel(page)).toHaveCount(0);
        await expect(rowButton(page, `${OWN} 1`)).toBeFocused();

        // The last row leaves: the empty state, with the panel still over it.
        await openPanel(page, `${OWN} 1`);
        await takeOutOfList(1);
        await panelField(page).pressSequentially("mont");
        await page.keyboard.press("Enter");
        await expect(page.getByText("Brak transakcji dla tych filtrów")).toBeAttached();
        await expect(panelChips(page)).toHaveText(["remont"]);
        await page.keyboard.press("Escape");
        await expect(panel(page)).toHaveCount(0);
        await expect(listBox(page)).toBeFocused();
      } finally {
        await restoreOwn();
      }
    });

    test("a panel closed before its answer gives the focus on when the row then leaves", async ({
      page,
    }) => {
      try {
        await insertOwn(3);
        await signIn(page);
        await page.goto(OWN_LIST);
        await openPanel(page, `${OWN} 3`);
        await takeOutOfList(3);
        const release = await holdAnswers(page);
        await panelField(page).pressSequentially("mont");
        await page.keyboard.press("Enter");
        await expect(panelField(page)).toBeDisabled();
        await page.keyboard.press("Escape");
        await expect(panel(page)).toHaveCount(0);
        // The row is still there, so its button has the focus until it goes.
        await expect(rowButton(page, `${OWN} 3`)).toBeFocused();

        release();
        await expectToast(page, "Dodano tag „remont”.", { type: "success" });
        await expect(rowButton(page, `${OWN} 3`)).toHaveCount(0);
        await expect(rowButton(page, `${OWN} 2`)).toBeFocused();
      } finally {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await restoreOwn();
      }
    });

    test("two tags chosen by typing filter the list, which shows its sums, and the page of a transaction leads to it", async ({
      page,
    }) => {
      const ids = await fixtureTagIds();
      await signIn(page);
      await page.goto("/transactions");
      await hydrated(page, filterField(page));

      // Finds tags by a fragment and never offers to make one.
      await filterField(page).pressSequentially("jazd");
      const options = filterForm(page).getByRole("listbox", { name: "Podpowiedzi tagów" });
      await expect(options.getByRole("option")).toHaveText(["wyjazd A", "wyjazd B 2026"]);
      // Enter takes the tag and does not send the form.
      await page.keyboard.press("Enter");
      await expect(filterChips(page)).toHaveText(["wyjazd A"]);
      await expect(filterField(page)).toBeFocused();
      await expect(filterField(page)).toHaveValue("");
      await expect(page).toHaveURL("/transactions");

      await filterForm(page).getByRole("button", { name: "Pokaż" }).click();
      await expect(page).toHaveURL(`/transactions?tag=${ids.get("wyjazd A")}`);
      await expect(page.getByText("Liczba transakcji: 3")).toBeVisible();
      await expect(shownDescriptions(page)).toHaveText(["Wydatek w euro", "Zakupy 4", "Zakupy 3"]);
      // Per currency, never added across currencies.
      await expect(sums(page)).toHaveText([
        `Wpływy0,00${NBSP}€Wydatki-42,00${NBSP}€Razem-42,00${NBSP}€`,
        `Wpływy0,00${NBSP}złWydatki-20,70${NBSP}złRazem-20,70${NBSP}zł`,
      ]);

      // A second tag: two parameters, and the transaction with both listed once.
      await expect(filterChips(page)).toHaveText(["wyjazd A"]);
      await filterField(page).pressSequentially("2026");
      await page.keyboard.press("Enter");
      await expect(filterChips(page)).toHaveText(["wyjazd A", "wyjazd B 2026"]);
      await filterForm(page).getByRole("button", { name: "Pokaż" }).click();
      const both = [ids.get("wyjazd A"), ids.get("wyjazd B 2026")].sort();
      await expect(page).toHaveURL(`/transactions?tag=${both[0]}&tag=${both[1]}`);
      expect(tagParams(page)).toEqual(both);
      await expect(page.getByText("Liczba transakcji: 3")).toBeVisible();

      // A state keeps the tags, and the page of a transaction leads back to the same list.
      await page
        .getByRole("navigation", { name: "Stan klasyfikacji" })
        .filter({ visible: true })
        .getByRole("link", { name: "Zatwierdzone" })
        .click();
      await expect(page).toHaveURL(
        `/transactions?tag=${both[0]}&tag=${both[1]}&state=approved`,
      );
      await page.getByRole("link", { name: "Zakupy 4", exact: true }).click();
      await expect(chips(page)).toHaveText(["wyjazd A", "wyjazd B 2026"]);
      await page.getByRole("link", { name: "← Transakcje" }).filter({ visible: true }).click();
      await expect(page).toHaveURL(
        `/transactions?tag=${both[0]}&tag=${both[1]}&state=approved`,
      );

      // A chip taken out of the filter gives the focus to the field.
      await expect(filterChips(page)).toHaveText(["wyjazd A", "wyjazd B 2026"]);
      await filterForm(page)
        .getByRole("button", { name: "Usuń z filtra tag „wyjazd A”" })
        .click();
      await expect(filterChips(page)).toHaveText(["wyjazd B 2026"]);
      await expect(filterField(page)).toBeFocused();
      await filterForm(page).getByRole("button", { name: "Pokaż" }).click();
      await expect(page).toHaveURL(
        `/transactions?tag=${ids.get("wyjazd B 2026")}&state=approved`,
      );
      await expect(shownDescriptions(page)).toHaveText(["Zakupy 4"]);

      await filterForm(page).getByRole("link", { name: "Wyczyść filtry" }).click();
      await expect(page).toHaveURL("/transactions");
      await expect(filterChips(page)).toHaveCount(0);

      // A chip on the page of a transaction leads to the list of its tag.
      await page.goto("/transactions?q=Zakupy+4");
      await page.getByRole("link", { name: "Zakupy 4", exact: true }).click();
      await chips(page).getByRole("link", { name: "wyjazd B 2026" }).click();
      await expect(page).toHaveURL(`/transactions?tag=${ids.get("wyjazd B 2026")}`);
      await expect(filterChips(page)).toHaveText(["wyjazd B 2026"]);
      await expect(shownDescriptions(page)).toHaveText(["Zakupy 4"]);
    });

    test("the filtered tag taken off in the open panel takes its row away, and the panel stays usable", async ({
      page,
    }) => {
      try {
        await insertOwn(2);
        await tagOwn();
        await signIn(page);
        await page.goto(await repairList());
        await expect(shownDescriptions(page)).toHaveText([`${OWN} 1`, `${OWN} 2`]);
        await openPanel(page, `${OWN} 2`);
        await panel(page).getByRole("button", { name: "Zdejmij tag „remont”" }).click();
        await expectToast(page, "Zdjęto tag „remont”.", { type: "success" });
        await expect(page.getByText("Liczba transakcji: 1")).toBeAttached();
        await expect(rowChips(page, `${OWN} 2`)).toHaveCount(0);

        // Still about its transaction, and it still saves.
        await expect(panel(page).getByText(`${OWN} 2`, { exact: true })).toBeVisible();
        await expect(panel(page).getByText("Transakcja nie ma tagów.")).toBeVisible();
        await expect(panelField(page)).toBeFocused();
        await panelField(page).pressSequentially("jazd a");
        await page.keyboard.press("Enter");
        await expect(panelChips(page)).toHaveText(["wyjazd A"]);
        await page.keyboard.press("Escape");
        await expect(panel(page)).toHaveCount(0);
        await expect(shownDescriptions(page)).toHaveText([`${OWN} 1`]);
        // The nearest earlier row.
        await expect(rowButton(page, `${OWN} 1`)).toBeFocused();
      } finally {
        await restoreOwn();
      }
    });

    test("the filtered tag taken off in a panel closed before the answer gives the focus to the nearest earlier row, then to the list", async ({
      page,
    }) => {
      try {
        await insertOwn(2);
        await tagOwn();
        await signIn(page);
        await page.goto(await repairList());

        for (const [n, next] of [
          [2, rowButton(page, `${OWN} 1`)],
          [1, listBox(page)],
        ] as const) {
          await openPanel(page, `${OWN} ${n}`);
          const release = await holdAnswers(page);
          await panel(page).getByRole("button", { name: "Zdejmij tag „remont”" }).click();
          await expect(panelField(page)).toBeDisabled();
          await page.keyboard.press("Escape");
          await expect(panel(page)).toHaveCount(0);
          // The row is still there, so its button has the focus until it goes.
          await expect(rowButton(page, `${OWN} ${n}`)).toBeFocused();

          release();
          await expect(rowButton(page, `${OWN} ${n}`)).toHaveCount(0);
          await expect(next).toBeFocused();
          await page.unrouteAll({ behavior: "wait" });
        }
        await expect(page.getByText("Brak transakcji dla tych filtrów")).toBeVisible();
      } finally {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await restoreOwn();
      }
    });

    test("a panel opened again before the answer shows the tag once it is saved", async ({
      page,
    }) => {
      try {
        await insertOwn(1);
        await signIn(page);
        await page.goto(OWN_LIST);
        await openPanel(page, `${OWN} 1`);
        const release = await holdAnswers(page);
        await panelField(page).pressSequentially("mont");
        await page.keyboard.press("Enter");
        await expect(panelField(page)).toBeDisabled();
        await page.keyboard.press("Escape");
        await expect(panel(page)).toHaveCount(0);
        await openPanel(page, `${OWN} 1`);
        await expect(panelChips(page)).toHaveCount(0);

        release();
        await expect(panelChips(page)).toHaveText(["remont"]);
      } finally {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await restoreOwn();
      }
    });

    test("two chosen transactions get a new tag in one batch, and the list comes back with its search", async ({
      page,
    }) => {
      const list = `/transactions?${new URLSearchParams({ q: "Ten sam dzień" })}`;
      const earlier = "Ten sam dzień, wcześniej w źródle";
      const later = "Ten sam dzień, później w źródle";
      const choose = async () => {
        await hydrated(page, rowCheckbox(page, earlier));
        await rowCheckbox(page, earlier).check();
        await rowCheckbox(page, later).check();
        await bar(page).getByRole("link", { name: "Tagi…", exact: true }).click();
        await expect(page).toHaveURL(
          /\/transactions\/tags\?q=.*&id=[0-9a-f-]{36}&id=[0-9a-f-]{36}$/,
        );
        await expect(bulkForm(page)).toBeVisible();
        await hydrated(page, bulkField(page));
      };
      try {
        await signIn(page);
        await page.goto(list);
        await expect(bar(page).getByRole("button", { name: "Tagi…", exact: true })).toBeDisabled();
        await choose();
        await expect(page.getByText("Wybrano 2 transakcje").filter({ visible: true })).toBeVisible();
        await expect(bulkForm(page).getByRole("radio", { name: "Dodaj" })).toBeChecked();
        const submit = bulkForm(page).getByRole("button", { name: "Dodaj tagi" });
        await expect(submit).toBeDisabled();

        await bulkField(page).pressSequentially("wyjazd C");
        await bulkOptions(page).filter({ hasText: "Utwórz tag „wyjazd C”" }).click();
        await expect(bulkChosen(page)).toHaveText(["wyjazd CnowyZ tym tagiem: 0 z 2"]);
        await expect(bulkField(page)).toBeFocused();
        // Chosen already, whatever its case, and Enter sends nothing.
        await bulkField(page).pressSequentially("Wyjazd c");
        await expect(bulkForm(page).getByText("Ten tag jest już wybrany.")).toBeVisible();
        await page.keyboard.press("Enter");
        await expect(bulkChosen(page)).toHaveCount(1);
        await bulkField(page).fill("");
        await page.keyboard.press("Escape");

        await submit.click();
        await expect(page).toHaveURL(list);
        await expectRedirectToast(page, "Dodano tagi do 2 transakcji.", { type: "success" });
        await expect(rowChips(page, earlier)).toHaveText(["wyjazd C"]);
        await expect(rowChips(page, later)).toHaveText(["wyjazd C"]);

        // The same two again: the tag is there now, and the form starts empty.
        await choose();
        await expect(bulkChosen(page)).toHaveCount(0);
        await bulkField(page).pressSequentially("wyjazd c");
        await expect(bulkOptions(page)).toHaveText(["wyjazd C"]);
        await page.keyboard.press("Enter");
        await expect(bulkChosen(page)).toHaveText(["wyjazd CZ tym tagiem: 2 z 2"]);
        await bulkForm(page).getByRole("button", { name: "Dodaj tagi" }).click();
        await expect(page).toHaveURL(list);
        await expectToast(page, "Nic się nie zmieniło: wybrane transakcje mają już te tagi.", {
          type: "success",
        });
        // Not kept from the last time without a load of the page in between.
        await choose();
        await expect(bulkChosen(page)).toHaveCount(0);

        // One entry for each transaction, both leading to one batch.
        await page.goto("/history?kind=transaction_tags_changed");
        const entries = page
          .locator("tbody tr, ul[aria-label='Wpisy historii'] > li")
          .filter({ visible: true });
        const links = [0, 1].map((n) =>
          entries.nth(n).getByRole("link", { name: "Cała partia (2)" }),
        );
        const batch = await links[0].getAttribute("href");
        expect(batch).toMatch(/batch=[0-9a-f-]{36}$/);
        await expect(links[1]).toHaveAttribute("href", batch ?? "");
        await links[0].click();
        await expect(page.getByText("Partia: 2 wpisy", { exact: true })).toBeVisible();
        await expect(entries).toHaveCount(2);
        await expect(entries.filter({ hasText: "Dodano: wyjazd C" })).toHaveCount(2);
        const tagged = await entries
          .locator('a[href^="/transactions/"]')
          .evaluateAll((all) => all.map((link) => link.getAttribute("href")));
        expect(new Set(tagged).size).toBe(2);
      } finally {
        await restoreTags();
      }
    });

    test("every transaction of the filter gets two tags, and only a tag they have is taken off", async ({
      page,
    }) => {
      try {
        await insertOwn(3);
        const id = await insertOwnTag("tag e2e", "tag_5", 1);
        await signIn(page);
        await openBulkOfFilter(page, OWN_LIST);
        await expect(page.getByText("Wybrano 3 transakcje").filter({ visible: true })).toBeVisible();

        for (const text of ["tag e2e", "mont", "tag e2e nowy"]) {
          await bulkField(page).pressSequentially(text);
          await page.keyboard.press("Enter");
        }
        const toAdd = [
          "remontZ tym tagiem: 0 z 3",
          "tag e2eZ tym tagiem: 1 z 3",
          "tag e2e nowynowyZ tym tagiem: 0 z 3",
        ];
        await expect(bulkChosen(page)).toHaveText(toAdd);

        // Taking off offers and keeps only what the transactions have; what was
        // chosen to put on is back with "Dodaj".
        await chooseChange(page, "Zdejmij");
        await expect(bulkChosen(page)).toHaveText(["tag e2eZ tym tagiem: 1 z 3"]);
        await bulkField(page).pressSequentially("mont");
        await expect(bulkOptions(page)).toHaveCount(0);
        await expect(bulkForm(page).getByText("Brak pasujących tagów do wyboru.")).toBeVisible();
        await bulkField(page).fill("");
        await chooseChange(page, "Dodaj");
        await expect(bulkChosen(page)).toHaveText(toAdd);
        await bulkForm(page).getByRole("button", { name: "Usuń z wyboru tag „tag e2e nowy”" }).click();
        await expect(bulkChosen(page)).toHaveText(toAdd.slice(0, 2));
        await expect(bulkField(page)).toBeFocused();

        await bulkForm(page).getByRole("button", { name: "Dodaj tagi" }).click();
        await expect(page).toHaveURL(OWN_LIST);
        await expectToast(page, "Dodano tagi do 3 transakcji.", { type: "success" });
        for (const n of [1, 2, 3]) {
          await expect(rowChips(page, `${OWN} ${n}`)).toHaveText(["remont", "tag e2e"]);
        }

        // From the list filtered by the tag, whose rows then leave it.
        await openBulkOfFilter(page, `/transactions?tag=${id}`);
        await chooseChange(page, "Zdejmij");
        await bulkField(page).click();
        await expect(bulkOptions(page)).toHaveText(["remont", "tag e2e"]);
        await bulkOptions(page).filter({ hasText: "tag e2e" }).click();
        await bulkForm(page).getByRole("button", { name: "Zdejmij tagi" }).click();
        await expect(page).toHaveURL(`/transactions?tag=${id}`);
        await expectToast(page, "Zdjęto tagi z 3 transakcji.", { type: "success" });
        await expect(page.getByText("Brak transakcji dla tych filtrów")).toBeVisible();
        await page.goto(OWN_LIST);
        await expect(rowChips(page, `${OWN} 1`)).toHaveText(["remont"]);
      } finally {
        await restoreOwn();
      }
    });

    test("a refused change of many keeps the chosen tags and shows the page as it is now", async ({
      page,
    }) => {
      try {
        await insertOwn(2);
        await insertOwnTag("tag e2e", "tag_5", 0);
        await signIn(page);
        await openBulkOfFilter(page, OWN_LIST);
        for (const text of ["mont", "tag e2e", "wyjazd C"]) {
          await bulkField(page).pressSequentially(text);
          await page.keyboard.press("Enter");
        }
        await expect(bulkChosen(page)).toHaveCount(3);

        // A transaction leaves the filter meanwhile.
        await takeOutOfList(2);
        await bulkForm(page).getByRole("button", { name: "Dodaj tagi" }).click();
        await expectToast(page, /^Liczba transakcji zmieniła się od otwarcia tej strony/, {
          type: "error",
        });
        await expect(page.getByText("Wybrano 1 transakcję").filter({ visible: true })).toBeVisible();
        await expect(bulkChosen(page)).toHaveText([
          "remontZ tym tagiem: 0 z 1",
          "tag e2eZ tym tagiem: 0 z 1",
          "wyjazd CnowyZ tym tagiem: 0 z 1",
        ]);
        await closeToasts(page);

        // A chosen tag is deleted meanwhile, and a new one was made elsewhere.
        await onDatabase((db) => db.delete(tags).where(eq(tags.name, "tag e2e")));
        await insertOwnTag("Wyjazd c", "tag_6", 1);
        await bulkForm(page).getByRole("button", { name: "Dodaj tagi" }).click();
        await expectToast(page, /^Któregoś z wybranych tagów już nie ma/, { type: "error" });
        await expect(bulkField(page)).toHaveAccessibleDescription(
          /^Któregoś z wybranych tagów już nie ma/,
        );
        await expect(bulkChosen(page)).toHaveText([
          "remontZ tym tagiem: 0 z 1",
          "Wyjazd cZ tym tagiem: 1 z 1",
        ]);

        await bulkForm(page).getByRole("button", { name: "Dodaj tagi" }).click();
        await expect(page).toHaveURL(OWN_LIST);
        await expectToast(page, "Dodano tagi do 1 transakcji.", { type: "success" });
        await expect(rowChips(page, `${OWN} 1`)).toHaveText(["remont", "Wyjazd c"]);
      } finally {
        await restoreOwn();
      }
    });

    test("a refused removal from chosen rows stays a removal, and the next press takes the tag off", async ({
      page,
    }) => {
      try {
        await insertOwn(3);
        await insertOwnTag("tag e2e", "tag_5", 1);
        await signIn(page);
        await page.goto(OWN_LIST);
        await openBulkOfRows(page, [1, 2, 3]);
        await chooseChange(page, "Zdejmij");
        await bulkField(page).pressSequentially("tag e2e");
        await page.keyboard.press("Enter");
        await expect(bulkChosen(page)).toHaveText(["tag e2eZ tym tagiem: 1 z 3"]);

        // One of the chosen transactions is deleted meanwhile.
        await onDatabase((db) =>
          db.delete(transactions).where(eq(transactions.description, `${OWN} 3`)),
        );
        await bulkForm(page).getByRole("button", { name: "Zdejmij tagi" }).click();
        await expectToast(page, /^Liczba transakcji zmieniła się od otwarcia tej strony/, {
          type: "error",
        });
        await expect(page.getByText("Wybrano 2 transakcje").filter({ visible: true })).toBeVisible();
        await expect(bulkForm(page).getByRole("radio", { name: "Zdejmij" })).toBeChecked();
        await expect(bulkChosen(page)).toHaveText(["tag e2eZ tym tagiem: 1 z 2"]);

        await bulkForm(page).getByRole("button", { name: "Zdejmij tagi" }).click();
        await expect(page).toHaveURL(OWN_LIST);
        await expectToast(page, "Zdjęto tagi z 1 transakcji.", { type: "success" });
        for (const n of [1, 2]) {
          await expect(rowButton(page, `${OWN} ${n}`)).toBeVisible();
          await expect(rowChips(page, `${OWN} ${n}`)).toHaveCount(0);
        }
      } finally {
        await restoreOwn();
      }
    });

    test("a change cancelled for some transactions does not wait for others", async ({ page }) => {
      try {
        await insertOwn(4);
        await insertOwnTag("tag e2e", "tag_5", 4);
        await signIn(page);
        await page.goto(OWN_LIST);
        await openBulkOfRows(page, [1, 2]);
        await chooseChange(page, "Zdejmij");
        await bulkField(page).pressSequentially("tag e2e");
        await page.keyboard.press("Enter");
        await expect(bulkChosen(page)).toHaveCount(1);
        await bulkForm(page).getByRole("link", { name: "Anuluj" }).click();
        await expect(page).toHaveURL(OWN_LIST);

        // The list kept its choice, which is the way back after "Anuluj".
        for (const n of [1, 2]) {
          await rowCheckbox(page, `${OWN} ${n}`).uncheck();
        }
        await openBulkOfRows(page, [3, 4]);
        await expect(page.getByText("Wybrano 2 transakcje").filter({ visible: true })).toBeVisible();
        await expect(bulkForm(page).getByRole("radio", { name: "Dodaj" })).toBeChecked();
        await expect(bulkChosen(page)).toHaveCount(0);
      } finally {
        await restoreOwn();
      }
    });

    test("the page of tags lists them with their transactions and leads to those", async ({
      page,
    }) => {
      await signIn(page);
      await page.goto("/tags");
      await expect(page.getByRole("heading", { level: 1, name: "Tagi" })).toBeVisible();
      await expect(tagRows(page)).toHaveText([
        /^remont\s*Bez transakcji\s*Edytuj$/,
        /^wyjazd A\s*3 transakcje\s*Edytuj$/,
        /^wyjazd B 2026\s*1 transakcja\s*Edytuj$/,
      ]);
      // No transaction, no link to them.
      await expect(tagRow(page, "remont").getByRole("link")).toHaveCount(1);

      await page.getByRole("link", { name: "3 transakcje z tagiem „wyjazd A”" }).click();
      await expect(page).toHaveURL(
        `/transactions?tag=${(await fixtureTagIds()).get("wyjazd A")}`,
      );
      await expect(shownDescriptions(page)).toHaveText(["Wydatek w euro", "Zakupy 4", "Zakupy 3"]);
    });

    test("a tag is renamed, and the name of another tag is refused under the field", async ({
      page,
    }) => {
      try {
        await insertOwn(1);
        await insertOwnTag("tag e2e", "tag_5", 1);
        await signIn(page);
        await page.goto("/tags");
        await openTag(page, "tag e2e");

        await nameField(page).fill("WYJAZD a");
        await page.getByRole("button", { name: "Zapisz nazwę" }).click();
        const taken =
          "Jest już tag o tej nazwie. Wielkość liter i polskie znaki nie mają znaczenia.";
        await expectToast(page, taken, { type: "error" });
        await expect(nameField(page)).toHaveValue("WYJAZD a");
        await expect(nameField(page)).toHaveAccessibleDescription(taken);
        await expect(nameField(page)).toHaveAttribute("aria-invalid", "true");

        await nameField(page).fill("  Tag   e2e po zmianie ");
        await page.getByRole("button", { name: "Zapisz nazwę" }).click();
        await expect(page).toHaveURL("/tags");
        await expectRedirectToast(page, "Zapisano tag „Tag e2e po zmianie”.", { type: "success" });
        await expect(tagRow(page, "Tag e2e po zmianie")).toHaveCount(1);
        await expect(tagRow(page, "tag e2e")).toHaveCount(0);

        // The same name writes nothing.
        await openTag(page, "Tag e2e po zmianie");
        await page.getByRole("button", { name: "Zapisz nazwę" }).click();
        await expect(page).toHaveURL("/tags");
        await expectToast(page, "Nic się nie zmieniło.", { type: "success" });

        await page.goto(OWN_LIST);
        await expect(rowChips(page, `${OWN} 1`)).toHaveText(["Tag e2e po zmianie"]);
      } finally {
        await restoreOwn();
      }
    });

    test("a tag takes a free colour by the keyboard, and a taken one names its tag", async ({
      page,
    }) => {
      try {
        await insertOwnTag("tag e2e", "tag_5", 0);
        await signIn(page);
        await page.goto("/tags");
        await openTag(page, "tag e2e");

        await expect(tagForm(page, "Kolor tagu").getByRole("radio")).toHaveCount(16);
        await expect(colorRadio(page, "Fioletowy")).toBeChecked();
        for (const [color, tag] of [
          ["Żółty", "wyjazd A"],
          ["Niebieski", "wyjazd B 2026"],
          ["Różowy", "remont"],
        ]) {
          await expect(colorRadio(page, color)).toBeDisabled();
          await expect(colorRadio(page, color)).toHaveAccessibleDescription(`Ma go tag „${tag}”`);
        }

        // The arrows go round the free colours only: from the last to the fourth.
        await colorRadio(page, "Fioletowy").focus();
        await page.keyboard.press("ArrowRight");
        await expect(colorRadio(page, "Rudy")).toBeChecked();
        await colorRadio(page, "Szary").check({ force: true });
        await page.keyboard.press("ArrowRight");
        await expect(colorRadio(page, "Zielony")).toBeFocused();
        await expect(colorRadio(page, "Zielony")).toBeChecked();

        // Another tag takes that colour before the save: refused, and named now.
        await insertOwnTag("tag e2e obok", "tag_4", 0);
        await page.getByRole("button", { name: "Zapisz kolor" }).click();
        const refused = "Ten kolor ma już inny tag. Wybierz wolny.";
        await expectToast(page, refused, { type: "error" });
        await expect(
          tagForm(page, "Kolor tagu").getByRole("radiogroup", { name: "Kolor tagu" }),
        ).toHaveAccessibleDescription(refused);
        await expect(colorRadio(page, "Zielony")).toBeDisabled();
        await expect(colorRadio(page, "Zielony")).toHaveAccessibleDescription(
          "Ma go tag „tag e2e obok”",
        );
        await expect(colorRadio(page, "Fioletowy")).toBeChecked();

        // A press on the swatch of a free one, 44 px high.
        const gray = tagForm(page, "Kolor tagu").locator("label", { hasText: "Szary" });
        expect((await gray.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        await gray.click();
        await page.getByRole("button", { name: "Zapisz kolor" }).click();
        await expect(page).toHaveURL("/tags");
        await expectToast(page, "Zapisano tag „tag e2e”.", { type: "success" });
        await expect(tagRow(page, "tag e2e").locator("[data-slot=tag-chip]")).toHaveClass(
          /(^| )bg-tag-16( |$)/,
        );
      } finally {
        await restoreTags();
      }
    });

    test("a tag is deleted after a question with its number of transactions, which stay", async ({
      page,
    }) => {
      const tagName = `tag e2e do usunięcia ${viewport.width}`;
      try {
        await insertOwn(2);
        const id = await insertOwnTag(tagName, "tag_5", 1);
        await signIn(page);
        await page.goto("/tags");
        await openTag(page, tagName);

        const form = tagForm(page, "Usuń tag");
        const ask = form.getByRole("button", { name: "Usuń", exact: true });
        const question = (count: number) =>
          form.getByRole("group", { name: `Tag zniknie z ${count} transakcji. Usunąć go?` });
        await expectEscapeTakesBack({
          page,
          ask,
          takeBack: form.getByRole("button", { name: "Nie usuwaj" }),
          question: question(1),
        });

        // Put on one more transaction meanwhile: refused, and counted again.
        await ask.click();
        await expect(question(1)).toBeVisible();
        await putOnOwn(id, 2);
        await form.getByRole("button", { name: "Tak, usuń tag" }).click();
        await expectToast(page, /^Liczba transakcji z tym tagiem zmieniła się/, { type: "error" });
        await expect(question(2)).toBeVisible();
        await expect(form.getByRole("button", { name: "Nie usuwaj" })).toBeFocused();
        await closeToasts(page);

        await form.getByRole("button", { name: "Tak, usuń tag" }).click();
        await expect(page).toHaveURL("/tags");
        await expectRedirectToast(page, `Usunięto tag „${tagName}” z 2 transakcji.`, {
          type: "success",
        });
        await expect(tagRows(page)).toHaveCount(fixtureTags.length);

        await page.goto(OWN_LIST);
        await expect(shownDescriptions(page)).toHaveText([`${OWN} 1`, `${OWN} 2`]);
        await expect(rowChips(page, `${OWN} 1`)).toHaveCount(0);

        // One entry, with the name the tag had and the number.
        await page.goto("/history?kind=tag_deleted");
        const entry = page
          .locator("tbody tr, ul[aria-label='Wpisy historii'] > li")
          .filter({ visible: true, hasText: tagName });
        await expect(entry).toHaveCount(1);
        await expect(entry).toContainText("Usunięto tag");
        await expect(entry).toContainText("Transakcje, z których zdjęto tag: 2");
      } finally {
        await restoreOwn();
      }
    });
  });
}

test("a change of many without a selection leads back to the list, and nothing to take off is said", async ({
  page,
}) => {
  await signIn(page);
  for (const query of ["q=Zakupy", "q=Zakupy&id=not-an-id", "q=nic+takiego&all=1"]) {
    await page.goto(`/transactions/tags?${query}`);
    await expect(page.getByText("Nie ma transakcji do zmiany tagów")).toBeVisible();
    await expect(bulkForm(page)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Wróć do listy" })).toHaveAttribute(
      "href",
      `/transactions?${query.split("&")[0]}`,
    );
  }

  await page.goto("/transactions/tags?q=Zakupy+7&all=1");
  await hydrated(page, bulkField(page));
  await chooseChange(page, "Zdejmij");
  await expect(bulkField(page)).toBeDisabled();
  await expect(bulkField(page)).toHaveAccessibleDescription(
    "Żadna z wybranych transakcji nie ma tagu, więc nie ma czego zdjąć.",
  );
  await expect(bulkForm(page).getByRole("button", { name: "Zdejmij tagi" })).toBeDisabled();
});

test("an unknown tag ends in its own 404 that leads back to the tags", async ({ page }) => {
  await signIn(page);
  for (const id of ["01900000-0000-7000-8000-000000000000", "not-an-id"]) {
    await page.goto(`/tags/${id}/edit`);
    await expect(page.getByRole("heading", { level: 1, name: "Nie znaleziono tagu" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Wróć do listy tagów" })).toHaveAttribute(
      "href",
      "/tags",
    );
  }
});

test("the menu leads to the tags", async ({ page }) => {
  await signIn(page);
  const menu = page.getByRole("navigation", { name: "Sekcje" });
  await menu.getByRole("link", { name: "Tagi", exact: true }).click();
  await expect(page).toHaveURL("/tags");
  await expect(menu.getByRole("link", { name: "Tagi", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("a tag that does not exist is no filter", async ({ page }) => {
  const unknown = "01900000-0000-7000-8000-000000000000";
  const trip = (await fixtureTagIds()).get("wyjazd B 2026");
  await signIn(page);
  await page.goto(`/transactions?tag=${unknown}&tag=wyjazd&tag=${trip}`);
  await expect(filterChips(page)).toHaveText(["wyjazd B 2026"]);
  await expect(shownDescriptions(page)).toHaveText(["Zakupy 4"]);

  await page.goto(`/transactions?tag=${unknown}`);
  await expect(page.getByText("Strona 1 z 2")).toBeVisible();
  await expect(filterChips(page)).toHaveCount(0);
});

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

  test("the menu leads to the tags, and its end can be reached", async ({ page }) => {
    await signIn(page);
    await page.getByRole("button", { name: "Menu" }).click();
    const menu = page.getByRole("dialog");
    const signOut = menu.getByRole("button", { name: "Wyloguj" });
    // The menu is taller than the screen: it scrolls to its last button.
    await signOut.scrollIntoViewIfNeeded();
    await expect(signOut).toBeInViewport({ ratio: 1 });
    await menu.getByRole("link", { name: "Tagi", exact: true }).click();
    await expect(page).toHaveURL("/tags");
    await expect(menu).toHaveCount(0);
  });

  test("a press on a chip of a card or beside it opens the transaction, one on its button the panel", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto("/transactions?q=Zakupy+4");
    await expect(rowChips(page, "Zakupy 4")).toHaveText(["wyjazd A", "wyjazd B 2026"]);
    await hydrated(page, rowButton(page, "Zakupy 4"));

    // The button takes the presses of a 44 px box, the link of the card those
    // on a chip and at the end of the line.
    const presses = await rowChips(page, "Zakupy 4")
      .first()
      .evaluate((chip) => {
        const card = chip.closest("li:has(a)") as HTMLElement;
        const link = card.querySelector("a");
        const tags = card.querySelector("[data-row-tags-index]") as HTMLElement;
        tags.scrollIntoView({ block: "center", behavior: "instant" });
        const at = (x: number, y: number) => document.elementFromPoint(x, y);
        const box = tags.getBoundingClientRect();
        const chipBox = chip.getBoundingClientRect();
        const middle = box.top + box.height / 2;
        return {
          height: box.height,
          width: box.width,
          button: [box.top + 1, middle, box.bottom - 1].map((y) =>
            tags.contains(at(box.left + box.width / 2, y)),
          ),
          chip: at(chipBox.left + chipBox.width / 2, chipBox.top + chipBox.height / 2) === link,
          beside: at(card.getBoundingClientRect().right - 8, middle) === link,
        };
      });
    expect(presses.height).toBeGreaterThanOrEqual(44);
    expect(presses.width).toBeGreaterThanOrEqual(44);
    expect(presses.button).toEqual([true, true, true]);
    expect(presses.chip).toBe(true);
    expect(presses.beside).toBe(true);

    await rowChips(page, "Zakupy 4").first().click({ force: true });
    await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]{36}/);
    await expect(chips(page)).toHaveText(["wyjazd A", "wyjazd B 2026"]);
  });

  test("the link of a tag and the button that takes it off are 44 px in both directions, apart from the next ones", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto("/transactions?q=Zakupy+4");
    await page.getByRole("link", { name: "Zakupy 4", exact: true }).click();
    await expect(chips(page)).toHaveText(["wyjazd A", "wyjazd B 2026"]);

    for (const control of ["wyjazd A", "wyjazd B 2026"].flatMap((tag) => [
      card(page).getByRole("link", { name: tag, exact: true }),
      card(page).getByRole("button", { name: `Zdejmij tag „${tag}”` }),
    ])) {
      await control.scrollIntoViewIfNeeded();
      // The size of the area whose presses reach the control, counted from its
      // middle in steps of a pixel, so up to one pixel less than it is.
      const size = await control.evaluate((element) => {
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
