// What the history keeps of a transaction that is deleted: its account, its
// booking date, its amount in the currency of its account and its parts, never
// its description or comment (`transaction_deleted`), and, when it paid an
// occurrence of a fixed item of the plan, the match its deletion breaks (the
// item and the due date; the match goes with the transaction, `ON DELETE
// CASCADE`, and the occurrence is expected again), and the tags it had, whose
// links go with it too. Shared by the deletion
// of a transaction added by hand (`deleteManualTransaction` in
// `manual-write.ts`) and its replacement by a transaction of a bank
// (`resolveHeldRecord` in `src/lib/banking/held-record-write.ts`), so both
// entries keep the same snapshot.
//
// Writes nothing: it reads inside the database transaction of the write that
// deletes it, after the write has locked the transaction row, and locks the
// tags of the transaction (`FOR KEY SHARE`), so none of them is deleted
// before the entry that names them is there. Loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { asc, eq } from "drizzle-orm";

import { accounts, fixedPlanMatches, transactionParts, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { HistoryDetails, PartSnapshot } from "../history/entries.ts";
import type { TransactionId } from "../ids.ts";
import { lockTagsOfTransaction } from "../tags/queries.ts";

/** A transaction about to be deleted, with its origin, which the write checks first. */
export type DeletedTransactionSnapshot = {
  origin: (typeof transactions.$inferSelect)["origin"];
  details: HistoryDetails<"transaction_deleted">;
};

/**
 * The snapshot of the transaction `transactionId` for its deletion entry, or
 * null when there is no such transaction. The parts in the order they were
 * written.
 */
export async function deletedTransactionSnapshot(
  tx: DbTransaction,
  transactionId: TransactionId,
): Promise<DeletedTransactionSnapshot | null> {
  const [transaction] = await tx
    .select({
      origin: transactions.origin,
      accountId: transactions.accountId,
      bookingDate: transactions.bookingDate,
      amountMinor: transactions.amountMinor,
      currency: accounts.currency,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(eq(transactions.id, transactionId));
  if (transaction === undefined) {
    return null;
  }
  const parts: PartSnapshot[] = await tx
    .select({
      categoryId: transactionParts.categoryId,
      amountMinor: transactionParts.amountMinor,
      label: transactionParts.label,
      reportingClass: transactionParts.reportingClass,
      approved: transactionParts.approved,
    })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, transactionId))
    .orderBy(asc(transactionParts.id));
  const [match] = await tx
    .select({ itemId: fixedPlanMatches.itemId, dueDate: fixedPlanMatches.dueDate })
    .from(fixedPlanMatches)
    .where(eq(fixedPlanMatches.transactionId, transactionId));
  const tagIds = await lockTagsOfTransaction(tx, transactionId);
  const { origin, ...snapshot } = transaction;
  return {
    origin,
    details: {
      ...snapshot,
      parts,
      ...(match === undefined ? {} : { fixedPlanMatch: match }),
      ...(tagIds.length === 0 ? {} : { tagIds }),
    },
  };
}
