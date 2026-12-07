// Moves transactions to another account of the same currency. One rule for
// every way a transaction gets another account: many at once from the list
// (`moveTransactionsToAccount`), and one in the settings card of a transaction
// (`updateTransactionSettings` in `settings-write.ts`), which calls the core
// of the move (`moveLockedTransactions`) in its own database transaction, so
// the account is saved together with the other settings or not at all.
//
// Only the account changes. A transaction that takes its reporting scope and
// person from its account takes them from the new one; a scope or person set
// on the transaction by hand stays. The parts and the classification state
// stay as they were. The version of every moved transaction moves on in the
// same update that moves it, and each moved transaction gets its own history
// entry (`transaction_account_changed`), appended in batches; when the move
// covers several transactions, the entries share a batch ID the database gives
// (`SELECT uuidv7()`), as every new ID. A transaction already on the target
// account is left as it was and counted apart.
//
// Locks are taken in one order by every write that touches many transactions
// and a record of the catalog: the transaction rows first (`FOR UPDATE`, by
// ascending ID), then the target account (`FOR SHARE`, enough to keep its
// currency until the end), and last the set is counted again under the locks.
// The confirmation page counts the set when it is shown and the form sends
// that count back: a set that grew or shrank in between is refused
// (`count-changed`), as is one whose transactions are not all in the currency
// of the target account (`currency-mismatch`); a refusal writes nothing.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { asc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { accounts, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { uuidIn } from "../db/uuid-any.ts";
import type { NewHistoryEntry } from "../history/entries.ts";
import { appendHistoryEntries } from "../history/write.ts";
import {
  type AccountId,
  type HistoryBatchId,
  HistoryBatchIdSchema,
  type TransactionId,
} from "../ids.ts";
import type { MoveSelection } from "./move-selection.ts";
import { filteredTransactionIds } from "./queries.ts";
import { NEXT_VERSION } from "./transaction-version-write.ts";

/** Why the core of a move did not move: no such account, or another currency. */
export type MoveRefusal = "account-not-found" | "currency-mismatch";

export type MoveLockedResult =
  | { ok: true; moved: number; alreadyThere: number }
  | { ok: false; reason: MoveRefusal };

/** One of the transactions `ids`, in a single parameter however many there are. */
function idIn(ids: readonly TransactionId[]): SQL {
  return uuidIn(transactions.id, ids);
}

/**
 * Moves the transactions `ids`, which the caller has locked `FOR UPDATE`, to
 * the account `targetAccountId`, in the open database transaction `tx`. Locks
 * the account `FOR SHARE`, refuses when it is missing or when any of the
 * transactions is in another currency, and otherwise moves those not on it yet
 * in one update that moves their versions too, with one history entry each.
 * The entries carry `batchId` when more than one transaction moves; one moved
 * transaction is a decision about itself alone.
 */
export async function moveLockedTransactions(
  tx: DbTransaction,
  ids: readonly TransactionId[],
  targetAccountId: AccountId,
  batchId: HistoryBatchId | null,
): Promise<MoveLockedResult> {
  const [target] = await tx
    .select({ currency: accounts.currency })
    .from(accounts)
    .where(eq(accounts.id, targetAccountId))
    .for("share");
  if (target === undefined) {
    return { ok: false, reason: "account-not-found" };
  }
  const rows =
    ids.length === 0
      ? []
      : await tx
          .select({
            id: transactions.id,
            accountId: transactions.accountId,
            currency: accounts.currency,
          })
          .from(transactions)
          .innerJoin(accounts, eq(accounts.id, transactions.accountId))
          .where(idIn(ids))
          .orderBy(asc(transactions.id));
  if (rows.some((row) => row.currency !== target.currency)) {
    return { ok: false, reason: "currency-mismatch" };
  }

  const moving = rows.filter((row) => row.accountId !== targetAccountId);
  if (moving.length > 0) {
    await tx
      .update(transactions)
      .set({ accountId: targetAccountId, updatedAt: NEXT_VERSION })
      .where(idIn(moving.map((row) => row.id)));
    const entryBatch = moving.length > 1 ? batchId : null;
    await appendHistoryEntries(
      tx,
      moving.map(
        (row): NewHistoryEntry => ({
          kind: "transaction_account_changed",
          source: "manual",
          transactionId: row.id,
          batchId: entryBatch,
          details: { fromAccountId: row.accountId, toAccountId: targetAccountId },
        }),
      ),
    );
  }
  return { ok: true, moved: moving.length, alreadyThere: rows.length - moving.length };
}

export type MoveTransactionsInput = {
  selection: MoveSelection;
  targetAccountId: AccountId;
  /** The number of transactions the confirmation showed: the whole set, those already on the account too. */
  expectedCount: number;
};

export type MoveTransactionsResult =
  | { ok: true; moved: number; alreadyThere: number }
  | {
      ok: false;
      reason: MoveRefusal | "count-changed" | "nothing-selected";
    };

/** Same members, in any order. */
function sameSet(a: readonly TransactionId[], b: readonly TransactionId[]): boolean {
  const set = new Set(a);
  return a.length === b.length && set.size === new Set(b).size && b.every((id) => set.has(id));
}

/**
 * Locks the transactions of the selection `FOR UPDATE` by ascending ID and
 * gives their IDs. The set of filters is counted again under the locks: null
 * when it is no longer the set that was locked.
 */
async function lockSelection(
  tx: DbTransaction,
  selection: MoveSelection,
): Promise<TransactionId[] | null> {
  if ("ids" in selection) {
    const rows = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(idIn(selection.ids))
      .orderBy(asc(transactions.id))
      .for("update");
    return rows.map((row) => row.id);
  }
  const rows = await tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(inArray(transactions.id, filteredTransactionIds(selection.filters)))
    .orderBy(asc(transactions.id))
    .for("update");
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

/** A new batch ID from the database, as every new ID. */
async function newBatchId(tx: DbTransaction): Promise<HistoryBatchId> {
  const result = await tx.execute<{ id: string }>(sql`SELECT uuidv7()::text AS id`);
  return HistoryBatchIdSchema.parse(result.rows[0].id);
}

/**
 * Moves the transactions of the selection, chosen by ID or every one of the
 * filters, to the account `targetAccountId`, when there are exactly
 * `expectedCount` of them. Refuses an empty selection (`nothing-selected`), a
 * set of another size (`count-changed`), a missing account and another
 * currency; a refusal writes nothing.
 */
export async function moveTransactionsToAccount(
  db: NodePgDatabase,
  input: MoveTransactionsInput,
): Promise<MoveTransactionsResult> {
  if ("ids" in input.selection && input.selection.ids.length === 0) {
    return { ok: false, reason: "nothing-selected" };
  }
  return db.transaction(async (tx): Promise<MoveTransactionsResult> => {
    const locked = await lockSelection(tx, input.selection);
    if (locked === null || locked.length !== input.expectedCount) {
      return { ok: false, reason: "count-changed" };
    }
    if (locked.length === 0) {
      return { ok: false, reason: "nothing-selected" };
    }
    return moveLockedTransactions(tx, locked, input.targetAccountId, await newBatchId(tx));
  });
}
