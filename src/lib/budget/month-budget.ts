// The budget of one month in one currency, as the budget page reads it: the
// budget, if the month has one, with its version and its items entered by
// hand, and the execution of the month from the approved transactions, joined
// into lines by category and label key (`labelKey`, so "Subskrypcja" planned and
// " subskrypcja " spent are one line).
//
// The execution is the category totals of the annual report
// (`categoryMonthTotals` in `src/lib/reporting/category-totals.ts`) for the
// month, in the view `all`: the budget is one for the personal and the
// business part. So an income line adds the amounts of its parts and an
// expense line minus them, as `monthTotals` counts income and expense, and the
// lines of a side add up to its total in `monthTotals`; a part without a label
// in a labeled category counts under `UNLABELED_PART_LABEL`, transfers and
// transactions that are not approved count nowhere. Execution without an item
// is a line without an item ("outside the plan").
//
// The fixed items of the plan add their occurrences of the month
// (`readMonthOccurrences` in `src/lib/fixed-plan/queries.ts`) to the line of
// their category and label key: the plan of a line is what was planned by
// hand plus what its occurrences plan, a skipped one nothing. A category with
// occurrences and nothing planned by hand has a line too. An occurrence counts
// by the kind its category has now, as a part does.
//
// An item, or an occurrence, whose category cannot be planned any more (a
// transfer since a change of its kind, or a root that has subcategories) or
// that lacks the label its labeled category requires is a line with its
// problem, for the group of items to fix.
//
// Reads only. Takes the database handle as a parameter and is loaded by the
// database tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { labelKeySql } from "../catalog/label-sql.ts";
import { budgetItems, budgetPlanningMethod, budgets, categories } from "../db/schema.ts";
import type { OccurrenceStatus } from "../fixed-plan/occurrences.ts";
import { readMonthOccurrences } from "../fixed-plan/queries.ts";
import type { BudgetId, BudgetItemId, CategoryId, FixedPlanItemId } from "../ids.ts";
import { categoryMonthTotals } from "../reporting/category-totals.ts";
import { type Month, monthBounds } from "../reporting/month.ts";
import { categoryHasChildren } from "../transactions/approval-sql.ts";
import {
  type CategoryKind,
  isSelectableCategory,
} from "../transactions/classification-approval.ts";
import type { ReportingClass } from "../transactions/filters.ts";
import { budgetVersion } from "./version-sql.ts";

export type BudgetPlanningMethod = (typeof budgetPlanningMethod.enumValues)[number];

/** An item of a budget entered by hand, as it is stored. */
export type BudgetItemSnapshot = {
  id: BudgetItemId;
  label: string | null;
  /** In the smallest unit of the currency, never below zero. */
  plannedAmountMinor: bigint;
  reportingClass: ReportingClass;
  planningMethod: BudgetPlanningMethod;
  /** The months of history of an average or a median; null for `manual`. */
  lookbackMonths: number | null;
  note: string | null;
};

/**
 * Why an item cannot stay as it is: its category is no longer one to plan
 * (a transfer, or a root with subcategories), or its category is labeled and
 * the item has no label.
 */
export type BudgetItemProblem = "category-not-plannable" | "label-required";

/** An occurrence of a fixed item in the line of its category and label. */
export type BudgetFixedOccurrence = {
  itemId: FixedPlanItemId;
  name: string;
  dueDate: string;
  /** What it plans, without a sign; a skipped one plans nothing in the line. */
  amountMinor: bigint;
  status: OccurrenceStatus;
};

/**
 * One category and label of the month: what was planned by hand, what the
 * occurrences of fixed items plan, and what was executed.
 */
export type BudgetLine = {
  categoryId: CategoryId;
  /** The category itself, or the root above it. */
  rootCategoryId: CategoryId;
  categoryKind: CategoryKind;
  /** The key of the label (`labelKey`); null without a label. */
  labelKey: string | null;
  /** The spelling of the label: of the item, else of the parts; null without a label. */
  label: string | null;
  /** The item entered by hand; null for execution outside the plan. */
  item: BudgetItemSnapshot | null;
  /** Null for a line without a plan, and for a plan without a problem. */
  itemProblem: BudgetItemProblem | null;
  /** The amount of the item; 0 without one. */
  plannedManual: bigint;
  /** The sum of the occurrences of fixed items of the month that are not skipped; 0 without one. */
  plannedFixed: bigint;
  /** The occurrences of fixed items in the line, by due date; read only here. */
  fixedOccurrences: BudgetFixedOccurrence[];
  /** Income: the sum of the approved parts; expense: minus that sum, as `monthTotals` counts. */
  executed: bigint;
};

export type MonthBudget = {
  /** The budget of the month with its version, or null before its first save. */
  budget: { id: BudgetId; version: string } | null;
  /** By root category, category and label key, no label first. */
  lines: BudgetLine[];
};

/** The key of a line: its category and label key. */
function lineKey(categoryId: CategoryId, key: string | null): string {
  return `${categoryId}\u0000${key === null ? "" : `+${key}`}`;
}

/** Orders lines by root, category and label key, no label first. */
function compareLines(a: BudgetLine, b: BudgetLine): number {
  const pairs: [string, string][] = [
    [a.rootCategoryId, b.rootCategoryId],
    [a.categoryId, b.categoryId],
    [a.labelKey === null ? "" : `+${a.labelKey}`, b.labelKey === null ? "" : `+${b.labelKey}`],
  ];
  for (const [x, y] of pairs) {
    if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/** Why a plan in a category cannot stay as it is, or null. */
function planProblem(
  category: { kind: CategoryKind; parentId: CategoryId | null; hasChildren: boolean; type: string },
  label: string | null,
): BudgetItemProblem | null {
  const plannable =
    category.kind !== "transfer" &&
    isSelectableCategory({ parentId: category.parentId, hasChildren: category.hasChildren });
  if (!plannable) {
    return "category-not-plannable";
  }
  return category.type === "labeled" && label === null ? "label-required" : null;
}

/**
 * The budget of `month` in `currency`, if any, and its lines: every item
 * entered by hand, every category and label with an occurrence of a fixed
 * item in the month (its state on the day `today`, in Poland), and every
 * category and label with execution in the month.
 */
export async function readMonthBudget(
  db: NodePgDatabase,
  { month, currency, today }: { month: Month; currency: string; today: string },
): Promise<MonthBudget> {
  const [budget] = await db
    .select({ id: budgets.id, version: budgetVersion })
    .from(budgets)
    .where(and(eq(budgets.month, monthBounds(month).from), eq(budgets.currency, currency)));

  const items =
    budget === undefined
      ? []
      : await db
          .select({
            id: budgetItems.id,
            categoryId: budgetItems.categoryId,
            label: budgetItems.label,
            // In SQL, as the execution gives its key.
            labelKey: sql<string | null>`${labelKeySql(budgetItems.label)}`,
            plannedAmountMinor: budgetItems.plannedAmountMinor,
            reportingClass: budgetItems.reportingClass,
            planningMethod: budgetItems.planningMethod,
            lookbackMonths: budgetItems.lookbackMonths,
            note: budgetItems.note,
            parentId: categories.parentId,
            kind: categories.kind,
            type: categories.type,
            hasChildren: categoryHasChildren,
            rootCategoryId: sql<CategoryId>`coalesce(${categories.parentId}, ${categories.id})`,
          })
          .from(budgetItems)
          .innerJoin(categories, eq(categories.id, budgetItems.categoryId))
          .where(eq(budgetItems.budgetId, budget.id))
          .orderBy(asc(budgetItems.id));

  const [occurrences, executed] = await Promise.all([
    readMonthOccurrences(db, { month, currency, today }),
    categoryMonthTotals(db, { fromMonth: month, toMonth: month, currency, view: "all" }),
  ]);

  const lines = new Map<string, BudgetLine>();
  for (const row of items) {
    const key = row.labelKey;
    lines.set(lineKey(row.categoryId, key), {
      categoryId: row.categoryId,
      rootCategoryId: row.rootCategoryId,
      categoryKind: row.kind,
      labelKey: key,
      label: row.label,
      item: {
        id: row.id,
        label: row.label,
        plannedAmountMinor: row.plannedAmountMinor,
        reportingClass: row.reportingClass,
        planningMethod: row.planningMethod,
        lookbackMonths: row.lookbackMonths,
        note: row.note,
      },
      itemProblem: planProblem(row, row.label),
      plannedManual: row.plannedAmountMinor,
      plannedFixed: 0n,
      fixedOccurrences: [],
      executed: 0n,
    });
  }
  for (const occurrence of occurrences) {
    const key = lineKey(occurrence.categoryId, occurrence.labelKey);
    let line = lines.get(key);
    if (line === undefined) {
      line = {
        categoryId: occurrence.categoryId,
        rootCategoryId: occurrence.category.rootId,
        categoryKind: occurrence.category.kind,
        labelKey: occurrence.labelKey,
        label: occurrence.label,
        item: null,
        itemProblem: planProblem(occurrence.category, occurrence.label),
        plannedManual: 0n,
        plannedFixed: 0n,
        fixedOccurrences: [],
        executed: 0n,
      };
      lines.set(key, line);
    }
    if (!occurrence.skipped) {
      line.plannedFixed += occurrence.amountMinor;
    }
    line.fixedOccurrences.push({
      itemId: occurrence.itemId,
      name: occurrence.name,
      dueDate: occurrence.dueDate,
      amountMinor: occurrence.amountMinor,
      status: occurrence.status,
    });
  }
  for (const row of executed) {
    const key = lineKey(row.categoryId, row.labelKey);
    const line = lines.get(key);
    if (line !== undefined) {
      line.executed += row.amountMinor;
      continue;
    }
    lines.set(key, {
      categoryId: row.categoryId,
      rootCategoryId: row.rootId,
      // A part counts by the kind of its own category, so its side is that kind.
      categoryKind: row.side,
      labelKey: row.labelKey,
      label: row.label,
      item: null,
      itemProblem: null,
      plannedManual: 0n,
      plannedFixed: 0n,
      fixedOccurrences: [],
      executed: row.amountMinor,
    });
  }

  return {
    budget: budget === undefined ? null : { id: budget.id, version: budget.version },
    lines: [...lines.values()].sort(compareLines),
  };
}
