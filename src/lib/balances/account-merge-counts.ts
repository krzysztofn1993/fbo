// What a merge of one account into another does to the stored opening
// balances of the account that goes away (the source), for the preview of the
// merge page and for the merge itself, which counts the same numbers again
// under its locks (`accountMergeCounts` in `src/lib/catalog/merge-queries.ts`).
// The rule is that of `mergeOpeningBalances` (`account-merge-write.ts`): a
// month with a stored balance on both accounts sums them on the account that
// stays (the target), and a month with one on the source only loses it.
//
// Reads only. Takes the database handle, or an open transaction, as a
// parameter and is loaded by the database tests, so it imports only packages
// and relative `.ts` paths.

import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { alias } from "drizzle-orm/pg-core";

import { openingBalances } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { AccountId } from "../ids.ts";

export type AccountMergeBalanceCounts = {
  /** The months with a stored balance on both accounts, which the merge sums on the target. */
  openingBalancesSummed: number;
  /** The months with a stored balance on the source only, which the merge deletes. */
  openingBalancesDropped: number;
};

/** The stored balances of the target, apart from those of the source. */
const targetBalances = alias(openingBalances, "target_balances");

/**
 * What merging the account `sourceId` into the account `targetId` does to the
 * stored opening balances of `sourceId`. Takes an open transaction too, so
 * the merge counts under its own locks.
 */
export async function accountMergeBalanceCounts(
  db: NodePgDatabase | DbTransaction,
  records: { sourceId: AccountId; targetId: AccountId },
): Promise<AccountMergeBalanceCounts> {
  const [row] = await db
    .select({
      openingBalancesSummed: sql<number>`(count(*) filter (where ${targetBalances.id} is not null))::int`,
      openingBalancesDropped: sql<number>`(count(*) filter (where ${targetBalances.id} is null))::int`,
    })
    .from(openingBalances)
    .leftJoin(
      targetBalances,
      and(
        eq(targetBalances.accountId, records.targetId),
        eq(targetBalances.monthStart, openingBalances.monthStart),
      ),
    )
    .where(eq(openingBalances.accountId, records.sourceId));
  return row ?? { openingBalancesSummed: 0, openingBalancesDropped: 0 };
}
