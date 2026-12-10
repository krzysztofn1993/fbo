// Merges one account into another of the same currency: every row that points
// at the account that goes away (the source), its transactions, the old
// accounts of the previous version it was made from and the trace of its
// migrated opening balances, moves to the account that stays (the target) by
// the rules of `ACCOUNT_REFERENCES`, and the source is deleted. Its stored
// opening balances are summed into those of the target in the months both
// have one and deleted in the others (`mergeOpeningBalances` in
// `src/lib/balances/account-merge-write.ts`). The type, scope and person of the two accounts may differ: a
// transaction with a reporting scope or person set by hand keeps it, every
// other one takes those of the target from then on, as in a move to another
// account. The version of every transaction moved moves on.
//
// The merge is one decision about the accounts, not about each transaction:
// it appends one history entry (`account_merged`) with the numbers of rows it
// moved, of opening balances it summed and deleted, and a snapshot of the
// name of the source, which is gone, and no entry
// for each transaction. The history shows the target in place of the source
// from then on (`listMergeRedirects` in `src/lib/history/queries.ts`).
//
// Locks follow the order every write that touches many transactions and a
// record of the catalog takes: the transactions of the source first
// (`FOR UPDATE`, by ascending ID), then both accounts (`FOR UPDATE`, by
// ascending ID, so two merges of the same pair never wait for each other in
// opposite order), and last the numbers of the preview are counted again
// under the locks. The merge page sends the numbers it showed: a merge whose
// numbers differ now (a transaction moved to the source or approved, or an
// opening balance of either account stored or deleted, in between) is refused with `count-changed`, as are a missing account and
// accounts of two currencies; a refusal writes nothing. The connections to
// banks refuse a merge of two accounts that both download from a bank
// (`bank-mapped-both`) or that both know the same operation of a bank
// (`bank-entry-conflict`); an account of a bank assigned to the source alone
// moves to the target with the other references, and the entry counts it
// (`bankMappingsMoved`). The terms of fixed items of the plan on the source
// move to the target too, and the entry counts them when there are any
// (`fixedPlanTerms`); one added in between is a changed number.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { asc, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  accounts,
  bankConnectionAccounts,
  fixedPlanItemTerms,
  legacyAccountMap,
  transactions,
} from "../db/schema.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { AccountId } from "../ids.ts";
import { NEXT_VERSION } from "../transactions/transaction-version-write.ts";
import {
  type AccountMergeCounts,
  type AccountMergeRefusal,
  accountMergeBankRefusal,
  accountMergeCounts,
  sameMergeCounts,
} from "./merge-queries.ts";
import { repointReferences } from "./reference-write.ts";
import { ACCOUNT_REFERENCES } from "./references.ts";

export type MergeAccountsInput = {
  sourceId: AccountId;
  targetId: AccountId;
  /** The numbers the preview showed (`previewAccountMerge`). */
  expected: AccountMergeCounts;
};

export type MergeAccountsResult =
  | { ok: true; transactions: number; legacyMapRows: number }
  | { ok: false; reason: AccountMergeRefusal | "count-changed" };

/**
 * Merges the account `sourceId` into the account `targetId` when the merge
 * still does what the preview showed (`expected`), and deletes the source.
 * Gives the numbers of transactions and old accounts moved.
 */
export async function mergeAccounts(
  db: NodePgDatabase,
  input: MergeAccountsInput,
): Promise<MergeAccountsResult> {
  const { sourceId, targetId } = input;
  if (sourceId === targetId) {
    return { ok: false, reason: "same-account" };
  }
  return db.transaction(async (tx): Promise<MergeAccountsResult> => {
    const locked = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.accountId, sourceId))
      .orderBy(asc(transactions.id))
      .for("update");

    const rows = await tx
      .select({
        id: accounts.id,
        name: accounts.name,
        currency: accounts.currency,
        reportingScope: accounts.reportingScope,
        personId: accounts.personId,
      })
      .from(accounts)
      .where(inArray(accounts.id, [sourceId, targetId]))
      .orderBy(asc(accounts.id))
      .for("update");
    const source = rows.find((row) => row.id === sourceId);
    const target = rows.find((row) => row.id === targetId);
    if (source === undefined || target === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (source.currency !== target.currency) {
      return { ok: false, reason: "currency-mismatch" };
    }
    const bankRefusal = await accountMergeBankRefusal(tx, sourceId, targetId);
    if (bankRefusal !== null) {
      return { ok: false, reason: bankRefusal };
    }
    // A transaction moved to the source before its lock is not among those
    // locked; the count under the lock sees it.
    const counts = await accountMergeCounts(tx, source, target);
    if (counts.transactions !== locked.length || !sameMergeCounts(counts, input.expected)) {
      return { ok: false, reason: "count-changed" };
    }

    if (locked.length > 0) {
      await tx
        .update(transactions)
        .set({ updatedAt: NEXT_VERSION })
        .where(
          sql`${transactions.id} = any(${sql.param(locked.map((row) => row.id))}::uuid[])`,
        );
    }
    const repointed = await repointReferences(tx, ACCOUNT_REFERENCES, { sourceId, targetId });
    const rowsOf = (column: (typeof ACCOUNT_REFERENCES)[number]["column"]) =>
      repointed.find((item) => item.column === column)?.rows ?? 0;
    await tx.delete(accounts).where(eq(accounts.id, sourceId));

    const moved = {
      transactions: rowsOf(transactions.accountId),
      legacyMapRows: rowsOf(legacyAccountMap.accountId),
    };
    const bankMappingsMoved = rowsOf(bankConnectionAccounts.accountId);
    const fixedPlanTerms = rowsOf(fixedPlanItemTerms.accountId);
    await appendHistoryEntry(tx, {
      kind: "account_merged",
      source: "manual",
      transactionId: null,
      details: {
        sourceId,
        targetId,
        removedName: source.name,
        ...moved,
        openingBalancesSummed: counts.openingBalancesSummed,
        openingBalancesDropped: counts.openingBalancesDropped,
        // Only when the source had any: an account of a bank of a deleted
        // connection, or one of a live connection while the target had none.
        ...(bankMappingsMoved > 0 ? { bankMappingsMoved } : {}),
        // Only when the source had any, as the items of budgets of a merge of categories.
        ...(fixedPlanTerms > 0 ? { fixedPlanTerms } : {}),
        // Only when rules not deleted were narrowed to the source; the deleted
        // ones move too, uncounted.
        ...(counts.classificationRules > 0
          ? { classificationRules: counts.classificationRules }
          : {}),
      },
    });
    return { ok: true, ...moved };
  });
}
