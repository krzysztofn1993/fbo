// Made-up plans of a month for the section "Plan miesiąca" of the month
// overview in the kitchen sink, in agreement with the made-up month totals of
// the page (income 4 800,00 zł, expense 5 123,45 zł): every band of a root
// category (below 85%, from 85% to 100%, beyond 100%, outside the plan, also
// on the income side), a long name that has to wrap, two overruns, overdue
// fixed items and one still expected. Then the same plan in a view other
// than "Łącznie", with the note that the plan is shared; a month without a
// plan; and a month with a plan and nothing that needs attention.

import type { MonthPlanOverview, PlanOverviewRoot } from "@/lib/budget/plan-overview";
import { type CategoryId, CategoryIdSchema } from "@/lib/ids";

const rootId = (n: number): CategoryId =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000009${String(n).padStart(2, "0")}`);

function root(
  n: number,
  name: string,
  kind: PlanOverviewRoot["kind"],
  planned: bigint,
  executed: bigint,
  ratioBps: number | null,
  band: PlanOverviewRoot["band"],
): PlanOverviewRoot {
  return { rootCategoryId: rootId(n), name, kind, planned, executed, ratioBps, band };
}

const LONG_NAME = "Kategoria D z długą nazwą, która musi się zawinąć na telefonie";

export const sampleMonthPlan: MonthPlanOverview = {
  hasPlan: true,
  plannedIncome: 450000n,
  plannedExpense: 540000n,
  executedIncome: 480000n,
  executedExpense: 512345n,
  roots: [
    root(5, "Kategoria C", "income", 450000n, 465000n, 10333, "over"),
    root(7, "Zwroty", "income", 0n, 15000n, null, "unplanned"),
    root(1, "Kategoria A", "expense", 200000n, 138000n, 6900, "within"),
    root(4, "Kategoria B", "expense", 250000n, 238000n, 9520, "near"),
    root(8, LONG_NAME, "expense", 80000n, 104345n, 13043, "over"),
    root(9, "Kategoria E", "expense", 0n, 20000n, null, "unplanned"),
    root(10, "Kategoria F", "expense", 10000n, 12000n, 12000, "over"),
  ],
  topOverruns: [
    {
      rootCategoryId: rootId(8),
      name: LONG_NAME,
      planned: 80000n,
      executed: 104345n,
      overBy: 24345n,
      ratioBps: 13043,
    },
    {
      rootCategoryId: rootId(10),
      name: "Kategoria F",
      planned: 10000n,
      executed: 12000n,
      overBy: 2000n,
      ratioBps: 12000,
    },
  ],
  overdueFixed: 2,
  expectedFixed: 1,
  sharedPlanNote: false,
};

/** The same plan in the personal view: the plan is the whole household's. */
export const sampleSharedMonthPlan: MonthPlanOverview = {
  ...sampleMonthPlan,
  sharedPlanNote: true,
};

/** A month without a plan and without execution, in a view other than "Łącznie". */
export const sampleNoMonthPlan: MonthPlanOverview = {
  hasPlan: false,
  plannedIncome: 0n,
  plannedExpense: 0n,
  executedIncome: 0n,
  executedExpense: 0n,
  roots: [],
  topOverruns: [],
  overdueFixed: 0,
  expectedFixed: 0,
  sharedPlanNote: true,
};

/** A month with a plan and nothing about it that needs attention. */
export const sampleQuietMonthPlan: MonthPlanOverview = {
  ...sampleNoMonthPlan,
  hasPlan: true,
  plannedExpense: 100000n,
  roots: [root(1, "Kategoria A", "expense", 100000n, 0n, 0, "within")],
  sharedPlanNote: false,
};
