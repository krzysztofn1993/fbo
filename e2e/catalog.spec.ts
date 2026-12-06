import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";

// The data comes from e2e/fixtures/catalog.ts, written by the global setup.
// Only correct sign-ins here: the sign-in throttle is shared by the server.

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
  ]);

  const expected = [
    ["bank 1", "osoba A", "Konto bankowe", "PLN", "Prywatne"],
    ["Cyfrowe konto", "osoba A", "Zobowiązanie", "PLN", "Wyłączone"],
    ["Ćwiczebne konto", "osoba B", "Inwestycje", "EUR", "Firmowe"],
    ["Dom", "Wspólne", "Gotówka", "PLN", "Prywatne"],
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
  await expect(tree.getByRole("heading", { level: 2 })).toHaveText([
    "Kategoria B",
    "Kategoria A",
    "Kategoria C",
  ]);

  const root = (name: string) =>
    tree.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 2, name }) });

  const rootB = root("Kategoria B");
  await expect(rootB).toContainText("Wydatek");
  await expect(rootB).not.toContainText("Z etykietami");
  await expect(rootB.getByRole("listitem")).toHaveText([
    /^Podkategoria 2\s*Wydatek$/,
    /^Podkategoria 1\s*Wydatek$/,
  ]);

  const rootA = root("Kategoria A");
  await expect(rootA).toContainText("Mieszany");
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
  await expect(root("Kategoria A").getByRole("button")).toHaveCount(0);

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
