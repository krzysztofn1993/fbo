// The lock and the recount of a selection of the list (`MoveSelection`),
// shared by the decisions about many transactions at once: the move to another
// account (`account-move-write.ts`) and the change of their tags
// (`src/lib/tags/transaction-tag-write.ts`). The rows are locked in one
// statement by ascending ID, before any other lock, so two such decisions
// never wait for each other in opposite order.
//
// Locks and reads only, inside the open database transaction of the write.
// Loaded by the database tests, so it imports only packages and relative `.ts`
// paths.

import { asc, inArray } from "drizzle-orm";

import { transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { uuidIn } from "../db/uuid-any.ts";
import type { TransactionId } from "../ids.ts";
import type { MoveSelection } from "./move-selection.ts";
import { filteredTransactionIds } from "./queries.ts";

/**
 * The strength of the lock: `update` for a write that changes the transactions
 * themselves, `no key update` for one that only decides something about them
 * and leaves their rows alone.
 */
export type SelectionLockStrength = "update" | "no key update";

/** Same members, in any order. */
function sameSet(a: readonly TransactionId[], b: readonly TransactionId[]): boolean {
  const set = new Set(a);
  return a.length === b.length && set.size === new Set(b).size && b.every((id) => set.has(id));
}

/**
 * Locks the transactions of the selection with `strength` by ascending ID and
 * gives their IDs. The set of filters is counted again under the locks: null
 * when it is no longer the set that was locked.
 */
export async function lockSelection(
  tx: DbTransaction,
  selection: MoveSelection,
  strength: SelectionLockStrength,
): Promise<TransactionId[] | null> {
  if ("ids" in selection) {
    const rows = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(uuidIn(transactions.id, selection.ids))
      .orderBy(asc(transactions.id))
      .for(strength);
    return rows.map((row) => row.id);
  }
  const rows = await tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(inArray(transactions.id, filteredTransactionIds(selection.filters)))
    .orderBy(asc(transactions.id))
    .for(strength);
  const locked = rows.map((row) => row.id);
  const filtered = filteredTransactionIds(selection.filters).as("filtered");
  const again = await tx.select({ id: filtered.id }).from(filtered);
  return sameSet(
    locked,
    again.map((row) => row.id),
  )
    ? locked
    : null;
}
