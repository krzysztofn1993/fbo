// What becomes of the current suggestion of a transaction when the
// transaction gets parts otherwise than from a run of the suggestions: in an
// approval of a category (`approveCategoryInTx`, which an approved suggestion,
// a proposal of the chat and the form of the details all go through) and in a
// saved split (`saveSplit`), right after their writes. A suggestion with the
// target approved becomes `approved`; any other, and a conflict, becomes
// `overridden`. The suggestion is no decision about data, so this appends no
// entry: the write of the parts appends its own.
//
// The suggestion row is the last lock of the write (transactions → categories
// → rules → proposals of the chat → suggestions), so it is taken here, after
// the write locked its transaction and category.
//
// Loaded by the database tests, so it imports only packages and relative
// `.ts` paths.

import { and, eq, inArray, sql } from "drizzle-orm";

import { categorySuggestions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { TransactionId } from "../ids.ts";
import { sameTarget, type Target } from "../rules/target.ts";

/**
 * Ends the current suggestion (pending, or a conflict) of the transaction
 * `transactionId`, locked by the caller, which has just written its parts:
 * `approved` when `approved` is its target, else `overridden` (`approved`
 * null for parts other than one approved target, such as a split). Gives the
 * status it set, or null without a current suggestion.
 */
export async function settleCategorySuggestion(
  tx: DbTransaction,
  transactionId: TransactionId,
  approved: Target | null,
): Promise<"approved" | "overridden" | null> {
  const [current] = await tx
    .select({
      id: categorySuggestions.id,
      status: categorySuggestions.status,
      categoryId: categorySuggestions.categoryId,
      label: categorySuggestions.label,
      reportingClass: categorySuggestions.reportingClass,
    })
    .from(categorySuggestions)
    .where(
      and(
        eq(categorySuggestions.transactionId, transactionId),
        inArray(categorySuggestions.status, ["pending", "conflict"]),
      ),
    )
    .for("update");
  if (current === undefined) {
    return null;
  }
  const status =
    approved !== null &&
    current.status === "pending" &&
    current.categoryId !== null &&
    current.reportingClass !== null &&
    sameTarget(approved, {
      categoryId: current.categoryId,
      label: current.label,
      reportingClass: current.reportingClass,
    })
      ? "approved"
      : "overridden";
  await tx
    .update(categorySuggestions)
    .set({ status, decidedAt: sql`now()` })
    .where(eq(categorySuggestions.id, current.id));
  return status;
}
