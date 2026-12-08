// The rules of a draft of the plan of a month, the items entered by hand, for
// the editor of the budget page and the write of the plan
// (`saveBudgetPlan` in `plan-write.ts`), so both read a draft the same way:
// which categories can be planned, what label an item gets, and which drafts
// are refused and why.
//
// An item plans an income or an expense category that a part could take
// (`isSelectableCategory`: a subcategory, or a root without subcategories),
// never a transfer; in a labeled category with a label (`normalizeLabel`),
// elsewhere without one. A budget has one item per category and label, labels
// compared by their key (`labelKey`), so "Subskrypcja" and " subskrypcja " in one
// category are one item twice. The amount has no sign (the kind of the
// category gives the direction); an amount worked out from history keeps the
// months it took (1 to 24), one typed by hand has none. A note is trimmed, an
// empty one is none, and it is at most `BUDGET_NOTE_MAX_LENGTH` characters.
//
// Pure, and loaded by the browser and the database tests, so it imports only
// relative `.ts` paths, and types only from modules that load the schema.

import { type CategoryApprovalOption, categoryApprovalOptions } from "../catalog/category-options.ts";
import { labelKey } from "../catalog/labels.ts";
import type { RootCategoryNode } from "../catalog/queries.ts";
import type { CategoryId } from "../ids.ts";
import {
  type CategoryKind,
  type CategoryType,
  isSelectableCategory,
  normalizeLabel,
} from "../transactions/classification-approval.ts";
import type { ReportingClass } from "../transactions/filters.ts";
import type { BudgetPlanningMethod } from "./month-budget.ts";

/** The version of the draft of a month without a budget, which its first save creates. */
export const NEW_BUDGET_VERSION = "new";

/** The longest note of an item, in characters, as the check of the schema counts them. */
export const BUDGET_NOTE_MAX_LENGTH = 1000;

/** The months of history an amount worked out from history may take. */
export const LOOKBACK_MONTHS_MIN = 1;
export const LOOKBACK_MONTHS_MAX = 24;

/**
 * The largest amount of an item, in minor units: below 10^15, as the largest
 * opening balance (`SIGNED_AMOUNT_MAX_MINOR`), so the sums of a plan stay far
 * inside the range of a PostgreSQL `bigint`.
 */
export const PLAN_AMOUNT_MAX_MINOR = 10n ** 15n - 1n;

/** An item of a draft, as the editor sends it once its amount is read. */
export type PlanItemInput = {
  /** Null while no category is chosen. */
  categoryId: CategoryId | null;
  label: string | null;
  /** In minor units, without a sign. */
  amountMinor: bigint;
  reportingClass: ReportingClass;
  planningMethod: BudgetPlanningMethod;
  /** The months of history of an average or a median; null for `manual`. */
  lookbackMonths: number | null;
  note: string | null;
};

/** What the rules need to know of a category. */
export type PlanCategory = {
  parentId: CategoryId | null;
  hasChildren: boolean;
  kind: CategoryKind;
  type: CategoryType;
};

/** An item of a draft that passed the rules, as it is written. */
export type NormalizedPlanItem = Omit<PlanItemInput, "categoryId"> & {
  categoryId: CategoryId;
  /** The key of its label (`labelKey`), null without one. */
  labelKey: string | null;
};

/** The field of an item a problem is about. */
export type PlanItemField = "categoryId" | "label" | "amount" | "lookbackMonths" | "note";

/** Why the rules refuse an item. */
export type PlanItemReason =
  | "category-not-plannable"
  | "label-required"
  | "label-too-long"
  | "duplicate-item"
  | "amount-invalid"
  | "lookback-invalid"
  | "note-too-long";

/** A refusal of one field of the item at `index` of the draft. */
export type PlanItemProblem = { index: number; field: PlanItemField; reason: PlanItemReason };

export type PlanDraftResult =
  | { ok: true; items: NormalizedPlanItem[] }
  | { ok: false; problems: PlanItemProblem[] };

/** Whether an item can plan a category: income or expense, one a part could take. */
export function isPlannableCategory(category: PlanCategory): boolean {
  return category.kind !== "transfer" && isSelectableCategory(category);
}

/** The note as it is written: trimmed, none for an empty one. */
export function normalizeNote(note: string | null): string | null {
  const trimmed = note?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/** Whether the method and its months agree: none for `manual`, 1 to 24 whole months otherwise. */
function lookbackValid(method: BudgetPlanningMethod, months: number | null): boolean {
  if (method === "manual") {
    return months === null;
  }
  return (
    months !== null &&
    Number.isInteger(months) &&
    months >= LOOKBACK_MONTHS_MIN &&
    months <= LOOKBACK_MONTHS_MAX
  );
}

/** The key of an item in a budget: its category and its label key. */
export function planItemKey(categoryId: CategoryId, key: string | null): string {
  return `${categoryId}\u0000${key === null ? "" : `+${key}`}`;
}

/**
 * Checks every item of a draft against the categories `categories` (missing
 * ones gone since) and gives the items as they are written, or every problem
 * found, each at its item and field. The second item of a category and label
 * key is the duplicate, at its label in a labeled category and at its
 * category elsewhere.
 */
export function validatePlanDraft(
  items: readonly PlanItemInput[],
  categories: ReadonlyMap<CategoryId, PlanCategory>,
): PlanDraftResult {
  const problems: PlanItemProblem[] = [];
  const normalized: NormalizedPlanItem[] = [];
  const seen = new Set<string>();

  items.forEach((item, index) => {
    const problem = (field: PlanItemField, reason: PlanItemReason) =>
      problems.push({ index, field, reason });

    if (item.amountMinor < 0n || item.amountMinor > PLAN_AMOUNT_MAX_MINOR) {
      problem("amount", "amount-invalid");
    }
    if (!lookbackValid(item.planningMethod, item.lookbackMonths)) {
      problem("lookbackMonths", "lookback-invalid");
    }
    const note = normalizeNote(item.note);
    if (note !== null && Array.from(note).length > BUDGET_NOTE_MAX_LENGTH) {
      problem("note", "note-too-long");
    }

    const category = item.categoryId === null ? undefined : categories.get(item.categoryId);
    if (item.categoryId === null || category === undefined || !isPlannableCategory(category)) {
      problem("categoryId", "category-not-plannable");
      return;
    }
    const label = normalizeLabel(category.type, item.label);
    if (!label.ok) {
      problem("label", label.reason);
      return;
    }
    const key = label.label === null ? null : labelKey(label.label);
    const itemKey = planItemKey(item.categoryId, key);
    if (seen.has(itemKey)) {
      problem(category.type === "labeled" ? "label" : "categoryId", "duplicate-item");
      return;
    }
    seen.add(itemKey);
    normalized.push({
      categoryId: item.categoryId,
      label: label.label,
      labelKey: key,
      amountMinor: item.amountMinor,
      reportingClass: item.reportingClass,
      planningMethod: item.planningMethod,
      lookbackMonths: item.lookbackMonths,
      note,
    });
  });

  return problems.length > 0 ? { ok: false, problems } : { ok: true, items: normalized };
}

/**
 * The categories an item can plan, as options of the category field, in the
 * order of the tree: those a part could be approved in
 * (`categoryApprovalOptions`), income and expense only, each with its kind
 * and type, and a labeled one with the labels `labels` gives for it.
 */
export function plannableCategoryOptions(
  tree: readonly RootCategoryNode[],
  labels?: ReadonlyMap<CategoryId, readonly string[]>,
): CategoryApprovalOption[] {
  return categoryApprovalOptions(tree, labels).filter((option) => option.kind !== "transfer");
}

/** The facts of every category of the tree the rules need, for a check in the browser. */
export function planCategoriesOf(
  tree: readonly RootCategoryNode[],
): Map<CategoryId, PlanCategory> {
  const categories = new Map<CategoryId, PlanCategory>();
  for (const root of tree) {
    categories.set(root.id, {
      parentId: null,
      hasChildren: root.children.length > 0,
      kind: root.kind,
      type: root.type,
    });
    for (const child of root.children) {
      categories.set(child.id, {
        parentId: root.id,
        hasChildren: false,
        kind: child.kind,
        type: child.type,
      });
    }
  }
  return categories;
}
