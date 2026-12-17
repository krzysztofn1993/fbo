import { describe, expect, it } from "vitest";

import {
  applyAllOutcome,
  rowSuggestion,
  type SuggestionContext,
  type SuggestionRow,
} from "@/lib/budget/apply-suggestions";
import { suggestionLineKey } from "@/lib/budget/suggestions";
import { CategoryIdSchema } from "@/lib/ids";
import { addMonths } from "@/lib/reporting/month";

// What the suggestions do with the items of a draft, on made-up categories
// and amounts in minor units.

const food = CategoryIdSchema.parse("01900000-0000-7000-8000-000000000101");
const car = CategoryIdSchema.parse("01900000-0000-7000-8000-000000000102");
const salary = CategoryIdSchema.parse("01900000-0000-7000-8000-000000000103");

const months = Array.from({ length: 12 }, (_, index) => addMonths("2026-03", index - 12));

/** Twelve months of history: zeros, then `last` as the latest months. */
function monthly(...last: bigint[]): bigint[] {
  return [...Array.from({ length: 12 - last.length }, () => 0n), ...last];
}

function context(values: Partial<SuggestionContext> = {}): SuggestionContext {
  return {
    history: {
      months,
      byLine: new Map([
        [suggestionLineKey(food, null), monthly(30000n, 60000n, 90000n)],
        [suggestionLineKey(car, "paliwo"), monthly(20000n, 20000n, 20000n)],
        // Spent only before the last 3 months.
        [suggestionLineKey(car, "serwis"), monthly(50000n, 0n, 0n, 0n)],
        [suggestionLineKey(car, "bez etykiety"), monthly(1000n, 2000n, 3000n)],
        [suggestionLineKey(salary, null), monthly(800000n, 800000n, 800000n)],
      ]),
    },
    fixed: new Map(),
    choice: { method: "average", months: 3 },
    currency: "PLN",
    ...values,
  };
}

let rowNumber = 0;

function row(values: Partial<SuggestionRow>): SuggestionRow {
  rowNumber += 1;
  return {
    key: `item-${rowNumber}`,
    section: "expense",
    categoryId: food,
    categoryType: "standard",
    label: "",
    amount: "100,00",
    planningMethod: "manual",
    lookbackMonths: null,
    ...values,
  };
}

describe("rowSuggestion", () => {
  it("gives a category without labels the suggestion of its whole history", () => {
    expect(rowSuggestion(row({}), context())).toEqual({
      lineKey: suggestionLineKey(food, null),
      suggestion: { history: 60000n, fixed: 0n, amount: 60000n, hasHistory: true },
    });
  });

  it("gives a labeled item the history of its own label, in any case and with spaces", () => {
    const labeled = row({ categoryId: car, categoryType: "labeled", label: "  PALIWO " });
    expect(rowSuggestion(labeled, context())).toEqual({
      lineKey: suggestionLineKey(car, "paliwo"),
      suggestion: { history: 20000n, fixed: 0n, amount: 20000n, hasHistory: true },
    });
  });

  it('gives an item labeled "Bez etykiety" the parts of its category without a label', () => {
    const unlabeled = row({ categoryId: car, categoryType: "labeled", label: "Bez etykiety" });
    expect(rowSuggestion(unlabeled, context())).toMatchObject({
      suggestion: { history: 2000n, amount: 2000n },
    });
  });

  it("subtracts only the fixed items of the same label", () => {
    const fixed = new Map([
      [suggestionLineKey(car, "serwis"), 15000n],
      [suggestionLineKey(car, "paliwo"), 5000n],
    ]);
    const labeled = row({ categoryId: car, categoryType: "labeled", label: "Paliwo" });
    expect(rowSuggestion(labeled, context({ fixed }))).toMatchObject({
      suggestion: { history: 20000n, fixed: 5000n, amount: 15000n },
    });
  });

  it("gives a label without history 0 and says it has none", () => {
    const labeled = row({ categoryId: car, categoryType: "labeled", label: "Wakacje" });
    expect(rowSuggestion(labeled, context())).toMatchObject({
      suggestion: { history: 0n, amount: 0n, hasHistory: false },
    });
  });

  it("tells why an item gets no suggestion", () => {
    expect(rowSuggestion(row({ section: "toFix" }), context())).toEqual({ skip: "toFix" });
    expect(rowSuggestion(row({ categoryId: null, categoryType: undefined }), context())).toEqual({
      skip: "noCategory",
    });
    // A category the editor does not offer.
    expect(rowSuggestion(row({ categoryType: undefined }), context())).toEqual({
      skip: "noCategory",
    });
    expect(
      rowSuggestion(row({ categoryId: car, categoryType: "labeled", label: "  " }), context()),
    ).toEqual({ skip: "noLabel" });
  });
});

describe("applyAllOutcome", () => {
  it("writes the suggestion with its method and months into an item with history", () => {
    const item = row({ amount: "1,00" });
    const outcome = applyAllOutcome([item], context());
    expect(outcome.changes).toEqual(
      new Map([
        [
          item.key,
          { amount: "600,00", planningMethod: "historical_average", lookbackMonths: 3 },
        ],
      ]),
    );
    expect(outcome.counts).toEqual({
      changed: 1,
      unchanged: 0,
      skipped: { noHistory: 0, noLabel: 0, noCategory: 0, toFix: 0 },
    });
    expect(outcome.empty).toBe(false);
  });

  it("applies the suggestion to labeled items too", () => {
    const labeled = row({ categoryId: car, categoryType: "labeled", label: "paliwo" });
    const outcome = applyAllOutcome([labeled], context({ choice: { method: "median", months: 12 } }));
    expect(outcome.changes.get(labeled.key)).toEqual({
      amount: "0,00",
      planningMethod: "historical_median",
      lookbackMonths: 12,
    });
    expect(outcome.counts.changed).toBe(1);
  });

  it("keeps an item that already holds the suggestion with the chosen method", () => {
    const item = row({
      amount: "600,0",
      planningMethod: "historical_average",
      lookbackMonths: 3,
    });
    const outcome = applyAllOutcome([item], context());
    expect(outcome.changes.size).toBe(0);
    expect(outcome.counts.changed).toBe(0);
    expect(outcome.counts.unchanged).toBe(1);
  });

  it("changes an item with the suggested amount but another method or period", () => {
    const manual = row({ amount: "600,00" });
    const otherPeriod = row({
      amount: "600,00",
      planningMethod: "historical_average",
      lookbackMonths: 6,
    });
    const outcome = applyAllOutcome([manual, otherPeriod], context());
    expect([...outcome.changes.keys()]).toEqual([manual.key, otherPeriod.key]);
    expect(outcome.counts.changed).toBe(2);
    expect(outcome.counts.unchanged).toBe(0);
  });

  it("changes an item whose amount cannot be read", () => {
    const item = row({ amount: "6,0,0", planningMethod: "historical_average", lookbackMonths: 3 });
    const outcome = applyAllOutcome([item], context());
    expect(outcome.changes.get(item.key)?.amount).toBe("600,00");
    expect(outcome.counts.changed).toBe(1);
  });

  it("skips an item without history in the period and keeps its amount", () => {
    // History only before the last 3 months.
    const history = {
      months: context().history.months,
      byLine: new Map([
        [suggestionLineKey(food, null), [70000n, ...Array.from({ length: 11 }, () => 0n)]],
      ]),
    };
    const item = row({ amount: "2000,00" });
    const short = applyAllOutcome([item], context({ history }));
    expect(short.changes.size).toBe(0);
    expect(short.counts.skipped.noHistory).toBe(1);

    const long = applyAllOutcome(
      [item],
      context({ history, choice: { method: "average", months: 12 } }),
    );
    expect(long.counts.changed).toBe(1);
  });

  it("applies a suggestion of 0 when the fixed items cover the history", () => {
    const fixed = new Map([[suggestionLineKey(food, null), 90000n]]);
    const item = row({ amount: "50,00" });
    const outcome = applyAllOutcome([item], context({ fixed }));
    expect(outcome.changes.get(item.key)?.amount).toBe("0,00");
    expect(outcome.counts.changed).toBe(1);
    expect(outcome.counts.skipped.noHistory).toBe(0);
  });

  it("counts every row once, each skip by its reason", () => {
    const rows = [
      row({}),
      row({ amount: "600,00", planningMethod: "historical_average", lookbackMonths: 3 }),
      row({ categoryId: car, categoryType: "labeled", label: "Paliwo" }),
      row({ categoryId: car, categoryType: "labeled", label: "Wakacje" }),
      row({ categoryId: car, categoryType: "labeled", label: "Serwis" }),
      row({ categoryId: car, categoryType: "labeled", label: "" }),
      row({ categoryId: null, categoryType: undefined }),
      row({ section: "toFix" }),
      row({ section: "toFix", categoryId: car, categoryType: "labeled", label: "" }),
      row({ section: "income", categoryId: salary, amount: "8000,00" }),
    ];
    const { counts, changes } = applyAllOutcome(rows, context());
    // The first food item, "Paliwo" and the salary (typed by hand at the
    // suggested amount) change; the second food item already holds it;
    // "Wakacje" and "Serwis" (spent only before the last 3 months) have no
    // history.
    expect(counts).toEqual({
      changed: 3,
      unchanged: 1,
      skipped: { noHistory: 2, noLabel: 1, noCategory: 1, toFix: 2 },
    });
    expect(Object.keys(counts.skipped)).toEqual(["noHistory", "noLabel", "noCategory", "toFix"]);
    expect([...changes.keys()]).toEqual([rows[0].key, rows[2].key, rows[9].key]);
  });

  it("says a draft without items is empty", () => {
    expect(applyAllOutcome([], context())).toEqual({
      changes: new Map(),
      counts: {
        changed: 0,
        unchanged: 0,
        skipped: { noHistory: 0, noLabel: 0, noCategory: 0, toFix: 0 },
      },
      empty: true,
    });
  });
});
