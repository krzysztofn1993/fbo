import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { password, username } from "./fixtures/test-account";

// The explanation of a term of the app (`Term` and `TermBadge` of
// `src/components/ui/term.tsx`) on the section "Objaśnienia pojęć" of the
// kitchen sink, made-up and stable: the three ways in (mouse hover, keyboard
// focus, a click or a tap) and the ways out (leaving, Escape, a press outside
// or a second press), at desktop width and on a phone with touch. Then the
// badges of the pages on the made-up data of e2e/fixtures/, where a badge
// sits inside something that reacts to a press too: the card of a
// transaction covered by its link, and the root row of the category tree.
// Then one coined name per page of planning and reporting: the pool of the
// budget, the heading of "Wymaga uwagi", and the reporting view, whose term
// sits in the label of its list. Then the other pages: the result line of a
// download from a bank, each name of a number its own term; the labels of
// the filters of the transactions and of the history, which still name their
// fields; and the source of an entry of the history. Last, on a phone, the
// rule of every term: a press on its text opens it, whatever stands next to it.

/** The text of the issue for a balance moved over from the old version. */
const MIGRATED_TEXT =
  "Przeniesione ze starej wersji przy migracji; wartość nie była wpisana w tej aplikacji.";
// Longer than the delay before a hover opens a panel and the grace time after
// the mouse leaves, so a panel that would open or close again has done so.
const SETTLE_MS = 600;

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nazwa użytkownika").fill(username);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL("/");
}

/**
 * Waits until React has hydrated the triggers of the section: the kitchen
 * sink is long and its server HTML shows well before, and React replays a
 * click sent before hydration, but not a pointer that entered or a focus.
 * It reads a private field React puts on each element it has hydrated
 * (`__reactProps$…`, React 19): when every test of terms times out here after
 * an update of React, that field was renamed, and this check needs another
 * sign of hydration.
 */
async function hydrated(section: Locator): Promise<void> {
  const triggers = section.locator("[data-slot=term]");
  await expect
    .poll(() =>
      triggers.evaluateAll(
        (elements) =>
          elements.length > 0 &&
          elements.every((element) =>
            Object.keys(element).some((key) => key.startsWith("__reactProps")),
          ),
      ),
    )
    .toBe(true);
}

/** Opens the kitchen sink and gives its section of terms, hydrated. */
async function termsSection(page: Page): Promise<Locator> {
  await signIn(page);
  await page.goto("/kitchen-sink");
  await expect(page.getByRole("heading", { level: 1, name: "Stany komponentów" })).toBeVisible();
  const section = page.getByRole("region", { name: "Objaśnienia pojęć", exact: true });
  await expect(section).toBeVisible();
  await hydrated(section);
  return section;
}

/** Opens `path` signed in and waits until the triggers in `scope` are hydrated. */
async function openHydrated(page: Page, path: string, scope: (page: Page) => Locator) {
  await signIn(page);
  await page.goto(path);
  const found = scope(page);
  await expect(found).toBeVisible();
  await hydrated(found);
  return found;
}

/** The term "Do rozdzielenia" of the sample sentence, the last state of the section. */
function sentenceTerm(section: Locator): Locator {
  return section.getByRole("button", { name: "Do rozdzielenia", exact: true }).last();
}

/** The open panel of a term, labelled by its term. */
function panel(page: Page, name: string): Locator {
  return page.getByRole("dialog", { name, exact: true });
}

/** The panel of a term shows the explanation the term describes itself with. */
async function expectExplains(page: Page, term: Locator, name: string): Promise<void> {
  const description = await term.getAttribute("aria-description");
  expect(description).not.toBeNull();
  await expect(panel(page, name)).toHaveText(description ?? "");
}

/** The month overview of the made-up March 2026, its section hydrated. */
async function monthOverview(page: Page): Promise<Locator> {
  return openHydrated(page, "/?month=2026-03&currency=PLN&scope=all", (p) =>
    p.getByRole("region", { name: "Przegląd miesiąca" }),
  );
}

/** A place in the section that is no control: its heading. */
function outside(section: Locator): Locator {
  return section.getByRole("heading", { level: 2, name: "Objaśnienia pojęć" });
}

/**
 * A link or a field next to a term takes every press on its own box: the
 * press area of a term (44 px high around a shorter word) may reach over it,
 * and there the control wins. Checks the corners and the middle of the edges
 * of its box, a pixel inside, for a press that a term would take.
 */
async function expectTakesItsPresses(control: Locator): Promise<void> {
  await control.scrollIntoViewIfNeeded();
  const missed = await control.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const xs = [rect.left + 1, rect.left + rect.width / 2, rect.right - 1];
    const ys = [rect.top + 1, rect.top + rect.height / 2, rect.bottom - 1];
    return xs
      .flatMap((x) => ys.map((y) => [x, y] as const))
      .filter(([x, y]) => {
        const hit = document.elementFromPoint(x, y);
        return hit !== null && !element.contains(hit) && hit.closest("[data-slot=term]") !== null;
      })
      .map(([x, y]) => {
        const hit = document.elementFromPoint(x, y);
        return `${Math.round(x - rect.left)},${Math.round(y - rect.top)}: ${hit?.textContent ?? "nothing"}`;
      });
  });
  expect(missed, "points of the control taken by a term").toEqual([]);
}

/**
 * The presses on the visible text of the terms of the page that another
 * element takes: the centre of each line box of each visible term (and of its
 * icon) and the middle of each of its edges, a pixel inside, have to hit that
 * term, scrolled to the middle of the screen. The edges count, since the press
 * area of a term one line away reaches over an edge of the text long before
 * its centre. Asks the page where a press lands instead of tapping each term,
 * so the whole kitchen sink takes one call. `checked` counts the boxes, so
 * that a page without terms does not pass.
 */
async function pressesTakenFromTerms(page: Page): Promise<{ checked: number; taken: string[] }> {
  return page.evaluate(() => {
    const nameOf = (element: Element | null): string => {
      if (element === null) return "nothing";
      const term = element.closest("[data-slot=term]");
      const text = (term ?? element).textContent?.trim().slice(0, 60) ?? "";
      return `${term === null ? `<${element.tagName.toLowerCase()}>` : "the term"} "${text}"`;
    };
    /** The boxes of what is seen of a term: each line of its text, and its icons. */
    const boxesOf = (term: Element): DOMRect[] => {
      const boxes = [...term.querySelectorAll("svg")].map((icon) => icon.getBoundingClientRect());
      const texts = document.createTreeWalker(term, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        // A text for screen readers only is not seen, so it is not pressed.
        if (texts.currentNode.parentElement?.closest(".sr-only")) continue;
        const range = document.createRange();
        range.selectNodeContents(texts.currentNode);
        boxes.push(...range.getClientRects());
      }
      return boxes.filter((box) => box.width > 0 && box.height > 0);
    };

    let checked = 0;
    const taken: string[] = [];
    for (const term of document.querySelectorAll("[data-slot=term]")) {
      if (!term.checkVisibility({ visibilityProperty: true })) continue;
      term.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      boxesOf(term).forEach((box, index) => {
        checked += 1;
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        const points = [
          ["centre", x, y],
          ["top", x, box.top + 1],
          ["bottom", x, box.bottom - 1],
          ["left", box.left + 1, y],
          ["right", box.right - 1, y],
        ] as const;
        for (const [place, px, py] of points) {
          const hit = document.elementFromPoint(px, py);
          if (hit !== null && term.contains(hit)) continue;
          // Scrolled under the frozen first column of a table, so not seen.
          const frozen = hit?.closest("th.sticky") ?? null;
          if (frozen !== null && !frozen.contains(term)) continue;
          const around = term.parentElement?.textContent?.trim().slice(0, 80) ?? "";
          taken.push(
            `${place} of box ${index + 1} of ${nameOf(term)} (in "${around}") is taken by ${nameOf(hit)}`,
          );
        }
      });
    }
    return { checked, taken };
  });
}

test.describe("on a desktop", () => {
  test("a hover opens the explanation and leaving closes it", async ({ page }) => {
    const section = await termsSection(page);
    const term = sentenceTerm(section);

    await term.hover();
    await expect(panel(page, "Do rozdzielenia")).toBeVisible();
    await expect(term).toHaveAttribute("aria-expanded", "true");

    await page.mouse.move(0, 0);
    await expect(panel(page, "Do rozdzielenia")).toBeHidden();
    await expect(term).toHaveAttribute("aria-expanded", "false");
  });

  test("a hover while a text field has the focus leaves the focus in the field", async ({
    page,
  }) => {
    const section = await termsSection(page);
    const field = page.getByRole("searchbox", { name: "Szukaj" }).last();
    await field.focus();
    await expect(field).toBeFocused();

    const term = sentenceTerm(section);
    await term.hover();
    await expect(panel(page, "Do rozdzielenia")).toBeVisible();
    await expect(field).toBeFocused();

    await page.mouse.move(0, 0);
    await expect(panel(page, "Do rozdzielenia")).toBeHidden();
    await expect(field).toBeFocused();
    await page.waitForTimeout(SETTLE_MS);
    await expect(panel(page, "Do rozdzielenia")).toBeHidden();
    await expect(field).toBeFocused();
  });

  test("keyboard focus opens it, and Escape closes it for good with the focus kept", async ({
    page,
  }) => {
    const section = await termsSection(page);
    const term = sentenceTerm(section);

    // Focus from the keyboard, so that it is :focus-visible.
    await term.focus();
    await page.keyboard.press("Shift+Tab");
    await expect(term).not.toBeFocused();
    await expect(panel(page, "Do rozdzielenia")).toBeHidden();
    await page.keyboard.press("Tab");
    await expect(term).toBeFocused();
    await expect(panel(page, "Do rozdzielenia")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(panel(page, "Do rozdzielenia")).toBeHidden();
    await expect(term).toBeFocused();
    await page.waitForTimeout(SETTLE_MS);
    await expect(panel(page, "Do rozdzielenia")).toBeHidden();
    await expect(term).toBeFocused();
  });

  test("a click pins it open and a second click closes it", async ({ page }) => {
    const section = await termsSection(page);
    const term = sentenceTerm(section);

    await term.click();
    await expect(panel(page, "Do rozdzielenia")).toBeVisible();
    // Pinned: the mouse leaving does not close it.
    await page.mouse.move(0, 0);
    await page.waitForTimeout(SETTLE_MS);
    await expect(panel(page, "Do rozdzielenia")).toBeVisible();

    await term.click();
    await expect(panel(page, "Do rozdzielenia")).toBeHidden();
    await page.waitForTimeout(SETTLE_MS);
    await expect(panel(page, "Do rozdzielenia")).toBeHidden();
  });

  test("a click outside closes it", async ({ page }) => {
    const section = await termsSection(page);
    const term = sentenceTerm(section);

    await term.click();
    await expect(panel(page, "Do rozdzielenia")).toBeVisible();
    await outside(section).click();
    await expect(panel(page, "Do rozdzielenia")).toBeHidden();
  });

  test("the term is the name of its button and the explanation its description", async ({
    page,
  }) => {
    const section = await termsSection(page);
    const badge = section.getByRole("button", { name: "przeniesione", exact: true });

    await expect(badge).toHaveAccessibleDescription(MIGRATED_TEXT);
    await badge.click();
    await expect(panel(page, "przeniesione")).toHaveText(MIGRATED_TEXT);
    await expect(badge).toHaveAccessibleDescription(MIGRATED_TEXT);
  });

  test("the badge of a balance moved over from the old version explains it on the month overview", async ({
    page,
  }) => {
    // "bank 1" has a balance moved over on 1 March 2026 (e2e/fixtures/balances.ts).
    const balances = await openHydrated(page, "/?month=2026-03&currency=PLN&scope=all", (p) =>
      p.getByRole("region", { name: "Salda otwarcia" }),
    );
    const row = balances
      .getByRole("listitem")
      .filter({ has: page.getByText("bank 1", { exact: true }) });
    const badge = row.getByRole("button", { name: "przeniesione", exact: true });

    await expect(badge).toHaveAccessibleDescription(MIGRATED_TEXT);
    await badge.hover();
    await expect(panel(page, "przeniesione")).toHaveText(MIGRATED_TEXT);
  });

  test("Tab reaches the heading of what needs attention and opens its explanation", async ({
    page,
  }) => {
    const overview = await monthOverview(page);
    const term = overview
      .getByRole("heading", { name: "Wymaga uwagi" })
      .getByRole("button", { name: "Wymaga uwagi", exact: true });

    // From the control before it, so the focus comes from the keyboard.
    await term.focus();
    await page.keyboard.press("Shift+Tab");
    await expect(term).not.toBeFocused();
    await expect(panel(page, "Wymaga uwagi")).toBeHidden();
    await page.keyboard.press("Tab");
    await expect(term).toBeFocused();
    await expect(panel(page, "Wymaga uwagi")).toBeVisible();
    await expectExplains(page, term, "Wymaga uwagi");
  });

  test("each filter of the transactions with a term in its label is still named by it", async ({
    page,
  }) => {
    const form = await openHydrated(page, "/transactions", (p) =>
      p.getByRole("search", { name: "Filtry transakcji" }),
    );
    await form.getByRole("button", { name: "Więcej filtrów" }).click();

    // Each label names its list, and its term is a button of its own beside the list.
    for (const [label, field] of [
      ["Podpowiedź", "suggestion"],
      ["Klasa raportowania", "class"],
      ["Ujęcie", "scope"],
      ["Duplikaty", "duplicates"],
      ["Do sprawdzenia", "attention"],
    ] as const) {
      await expect(form.getByLabel(label, { exact: true })).toHaveAttribute("name", field);
      await expect(form.getByRole("combobox", { name: label, exact: true })).toHaveCount(1);
      await expect(form.getByRole("button", { name: label, exact: true })).toHaveCount(1);
    }

    const term = form.getByRole("button", { name: "Do sprawdzenia", exact: true });
    await term.hover();
    await expectExplains(page, term, "Do sprawdzenia");
  });

  test("the filter of the operation of the history is still named by its label with a term", async ({
    page,
  }) => {
    const form = await openHydrated(page, "/history", (p) =>
      p.getByRole("search", { name: "Filtry historii" }),
    );

    await expect(form.getByLabel("Operacja")).toHaveAttribute("role", "combobox");
    await expect(form.getByRole("combobox", { name: "Operacja" })).toHaveText(
      "Wszystkie operacje",
    );
    const term = form.getByRole("button", { name: "Operacja", exact: true });
    await term.hover();
    await expectExplains(page, term, "Operacja");
    // The term opens its explanation, not the list of the field.
    await expect(page.getByRole("listbox", { name: "Operacje" })).toHaveCount(0);
  });

  test("Tab reaches the source of an entry of the history and opens its explanation", async ({
    page,
  }) => {
    // The migration of 5 January 2026 is an entry of the source "Migracja"
    // (e2e/fixtures/history.ts).
    const table = await openHydrated(page, "/history?from=2026-01-01&to=2026-01-31", (p) =>
      p.getByRole("table").filter({ has: p.getByRole("columnheader", { name: "Zmiana" }) }),
    );
    const term = table.getByRole("button", { name: "Migracja", exact: true }).first();

    // From the control before it, so the focus comes from the keyboard.
    await term.focus();
    await page.keyboard.press("Shift+Tab");
    await expect(term).not.toBeFocused();
    await expect(panel(page, "Migracja")).toBeHidden();
    await page.keyboard.press("Tab");
    await expect(term).toBeFocused();
    await expect(panel(page, "Migracja")).toBeVisible();
    await expectExplains(page, term, "Migracja");
  });

  test("the term of the reporting view stays the label of its list", async ({ page }) => {
    const overview = await monthOverview(page);

    await expect(overview.getByLabel("Ujęcie", { exact: true })).toHaveValue("all");
    await expect(overview.getByRole("combobox", { name: "Ujęcie", exact: true })).toHaveValue(
      "all",
    );
    const term = overview.getByRole("button", { name: "Ujęcie", exact: true });
    await term.hover();
    await expectExplains(page, term, "Ujęcie");
  });

  test("the field under a label with a term takes the presses on its top edge", async ({
    page,
  }) => {
    // "Operacja" of the history, a button that wins only by the rule of
    // `globals.css`; a native list, as "Ujęcie", sits in a positioned box that
    // lies over the press area of its label anyway, so it proves nothing.
    const form = await openHydrated(page, "/history", (p) =>
      p.getByRole("search", { name: "Filtry historii" }),
    );
    await expectTakesItsPresses(form.getByRole("combobox", { name: "Operacja" }));
  });

  test("the description of a transaction with a comment takes the presses next to the comment mark", async ({
    page,
  }) => {
    const table = await openHydrated(page, "/transactions", (p) =>
      p.getByRole("table").filter({ has: p.getByRole("columnheader", { name: "Kwota" }) }),
    );
    // "Faktura firmowa" has a comment and a person set by hand (e2e/fixtures/transactions.ts).
    await expectTakesItsPresses(table.getByRole("link", { name: "Faktura firmowa", exact: true }));
  });

  test("a fixed item under a budget row takes the presses on its edges, and its state explains itself", async ({
    page,
  }) => {
    const occurrences = await openHydrated(page, "/budget?month=2026-03&currency=PLN", (p) =>
      p
        .getByRole("list", { name: "Stałe pozycje", exact: true })
        .filter({ visible: true })
        .filter({ has: p.getByRole("link", { name: "Czynsz testowy" }) })
        .first(),
    );
    await expectTakesItsPresses(occurrences.getByRole("link", { name: "Czynsz testowy" }));

    const state = occurrences.locator("[data-slot=term]").first();
    const name = (await state.textContent()) ?? "";
    await state.hover();
    await expectExplains(page, state, name);
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a tap opens it, a second tap closes it, and a tap outside closes it", async ({ page }) => {
    const section = await termsSection(page);
    const term = sentenceTerm(section);

    await term.tap();
    await expect(panel(page, "Do rozdzielenia")).toBeVisible();
    await term.tap();
    await expect(panel(page, "Do rozdzielenia")).toBeHidden();
    await page.waitForTimeout(SETTLE_MS);
    await expect(panel(page, "Do rozdzielenia")).toBeHidden();

    await term.tap();
    await expect(panel(page, "Do rozdzielenia")).toBeVisible();
    await outside(section).tap();
    await expect(panel(page, "Do rozdzielenia")).toBeHidden();
  });

  test("the result line of a download opens each name of a number on its own tap", async ({
    page,
  }) => {
    const section = await termsSection(page);
    // "Pobrano: 3 nowe, 2 już były, 1 do decyzji, 2 pominięte", the state "Wynik pobierania".
    const present = section.getByRole("button", { name: "już były", exact: true });
    const held = section.getByRole("button", { name: "do decyzji", exact: true });
    await present.scrollIntoViewIfNeeded();
    const line = present.locator("xpath=..");
    await expect(line).toHaveText("Pobrano: 3 nowe, 2 już były, 1 do decyzji, 2 pominięte");

    await present.tap();
    await expect(panel(page, "już były")).toBeVisible();
    await expectExplains(page, present, "już były");

    // A tap on the next term closes the first panel and opens its own.
    await held.tap();
    await expect(panel(page, "do decyzji")).toBeVisible();
    await expect(panel(page, "już były")).toBeHidden();
    await expectExplains(page, held, "do decyzji");
    await page.waitForTimeout(SETTLE_MS);
    await expect(panel(page, "już były")).toBeHidden();
    await expect(panel(page, "do decyzji")).toBeVisible();
  });

  test("a press on the text of any term of the kitchen sink opens that term, not one next to it", async ({
    page,
  }) => {
    await termsSection(page);
    const { checked, taken } = await pressesTakenFromTerms(page);
    expect(checked).toBeGreaterThan(100);
    expect(taken, "texts of terms whose press something else takes").toEqual([]);
  });

  test("in a result line that wraps, a tap on a term above another one opens its own explanation", async ({
    page,
  }) => {
    await termsSection(page);
    // The line breaks before "1 do decyzji", so on a phone "nowe" and "już
    // było" stand right above "do decyzji" and "pominiętych", 20 px lower.
    const line = page
      .getByText("Pobrano: 3 nowe, 12 już było, 1 do decyzji, 7 pominiętych", { exact: true })
      .first();
    await hydrated(line);

    for (const name of ["nowe", "już było"]) {
      const term = line.getByRole("button", { name, exact: true });
      await line.evaluate((element) =>
        element.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      // The middle of the word, and how far below it the last term stands,
      // measured in one call: the long page may still move between two.
      const word = await term.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const last = [...(element.parentElement?.querySelectorAll("[data-slot=term]") ?? [])].at(-1);
        return {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          toLast: (last?.getBoundingClientRect().top ?? rect.top) - rect.top,
        };
      });
      // Still two neighbouring lines, or the test proves nothing.
      expect(word.toLast).toBeGreaterThan(0);
      expect(word.toLast).toBeLessThan(44);

      // A raw touch at the middle of the word, as a finger does: `tap()` would
      // refuse a covered word instead of opening what covers it.
      await page.touchscreen.tap(word.x, word.y);
      await expect(page.getByRole("dialog")).toHaveCount(1);
      await expect(page.getByRole("dialog")).toHaveAccessibleName(name);
      await expectExplains(page, term, name);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  });

  test("the state badge of a proposal takes the presses around it from the link that covers its card", async ({
    page,
  }) => {
    await termsSection(page);
    // The badge comes before the link in the card, so the link would lie over
    // the press area of the badge if the badge were not raised.
    const cards = page
      .getByRole("list", { name: "Propozycje", exact: true })
      .filter({ visible: true })
      .getByRole("listitem");
    const badge = cards.first().locator("[data-slot=term]").first();
    const hits = await badge.evaluate((trigger) => {
      trigger.scrollIntoView({ block: "center", behavior: "instant" });
      const rect = trigger.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      return [y - 21, y + 21].map((py) => document.elementFromPoint(x, py) === trigger);
    });
    expect(hits).toEqual([true, true]);
  });

  test("a short term takes the presses of a 44 px box and does not move", async ({ page }) => {
    const section = await termsSection(page);
    // "Pula", alone in its heading, narrower and lower than 44 px.
    const term = section.getByRole("button", { name: "Pula", exact: true }).first();
    await term.scrollIntoViewIfNeeded();
    const before = await term.boundingBox();
    expect(before).not.toBeNull();
    if (before === null) return;
    expect(before.width).toBeLessThan(44);
    expect(before.height).toBeLessThan(44);

    // The corners of the box, a pixel inside, so a rounding of its edge does
    // not decide the result.
    const hits = await term.evaluate((trigger) => {
      const rect = trigger.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const reach = 21;
      return [
        [x - reach, y - reach],
        [x + reach, y - reach],
        [x - reach, y + reach],
        [x + reach, y + reach],
      ].map(([px, py]) => document.elementFromPoint(px, py) === trigger);
    });
    expect(hits).toEqual([true, true, true, true]);

    // A change of its hover state (the mouse over it opens its panel) does
    // not move it.
    await term.hover();
    await expect(panel(page, "Pula")).toBeVisible();
    expect(await term.boundingBox()).toEqual(before);
  });

  test("a tap on the state badge of a transaction card opens its explanation, not the transaction", async ({
    page,
  }) => {
    const cards = await openHydrated(page, "/transactions", (p) =>
      p.getByRole("list", { name: "Transakcje" }),
    );
    // The first card's state, whichever it is.
    const badge = cards
      .getByRole("button", { name: /^(Niesklasyfikowana|Do przeglądu|Zatwierdzona)$/ })
      .first();
    const state = (await badge.textContent())?.trim() ?? "";

    await badge.tap();
    await expect(panel(page, state)).toBeVisible();
    // The link that covers the card did not take the tap.
    await page.waitForTimeout(SETTLE_MS);
    await expect(page).toHaveURL("/transactions");
    await expect(panel(page, state)).toBeVisible();
  });

  test("a tap on what is left to share out in the pool of the budget opens its explanation", async ({
    page,
  }) => {
    const pool = await openHydrated(page, "/budget?month=2026-03&currency=PLN", (p) =>
      p.getByRole("region", { name: "Pula", exact: true }),
    );
    // The open pool shows its sum; the copy in its folded header is hidden.
    const term = pool
      .getByRole("button", { name: "Do rozdzielenia", exact: true })
      .filter({ visible: true });
    await expect(term).toHaveCount(1);

    await term.tap();
    await expect(panel(page, "Do rozdzielenia")).toBeVisible();
    await expectExplains(page, term, "Do rozdzielenia");
  });

  test("a tap on the built-in mark or the name of the built-in category opens its explanation and folds no group", async ({
    page,
  }) => {
    const tree = await openHydrated(page, "/categories", (p) =>
      p.getByRole("list", { name: "Drzewo kategorii" }).filter({ visible: true }),
    );
    const badge = tree.getByRole("button", { name: "Wbudowana", exact: true });
    // The name of the built-in refunds category in the made-up data.
    const name = tree.getByRole("button", { name: "Zwroty", exact: true });

    await badge.tap();
    await expect(panel(page, "Wbudowana")).toBeVisible();
    // Every group of the tree stays unfolded: none offers to unfold it.
    await expect(page.getByRole("button", { name: /^Rozwiń podkategorie/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Zwiń podkategorie/ }).first()).toBeVisible();

    await name.tap();
    await expect(panel(page, "Zwroty")).toBeVisible();
    await expect(panel(page, "Wbudowana")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Rozwiń podkategorie/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Zwiń podkategorie/ }).first()).toBeVisible();
  });

  test("the box of the labeled-category choice takes the presses of a 44 px area of its own", async ({
    page,
  }) => {
    // "Kategoria A" is the labeled root of the made-up catalog.
    await signIn(page);
    await page.goto("/categories");
    await page.getByRole("button", { name: "Działania: Kategoria A", exact: true }).click();
    await page.getByRole("link", { name: "Edytuj" }).click();
    const box = page.getByRole("checkbox", { name: "Etykiety zamiast podkategorii" });
    await expect(box).toBeVisible();
    await hydrated(page.locator("form").filter({ has: box }));

    const hits = await box.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const reach = 21;
      return [
        [x - reach, y - reach],
        [x + reach, y - reach],
        [x - reach, y + reach],
        [x + reach, y + reach],
      ].map(([px, py]) => {
        const hit = document.elementFromPoint(px, py);
        return hit !== null && element.contains(hit);
      });
    });
    expect(hits).toEqual([true, true, true, true]);
  });
});
