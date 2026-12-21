import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { expectEscapeTakesBack } from "./delete-question";
import { password, username } from "./fixtures/test-account";
import { expectRedirectToast, expectToast } from "./toast";

// The data comes from e2e/fixtures/catalog.ts, written by the global setup.
// Only correct sign-ins here: the sign-in throttle is shared by the server.
// The tests that write put the data back as they found it (an account added is
// deleted again, a scope changed is changed back), so the other files and the
// screenshots see the fixtures only. A page left by a link stays in the
// document, hidden, so every locator of a field takes the visible one.

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

test("the accounts, people and categories pages need a session", async ({ page }) => {
  for (const path of ["/accounts", "/people", "/categories"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/login");
  }
});

test("the accounts page lists the accounts by name with their person and Polish type and scope names", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/accounts");

  await expect(page.getByRole("heading", { level: 1, name: "Konta" })).toBeVisible();
  const rows = page.getByRole("table").getByRole("row");
  await expect(rows.first().getByRole("columnheader")).toHaveText([
    "Nazwa",
    "Osoba",
    "Typ",
    "Waluta",
    "Zakres",
    "Działania",
  ]);

  const expected = [
    ["bank 1", "osoba A", "Konto bankowe", "PLN", "Prywatne", "Edytuj"],
    ["Ćwiczebne konto", "osoba B", "Inwestycje", "EUR", "Firmowe", "Edytuj"],
    ["Dom", "Wspólne", "Gotówka", "PLN", "Prywatne", "Edytuj"],
  ];
  await expect(rows).toHaveCount(expected.length + 1);
  for (const [index, cells] of expected.entries()) {
    await expect(rows.nth(index + 1).getByRole("cell")).toHaveText(cells);
  }
});

test("the categories page shows the tree in position order with kinds and the labeled mark", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/categories");

  await expect(page.getByRole("heading", { level: 1, name: "Kategorie" })).toBeVisible();
  const tree = page.getByRole("list", { name: "Drzewo kategorii" });
  // The built-in refunds of every fresh database come first.
  await expect(tree.getByRole("heading", { level: 2 })).toHaveText([
    "Zwroty",
    "Kategoria B",
    "Kategoria A",
    "Kategoria C",
  ]);

  const root = (name: string) =>
    tree.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 2, name }) });

  const refunds = root("Zwroty");
  await expect(refunds).toContainText("Przychód");
  await expect(refunds).toContainText("Z etykietami");
  await expect(refunds.getByRole("listitem")).toHaveCount(0);

  const rootB = root("Kategoria B");
  await expect(rootB).toContainText("Wydatek");
  await expect(rootB).not.toContainText("Z etykietami");
  await expect(rootB.getByRole("listitem")).toHaveText([
    /^Podkategoria 2\s*Wydatek$/,
    /^Podkategoria 1\s*Wydatek$/,
  ]);

  const rootA = root("Kategoria A");
  await expect(rootA).toContainText("Wydatek");
  await expect(rootA).toContainText("Z etykietami");
  await expect(rootA.getByRole("listitem")).toHaveCount(0);

  const rootC = root("Kategoria C");
  await expect(rootC).toContainText("Przychód");
  await expect(rootC).not.toContainText("Z etykietami");
  await expect(rootC.getByRole("listitem")).toHaveText([/^Podkategoria 3\s*Przychód$/]);
});

test("a root category folds its subcategories away and unfolds them again", async ({ page }) => {
  await signIn(page);
  await page.goto("/categories");

  const tree = page.getByRole("list", { name: "Drzewo kategorii" });
  const root = (name: string) =>
    tree.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 2, name }) });
  const rootB = root("Kategoria B");
  await expect(rootB).toContainText("2 podkategorie");
  // A root without subcategories has nothing to fold.
  await expect(root("Kategoria A")).toContainText("Bez podkategorii");
  await expect(root("Kategoria A").getByRole("button", { name: /podkategorie/ })).toHaveCount(0);

  const fold = page.getByRole("button", { name: "Zwiń podkategorie: Kategoria B" });
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await fold.click();

  const unfold = page.getByRole("button", { name: "Rozwiń podkategorie: Kategoria B" });
  await expect(unfold).toHaveAttribute("aria-expanded", "false");
  await expect(rootB.getByRole("listitem")).toHaveCount(0);
  // The other groups stay as they were.
  await expect(page.getByText("Podkategoria 3")).toBeVisible();

  await unfold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(rootB.getByRole("listitem")).toHaveCount(2);

  // A click anywhere else on the root row folds and unfolds the group too.
  const heading = rootB.getByRole("heading", { level: 2, name: "Kategoria B" });
  await heading.click();
  await expect(unfold).toHaveAttribute("aria-expanded", "false");
  await expect(rootB.getByRole("listitem")).toHaveCount(0);
  await rootB.getByText("2 podkategorie").click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(rootB.getByRole("listitem")).toHaveCount(2);

  // The buttons of the row keep their own job: opening the menu folds nothing.
  await rootB.getByRole("button", { name: "Działania: Kategoria B", exact: true }).click();
  await expect(page.getByRole("list", { name: "Działania: Kategoria B" })).toBeVisible();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
});

test("the home page links to the accounts and the categories", async ({ page }) => {
  await signIn(page);

  await page.getByRole("link", { name: "Konta" }).click();
  await expect(page).toHaveURL("/accounts");
  await expect(page.getByRole("heading", { level: 1, name: "Konta" })).toBeVisible();

  await page.goto("/");
  await page.getByRole("link", { name: "Kategorie" }).click();
  await expect(page).toHaveURL("/categories");
  await expect(page.getByRole("heading", { level: 1, name: "Kategorie" })).toBeVisible();
});

/** The rows of the table of accounts, below its header. */
function accountRows(page: Page): Locator {
  return page
    .getByRole("table")
    .filter({ visible: true })
    .getByRole("row")
    .filter({ has: page.getByRole("cell") });
}

/** The field labelled `label` on the page shown. */
function field(page: Page, label: string): Locator {
  return page.getByLabel(label, { exact: true }).filter({ visible: true });
}

// Polish amounts group digits and separate the currency with a no-break space.
function zl(amount: string): string {
  return `${amount.replaceAll(" ", "\u00a0")}\u00a0zł`;
}

/** The amount of one metric of the month overview. */
function metric(page: Page, name: string): Locator {
  return page
    .getByRole("region", { name: "Przegląd miesiąca" })
    .locator("dl > div")
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
    .locator("dd")
    .first();
}

/** Savings and investments of March 2026 in PLN, in the view `scope`. */
async function expectMarchSavings(page: Page, scope: "personal" | "business", amount: string) {
  await page.goto(`/?month=2026-03&currency=PLN&scope=${scope}`);
  await expect(metric(page, "Oszczędności i inwestycje")).toHaveText(zl(amount));
}

test("an account is added from the list, shown with its fields and deleted when empty", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/accounts");
  await page.getByRole("link", { name: "Dodaj konto" }).click();
  await expect(page).toHaveURL("/accounts/new");
  await expect(page.getByRole("heading", { level: 1, name: "Nowe konto" })).toBeVisible();

  // Several people, so none is chosen for the account in advance.
  await expect(field(page, "Osoba")).toHaveValue("");
  await expect(field(page, "Waluta")).toHaveValue("PLN");

  await field(page, "Nazwa").fill("  Portfel ");
  await field(page, "Osoba").selectOption({ label: "osoba C" });
  await field(page, "Typ").selectOption({ label: "Gotówka" });
  await field(page, "Waluta").fill("eur");
  await field(page, "Zakres").selectOption({ label: "Firmowe" });
  await page.getByRole("button", { name: "Dodaj konto" }).click();

  await expect(page).toHaveURL("/accounts");
  // The redirect says what was done once: a reload shows no toast again.
  await expectRedirectToast(page, "Dodano konto „Portfel”.", { type: "success" });
  await expect(accountRows(page).filter({ hasText: "Portfel" }).getByRole("cell")).toHaveText([
    "Portfel",
    "osoba C",
    "Gotówka",
    "EUR",
    "Firmowe",
    "Edytuj",
  ]);

  // Nothing points at the new account, so it can be deleted, after a question.
  await page.getByRole("link", { name: "Edytuj: Portfel" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Konto" })).toBeVisible();
  await expect(field(page, "Nazwa")).toHaveValue("Portfel");
  await expect(field(page, "Waluta")).toBeEnabled();
  const ask = page.getByRole("button", { name: "Usuń", exact: true }).filter({ visible: true });
  await expectEscapeTakesBack({
    page,
    ask,
    takeBack: page.getByRole("button", { name: "Nie usuwaj" }).filter({ visible: true }),
    question: page
      .getByRole("group", { name: "Usunąć konto „Portfel”? Tego nie można cofnąć." })
      .filter({ visible: true }),
  });
  await ask.click();
  await expect(page.getByText("Usunąć konto „Portfel”? Tego nie można cofnąć.")).toBeVisible();
  await page.getByRole("button", { name: "Tak, usuń konto" }).click();

  await expect(page).toHaveURL("/accounts");
  await expectToast(page, "Usunięto konto „Portfel”.", { type: "success" });
  await expect(accountRows(page)).toHaveCount(3);
  await expect(accountRows(page).filter({ hasText: "Portfel" })).toHaveCount(0);
});

test("a new account with a wrong currency keeps what was typed and says why", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/accounts/new");

  await field(page, "Nazwa").fill("Portfel");
  await field(page, "Osoba").selectOption({ label: "osoba C" });
  await field(page, "Typ").selectOption({ label: "Gotówka" });
  await field(page, "Waluta").fill("Z1");
  await page.getByRole("button", { name: "Dodaj konto" }).click();

  await expect(field(page, "Waluta")).toHaveAttribute("aria-invalid", "true");
  await expect(field(page, "Waluta")).toHaveAccessibleDescription(
    /^Podaj kod waluty z trzech liter, np\. PLN albo EUR\./,
  );
  await expectToast(page, /Podaj kod waluty z trzech liter, np\. PLN albo EUR\./, {
    type: "error",
  });
  await expect(page).toHaveURL("/accounts/new");
  await expect(field(page, "Nazwa")).toHaveValue("Portfel");
  await expect(field(page, "Waluta")).toHaveValue("Z1");
  // The lists keep their choice too.
  await expect(field(page, "Typ")).toHaveValue("cash");
  await expect(field(page, "Osoba")).toHaveValue(/.+/);
});

test("a new scope of an account with transactions changes the month overview", async ({
  page,
}) => {
  await signIn(page);
  // "Lokata" of the account "Dom" is the only saving of March 2026.
  await expectMarchSavings(page, "personal", "400,00");
  await expectMarchSavings(page, "business", "0,00");

  await page.goto("/accounts");
  await page.getByRole("link", { name: "Edytuj: Dom" }).click();
  await expect(field(page, "Nazwa")).toHaveValue("Dom");
  // The account has transactions: its currency is locked, and it is not deleted.
  await expect(field(page, "Waluta")).toBeDisabled();
  await expect(field(page, "Waluta")).toHaveAccessibleDescription(
    "Konto ma transakcje, więc waluty nie można zmienić.",
  );
  const remove = page.getByRole("button", { name: "Usuń", exact: true }).filter({ visible: true });
  await expect(remove).toBeDisabled();
  await expect(remove).toHaveAccessibleDescription(/^Konto ma \d+ transakcj[ei],/);
  await expect(field(page, "Zakres")).toHaveAccessibleDescription(
    /^Zmiana zakresu dotyczy \d+ transakcji tego konta/,
  );

  await field(page, "Zakres").selectOption({ label: "Firmowe" });
  await page.getByRole("button", { name: "Zapisz" }).click();
  await expect(page).toHaveURL("/accounts");
  await expect(accountRows(page).filter({ hasText: "Dom" })).toContainText("Firmowe");

  try {
    await expectMarchSavings(page, "personal", "0,00");
    await expectMarchSavings(page, "business", "400,00");
  } finally {
    // Back as it was, for the other tests and the screenshots.
    await page.goto("/accounts");
    await page.getByRole("link", { name: "Edytuj: Dom" }).click();
    await field(page, "Zakres").selectOption({ label: "Prywatne" });
    await page.getByRole("button", { name: "Zapisz" }).click();
    await expect(page).toHaveURL("/accounts");
  }
  await expectMarchSavings(page, "personal", "400,00");
});

test("an unknown account ends in its own 404 that leads back to the accounts", async ({
  page,
}) => {
  await signIn(page);
  for (const id of ["01900000-0000-7000-8000-0000000000a9", "not-an-id"]) {
    await page.goto(`/accounts/${id}/edit`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Nie znaleziono konta" }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Wróć do listy kont" })).toHaveAttribute(
      "href",
      "/accounts",
    );
  }
});
