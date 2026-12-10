import { describe, expect, it } from "vitest";

import {
  LegacyBudgetAllocationIdSchema,
  LegacyBudgetIdSchema,
  LegacyCategoryIdSchema,
  LegacySourceFileIdSchema,
} from "@/lib/ids";
import type {
  LegacyCategoryRow,
  MigrationPlan,
  NewCategory,
  PlannedBuiltin,
} from "@/lib/legacy/accounts-categories";
import {
  type BudgetTranslationInput,
  type LegacyBudgetAllocationRow,
  type LegacyBudgetRow,
  translateBudgets,
} from "@/lib/legacy/budgets";

function day(n: number): Date {
  return new Date(Date.UTC(2024, 0, n, 12));
}

const LABELED = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000001");
const EXPENSE = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000002");
const INCOME = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000003");
const TRANSFER = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000004");
/** An expense root without subcategories. */
const LEAF_ROOT = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000005");
const SUB = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000011");
/** Merged into SUB: an old name that differed only in case. */
const SUB_MERGED = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000012");
/** The subcategory of expense whose negative items are planned refunds. */
const SUBSCRIPTION = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000013");
const SALARY = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000031");
/** Gathered into the refunds as "Podatek". */
const TAX_REFUND = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000032");
const MOVING = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000041");
const NOT_MIGRATED = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000099");

const SOURCE_FILE = LegacySourceFileIdSchema.parse("f1000000-0000-4000-8000-000000000001");

function category(
  key: typeof EXPENSE,
  legacyIds: (typeof EXPENSE)[],
  kind: NewCategory["kind"],
  type: NewCategory["type"],
  position: number,
): NewCategory {
  return {
    key,
    legacyIds,
    name: `Kategoria ${position}`,
    kind,
    type,
    position,
    createdAt: day(1),
    updatedAt: day(1),
  };
}

const BUILTIN: PlannedBuiltin = {
  role: "refunds",
  position: 5,
  name: null,
  gathered: [{ legacyIds: [TAX_REFUND], name: "zwrot podatku", kind: "income", label: "Podatek" }],
};

const PLAN: Pick<MigrationPlan, "rootCategories" | "subcategories" | "builtin"> = {
  rootCategories: [
    category(LABELED, [LABELED], "expense", "labeled", 0),
    category(EXPENSE, [EXPENSE], "expense", "standard", 1),
    category(INCOME, [INCOME], "income", "standard", 2),
    category(TRANSFER, [TRANSFER], "transfer", "standard", 3),
    category(LEAF_ROOT, [LEAF_ROOT], "expense", "standard", 4),
  ],
  subcategories: [
    { ...category(SUB, [SUB, SUB_MERGED], "expense", "standard", 0), parentKey: EXPENSE },
    { ...category(SUBSCRIPTION, [SUBSCRIPTION], "expense", "standard", 1), parentKey: EXPENSE },
    { ...category(SALARY, [SALARY], "income", "standard", 0), parentKey: INCOME },
    { ...category(MOVING, [MOVING], "transfer", "standard", 0), parentKey: TRANSFER },
  ],
  builtin: BUILTIN,
};

function oldCategory(id: typeof EXPENSE, parentId: typeof EXPENSE | null, name: string): LegacyCategoryRow {
  return { id, parentId, name, kind: "expense", isActive: true, createdAt: day(1), updatedAt: day(1) };
}

/** The old names the layout file matches planned refunds with. */
const OLD_CATEGORIES: LegacyCategoryRow[] = [
  oldCategory(EXPENSE, null, "Kategoria 1"),
  oldCategory(INCOME, null, "Kategoria 2"),
  oldCategory(SUB, EXPENSE, "Podkategoria 1"),
  oldCategory(SUBSCRIPTION, EXPENSE, "Subskrypcje"),
  oldCategory(TAX_REFUND, INCOME, "zwrot podatku"),
];

const PLANNED_REFUNDS = {
  budget: {
    plannedRefunds: [{ legacyRoot: "kategoria 1", legacyName: "SUBSKRYPCJE", label: "Subskrypcja 1" }],
  },
};

const budgetId = (n: number) =>
  LegacyBudgetIdSchema.parse(`9a000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
const itemId = (n: number) =>
  LegacyBudgetAllocationIdSchema.parse(`9b000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

const MARCH = budgetId(1);
const APRIL = budgetId(2);

function budget(id: typeof MARCH, month: string, values: Partial<LegacyBudgetRow> = {}): LegacyBudgetRow {
  return { id, month, currency: "PLN", createdAt: day(2), updatedAt: day(3), ...values };
}

function item(
  n: number,
  budgetIdValue: typeof MARCH,
  categoryId: typeof EXPENSE,
  plannedAmountMinor: bigint,
  values: Partial<LegacyBudgetAllocationRow> = {},
): LegacyBudgetAllocationRow {
  return {
    id: itemId(n),
    budgetId: budgetIdValue,
    categoryId,
    label: null,
    plannedAmountMinor,
    reportingClass: "standard",
    planningMethod: "manual",
    lookbackMonths: null,
    note: null,
    sourceFileId: SOURCE_FILE,
    sourceFileName: "plik 1.xlsx",
    sourceSheet: "Budżet",
    sourceCell: `C${n}`,
    createdAt: day(n),
    updatedAt: day(n),
    ...values,
  };
}

function translate(
  budgets: LegacyBudgetRow[],
  items: LegacyBudgetAllocationRow[],
  overrides: Partial<Pick<BudgetTranslationInput, "plan" | "layout">> = {},
) {
  return translateBudgets({
    snapshot: { budgets, budgetAllocations: items, categories: OLD_CATEGORIES },
    plan: PLAN,
    layout: PLANNED_REFUNDS,
    ...overrides,
  });
}

function problemsOf(result: ReturnType<typeof translateBudgets>): string[] {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.problems;
}

describe("translateBudgets", () => {
  it("moves each budget with its items and their trace, the oldest item first", () => {
    const result = translate(
      [budget(APRIL, "2024-04-01"), budget(MARCH, "2024-03-01")],
      [
        item(3, MARCH, SUB_MERGED, 2_000n, {
          planningMethod: "historical_median",
          lookbackMonths: 12,
          reportingClass: "business_expense",
          // Trimmed, as a save of the plan writes a note.
          note: " notatka 1 ",
        }),
        item(2, MARCH, LEAF_ROOT, 1_000n, { note: "   ", sourceFileId: null, sourceFileName: null }),
        item(4, APRIL, SALARY, 0n),
      ],
    );

    expect(result).toEqual({
      ok: true,
      budgets: [
        {
          legacyId: MARCH,
          month: "2024-03-01",
          currency: "PLN",
          createdAt: day(2),
          updatedAt: day(3),
          items: [
            {
              categoryKey: LEAF_ROOT,
              label: null,
              plannedAmountMinor: 1_000n,
              reportingClass: "standard",
              planningMethod: "manual",
              lookbackMonths: null,
              note: null,
              createdAt: day(2),
              updatedAt: day(2),
              source: {
                legacyId: itemId(2),
                legacySourceFileId: null,
                sourceFileName: null,
                sourceSheet: "Budżet",
                sourceCell: "C2",
                plannedRefund: false,
              },
            },
            {
              // The merged old category lands on the one it was merged into.
              categoryKey: SUB,
              label: null,
              plannedAmountMinor: 2_000n,
              reportingClass: "business_expense",
              planningMethod: "historical_median",
              lookbackMonths: 12,
              note: "notatka 1",
              createdAt: day(3),
              updatedAt: day(3),
              source: {
                legacyId: itemId(3),
                legacySourceFileId: SOURCE_FILE,
                sourceFileName: "plik 1.xlsx",
                sourceSheet: "Budżet",
                sourceCell: "C3",
                plannedRefund: false,
              },
            },
          ],
        },
        {
          legacyId: APRIL,
          month: "2024-04-01",
          currency: "PLN",
          createdAt: day(2),
          updatedAt: day(3),
          items: [expect.objectContaining({ categoryKey: SALARY, plannedAmountMinor: 0n })],
        },
      ],
      report: {
        budgets: 2,
        items: 3,
        gatheredLabels: 0,
        labelsDropped: 0,
        plannedRefunds: 0,
        plannedRefundBudgets: 0,
      },
    });
  });

  it("moves a budget without items", () => {
    const result = translate([budget(MARCH, "2024-03-01", { currency: "EUR" })], []);
    expect(result).toMatchObject({
      ok: true,
      budgets: [{ legacyId: MARCH, currency: "EUR", items: [] }],
      report: { budgets: 1, items: 0 },
    });
  });

  it("keeps a label in a labeled category, trimmed with a capital first letter, and drops it elsewhere", () => {
    const result = translate(
      [budget(MARCH, "2024-03-01")],
      [
        item(1, MARCH, LABELED, 1_000n, { label: "  paliwo " }),
        item(2, MARCH, LABELED, 1_000n, { label: "Basen" }),
        item(3, MARCH, SUB, 1_000n, { label: "etykieta 1" }),
      ],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.budgets[0].items.map((entry) => [entry.categoryKey, entry.label])).toEqual([
      [LABELED, "Paliwo"],
      [LABELED, "Basen"],
      [SUB, null],
    ]);
    expect(result.report.labelsDropped).toBe(1);
  });

  it("gives an item of a gathered subcategory the refunds and the label of the layout file", () => {
    const result = translate(
      [budget(MARCH, "2024-03-01")],
      [item(1, MARCH, TAX_REFUND, 4_000n, { label: "etykieta 1" })],
    );
    expect(result).toMatchObject({
      ok: true,
      budgets: [{ items: [{ categoryKey: "refunds", label: "Podatek", plannedAmountMinor: 4_000n }] }],
      report: { gatheredLabels: 1, labelsDropped: 0 },
    });
  });

  it("moves a negative expense item of a planned-refund subcategory as planned income in the refunds", () => {
    const result = translate(
      [budget(MARCH, "2024-03-01"), budget(APRIL, "2024-04-01")],
      [
        item(1, MARCH, SUBSCRIPTION, -1_500n, {
          note: "notatka 1",
          reportingClass: "business_expense",
          planningMethod: "historical_average",
          lookbackMonths: 3,
        }),
        // Not negative: an expense item of its own category.
        item(2, MARCH, SUBSCRIPTION, 500n),
        item(3, APRIL, SUBSCRIPTION, -900n),
      ],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.budgets[0].items).toEqual([
      {
        categoryKey: "refunds",
        label: "Subskrypcja 1",
        plannedAmountMinor: 1_500n,
        reportingClass: "business_expense",
        planningMethod: "historical_average",
        lookbackMonths: 3,
        note: "notatka 1",
        createdAt: day(1),
        updatedAt: day(1),
        source: {
          legacyId: itemId(1),
          legacySourceFileId: SOURCE_FILE,
          sourceFileName: "plik 1.xlsx",
          sourceSheet: "Budżet",
          sourceCell: "C1",
          plannedRefund: true,
        },
      },
      expect.objectContaining({ categoryKey: SUBSCRIPTION, label: null, plannedAmountMinor: 500n }),
    ]);
    expect(result.report).toMatchObject({ plannedRefunds: 2, plannedRefundBudgets: 2 });
  });

  it("refuses a negative expense item without a rule of the layout file", () => {
    const problems = problemsOf(
      translate([budget(MARCH, "2024-03-01")], [item(1, MARCH, SUB, -1_500n)], { layout: {} }),
    );
    expect(problems).toEqual([
      `Budget item (old ID ${itemId(1)}), field "planned_amount_minor": it is negative; ` +
        "negative expense items need budget.plannedRefunds in the layout file.",
    ]);
  });

  it("refuses a planned refund when the layout file has no builtin entry", () => {
    const problems = problemsOf(
      translate([budget(MARCH, "2024-03-01")], [item(1, MARCH, SUBSCRIPTION, -1_500n)], {
        plan: { ...PLAN, builtin: null },
      }),
    );
    expect(problems).toEqual([
      `Budget item (old ID ${itemId(1)}), field "planned_amount_minor": it is a planned refund, ` +
        'but the layout file has no "builtin" entry for the refunds to take it.',
    ]);
  });

  it("refuses a planned refund on a label the refunds already plan in the same budget", () => {
    const problems = problemsOf(
      translate(
        [budget(MARCH, "2024-03-01"), budget(APRIL, "2024-04-01")],
        [
          item(1, MARCH, TAX_REFUND, 4_000n),
          item(2, MARCH, SUBSCRIPTION, -1_500n),
          item(3, MARCH, SUBSCRIPTION, -500n),
          // Another budget: no collision.
          item(4, APRIL, SUBSCRIPTION, -500n),
        ],
        {
          layout: {
            budget: {
              plannedRefunds: [{ legacyRoot: "Kategoria 1", legacyName: "Subskrypcje", label: "Podatek" }],
            },
          },
        },
      ),
    );
    expect(problems).toEqual([
      `Budget item (old ID ${itemId(2)}), field "category_id": as a planned refund it lands on ` +
        `the same label of the refunds as budget item (old ID ${itemId(1)}) of the same budget.`,
      `Budget item (old ID ${itemId(3)}), field "category_id": as a planned refund it lands on ` +
        `the same label of the refunds as budget item (old ID ${itemId(1)}) of the same budget.`,
    ]);
  });

  it("refuses an old subcategory of the layout file that the old database lacks", () => {
    const problems = problemsOf(
      translate([], [], {
        layout: {
          budget: {
            plannedRefunds: [{ legacyRoot: "Kategoria 2", legacyName: "Subskrypcje", label: "Subskrypcja 1" }],
          },
        },
      }),
    );
    expect(problems).toEqual([
      "budget.plannedRefunds[0] of the layout file names an old subcategory that the old database lacks.",
    ]);
  });

  it("refuses two items that land on the same category and label, never summing them", () => {
    const problems = problemsOf(
      translate(
        [budget(MARCH, "2024-03-01")],
        [
          item(1, MARCH, SUB, 1_000n),
          item(2, MARCH, SUB_MERGED, 2_000n),
          item(3, MARCH, LABELED, 1_000n, { label: "Basen" }),
          item(4, MARCH, LABELED, 1_000n, { label: " basen" }),
        ],
      ),
    );
    expect(problems).toEqual([
      `Budget item (old ID ${itemId(2)}), field "category_id": it lands on the same category ` +
        `and label as budget item (old ID ${itemId(1)}) of the same budget.`,
      `Budget item (old ID ${itemId(4)}), field "category_id": it lands on the same category ` +
        `and label as budget item (old ID ${itemId(3)}) of the same budget.`,
    ]);
  });

  it("refuses every broken rule of a budget and its items, by old ID and field, never an amount, label or note", () => {
    const problems = problemsOf(
      translate(
        [
          budget(MARCH, "2024-03-15", { currency: "zł" }),
          budget(APRIL, "2024-04-01"),
          budget(budgetId(3), "2024-04-01"),
        ],
        [
          item(1, MARCH, NOT_MIGRATED, 1_000n),
          item(2, APRIL, MOVING, 1_234n),
          item(3, APRIL, EXPENSE, 2_345n),
          item(4, APRIL, SALARY, -3_456n),
          item(5, APRIL, LABELED, 4_567n, { label: "  " }),
          item(6, APRIL, LABELED, 5_678n, { label: "x".repeat(201) }),
          item(7, APRIL, SUB, 6_789n, { reportingClass: "other", planningMethod: "guess" }),
          item(8, APRIL, SUB_MERGED, 7_890n, { lookbackMonths: 3, label: "etykieta 1" }),
          item(9, APRIL, LEAF_ROOT, 8_901n, { planningMethod: "historical_average", lookbackMonths: 25 }),
          item(10, APRIL, SALARY, 9_012n, { note: "n".repeat(1001) }),
          item(11, budgetId(9), SUB, 1n),
        ],
      ),
    );
    const item_ = (n: number) => `Budget item (old ID ${itemId(n)})`;
    expect(problems).toEqual([
      `${item_(11)}, field "budget_id": budget ${budgetId(9)} does not exist.`,
      `Budget (old ID ${MARCH}), field "month": 2024-03-15 is not the first day of a month.`,
      `Budget (old ID ${MARCH}), field "currency": "zł" is not three capitals.`,
      `${item_(1)}, field "category_id": category ${NOT_MIGRATED} is not migrated.`,
      `${item_(2)}, field "category_id": category ${MOVING} is a transfer, which a budget does not plan.`,
      `${item_(3)}, field "category_id": category ${EXPENSE} has subcategories, so nothing can be planned in it.`,
      `${item_(4)}, field "planned_amount_minor": it is negative in a category of income.`,
      `${item_(5)}, field "label": it is in a labeled category but has no label.`,
      `${item_(6)}, field "label": it is longer than a label can be.`,
      `${item_(7)}, field "reporting_class": unknown value "other".`,
      `${item_(7)}, field "planning_method": unknown value "guess".`,
      `${item_(8)}, field "lookback_months": it is set for the method "manual".`,
      `${item_(9)}, field "lookback_months": the method "historical_average" needs 1 to 24 months.`,
      `${item_(10)}, field "note": it is longer than 1000 characters, which an item cannot hold.`,
      `Budget (old ID ${budgetId(3)}), field "month": budget (old ID ${APRIL}) is for the same month and currency.`,
    ]);
    for (const value of ["1234", "2345", "3456", "4567", "etykieta", "nnnn"]) {
      expect(problems.join("\n")).not.toContain(value);
    }
  });
});
