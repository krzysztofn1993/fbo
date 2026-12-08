// Made-up budgets of a month for the kitchen sink, on the made-up category
// tree of the page (`sampleTree` in page.tsx, whose IDs `categoryId` repeats):
// a plan with execution on both sides, an overrun, an item planned from
// history with a class other than standard, execution outside the plan (also
// on a root next to its subcategories), and the items to fix: one in a
// transfer, one without the label its category needs. Then a month without a
// plan whose execution is all outside it, and the transactions of a month
// that are not approved.

import type { BudgetPending } from "@/components/budget/budget-view";
import type { BudgetLine, MonthBudget } from "@/lib/budget/month-budget";
import { BudgetIdSchema, BudgetItemIdSchema, type CategoryId, CategoryIdSchema } from "@/lib/ids";

/** The IDs of `sampleTree` in page.tsx. */
const categoryId = (n: number): CategoryId =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`);

const itemId = (n: number) =>
  BudgetItemIdSchema.parse(`01900000-0000-7000-8000-0000000007${String(n).padStart(2, "0")}`);

type SampleLine = {
  category: number;
  root: number;
  kind: BudgetLine["categoryKind"];
  label?: string;
  /** Null for execution outside the plan. */
  planned: bigint | null;
  executed: bigint;
  item?: Partial<NonNullable<BudgetLine["item"]>>;
  problem?: BudgetLine["itemProblem"];
};

let itemNumber = 0;

function line({
  category,
  root,
  kind,
  label,
  planned,
  executed,
  item,
  problem = null,
}: SampleLine): BudgetLine {
  itemNumber += 1;
  return {
    categoryId: categoryId(category),
    rootCategoryId: categoryId(root),
    categoryKind: kind,
    labelKey: label === undefined ? null : label.toLocaleLowerCase("pl"),
    label: label ?? null,
    item:
      planned === null
        ? null
        : {
            id: itemId(itemNumber),
            label: label ?? null,
            plannedAmountMinor: planned,
            reportingClass: "standard",
            planningMethod: "manual",
            lookbackMonths: null,
            note: null,
            ...item,
          },
    itemProblem: problem,
    plannedManual: planned ?? 0n,
    executed,
  };
}

export const sampleBudget: MonthBudget = {
  budget: {
    id: BudgetIdSchema.parse("01900000-0000-7000-8000-000000000801"),
    version: "1772300000000000",
  },
  lines: [
    // Income: planned below the execution, and a refund not received yet.
    line({ category: 6, root: 5, kind: "income", planned: 800000n, executed: 850000n }),
    line({
      category: 7,
      root: 7,
      kind: "income",
      label: "Subskrypcja 1",
      planned: 5000n,
      executed: 0n,
    }),
    // Expense: a subcategory planned from history, with a class; a part on its root.
    line({
      category: 2,
      root: 1,
      kind: "expense",
      planned: 120000n,
      executed: 98400n,
      item: {
        reportingClass: "business_expense",
        planningMethod: "historical_median",
        lookbackMonths: 12,
      },
    }),
    line({ category: 1, root: 1, kind: "expense", planned: null, executed: 2500n }),
    // The labeled root: an overrun, a label outside the plan, one not spent yet.
    line({
      category: 4,
      root: 4,
      kind: "expense",
      label: "Etykieta 1",
      planned: 100000n,
      executed: 123456n,
    }),
    line({
      category: 4,
      root: 4,
      kind: "expense",
      label: "Paliwo",
      planned: null,
      executed: 30000n,
    }),
    line({
      category: 4,
      root: 4,
      kind: "expense",
      label: "Etykieta 2",
      planned: 15000n,
      executed: 0n,
    }),
    // To fix: a transfer since a change of its kind, and a missing label.
    line({
      category: 3,
      root: 1,
      kind: "transfer",
      planned: 20000n,
      executed: 0n,
      problem: "category-not-plannable",
    }),
    line({
      category: 4,
      root: 4,
      kind: "expense",
      planned: 10000n,
      executed: 0n,
      problem: "label-required",
    }),
  ],
};

/** A month without a plan: its execution is all outside the plan. */
export const sampleBudgetWithoutPlan: MonthBudget = {
  budget: null,
  lines: [
    line({ category: 6, root: 5, kind: "income", planned: null, executed: 800000n }),
    line({ category: 2, root: 1, kind: "expense", planned: null, executed: 45000n }),
  ],
};

export const sampleBudgetEmpty: MonthBudget = { budget: null, lines: [] };

export const sampleBudgetPending: BudgetPending = {
  needsReviewCount: 1,
  unclassifiedCount: 2,
  pendingAmountMinor: 248800n,
};

export const sampleBudgetUnclassified: BudgetPending = {
  needsReviewCount: 0,
  unclassifiedCount: 1,
  pendingAmountMinor: -600n,
};

export const sampleBudgetNothingPending: BudgetPending = {
  needsReviewCount: 0,
  unclassifiedCount: 0,
  pendingAmountMinor: 0n,
};
