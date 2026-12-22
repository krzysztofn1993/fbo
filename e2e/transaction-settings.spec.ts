import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";
import { expectToast, toast } from "./toast";

// The settings card of a transaction: its person, its reporting scope and its
// comment, on the fixture "Lokata" (the only saving of March 2026, on the
// personal account "Dom" of the starter person). Each test puts the settings
// back as it found them, so the other files and the screenshots see the
// fixtures only; the history entries of the changes stay, recorded today,
// outside the months the other files open. Only correct sign-ins here: the
// sign-in throttle is shared by the server. A page left by a link stays in the
// document, hidden, so the locators take the visible one.

const DESCRIPTION = "Lokata";

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

async function openDetails(page: Page): Promise<void> {
  await page.goto("/transactions");
  await page.getByRole("link", { name: DESCRIPTION, exact: true }).click();
  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]{36}$/);
  await expect(detailsField(page, "Opis")).toHaveText(DESCRIPTION);
}

/** The value of a field of the summary, by its exact name. */
function detailsField(page: Page, name: string): Locator {
  return page
    .locator("dl > div")
    .filter({ visible: true })
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
    .locator("dd");
}

function settings(page: Page): Locator {
  return page.getByRole("form", { name: "Ustawienia transakcji" }).filter({ visible: true });
}

/** Chooses the settings and saves them, waiting for the message. */
async function save(
  page: Page,
  values: { person?: string; scope?: string; comment?: string },
  message = "Zapisano ustawienia transakcji.",
): Promise<void> {
  const form = settings(page);
  if (values.person !== undefined) {
    await form.getByLabel("Osoba", { exact: true }).selectOption({ label: values.person });
  }
  if (values.scope !== undefined) {
    await form.getByLabel("Zakres", { exact: true }).selectOption({ label: values.scope });
  }
  if (values.comment !== undefined) {
    await form.getByLabel("Komentarz", { exact: true }).fill(values.comment);
  }
  await form.getByRole("button", { name: "Zapisz ustawienia" }).click();
  await expectToast(page, message, { type: "success" });
}

/** Puts every setting of "Lokata" back to the account's, without a comment. */
async function restore(page: Page): Promise<void> {
  await openDetails(page);
  const form = settings(page);
  await form.getByLabel("Osoba", { exact: true }).selectOption({ label: "Jak konto (Wspólne)" });
  await form.getByLabel("Zakres", { exact: true }).selectOption({ label: "Jak konto (Prywatne)" });
  await form.getByLabel("Komentarz", { exact: true }).fill("");
  await form.getByRole("button", { name: "Zapisz ustawienia" }).click();
  await expectToast(page, /^(Zapisano ustawienia transakcji\.|Bez zmian)/, { type: "success" });
}

// Polish amounts group digits and separate the currency with a no-break space.
function zl(amount: string): string {
  return `${amount.replaceAll(" ", " ")} zł`;
}

/** Savings and investments of March 2026 in PLN, in the view `scope`. */
async function expectMarchSavings(page: Page, scope: "personal" | "business", amount: string) {
  await page.goto(`/?month=2026-03&currency=PLN&scope=${scope}`);
  await expect(
    page
      .getByRole("region", { name: "Przegląd miesiąca" })
      .locator("dl > div")
      .filter({ has: page.locator("dt").getByText("Oszczędności i inwestycje", { exact: true }) })
      .locator("dd"),
  ).toHaveText(zl(amount));
}

test("a scope set on an approved transaction moves it to another view without a new approval", async ({
  page,
}) => {
  await signIn(page);
  await expectMarchSavings(page, "personal", "400,00");
  await expectMarchSavings(page, "business", "0,00");

  await openDetails(page);
  await expect(detailsField(page, "Stan")).toHaveText("Zatwierdzona");
  await expect(settings(page).getByLabel("Zakres", { exact: true })).toHaveValue("account");
  try {
    await save(page, { scope: "Firmowe" });
    await expect(detailsField(page, "Zakres transakcji")).toHaveText("Firmowe");
    await expect(detailsField(page, "Stan")).toHaveText("Zatwierdzona");

    await expectMarchSavings(page, "personal", "0,00");
    await expectMarchSavings(page, "business", "400,00");

    // The list marks the scope set by hand.
    await page.goto("/transactions");
    await expect(
      page
        .getByRole("table")
        .locator("tbody tr")
        .filter({ has: page.getByRole("link", { name: DESCRIPTION, exact: true }) })
        .getByText("Zakres zmieniony", { exact: true }),
    ).toBeVisible();
  } finally {
    await restore(page);
  }
  await expect(detailsField(page, "Zakres transakcji")).toHaveCount(0);
  await expectMarchSavings(page, "personal", "400,00");
});

test("a person set on a transaction puts it under that person in the filter", async ({ page }) => {
  await signIn(page);
  await openDetails(page);
  await expect(detailsField(page, "Osoba")).toHaveText("Wspólne (jak konto)");

  try {
    await save(page, { person: "osoba C" });
    await expect(detailsField(page, "Osoba")).toHaveText("osoba C (ustawiona ręcznie)");

    await page.goto("/transactions");
    const filters = page.getByRole("search", { name: "Filtry transakcji" });
    await filters.getByRole("combobox", { name: "Osoba" }).selectOption({ label: "osoba C" });
    await filters.getByRole("button", { name: "Pokaż" }).click();
    await expect(page).toHaveURL(/\/transactions\?person=[0-9a-f-]{36}$/);
    await expect(page.getByText("Liczba transakcji: 1")).toBeVisible();
    await expect(page.getByRole("table").locator("tbody tr").getByRole("link")).toHaveText([
      DESCRIPTION,
    ]);

    // A person with a transaction set to it by hand is not deleted.
    await page.goto("/people");
    await page.getByRole("link", { name: "Edytuj: osoba C" }).click();
    await expect(
      page.getByRole("button", { name: "Usuń" }).filter({ visible: true }),
    ).toBeDisabled();
  } finally {
    await restore(page);
  }
  await expect(detailsField(page, "Osoba")).toHaveText("Wspólne (jak konto)");
});

test("a comment is found by the search, and the history records only that it was added", async ({
  page,
}) => {
  await signIn(page);
  await openDetails(page);
  const comment = settings(page).getByLabel("Komentarz", { exact: true });

  try {
    // Too long: refused at the field, with the text kept.
    const tooLong = "x".repeat(1001);
    await comment.fill(tooLong);
    await settings(page).getByRole("button", { name: "Zapisz ustawienia" }).click();
    await expect(comment).toHaveAttribute("aria-invalid", "true");
    await expect(toast(page, "Zapisano ustawienia transakcji.")).toHaveCount(0);
    await expect(comment).toHaveAccessibleDescription(
      /^Komentarz może mieć najwyżej 1000 znaków\./,
    );
    await expect(comment).toHaveValue(tooLong);

    await save(page, { comment: "  Próbna notatka o żółwiu  " });
    await expect(detailsField(page, "Komentarz")).toHaveText("Próbna notatka o żółwiu");
    await expect(comment).toHaveValue("Próbna notatka o żółwiu");

    // The same settings again change nothing.
    await save(page, {}, "Bez zmian: ustawienia transakcji są takie same.");

    await page.goto("/transactions?q=zolwiu");
    await expect(page.getByText("Liczba transakcji: 1")).toBeVisible();
    await expect(page.getByRole("table").locator("tbody tr").getByRole("link")).toHaveText([
      DESCRIPTION,
    ]);

    await page.getByRole("link", { name: DESCRIPTION, exact: true }).click();
    await page.getByRole("link", { name: "Historia tej transakcji" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Historia zmian" })).toBeVisible();
    const latest = page.getByRole("table").locator("tbody tr").first().getByRole("cell");
    await expect(latest.nth(1)).toHaveText("Zmieniono komentarz transakcji");
    await expect(latest.nth(3)).toHaveText("Dodano komentarz");
    // The history page shows no text of the comment; the details left behind stay hidden.
    await expect(page.getByText("żółwiu").filter({ visible: true })).toHaveCount(0);
  } finally {
    await restore(page);
  }
  await expect(detailsField(page, "Komentarz")).toHaveCount(0);
});
