// Translates the budgets of the old version, with their items, into the
// budgets of the new version. A pure function, like the translations it
// follows: it needs the plan of the categories, moves an item of an old
// category to the same place as a part of that category
// (`legacyCategoryTarget`), and collects every problem instead of stopping at
// the first.
//
// The rules:
// - A budget is for the first day of a month, in a currency of three
//   capitals, and one month and currency have one budget.
// - An item is in a category that the plan migrates, of income or expense,
//   that a part could be put in (a subcategory, or a root without
//   subcategories).
// - In a labeled category an item has a label, trimmed and with a capital
//   first letter; an item of an old subcategory gathered into the built-in
//   refunds takes the label the layout file gives that subcategory. Outside a
//   labeled category a label is dropped and counted.
// - An amount is never negative, with one exception: a negative item in a
//   category of expense whose old subcategory the layout file lists in
//   `budget.plannedRefunds` is a refund the old budget planned, so it becomes
//   planned income in the built-in refunds, with the label of the file and
//   the amount without its sign; every other negative item is a problem. The
//   write knows the built-in refunds only through the "builtin" entry of the
//   layout file, so a planned refund without one is a problem too.
// - The reporting class and the planning method are values of the new
//   schema, and the number of months of history is set exactly for a method
//   other than `manual`, from 1 to 24.
// - Two items of one budget never land on the same category and label (by
//   its key): they are a problem, never summed.
// - A note of nothing but spaces is none; a longer one than an item holds is
//   a problem.
//
// Each item keeps its old ID and spreadsheet cell as its trace. Problems name
// a budget or an item by its old ID and the field, never by an amount, a label
// or a note, and the report holds counts only.
//
// The rows arrive with their shape already checked (see `read.ts`).
//
// Loaded by the `legacy:migrate` script under plain `node`, so it imports only
// packages and relative `.ts` paths and uses only erasable syntax.

import { z } from "zod";

import { labelKey } from "../catalog/labels.ts";
import { budgetPlanningMethod, reportingClass } from "../db/schema.ts";
import type {
  LegacyBudgetAllocationId,
  LegacyBudgetId,
  LegacyCategoryId,
  LegacySourceFileId,
} from "../ids.ts";
import { normalizeLabel } from "../transactions/classification-approval.ts";
import {
  type LegacyCategoryRow,
  legacyCategoryTarget,
  type MigrationPlan,
  type PlanCategoryKey,
} from "./accounts-categories.ts";
import { type CategoryLayout, normalizeCategoryName } from "./category-layout.ts";

const ReportingClassSchema = z.enum(reportingClass.enumValues);
const PlanningMethodSchema = z.enum(budgetPlanningMethod.enumValues);

export type BudgetReportingClass = z.infer<typeof ReportingClassSchema>;
export type BudgetPlanningMethod = z.infer<typeof PlanningMethodSchema>;

/** The longest note of a budget item, in characters, as `budget_items_note_check` counts them. */
const NOTE_MAX_LENGTH = 1000;
/** The most months of history an average or a median may take (`budget_items_lookback_months_check`). */
const LOOKBACK_MONTHS_MAX = 24;

const FIRST_OF_MONTH = /^\d{4}-\d{2}-01$/;
const CURRENCY = /^[A-Z]{3}$/;

/** A row of the old `budgets` table. */
export type LegacyBudgetRow = {
  id: LegacyBudgetId;
  /** `YYYY-MM-DD`. */
  month: string;
  currency: string;
  createdAt: Date;
  updatedAt: Date;
};

/** A row of the old `budget_allocations` table with the name of its source file; enum columns are text. */
export type LegacyBudgetAllocationRow = {
  id: LegacyBudgetAllocationId;
  budgetId: LegacyBudgetId;
  categoryId: LegacyCategoryId;
  label: string | null;
  plannedAmountMinor: bigint;
  reportingClass: string;
  planningMethod: string;
  lookbackMonths: number | null;
  note: string | null;
  sourceFileId: LegacySourceFileId | null;
  /** The old `source_files.original_name`. */
  sourceFileName: string | null;
  sourceSheet: string | null;
  sourceCell: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type BudgetTranslationInput = {
  snapshot: {
    budgets: readonly LegacyBudgetRow[];
    budgetAllocations: readonly LegacyBudgetAllocationRow[];
    /** The old categories, to find the subcategories of `budget.plannedRefunds`. */
    categories: readonly LegacyCategoryRow[];
  };
  /** The translated categories the items refer to. */
  plan: Pick<MigrationPlan, "rootCategories" | "subcategories" | "builtin">;
  layout: Pick<CategoryLayout, "budget">;
};

/** The trace of an item, in the shape of `legacy_budget_items`. */
export type NewBudgetItemSource = {
  legacyId: LegacyBudgetAllocationId;
  legacySourceFileId: LegacySourceFileId | null;
  sourceFileName: string | null;
  sourceSheet: string | null;
  sourceCell: string | null;
  /** An old negative item of expense moved over as planned income in the built-in refunds. */
  plannedRefund: boolean;
};

export type NewBudgetItem = {
  /** Key of the category in the plan; the built-in refunds by their role. */
  categoryKey: PlanCategoryKey;
  /** Only in a `labeled` category; the write gives it the spelling of the category. */
  label: string | null;
  /** Never below zero. */
  plannedAmountMinor: bigint;
  reportingClass: BudgetReportingClass;
  planningMethod: BudgetPlanningMethod;
  /** Null exactly for `manual`. */
  lookbackMonths: number | null;
  /** Null for none or a blank one. */
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
  source: NewBudgetItemSource;
};

export type NewBudget = {
  legacyId: LegacyBudgetId;
  /** `YYYY-MM-01`. */
  month: string;
  currency: string;
  createdAt: Date;
  updatedAt: Date;
  /** In the order they are inserted: oldest first. */
  items: NewBudgetItem[];
};

export type BudgetReport = {
  budgets: number;
  items: number;
  /** Items of old subcategories gathered into a built-in category, which take the label of the layout file. */
  gatheredLabels: number;
  /** Labels on items outside a `labeled` category, which the new model does not allow. */
  labelsDropped: number;
  /** Old negative items of expense moved over as planned income in the built-in refunds. */
  plannedRefunds: number;
  /** The budgets with at least one of them. */
  plannedRefundBudgets: number;
};

export type BudgetTranslationResult =
  | { ok: true; budgets: NewBudget[]; report: BudgetReport }
  | { ok: false; problems: string[] };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Oldest first; the old ID breaks ties so the result never depends on input order. */
function byCreation(a: { createdAt: Date; id: string }, b: { createdAt: Date; id: string }) {
  return a.createdAt.getTime() - b.createdAt.getTime() || compareText(a.id, b.id);
}

export function translateBudgets(input: BudgetTranslationInput): BudgetTranslationResult {
  const problems: string[] = [];
  const targetOf = legacyCategoryTarget(input.plan);
  const builtin = input.plan.builtin;

  // Old subcategories of `budget.plannedRefunds` → the label of their refunds.
  const refundLabelOf = new Map<LegacyCategoryId, string>();
  const oldRoots = new Map(
    input.snapshot.categories
      .filter((category) => category.parentId === null)
      .map((category) => [category.id, normalizeCategoryName(category.name)]),
  );
  const plannedRefunds = input.layout.budget?.plannedRefunds ?? [];
  plannedRefunds.forEach((entry, index) => {
    const root = normalizeCategoryName(entry.legacyRoot);
    const name = normalizeCategoryName(entry.legacyName);
    const matches = input.snapshot.categories.filter(
      (category) =>
        category.parentId !== null &&
        oldRoots.get(category.parentId) === root &&
        normalizeCategoryName(category.name) === name,
    );
    if (matches.length === 0) {
      problems.push(
        `budget.plannedRefunds[${index}] of the layout file names an old subcategory that ` +
          "the old database lacks.",
      );
    }
    for (const category of matches) {
      refundLabelOf.set(category.id, entry.label);
    }
  });

  const allocationsOf = new Map<LegacyBudgetId, LegacyBudgetAllocationRow[]>();
  for (const row of input.snapshot.budgetAllocations) {
    const group = allocationsOf.get(row.budgetId);
    if (group === undefined) {
      allocationsOf.set(row.budgetId, [row]);
    } else {
      group.push(row);
    }
  }
  const known = new Set(input.snapshot.budgets.map((budget) => budget.id));
  for (const [budgetId, rows] of allocationsOf) {
    if (!known.has(budgetId)) {
      for (const row of [...rows].sort(byCreation)) {
        problems.push(
          `Budget item (old ID ${row.id}), field "budget_id": budget ${budgetId} does not exist.`,
        );
      }
    }
  }

  let gatheredLabels = 0;
  let labelsDropped = 0;
  const budgets: NewBudget[] = [];
  // Month and currency → the old ID of the first budget seen.
  const months = new Map<string, LegacyBudgetId>();

  const rows = [...input.snapshot.budgets].sort(
    (a, b) => compareText(a.month, b.month) || compareText(a.currency, b.currency) || compareText(a.id, b.id),
  );
  for (const row of rows) {
    const budget = `Budget (old ID ${row.id})`;
    const before = problems.length;
    if (!FIRST_OF_MONTH.test(row.month)) {
      problems.push(`${budget}, field "month": ${row.month} is not the first day of a month.`);
    }
    if (!CURRENCY.test(row.currency)) {
      problems.push(`${budget}, field "currency": "${row.currency}" is not three capitals.`);
    }
    const pair = `${row.month} ${row.currency}`;
    const first = months.get(pair);
    if (first === undefined) {
      months.set(pair, row.id);
    } else {
      problems.push(
        `${budget}, field "month": budget (old ID ${first}) is for the same month and currency.`,
      );
    }

    // Category key and label key → the item that took it, to find a second one.
    const taken = new Map<string, { id: LegacyBudgetAllocationId; plannedRefund: boolean }>();
    const items: NewBudgetItem[] = [];
    let gatheredHere = 0;
    let droppedHere = 0;
    for (const allocation of [...(allocationsOf.get(row.id) ?? [])].sort(byCreation)) {
      const item = `Budget item (old ID ${allocation.id})`;
      const itemBefore = problems.length;

      const target = targetOf.get(allocation.categoryId);
      const refundLabel = refundLabelOf.get(allocation.categoryId);
      const plannedRefund =
        target !== undefined &&
        target.kind === "expense" &&
        allocation.plannedAmountMinor < 0n &&
        refundLabel !== undefined;
      let categoryKey: PlanCategoryKey | undefined;
      let label: string | null = null;

      if (target === undefined) {
        problems.push(
          `${item}, field "category_id": category ${allocation.categoryId} is not migrated.`,
        );
      } else if (plannedRefund) {
        if (builtin === null) {
          problems.push(
            `${item}, field "planned_amount_minor": it is a planned refund, but the layout file ` +
              'has no "builtin" entry for the refunds to take it.',
          );
        } else {
          categoryKey = builtin.role;
          label = refundLabel ?? null;
        }
      } else {
        if (target.kind === "transfer") {
          problems.push(
            `${item}, field "category_id": category ${allocation.categoryId} is a transfer, ` +
              "which a budget does not plan.",
          );
        } else if (!target.selectable) {
          problems.push(
            `${item}, field "category_id": category ${allocation.categoryId} has subcategories, ` +
              "so nothing can be planned in it.",
          );
        }
        if (allocation.plannedAmountMinor < 0n) {
          problems.push(
            target.kind === "expense"
              ? `${item}, field "planned_amount_minor": it is negative; negative expense items ` +
                  "need budget.plannedRefunds in the layout file."
              : `${item}, field "planned_amount_minor": it is negative in a category of ${target.kind}.`,
          );
        }
        if (target.gathered !== undefined) {
          label = target.gathered.label;
        } else if (target.type === "labeled") {
          const normalized = normalizeLabel("labeled", allocation.label);
          if (normalized.ok) {
            label = normalized.label;
          } else if (normalized.reason === "label-required") {
            problems.push(`${item}, field "label": it is in a labeled category but has no label.`);
          } else {
            problems.push(`${item}, field "label": it is longer than a label can be.`);
          }
        }
        categoryKey = target.key;
      }

      const reportingClassValue = ReportingClassSchema.safeParse(allocation.reportingClass);
      if (!reportingClassValue.success) {
        problems.push(
          `${item}, field "reporting_class": unknown value "${allocation.reportingClass}".`,
        );
      }
      const method = PlanningMethodSchema.safeParse(allocation.planningMethod);
      if (!method.success) {
        problems.push(
          `${item}, field "planning_method": unknown value "${allocation.planningMethod}".`,
        );
      } else if (method.data === "manual" && allocation.lookbackMonths !== null) {
        problems.push(`${item}, field "lookback_months": it is set for the method "manual".`);
      } else if (
        method.data !== "manual" &&
        (allocation.lookbackMonths === null ||
          allocation.lookbackMonths < 1 ||
          allocation.lookbackMonths > LOOKBACK_MONTHS_MAX)
      ) {
        problems.push(
          `${item}, field "lookback_months": the method "${method.data}" needs 1 to ` +
            `${LOOKBACK_MONTHS_MAX} months.`,
        );
      }
      // Trimmed, as a save of the plan writes it, so a later save that
      // changes nothing sees the same note.
      const note =
        allocation.note === null || allocation.note.trim() === "" ? null : allocation.note.trim();
      if (note !== null && [...note].length > NOTE_MAX_LENGTH) {
        problems.push(
          `${item}, field "note": it is longer than ${NOTE_MAX_LENGTH} characters, ` +
            "which an item cannot hold.",
        );
      }

      if (categoryKey !== undefined && problems.length === itemBefore) {
        const key = `${categoryKey}\u0000${label === null ? "" : labelKey(label)}`;
        const other = taken.get(key);
        if (other !== undefined) {
          problems.push(
            plannedRefund || other.plannedRefund
              ? `${item}, field "category_id": as a planned refund it lands on the same label of ` +
                  `the refunds as budget item (old ID ${other.id}) of the same budget.`
              : `${item}, field "category_id": it lands on the same category and label as ` +
                  `budget item (old ID ${other.id}) of the same budget.`,
          );
        } else {
          taken.set(key, { id: allocation.id, plannedRefund });
        }
      }

      if (
        problems.length > itemBefore ||
        categoryKey === undefined ||
        target === undefined ||
        !reportingClassValue.success ||
        !method.success
      ) {
        continue;
      }
      if (!plannedRefund && target.gathered !== undefined) {
        gatheredHere += 1;
      } else if (!plannedRefund && target.type === "standard" && allocation.label !== null) {
        droppedHere += 1;
      }
      items.push({
        categoryKey,
        label,
        plannedAmountMinor: plannedRefund
          ? -allocation.plannedAmountMinor
          : allocation.plannedAmountMinor,
        reportingClass: reportingClassValue.data,
        planningMethod: method.data,
        lookbackMonths: allocation.lookbackMonths,
        note,
        createdAt: allocation.createdAt,
        updatedAt: allocation.updatedAt,
        source: {
          legacyId: allocation.id,
          legacySourceFileId: allocation.sourceFileId,
          sourceFileName: allocation.sourceFileName,
          sourceSheet: allocation.sourceSheet,
          sourceCell: allocation.sourceCell,
          plannedRefund,
        },
      });
    }

    if (problems.length > before) {
      continue;
    }
    gatheredLabels += gatheredHere;
    labelsDropped += droppedHere;
    budgets.push({
      legacyId: row.id,
      month: row.month,
      currency: row.currency,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      items,
    });
  }

  if (problems.length > 0) {
    return { ok: false, problems };
  }

  const refundsOf = budgets.map(
    (budget) => budget.items.filter((item) => item.source.plannedRefund).length,
  );
  return {
    ok: true,
    budgets,
    report: {
      budgets: budgets.length,
      items: budgets.reduce((sum, budget) => sum + budget.items.length, 0),
      gatheredLabels,
      labelsDropped,
      plannedRefunds: refundsOf.reduce((sum, count) => sum + count, 0),
      plannedRefundBudgets: refundsOf.filter((count) => count > 0).length,
    },
  };
}
