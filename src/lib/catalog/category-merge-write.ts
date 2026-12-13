// Merges one category into another: every row that points at the category
// that goes away (the source), the parts of transactions, the classification
// results of the old version and the old categories it was made from, moves
// to the category that stays (the target) by the rules of
// `CATEGORY_REFERENCES`, and the source is deleted; its siblings close the
// gap. The parts take the kind of the target. Into a labeled target, a part
// or old result without a label gets the name of the source as its label, and
// a label the target already uses takes the target's spelling
// (`categoryMergePlan` in `merge-queries.ts`, which the preview shows); the
// rows of the old-version map take the label the same way (`repoint-label`),
// so later data of an old category without labels lands on the target with
// the source's name as its label. The items of budgets take the label a part
// with their label gets, and an item that lands on a label the target has in
// the same budget is summed into it (`mergeBudgetItems` in
// `src/lib/budget/catalog-write.ts`, a `custom` rule of the registry). The
// terms of fixed items of the plan take the label a part with their label
// gets too (`repoint-label` with `labels: "like-parts"`), never summed. The
// version of every transaction with a part moved, and of every budget with an
// item moved, moves on.
//
// The merge is one decision about the categories, not about each transaction:
// it appends one history entry (`category_merged`) with the numbers of the
// preview (the items of budgets and the terms of fixed items only when there
// were any) and a snapshot of the name of the source, which is gone, and no
// entry for each transaction. The history shows the target in place of the
// source from then on (`listMergeRedirects` in `src/lib/history/queries.ts`).
//
// Locks follow the order every write that touches many transactions and a
// record of the catalog takes: the transactions with a part in the source
// first (`FOR UPDATE`, by ascending ID), then the categories (the source with
// its siblings, and the target, `FOR UPDATE`, by ascending ID), and last the
// numbers of the preview are counted again under the locks. The merge page
// sends the numbers it showed: a merge whose numbers differ now (a part added
// to the source in between, a label of the target spelled anew) is refused
// with `count-changed`, as are the refusals of `categoryMergeRefusal` and a
// missing category; the numbers include the kinds of both categories, so an
// edit of a kind in between is refused the same way. A merge whose new kind
// would leave an approved split mixing kinds is refused with the number of
// those transactions (`kind-mixes-splits`); a refusal writes nothing.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import {
  categories,
  legacyClassificationResults,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import { uuidIn } from "../db/uuid-any.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { CategoryId } from "../ids.ts";
import { NEXT_VERSION } from "../transactions/transaction-version-write.ts";
import { renumberSiblings } from "./category-write.ts";
import {
  type CategoryMergeCounts,
  type CategoryMergeRefusal,
  type CategoryMergeRefused,
  categoryMergePlan,
  categoryMergeRefusal,
  countChildren,
  mergeKindProblem,
  sameCategoryMergeCounts,
} from "./merge-queries.ts";
import { withoutItem } from "./positions.ts";
import { repointReferences } from "./reference-write.ts";
import { CATEGORY_REFERENCES } from "./references.ts";

export type MergeCategoriesInput = {
  sourceId: CategoryId;
  targetId: CategoryId;
  /** The numbers the preview showed (`previewCategoryMerge`). */
  expected: CategoryMergeCounts;
};

export type MergeCategoriesResult =
  | ({ ok: true } & CategoryMergeCounts)
  | Extract<CategoryMergeRefused, { reason: "kind-mixes-splits" }>
  | { ok: false; reason: Exclude<CategoryMergeRefusal, "kind-mixes-splits"> | "count-changed" };

/** The rows with the label `label` (none for null). */
function withLabel(column: AnyPgColumn, label: string | null): SQL {
  return label === null ? isNull(column) : eq(column, label);
}

/**
 * Merges the category `sourceId` into the category `targetId` when the merge
 * still does what the preview showed (`expected`), and deletes the source.
 * Gives the numbers of the merge.
 */
export async function mergeCategories(
  db: NodePgDatabase,
  input: MergeCategoriesInput,
): Promise<MergeCategoriesResult> {
  const { sourceId, targetId } = input;
  if (sourceId === targetId) {
    return { ok: false, reason: "same-category" };
  }
  return db.transaction(async (tx): Promise<MergeCategoriesResult> => {
    const locked = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        inArray(
          transactions.id,
          tx
            .select({ id: transactionParts.transactionId })
            .from(transactionParts)
            .where(eq(transactionParts.categoryId, sourceId)),
        ),
      )
      .orderBy(asc(transactions.id))
      .for("update");

    const [placed] = await tx
      .select({ parentId: categories.parentId })
      .from(categories)
      .where(eq(categories.id, sourceId));
    if (placed === undefined) {
      return { ok: false, reason: "not-found" };
    }
    const group = or(
      eq(categories.id, targetId),
      placed.parentId === null
        ? isNull(categories.parentId)
        : eq(categories.parentId, placed.parentId),
    );
    await tx
      .select({ id: categories.id })
      .from(categories)
      .where(group)
      .orderBy(asc(categories.id))
      .for("update");
    // Read again after the lock, which does not see a sibling another write
    // added while this one waited.
    const rows = await tx
      .select({
        id: categories.id,
        parentId: categories.parentId,
        name: categories.name,
        kind: categories.kind,
        type: categories.type,
        builtinRole: categories.builtinRole,
        position: categories.position,
      })
      .from(categories)
      .where(group);
    const source = rows.find((row) => row.id === sourceId);
    const target = rows.find((row) => row.id === targetId);
    // The source is not among its siblings when it was moved before the lock.
    if (source === undefined || target === undefined || source.parentId !== placed.parentId) {
      return { ok: false, reason: "not-found" };
    }
    const refusal = categoryMergeRefusal(
      { ...source, children: await countChildren(tx, sourceId) },
      { ...target, children: await countChildren(tx, targetId) },
    );
    if (refusal !== null) {
      return { ok: false, reason: refusal };
    }
    // The transactions of the source are locked, and the other categories of
    // their parts are locked by any write that changes those parts.
    const kindProblem = await mergeKindProblem(tx, source, target);
    if (kindProblem !== null) {
      return kindProblem;
    }

    // A part put in the source before its lock, on a transaction not locked,
    // is not among the locked; the count under the lock sees it.
    const plan = await categoryMergePlan(tx, source, target);
    const holders = await tx
      .selectDistinct({ id: transactionParts.transactionId })
      .from(transactionParts)
      .where(eq(transactionParts.categoryId, sourceId));
    const lockedIds = new Set(locked.map((row) => row.id));
    if (
      holders.some((row) => !lockedIds.has(row.id)) ||
      !sameCategoryMergeCounts(plan.counts, input.expected)
    ) {
      return { ok: false, reason: "count-changed" };
    }

    // The labels first, while the rows still point at the source.
    for (const { from, to } of plan.relabels) {
      await tx
        .update(transactionParts)
        .set({ label: to, updatedAt: sql`now()` })
        .where(
          and(eq(transactionParts.categoryId, sourceId), withLabel(transactionParts.label, from)),
        );
      await tx
        .update(legacyClassificationResults)
        .set({ label: to })
        .where(
          and(
            eq(legacyClassificationResults.categoryId, sourceId),
            withLabel(legacyClassificationResults.label, from),
          ),
        );
    }
    if (locked.length > 0) {
      await tx
        .update(transactions)
        .set({ updatedAt: NEXT_VERSION })
        .where(uuidIn(transactions.id, lockedIds));
    }
    await repointReferences(tx, CATEGORY_REFERENCES, {
      sourceId,
      targetId,
      relabels: plan.legacyMapRelabels,
      labelOf: plan.labelOf,
    });
    await tx.delete(categories).where(eq(categories.id, sourceId));
    await renumberSiblings(
      tx,
      withoutItem(
        rows
          .filter((row) => row.parentId === source.parentId)
          .sort((a, b) => a.position - b.position)
          .map((row) => row.id),
        sourceId,
      ),
    );

    await appendHistoryEntry(tx, {
      kind: "category_merged",
      source: "manual",
      transactionId: null,
      details: {
        sourceId,
        targetId,
        removedName: source.name,
        parts: plan.counts.parts,
        legacyResults: plan.counts.legacyResults,
        labelsAssigned: plan.counts.labelsAssigned,
        labelsUnified: plan.counts.labelsUnified,
        kindChanged:
          source.kind === target.kind ? null : { before: source.kind, after: target.kind },
        // Only for a source with items of budgets, as entries written before had none.
        ...(plan.counts.budgetItems === 0
          ? {}
          : {
              budgetItems: plan.counts.budgetItems,
              budgetItemsJoined: plan.counts.budgetItemsJoined,
            }),
        ...(plan.counts.fixedPlanTerms === 0 ? {} : { fixedPlanTerms: plan.counts.fixedPlanTerms }),
        ...(plan.counts.fixedPlanMatches === 0
          ? {}
          : { fixedPlanMatches: plan.counts.fixedPlanMatches }),
        // Only for a source with rules not deleted; the deleted ones move too, uncounted.
        ...(plan.counts.classificationRules === 0
          ? {}
          : { classificationRules: plan.counts.classificationRules }),
      },
    });
    return { ok: true, ...plan.counts };
  });
}
