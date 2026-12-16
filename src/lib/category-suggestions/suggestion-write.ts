// The decisions about one suggestion of a category on the details of its
// transaction: approved, which is the approval of a category of
// `classification-write.ts` with the target of the suggestion, recorded with
// the source of the suggestion; or rejected, which changes no financial data
// and records no decision, and keeps the same suggestion from coming back.
//
// The locks follow the order of every write of transactions: the transaction
// first, then the category (`partCategoryLabel`, `FOR KEY SHARE`), then the
// suggestion row. A run of the suggestions (`apply-write.ts`) takes the lock
// of the transaction too, so it never writes a suggestion while one of these
// decides about it.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { eq, exists, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { QueryBuilder } from "drizzle-orm/pg-core";

import { categorySuggestions, transactionParts, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { CategorySuggestionId, TransactionId } from "../ids.ts";
import { sameTarget, type Target } from "../rules/target.ts";
import {
  type ApprovalFailure,
  approveCategoryInTx,
} from "../transactions/classification-write.ts";
import { partCategoryLabel } from "../transactions/part-category.ts";
import { lockTransaction } from "../transactions/transaction-version-write.ts";

export type ApproveSuggestionInput = {
  suggestionId: CategorySuggestionId;
  /** The version of the transaction the details were shown with; any other is stale. */
  version: string;
  /**
   * The target the page showed (the list does); a suggestion with another
   * target (`sameTarget`) is refused as `target-changed`. Without it, the
   * stored target is approved, as on the details.
   */
  expected?: Target;
};

/**
 * Why an approval of a suggestion wrote nothing: the suggestion is gone, it
 * or its transaction changed since the page was shown (`stale`), it is
 * decided or a conflict (`not-pending`), its target is not the one the page
 * showed (`target-changed`), its category no longer takes its label
 * (`category-changed`), or the approval refused.
 */
export type ApproveSuggestionFailure =
  | ApprovalFailure
  | "not-pending"
  | "target-changed"
  | "category-changed";

export type ApproveSuggestionResult =
  | { ok: true }
  | { ok: false; reason: ApproveSuggestionFailure };

/** The suggestion row as the decisions read it. */
async function readSuggestion(tx: DbTransaction, id: CategorySuggestionId) {
  const [row] = await tx
    .select({
      transactionId: categorySuggestions.transactionId,
      transactionVersion: categorySuggestions.transactionVersion,
      source: categorySuggestions.source,
      status: categorySuggestions.status,
      categoryId: categorySuggestions.categoryId,
      label: categorySuggestions.label,
      reportingClass: categorySuggestions.reportingClass,
    })
    .from(categorySuggestions)
    .where(eq(categorySuggestions.id, id));
  return row;
}

/** Whether the transaction has parts. */
async function hasParts(tx: DbTransaction, transactionId: TransactionId): Promise<boolean> {
  const [row] = await tx
    .select({
      present: exists(
        new QueryBuilder()
          .select({ one: sql`1` })
          .from(transactionParts)
          .where(eq(transactionParts.transactionId, transactionId)),
      ),
    })
    .from(transactions)
    .where(eq(transactions.id, transactionId));
  return row?.present === true;
}

/**
 * Approves the pending suggestion `suggestionId`: one approved part for the
 * whole amount in its category, with its label and class, through
 * `approveCategoryInTx`, whose entry carries `suggestion: { source }` with the
 * source `manual`, and which ends the suggestion as `approved`. Refused,
 * writing nothing, when the suggestion is not there (`not-found`), is no
 * longer pending (`not-pending`), when the transaction is at another version
 * than `version`, the suggestion was written at another one or the
 * transaction has parts (`stale`), its target is not `expected` when given
 * (`target-changed`), or the target no longer fits its category.
 */
export async function approveCategorySuggestion(
  db: NodePgDatabase,
  input: ApproveSuggestionInput,
): Promise<ApproveSuggestionResult> {
  return db.transaction(async (tx): Promise<ApproveSuggestionResult> => {
    // 1. The suggestion without a lock, for its transaction.
    const read = await readSuggestion(tx, input.suggestionId);
    if (read === undefined) {
      return { ok: false, reason: "not-found" };
    }

    // 2. The transaction, locked, at the version of the page.
    const locked = await lockTransaction(tx, read.transactionId, input.version);
    if ("reason" in locked) {
      return { ok: false, reason: locked.reason };
    }

    // Read again after the lock: every decision about the suggestion holds it.
    const suggestion = await readSuggestion(tx, input.suggestionId);
    if (suggestion === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (suggestion.status !== "pending") {
      return { ok: false, reason: "not-pending" };
    }
    if (
      suggestion.transactionVersion !== input.version ||
      (await hasParts(tx, suggestion.transactionId))
    ) {
      return { ok: false, reason: "stale" };
    }
    if (suggestion.categoryId === null || suggestion.reportingClass === null) {
      // A pending suggestion always has a target (`category_suggestions_target_check`).
      throw new Error("A pending suggestion has no target.");
    }
    if (
      input.expected !== undefined &&
      !sameTarget(input.expected, {
        categoryId: suggestion.categoryId,
        label: suggestion.label,
        reportingClass: suggestion.reportingClass,
      })
    ) {
      // The suggestion changed since the page showed it: approve only what was seen.
      return { ok: false, reason: "target-changed" };
    }

    // 3. The category, locked, with the label in its spelling.
    const category = await partCategoryLabel(tx, suggestion.categoryId, suggestion.label);
    if (!category.ok) {
      return category;
    }
    if (suggestion.label !== null && category.label === null) {
      // The labels of the category were turned off: the approval would drop the label.
      return { ok: false, reason: "category-changed" };
    }

    // 4. The suggestion row, the last lock.
    await tx
      .select({ id: categorySuggestions.id })
      .from(categorySuggestions)
      .where(eq(categorySuggestions.id, input.suggestionId))
      .for("update");

    const result = await approveCategoryInTx(
      tx,
      {
        transactionId: suggestion.transactionId,
        version: input.version,
        categoryId: suggestion.categoryId,
        label: suggestion.label,
        reportingClass: suggestion.reportingClass,
      },
      { source: "manual", batchId: null, suggestion: { source: suggestion.source } },
    );
    return result.ok ? { ok: true } : result;
  });
}

export type RejectSuggestionResult =
  | { ok: true }
  | { ok: false; reason: "not-found" | "not-pending" };

/**
 * Rejects the pending suggestion `suggestionId`, current or stale: it becomes
 * `rejected`, and no later run gives the same suggestion again. Writes no
 * financial data and no history entry. Refused as `not-found` and
 * `not-pending` (decided, or a conflict).
 */
export async function rejectCategorySuggestion(
  db: NodePgDatabase,
  { suggestionId }: { suggestionId: CategorySuggestionId },
): Promise<RejectSuggestionResult> {
  return db.transaction(async (tx): Promise<RejectSuggestionResult> => {
    const read = await readSuggestion(tx, suggestionId);
    if (read === undefined) {
      return { ok: false, reason: "not-found" };
    }
    // The transaction, so no run writes a suggestion of it meanwhile; it does
    // not change.
    await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.id, read.transactionId))
      .for("no key update");
    const [locked] = await tx
      .select({ status: categorySuggestions.status })
      .from(categorySuggestions)
      .where(eq(categorySuggestions.id, suggestionId))
      .for("update");
    if (locked === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (locked.status !== "pending") {
      return { ok: false, reason: "not-pending" };
    }
    await tx
      .update(categorySuggestions)
      .set({ status: "rejected", decidedAt: sql`now()` })
      .where(eq(categorySuggestions.id, suggestionId));
    return { ok: true };
  });
}
