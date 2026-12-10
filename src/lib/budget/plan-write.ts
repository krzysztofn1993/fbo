// Writes the plan of a month, the items of its budget entered by hand, as one
// decision: the whole draft of the editor in one database transaction, with
// one `budget_saved` entry in the history of decisions about the categories of
// the items it added, removed or changed.
//
// A month without a budget gets one with its first save: the editor sends the
// version `new`, and the insert of the budget does nothing when another save
// has created it meanwhile, which is then `stale`. A budget that exists is
// locked (`FOR UPDATE`) and its version, compared in SQL as
// `budgetVersion`, must be the one the draft was read with, else `stale`: a
// save from a second tab never overwrites the first in silence.
//
// The draft replaces the items by difference, never by "delete all and
// insert": an item is one by its category and label key, so an item of the
// draft that the budget has is updated in place (an item moved over from the
// old version keeps its trace in `legacy_budget_items`, which an insert of a
// new row would lose to the cascade), a new one is inserted and one the draft
// lacks is deleted. Labels take the spelling their category already uses
// (`canonicalLabel`). A save that changes nothing writes nothing, appends no
// entry and leaves the version as it is; one that changes something moves the
// version on (`NEXT_BUDGET_VERSION`).
//
// Locks, in the order of the writes of the catalog, which lock categories
// before budgets (`mergeBudgetItems`, `joinBudgetItemLabels` in
// `catalog-write.ts`): first the categories of the draft (`FOR KEY SHARE`, by
// ascending ID, as a write of parts, so no edit of the tree changes what the
// rules check of them), then each labeled one for its spelling
// (`canonicalLabel`, `FOR NO KEY UPDATE`, by ascending ID), and only then the
// budget. A write of the catalog that holds a category of the draft and waits
// for the budget therefore never meets a save that holds the budget and waits
// for that category.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { canonicalLabel } from "../catalog/label-canonical.ts";
import { labelKeySql } from "../catalog/label-sql.ts";
import { budgetItems, budgets, categories } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { uuidIn } from "../db/uuid-any.ts";
import type { BudgetItemSnapshot, HistoryDetails } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { BudgetId, BudgetItemId, CategoryId } from "../ids.ts";
import { type Month, monthBounds } from "../reporting/month.ts";
import { categoryHasChildren } from "../transactions/approval-sql.ts";
import { lockPartCategories } from "../transactions/part-category.ts";
import {
  NEW_BUDGET_VERSION,
  type NormalizedPlanItem,
  type PlanCategory,
  type PlanItemInput,
  type PlanItemProblem,
  planItemKey,
  validatePlanDraft,
} from "./plan-rules.ts";
import { budgetVersion, NEXT_BUDGET_VERSION } from "./version-sql.ts";

export type SaveBudgetPlanInput = {
  month: Month;
  currency: string;
  /** The version the draft was read with (`budgetVersion`), or `new` for a month without a budget. */
  version: string;
  items: readonly PlanItemInput[];
};

export type SaveBudgetPlanResult =
  | {
      ok: true;
      /** Whether the save added, removed or changed an item. */
      changed: boolean;
      /** The version of the budget now; `new` when the month still has none. */
      version: string;
    }
  | { ok: false; reason: "stale" }
  | { ok: false; reason: "invalid"; problems: PlanItemProblem[] };

/** An item of the budget as the save compares it. */
type StoredItem = {
  id: BudgetItemId;
  categoryId: CategoryId;
  label: string | null;
  labelKey: string | null;
  plannedAmountMinor: bigint;
  reportingClass: NormalizedPlanItem["reportingClass"];
  planningMethod: NormalizedPlanItem["planningMethod"];
  lookbackMonths: number | null;
  note: string | null;
};

/** Locks the categories of the draft and reads what the rules need of them. */
async function lockCategories(
  tx: DbTransaction,
  items: readonly PlanItemInput[],
): Promise<Map<CategoryId, PlanCategory>> {
  const ids = [
    ...new Set(items.flatMap((item) => (item.categoryId === null ? [] : [item.categoryId]))),
  ];
  if (ids.length === 0) {
    return new Map();
  }
  await lockPartCategories(tx, ids);
  const rows = await tx
    .select({
      id: categories.id,
      parentId: categories.parentId,
      kind: categories.kind,
      type: categories.type,
      hasChildren: categoryHasChildren,
    })
    .from(categories)
    .where(inArray(categories.id, ids));
  return new Map(rows.map(({ id, ...category }) => [id, category]));
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The items with their labels in the spelling of their categories, one
 * category after another by ascending ID, as `canonicalLabel` locks each.
 */
async function spelledItems(
  tx: DbTransaction,
  items: readonly NormalizedPlanItem[],
): Promise<NormalizedPlanItem[]> {
  const spelled = [...items];
  const labeled = spelled
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.label !== null)
    .sort((a, b) => compareIds(a.item.categoryId, b.item.categoryId));
  for (const { item, index } of labeled) {
    if (item.label !== null) {
      const label = await canonicalLabel(tx, { categoryId: item.categoryId, label: item.label });
      spelled[index] = { ...item, label };
    }
  }
  return spelled;
}

/**
 * The budget of the month locked for the save, or `stale` when the draft was
 * read from another version; `none` for a draft of a month without a budget
 * that still has none and has no item to save, which creates nothing.
 */
async function lockBudget(
  tx: DbTransaction,
  input: SaveBudgetPlanInput,
  hasItems: boolean,
): Promise<{ id: BudgetId; created: boolean } | "stale" | "none"> {
  const month = monthBounds(input.month).from;
  if (input.version === NEW_BUDGET_VERSION) {
    if (!hasItems) {
      const [existing] = await tx
        .select({ id: budgets.id })
        .from(budgets)
        .where(and(eq(budgets.month, month), eq(budgets.currency, input.currency)));
      return existing === undefined ? "none" : "stale";
    }
    const [created] = await tx
      .insert(budgets)
      .values({ month, currency: input.currency })
      .onConflictDoNothing({ target: [budgets.month, budgets.currency] })
      .returning({ id: budgets.id });
    return created === undefined ? "stale" : { id: created.id, created: true };
  }
  const [row] = await tx
    .select({ id: budgets.id, current: sql<boolean>`${budgetVersion} = ${input.version}::text` })
    .from(budgets)
    .where(and(eq(budgets.month, month), eq(budgets.currency, input.currency)))
    .for("update");
  return row === undefined || !row.current ? "stale" : { id: row.id, created: false };
}

function snapshotOf(item: {
  categoryId: CategoryId;
  label: string | null;
  plannedAmountMinor: bigint;
  reportingClass: StoredItem["reportingClass"];
  planningMethod: StoredItem["planningMethod"];
  lookbackMonths: number | null;
}): BudgetItemSnapshot {
  return {
    categoryId: item.categoryId,
    label: item.label,
    amountMinor: item.plannedAmountMinor,
    reportingClass: item.reportingClass,
    planningMethod: item.planningMethod,
    lookbackMonths: item.lookbackMonths,
  };
}

/** The columns of an item of the draft, as they are written. */
function itemValues(item: NormalizedPlanItem) {
  return {
    categoryId: item.categoryId,
    label: item.label,
    plannedAmountMinor: item.amountMinor,
    reportingClass: item.reportingClass,
    planningMethod: item.planningMethod,
    lookbackMonths: item.lookbackMonths,
    note: item.note,
  };
}

/** Whether the stored item already is the item of the draft. */
function sameItem(stored: StoredItem, item: NormalizedPlanItem): boolean {
  return (
    stored.label === item.label &&
    stored.plannedAmountMinor === item.amountMinor &&
    stored.reportingClass === item.reportingClass &&
    stored.planningMethod === item.planningMethod &&
    stored.lookbackMonths === item.lookbackMonths &&
    stored.note === item.note
  );
}

/**
 * Saves the draft `items` as the plan of the month in the currency: the
 * budget gets exactly these items (an empty draft leaves it without any), by
 * difference, with one `budget_saved` entry when something changed. Refused
 * with the problems of the draft (`invalid`), or when the budget is not of
 * the version the draft was read with (`stale`); a refusal writes nothing.
 */
export async function saveBudgetPlan(
  db: NodePgDatabase,
  input: SaveBudgetPlanInput,
): Promise<SaveBudgetPlanResult> {
  return db.transaction(async (tx): Promise<SaveBudgetPlanResult> => {
    const planCategories = await lockCategories(tx, input.items);
    const checked = validatePlanDraft(input.items, planCategories);
    if (!checked.ok) {
      return { ok: false, reason: "invalid", problems: checked.problems };
    }
    const items = await spelledItems(tx, checked.items);

    const budget = await lockBudget(tx, input, items.length > 0);
    if (budget === "stale") {
      return { ok: false, reason: "stale" };
    }
    if (budget === "none") {
      return { ok: true, changed: false, version: NEW_BUDGET_VERSION };
    }

    const stored: StoredItem[] = await tx
      .select({
        id: budgetItems.id,
        categoryId: budgetItems.categoryId,
        label: budgetItems.label,
        labelKey: sql<string | null>`${labelKeySql(budgetItems.label)}`,
        plannedAmountMinor: budgetItems.plannedAmountMinor,
        reportingClass: budgetItems.reportingClass,
        planningMethod: budgetItems.planningMethod,
        lookbackMonths: budgetItems.lookbackMonths,
        note: budgetItems.note,
      })
      .from(budgetItems)
      .where(eq(budgetItems.budgetId, budget.id))
      .orderBy(asc(budgetItems.id));
    const byKey = new Map(stored.map((item) => [planItemKey(item.categoryId, item.labelKey), item]));

    const details: HistoryDetails<"budget_saved"> = {
      budgetId: budget.id,
      month: input.month,
      currency: input.currency,
      created: budget.created,
      added: [],
      removed: [],
      changed: [],
    };
    const inserts: NormalizedPlanItem[] = [];
    for (const item of items) {
      const key = planItemKey(item.categoryId, item.labelKey);
      const current = byKey.get(key);
      byKey.delete(key);
      if (current === undefined) {
        inserts.push(item);
        details.added.push(snapshotOf({ ...item, plannedAmountMinor: item.amountMinor }));
        continue;
      }
      if (sameItem(current, item)) {
        continue;
      }
      await tx
        .update(budgetItems)
        .set({ ...itemValues(item), updatedAt: sql`now()` })
        .where(eq(budgetItems.id, current.id));
      details.changed.push({
        before: snapshotOf(current),
        after: snapshotOf({ ...item, plannedAmountMinor: item.amountMinor }),
        noteChanged: current.note !== item.note,
      });
    }
    // What is left of the budget is not in the draft.
    const removed = [...byKey.values()];
    if (removed.length > 0) {
      await tx.delete(budgetItems).where(
        uuidIn(
          budgetItems.id,
          removed.map((item) => item.id),
        ),
      );
      details.removed.push(...removed.map(snapshotOf));
    }
    if (inserts.length > 0) {
      await tx
        .insert(budgetItems)
        .values(inserts.map((item) => ({ budgetId: budget.id, ...itemValues(item) })));
    }

    const changed =
      details.created ||
      details.added.length > 0 ||
      details.removed.length > 0 ||
      details.changed.length > 0;
    if (changed) {
      if (!budget.created) {
        await tx
          .update(budgets)
          .set({ updatedAt: NEXT_BUDGET_VERSION })
          .where(eq(budgets.id, budget.id));
      }
      await appendHistoryEntry(tx, {
        kind: "budget_saved",
        source: "manual",
        transactionId: null,
        details,
      });
    }
    const [now] = await tx
      .select({ version: budgetVersion })
      .from(budgets)
      .where(eq(budgets.id, budget.id));
    return { ok: true, changed, version: now.version };
  });
}
