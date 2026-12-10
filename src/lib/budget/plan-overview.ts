// The plan of a month on the month overview: the plan and the execution of
// income and expense, the progress of each root category, the three largest
// overruns, and the fixed items that need attention.
//
// The budget is one for the personal and the business part, so the plan is
// always the whole plan of the month (`readMonthBudget`: items entered by hand
// plus the occurrences of fixed items, without the items to fix, as the
// sections of the budget page count it), while the execution is counted in
// the view the user chose (`categoryMonthTotals` with `view`); a view other
// than `all` gets the note that the plan is shared.
//
// A row of the progress is one side (income or expense, the kind of the
// category of a line, as the budget page and `categoryMonthTotals` give it)
// of one root category: the lines of its subcategories and labels add up to
// it, each side apart, so a root with subcategories of both kinds has two
// rows. Its band: below 85% of the plan `within`, from 85% to 100% `near`,
// beyond 100% `over`; a row without a plan that has execution is `unplanned`
// (outside the plan, never an overrun). A row with neither a plan nor
// execution above zero is left out.
//
// The overruns are the expense rows with a plan executed beyond it, by the
// amount beyond the plan, then the higher share of the plan, then the name in
// Polish order; at most three.
//
// The fixed items: every occurrence of the currency overdue on `today`, from
// any month (`listOverdueOccurrences`), and the occurrences of the month still
// expected on `today` (not matched, not skipped, their window still open).
//
// Reads only. Takes the database handle as a parameter and is loaded by the
// database tests, so it imports only packages and relative `.ts` paths.

import { asc, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { categories } from "../db/schema.ts";
import { listOverdueOccurrences } from "../fixed-plan/queries.ts";
import type { CategoryId } from "../ids.ts";
import { categoryMonthTotals } from "../reporting/category-totals.ts";
import type { Month } from "../reporting/month.ts";
import type { ReportingView } from "../reporting/month-totals.ts";
import type { BudgetSide } from "./budget-groups.ts";
import { readMonthBudget } from "./month-budget.ts";

/** From this share of the plan (in basis points) a row is near its plan. */
export const NEAR_PLAN_BPS = 8500;

/** How many overruns the overview names. */
export const TOP_OVERRUNS = 3;

/** Where a row stands against its plan. */
export type PlanBand = "within" | "near" | "over" | "unplanned";

/** One side of one root category. */
export type PlanOverviewRoot = {
  rootCategoryId: CategoryId;
  /** The name of the root category. */
  name: string;
  kind: BudgetSide;
  /** In minor units, without a sign. */
  planned: bigint;
  /** Income: the sum of the approved parts; expense: minus that sum, as `monthTotals` counts. */
  executed: bigint;
  /** The execution as a share of the plan in basis points, rounded down; null without a plan. */
  ratioBps: number | null;
  band: PlanBand;
};

/** An expense root category executed beyond its plan. */
export type PlanOverrun = {
  rootCategoryId: CategoryId;
  name: string;
  planned: bigint;
  executed: bigint;
  /** `executed − planned`, above zero. */
  overBy: bigint;
  ratioBps: number;
};

export type MonthPlanOverview = {
  /** Whether the month has an item planned by hand or an occurrence of a fixed item. */
  hasPlan: boolean;
  plannedIncome: bigint;
  plannedExpense: bigint;
  /** In the chosen view. */
  executedIncome: bigint;
  executedExpense: bigint;
  /** Income first, then expense; each side in the order of the category tree. */
  roots: PlanOverviewRoot[];
  /** At most `TOP_OVERRUNS`, the largest first. */
  topOverruns: PlanOverrun[];
  /** Every occurrence of the currency overdue on `today`, from any month. */
  overdueFixed: number;
  /** The occurrences of the month still expected on `today`. */
  expectedFixed: number;
  /** The view is not `all`: the plan is that of the whole household. */
  sharedPlanNote: boolean;
};

/** The band of an amount executed against a plan, compared exactly. */
export function planBand(planned: bigint, executed: bigint): PlanBand {
  if (planned <= 0n) {
    return "unplanned";
  }
  if (executed > planned) {
    return "over";
  }
  return executed * 10_000n >= planned * BigInt(NEAR_PLAN_BPS) ? "near" : "within";
}

/** The execution as a share of the plan in basis points, rounded down; null without a plan. */
export function planRatioBps(planned: bigint, executed: bigint): number | null {
  if (planned <= 0n) {
    return null;
  }
  const scaled = executed * 10_000n;
  // BigInt division rounds towards zero; below zero, down is one further.
  const quotient = scaled / planned;
  return Number(scaled < 0n && scaled % planned !== 0n ? quotient - 1n : quotient);
}

const polishOrder = new Intl.Collator("pl");

/** The larger overrun first, then the higher share of its plan, then the name in Polish order. */
function compareOverruns(a: PlanOverrun, b: PlanOverrun): number {
  if (a.overBy !== b.overBy) {
    return a.overBy > b.overBy ? -1 : 1;
  }
  // a.executed / a.planned against b.executed / b.planned, without rounding.
  const shareA = a.executed * b.planned;
  const shareB = b.executed * a.planned;
  if (shareA !== shareB) {
    return shareA > shareB ? -1 : 1;
  }
  return polishOrder.compare(a.name, b.name) || a.rootCategoryId.localeCompare(b.rootCategoryId);
}

/**
 * The plan of `month` in `currency` next to its execution in `view`, with the
 * states of the fixed items on the day `today` (in Poland).
 */
export async function monthPlanOverview(
  db: NodePgDatabase,
  {
    month,
    currency,
    view,
    today,
  }: { month: Month; currency: string; view: ReportingView; today: string },
): Promise<MonthPlanOverview> {
  const [budget, executed, overdue, roots] = await Promise.all([
    readMonthBudget(db, { month, currency, today }),
    categoryMonthTotals(db, { fromMonth: month, toMonth: month, currency, view }),
    listOverdueOccurrences(db, { currency, today }),
    db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(isNull(categories.parentId))
      .orderBy(asc(categories.position), asc(categories.id)),
  ]);

  type Sums = { rootCategoryId: CategoryId; kind: BudgetSide; planned: bigint; executed: bigint };
  const sums = new Map<string, Sums>();
  const sumsOf = (kind: BudgetSide, rootCategoryId: CategoryId): Sums => {
    const key = `${kind}\u0000${rootCategoryId}`;
    let found = sums.get(key);
    if (found === undefined) {
      found = { rootCategoryId, kind, planned: 0n, executed: 0n };
      sums.set(key, found);
    }
    return found;
  };

  let plannedIncome = 0n;
  let plannedExpense = 0n;
  let expectedFixed = 0;
  for (const line of budget.lines) {
    expectedFixed += line.fixedOccurrences.filter(
      (occurrence) => occurrence.status === "expected",
    ).length;
    // The items to fix count in no side until they are fixed, as on the budget page.
    if (line.itemProblem !== null || line.categoryKind === "transfer") {
      continue;
    }
    const planned = line.plannedManual + line.plannedFixed;
    if (planned === 0n) {
      continue;
    }
    sumsOf(line.categoryKind, line.rootCategoryId).planned += planned;
    if (line.categoryKind === "income") {
      plannedIncome += planned;
    } else {
      plannedExpense += planned;
    }
  }

  let executedIncome = 0n;
  let executedExpense = 0n;
  for (const row of executed) {
    sumsOf(row.side, row.rootId).executed += row.amountMinor;
    if (row.side === "income") {
      executedIncome += row.amountMinor;
    } else {
      executedExpense += row.amountMinor;
    }
  }

  const rootPlace = new Map(roots.map((root, index) => [root.id, { index, name: root.name }]));
  const rows: PlanOverviewRoot[] = [...sums.values()]
    .filter((row) => row.planned > 0n || row.executed > 0n)
    .map((row) => ({
      ...row,
      name: rootPlace.get(row.rootCategoryId)?.name ?? "",
      ratioBps: planRatioBps(row.planned, row.executed),
      band: planBand(row.planned, row.executed),
    }))
    .sort(
      (a, b) =>
        (a.kind === b.kind ? 0 : a.kind === "income" ? -1 : 1) ||
        (rootPlace.get(a.rootCategoryId)?.index ?? roots.length) -
          (rootPlace.get(b.rootCategoryId)?.index ?? roots.length) ||
        a.rootCategoryId.localeCompare(b.rootCategoryId),
    );

  const topOverruns = rows
    .flatMap((row): PlanOverrun[] =>
      row.kind === "expense" && row.planned > 0n && row.executed > row.planned
        ? [
            {
              rootCategoryId: row.rootCategoryId,
              name: row.name,
              planned: row.planned,
              executed: row.executed,
              overBy: row.executed - row.planned,
              ratioBps: row.ratioBps ?? 0,
            },
          ]
        : [],
    )
    .sort(compareOverruns)
    .slice(0, TOP_OVERRUNS);

  return {
    hasPlan: budget.lines.some((line) => line.item !== null || line.fixedOccurrences.length > 0),
    plannedIncome,
    plannedExpense,
    executedIncome,
    executedExpense,
    roots: rows,
    topOverruns,
    overdueFixed: overdue.length,
    expectedFixed,
    sharedPlanNote: view !== "all",
  };
}
