import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";
import { expectRedirectToast, expectToast, toast } from "./toast";

// The people come from e2e/fixtures/catalog.ts, written by the global setup,
// beside the starter person of the database. The test that adds a person
// deletes it again, so the screenshots of the people see the fixtures only.
// A page left by a link stays in the document, hidden, so every locator of a
// field takes the visible one.

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/** The rows of the table of people, below its header. */
function personRows(page: Page) {
  return page
    .getByRole("table")
    .filter({ visible: true })
    .getByRole("row")
    .filter({ has: page.getByRole("cell") });
}

/** The name field of the page shown. */
function nameField(page: Page) {
  return page.getByLabel("Nazwa").filter({ visible: true });
}

test("the people page lists the people by name with the number of their accounts", async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole("link", { name: "Osoby", exact: true }).first().click();

  await expect(page).toHaveURL("/people");
  await expect(page.getByRole("heading", { level: 1, name: "Osoby" })).toBeVisible();
  await expect(page.getByRole("table").getByRole("columnheader")).toHaveText([
    "Nazwa",
    "Konta",
    "Działania",
  ]);
  const expected = [
    ["osoba A", "1 konto", "Edytuj"],
    // Also set by hand on "Faktura firmowa", an account's transaction of "osoba A".
    ["osoba B", /^1 konto\s*1 transakcja z osobą ustawioną ręcznie$/, "Edytuj"],
    ["osoba C", "Bez kont", "Edytuj"],
    ["Wspólne", "1 konto", "Edytuj"],
  ];
  await expect(personRows(page)).toHaveCount(expected.length);
  for (const [index, cells] of expected.entries()) {
    await expect(personRows(page).nth(index).getByRole("cell")).toHaveText(cells);
  }
});

test("a person is added, refused under a taken name, renamed and deleted", async ({ page }) => {
  await signIn(page);
  await page.goto("/people");
  const name = nameField(page);

  await name.fill("  osoba D ");
  await page.getByRole("button", { name: "Dodaj" }).click();
  await expectToast(page, "Dodano osobę „osoba D”.", { type: "success" });
  await expect(name).toHaveValue("");
  await expect(personRows(page).filter({ hasText: "osoba D" })).toHaveText(/osoba D\s*Bez kont/);

  // Regardless of case: the name stays in the field, marked with its message.
  await name.fill("OSOBA d");
  await page.getByRole("button", { name: "Dodaj" }).click();
  await expect(name).toHaveAccessibleDescription("Jest już osoba o tej nazwie.");
  await expectToast(page, "Jest już osoba o tej nazwie.", { type: "error" });
  await expect(name).toHaveValue("OSOBA d");
  await expect(name).toHaveAttribute("aria-invalid", "true");

  await page.getByRole("link", { name: "Edytuj: osoba D" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Osoba" })).toBeVisible();
  // The refusal belonged to the list's form: it closes on the next page.
  await expect(toast(page, "Jest już osoba o tej nazwie.")).toHaveCount(0);
  await nameField(page).fill("osoba E");
  await page.getByRole("button", { name: "Zapisz" }).click();
  await expect(page).toHaveURL("/people");
  await expectRedirectToast(page, "Zapisano osobę „osoba E”.", { type: "success" });
  await expect(personRows(page).filter({ hasText: "osoba E" })).toHaveCount(1);
  await expect(personRows(page).filter({ hasText: "osoba D" })).toHaveCount(0);

  await page.getByRole("link", { name: "Edytuj: osoba E" }).click();
  await page.getByRole("button", { name: "Usuń" }).filter({ visible: true }).click();
  await expect(page).toHaveURL("/people");
  await expectToast(page, "Usunięto osobę „osoba E”.", { type: "success" });
  await expect(personRows(page)).toHaveCount(4);
  await expect(personRows(page).filter({ hasText: "osoba E" })).toHaveCount(0);
});

test("a person with accounts cannot be deleted, and the page says why", async ({ page }) => {
  await signIn(page);
  await page.goto("/people");
  await page.getByRole("link", { name: "Edytuj: osoba A" }).click();

  const remove = page.getByRole("button", { name: "Usuń" }).filter({ visible: true });
  await expect(remove).toBeDisabled();
  await expect(remove).toHaveAccessibleDescription(
    "Osoba jest przypisana do 1 konta, więc nie można jej usunąć. Usunąć można osobę bez kont i bez transakcji z osobą ustawioną ręcznie.",
  );
  await expect(nameField(page)).toHaveValue("osoba A");

  await page.goto("/people");
  await page.getByRole("link", { name: "Edytuj: osoba B" }).click();
  await expect(
    page.getByRole("button", { name: "Usuń" }).filter({ visible: true }),
  ).toHaveAccessibleDescription(/^Osoba jest przypisana do 1 konta i 1 transakcji,/);
});

test("an unknown person ends in its own 404 that leads back to the people", async ({ page }) => {
  await signIn(page);
  for (const id of ["01900000-0000-7000-8000-0000000000e9", "not-an-id"]) {
    await page.goto(`/people/${id}/edit`);
    await expect(page.getByRole("heading", { level: 1, name: "Nie znaleziono osoby" })).toBeVisible();
    // The title of the edit page is replaced, so the 404 heading is the only one.
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Wróć do listy osób" })).toHaveAttribute(
      "href",
      "/people",
    );
  }
});
