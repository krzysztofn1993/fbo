// What a merge of one account into another would do, for the preview of the
// merge page and for the merge itself, which counts the same numbers again
// under its locks and refuses when they differ from those the preview showed.
//
// A merge moves every transaction of the account that goes away (the source)
// to the account that stays (the target), as a move to another account does
// (`account-move-write.ts`): a transaction with a reporting scope or person set
// by hand keeps it, every other one takes the scope and person of the target.
// Only the effective scope of an approved transaction changes the totals of
// the month overview.
//
// Reads only. Takes the database handle, or an open transaction, as a
// parameter and is loaded by the database tests, so it imports only packages
// and relative `.ts` paths.

import { eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { AccountId } from "../ids.ts";
import {
  classificationStateColumn,
  classificationStates,
} from "../transactions/classification-state-sql.ts";
import { type AccountListItem, getAccount } from "./queries.ts";

/** An account of a merge, as far as the merge changes its transactions. */
export type MergedAccount = Pick<AccountListItem, "id" | "reportingScope" | "personId">;

/** What a merge does to the transactions of the source. */
export type AccountMergeCounts = {
  /** Every transaction of the source, all of which move to the target. */
  transactions: number;
  /** The approved ones among them. */
  approved: number;
  /** Those that take another reporting scope from the target: no scope set by hand. */
  scopeChanges: number;
  /** The approved ones among them: their months change their totals. */
  approvedScopeChanges: number;
  /** Those that take another person from the target: no person set by hand. */
  personChanges: number;
};

/** Why two accounts cannot be merged. */
export type AccountMergeRefusal = "same-account" | "currency-mismatch" | "not-found";

/** An account of the preview, with what the page shows of it. */
export type AccountMergeSide = Pick<
  AccountListItem,
  "id" | "name" | "currency" | "reportingScope" | "personId" | "personName"
>;

export type AccountMergePreview =
  | { ok: true; source: AccountMergeSide; target: AccountMergeSide; counts: AccountMergeCounts }
  | { ok: false; reason: AccountMergeRefusal };

/**
 * What merging `source` into `target` does to the transactions of `source`.
 * Takes an open transaction too, so the merge counts under its own locks.
 */
export async function accountMergeCounts(
  db: NodePgDatabase | DbTransaction,
  source: MergedAccount,
  target: MergedAccount,
): Promise<AccountMergeCounts> {
  const approved = sql`${classificationStateColumn} = 'approved'`;
  const followsScope = sql`${transactions.reportingScopeOverride} is null`;
  const followsPerson = sql`${transactions.personOverrideId} is null`;
  const [row] = await db
    .select({
      transactions: sql<number>`count(*)::int`,
      approved: sql<number>`(count(*) filter (where ${approved}))::int`,
      followingScope: sql<number>`(count(*) filter (where ${followsScope}))::int`,
      approvedFollowingScope: sql<number>`(count(*) filter (where ${followsScope} and ${approved}))::int`,
      followingPerson: sql<number>`(count(*) filter (where ${followsPerson}))::int`,
    })
    .from(transactions)
    .innerJoin(classificationStates, eq(classificationStates.transactionId, transactions.id))
    .where(eq(transactions.accountId, source.id));
  const counted = row ?? {
    transactions: 0,
    approved: 0,
    followingScope: 0,
    approvedFollowingScope: 0,
    followingPerson: 0,
  };
  const scopeDiffers = source.reportingScope !== target.reportingScope;
  return {
    transactions: counted.transactions,
    approved: counted.approved,
    scopeChanges: scopeDiffers ? counted.followingScope : 0,
    approvedScopeChanges: scopeDiffers ? counted.approvedFollowingScope : 0,
    personChanges: source.personId !== target.personId ? counted.followingPerson : 0,
  };
}

/** Whether two sets of counts are the same. */
export function sameMergeCounts(a: AccountMergeCounts, b: AccountMergeCounts): boolean {
  return (Object.keys(a) as (keyof AccountMergeCounts)[]).every((key) => a[key] === b[key]);
}

/**
 * What merging the account `sourceId` into the account `targetId` would do, or
 * why they cannot be merged: the same account, a missing one, or accounts of
 * two currencies.
 */
export async function previewAccountMerge(
  db: NodePgDatabase,
  sourceId: AccountId,
  targetId: AccountId,
): Promise<AccountMergePreview> {
  if (sourceId === targetId) {
    return { ok: false, reason: "same-account" };
  }
  const [source, target] = await Promise.all([getAccount(db, sourceId), getAccount(db, targetId)]);
  if (source === null || target === null) {
    return { ok: false, reason: "not-found" };
  }
  if (source.currency !== target.currency) {
    return { ok: false, reason: "currency-mismatch" };
  }
  const side = (account: AccountListItem): AccountMergeSide => ({
    id: account.id,
    name: account.name,
    currency: account.currency,
    reportingScope: account.reportingScope,
    personId: account.personId,
    personName: account.personName,
  });
  return {
    ok: true,
    source: side(source),
    target: side(target),
    counts: await accountMergeCounts(db, source, target),
  };
}
