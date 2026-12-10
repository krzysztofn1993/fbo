import { describe, expect, it } from "vitest";

import {
  type PlanCategory,
  type PlanItemInput,
  planCategoriesOf,
  plannableCategoryOptions,
  validatePlanDraft,
} from "@/lib/budget/plan-rules";
import type { CategoryTreeRoot } from "@/lib/catalog/queries";
import { type CategoryId, CategoryIdSchema } from "@/lib/ids";

// The rules of a draft of the plan of a month, on a made-up tree: an income
// root with a subcategory, a labeled expense root, an expense root without
// subcategories, a transfer.

const id = (n: number): CategoryId =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`);

const INCOME_ROOT = id(1);
const INCOME_SUB = id(2);
const LABELED = id(3);
const EXPENSE = id(4);
const TRANSFER = id(5);
const GONE = id(9);

const tree: CategoryTreeRoot[] = [
  {
    id: INCOME_ROOT,
    name: "Kategoria 1",
    kind: "income",
    type: "standard",
    builtinRole: null,
    children: [{ id: INCOME_SUB, name: "Podkategoria 1", kind: "income", type: "standard" }],
  },
  {
    id: LABELED,
    name: "Kategoria 2",
    kind: "expense",
    type: "labeled",
    builtinRole: null,
    children: [],
  },
  {
    id: EXPENSE,
    name: "Kategoria 3",
    kind: "expense",
    type: "standard",
    builtinRole: null,
    children: [],
  },
  {
    id: TRANSFER,
    name: "Kategoria 4",
    kind: "transfer",
    type: "standard",
    builtinRole: null,
    children: [],
  },
];

const categories: Map<CategoryId, PlanCategory> = planCategoriesOf(tree);

function item(values: Partial<PlanItemInput>): PlanItemInput {
  return {
    categoryId: EXPENSE,
    label: null,
    amountMinor: 10_000n,
    reportingClass: "standard",
    planningMethod: "manual",
    lookbackMonths: null,
    note: null,
    ...values,
  };
}

describe("validatePlanDraft", () => {
  it("gives the items as they are written: labels capitalised, keys, notes trimmed", () => {
    expect(
      validatePlanDraft(
        [
          item({ categoryId: INCOME_SUB, amountMinor: 0n, note: "  " }),
          item({ categoryId: LABELED, label: " subskrypcja ", note: " Notatka 1 " }),
          // A label in a standard category is dropped.
          item({ label: "Etykieta", planningMethod: "historical_median", lookbackMonths: 12 }),
        ],
        categories,
      ),
    ).toEqual({
      ok: true,
      items: [
        expect.objectContaining({ categoryId: INCOME_SUB, label: null, labelKey: null, note: null }),
        expect.objectContaining({
          categoryId: LABELED,
          label: "Subskrypcja",
          labelKey: "subskrypcja",
          note: "Notatka 1",
        }),
        expect.objectContaining({
          categoryId: EXPENSE,
          label: null,
          planningMethod: "historical_median",
          lookbackMonths: 12,
        }),
      ],
    });
  });

  it("accepts an empty draft", () => {
    expect(validatePlanDraft([], categories)).toEqual({ ok: true, items: [] });
  });

  it("refuses a transfer, a root with subcategories, no category and one gone since", () => {
    const result = validatePlanDraft(
      [
        item({ categoryId: TRANSFER }),
        item({ categoryId: INCOME_ROOT }),
        item({ categoryId: null }),
        item({ categoryId: GONE }),
      ],
      categories,
    );
    expect(result).toEqual({
      ok: false,
      problems: [0, 1, 2, 3].map((index) => ({
        index,
        field: "categoryId",
        reason: "category-not-plannable",
      })),
    });
  });

  it("refuses a labeled category without a label and a label too long", () => {
    expect(
      validatePlanDraft(
        [item({ categoryId: LABELED, label: " " }), item({ categoryId: LABELED, label: "a".repeat(201) })],
        categories,
      ),
    ).toEqual({
      ok: false,
      problems: [
        { index: 0, field: "label", reason: "label-required" },
        { index: 1, field: "label", reason: "label-too-long" },
      ],
    });
  });

  it("refuses a second item of the same category and label key", () => {
    expect(
      validatePlanDraft(
        [
          item({ categoryId: LABELED, label: "Subskrypcja" }),
          item({ categoryId: LABELED, label: " SUBSKRYPCJA" }),
          item({}),
          item({ amountMinor: 5n }),
          item({ categoryId: LABELED, label: "Basen" }),
        ],
        categories,
      ),
    ).toEqual({
      ok: false,
      problems: [
        { index: 1, field: "label", reason: "duplicate-item" },
        { index: 3, field: "categoryId", reason: "duplicate-item" },
      ],
    });
  });

  it("refuses a negative or too large amount, months that do not fit the method and a long note", () => {
    expect(
      validatePlanDraft(
        [
          item({ amountMinor: -1n }),
          item({ categoryId: INCOME_SUB, amountMinor: 10n ** 15n }),
          item({ categoryId: LABELED, label: "A", planningMethod: "manual", lookbackMonths: 3 }),
          item({ categoryId: LABELED, label: "B", planningMethod: "historical_average", lookbackMonths: null }),
          item({ categoryId: LABELED, label: "C", planningMethod: "historical_median", lookbackMonths: 25 }),
          item({ categoryId: LABELED, label: "D", note: "ą".repeat(1001) }),
          item({ categoryId: LABELED, label: "E", note: "ą".repeat(1000) }),
        ],
        categories,
      ),
    ).toEqual({
      ok: false,
      problems: [
        { index: 0, field: "amount", reason: "amount-invalid" },
        { index: 1, field: "amount", reason: "amount-invalid" },
        { index: 2, field: "lookbackMonths", reason: "lookback-invalid" },
        { index: 3, field: "lookbackMonths", reason: "lookback-invalid" },
        { index: 4, field: "lookbackMonths", reason: "lookback-invalid" },
        { index: 5, field: "note", reason: "note-too-long" },
      ],
    });
  });
});

describe("plannableCategoryOptions", () => {
  it("offers the categories a part could take, income and expense only, with their labels", () => {
    const labels = new Map([[LABELED, ["Basen", "Subskrypcja"]]]);
    expect(plannableCategoryOptions(tree, labels)).toEqual([
      { id: INCOME_SUB, label: "Kategoria 1 / Podkategoria 1", type: "standard", kind: "income" },
      { id: LABELED, label: "Kategoria 2", type: "labeled", kind: "expense", labels: ["Basen", "Subskrypcja"] },
      { id: EXPENSE, label: "Kategoria 3", type: "standard", kind: "expense" },
    ]);
  });
});
