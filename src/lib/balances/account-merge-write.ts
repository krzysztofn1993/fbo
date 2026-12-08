// The stored opening balances in a merge of one account into another: the
// function of the `custom` rule of `opening_balances.account_id` in the
// registry of references (`ACCOUNT_REFERENCES` in
// `src/lib/catalog/references.ts`), which `repointReferences` calls inside the
// database transaction of `mergeAccounts`. The rule:
//
// - A month with a stored balance on both accounts: the balance of the account
//   that stays (the target) becomes the sum of the two, moved over from the
//   old version only when both were (as the migration sums the balances of
//   accounts it merges), otherwise entered by hand, with no computed balance
//   remembered; the balance of the account that goes away (the source) is
//   deleted.
// - A month with a stored balance on the source only: the balance is deleted,
//   not moved over; the month of the target is computed from its own balances.
// - A month with a stored balance on the target only: it stays as it is.
//   After the merge its computed balance takes the transactions of both
//   accounts, so a difference to the computed balance remembered with it
//   comes back as one that needs attention.
//
// The trace of migrated balances (`legacy_opening_balance_sources`) is tied
// to the account and month, not to a row of a balance, and moves to the
// target by its own `repoint` rule.
//
// It records no decision itself: the merge appends one `account_merged` entry
// with the numbers of balances summed and deleted
// (`accountMergeBalanceCounts`, `account-merge-counts.ts`), which it counts
// under its locks before it calls this.
//
// Takes an open database transaction and is loaded by the database tests and
// the registry of references, so it imports only packages and relative `.ts`
// paths.

import { and, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { MergedRecords } from "../catalog/references.ts";
import { openingBalances } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { AccountIdSchema } from "../ids.ts";

/** The stored balances of the source, apart from those of the target. */
const sourceBalances = alias(openingBalances, "source_balances");

/**
 * Merges the stored opening balances of the account `sourceId` into those of
 * the account `targetId` by the rule above, inside the open transaction `tx`
 * of the merge, and gives how many balances of the source the target took
 * (summed into its own); none points at the source afterwards. The caller
 * holds the locks of both accounts, which every write of a balance takes
 * first.
 */
export async function mergeOpeningBalances(
  tx: DbTransaction,
  records: MergedRecords,
): Promise<number> {
  // The registry gives the IDs of any record; these are of accounts.
  const sourceId = AccountIdSchema.parse(records.sourceId);
  const targetId = AccountIdSchema.parse(records.targetId);
  const summed = await tx
    .update(openingBalances)
    .set({
      amountMinor: sql`${openingBalances.amountMinor} + ${sourceBalances.amountMinor}`,
      source: sql`(case
        when ${openingBalances.source} = 'migrated' and ${sourceBalances.source} = 'migrated'
          then 'migrated'
        else 'manual'
      end)::opening_balance_source`,
      keptComputedMinor: null,
      updatedAt: sql`now()`,
    })
    .from(sourceBalances)
    .where(
      and(
        eq(openingBalances.accountId, targetId),
        eq(sourceBalances.accountId, sourceId),
        eq(sourceBalances.monthStart, openingBalances.monthStart),
      ),
    );
  await tx.delete(openingBalances).where(eq(openingBalances.accountId, sourceId));
  return summed.rowCount ?? 0;
}
