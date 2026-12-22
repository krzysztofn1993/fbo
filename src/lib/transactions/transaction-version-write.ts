// The lock and the version of a transaction, shared by every write that
// changes a transaction or its parts: the approval, the split, the withdrawal
// (`classification-write.ts`), the settings of a transaction
// (`settings-write.ts`) and the move to another account
// (`account-move-write.ts`, which moves the version of many transactions in
// the same update that moves them, with `NEXT_VERSION`).
//
// A write first locks the transaction row (`SELECT … FOR UPDATE`) and compares
// its version, so of two concurrent writes from the same version only the
// first passes, and the second gets `stale`. The version is `updated_at` of the
// transaction in microseconds since the epoch, as text, read and compared in
// SQL (`transactionVersion`): a JavaScript Date would drop the microseconds. A
// write that changed something moves the version on (`touchTransaction`), so a
// form shown before it stops matching. A write that also locks rows of the
// catalog (a person, an account, a category) takes them after the transaction,
// never before, so two writes never wait for each other in opposite order.
//
// One exception: the tags of a transaction (`src/lib/tags/`) are written without
// moving its version. They change neither its fields nor its parts, so what was
// read with the version still holds: moving it would put a pending proposal of
// the chat out of date, hide a suggestion of a category until its next run and
// refuse a form open in another tab, all for a mark that decides nothing about
// them. Such a write locks the row `FOR NO KEY UPDATE` instead and saves one
// tag at a time or exactly the tags added or removed, so repeating it changes
// nothing.
//
// Neither function records a decision: each is a part of a write that appends
// its own history entry.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { eq, sql } from "drizzle-orm";

import { transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { TransactionId } from "../ids.ts";
import { transactionVersion } from "./approval-sql.ts";

/**
 * Locks the transaction row and compares its version in SQL. Gives the amount,
 * or the reason to stop: `not-found` or `stale`.
 */
export async function lockTransaction(
  tx: DbTransaction,
  transactionId: TransactionId,
  version: string,
): Promise<{ amountMinor: bigint } | { reason: "not-found" | "stale" }> {
  const [row] = await tx
    .select({
      amountMinor: transactions.amountMinor,
      current: sql<boolean>`${transactionVersion} = ${version}::text`,
    })
    .from(transactions)
    .where(eq(transactions.id, transactionId))
    .for("update");
  if (row === undefined) {
    return { reason: "not-found" };
  }
  return row.current ? { amountMinor: row.amountMinor } : { reason: "stale" };
}

/**
 * The next version of a transaction, for the `updated_at` of an update: `now()`,
 * or one microsecond past the previous version when the clock has not moved
 * past it, so a write always changes the version and never takes it back.
 */
export const NEXT_VERSION = sql`greatest(now(), ${transactions.updatedAt} + interval '1 microsecond')`;

/** Moves the version of the transaction on (`NEXT_VERSION`). */
export async function touchTransaction(
  tx: DbTransaction,
  transactionId: TransactionId,
): Promise<void> {
  await tx
    .update(transactions)
    .set({ updatedAt: NEXT_VERSION })
    .where(eq(transactions.id, transactionId));
}
