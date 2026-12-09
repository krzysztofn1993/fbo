// Which transactions may be matched to an occurrence of a fixed item of the
// plan, and in which order they are offered. A match is written only after
// the user confirms it (`match-write.ts`); this module only says what may be
// suggested.
//
// A candidate is a transaction in the currency of the item, on any account,
// in the direction of the item (money in for an income, money out for an
// expense), booked no more than `MATCH_WINDOW_DAYS` days before or after the
// due date, not matched to another occurrence and not turned down for this
// one, of any amount (the difference is shown) and in any state of its
// classification. The candidates come in this order: those on the account of
// the item first, then those with a part in the category and label of the
// occurrence, then the smaller difference of amounts, the smaller difference
// of days, and the ID (the earlier one first). The first one is the
// suggestion (`suggestedMatch`).
//
// Pure, loaded by the browser, the database tests and plain `node` scripts,
// so it imports only relative `.ts` paths and uses erasable TypeScript only.

import { labelKey } from "../catalog/labels.ts";
import type { AccountId, CategoryId, FixedPlanItemId, TransactionId } from "../ids.ts";
import { addDays, daysBetween } from "./recurrence.ts";
import type { FixedPlanDirection } from "./rules.ts";

/** How many days before or after its due date a transaction may pay an occurrence. */
export const MATCH_WINDOW_DAYS = 14;

/** An occurrence as matching needs it: what it plans, where and when. */
export type MatchTarget = {
  itemId: FixedPlanItemId;
  dueDate: string;
  direction: FixedPlanDirection;
  currency: string;
  /** What the occurrence plans, without a sign: another amount set for it, else that of its terms. */
  amountMinor: bigint;
  /** The account of the terms of its month, or null for none. */
  accountId: AccountId | null;
  categoryId: CategoryId;
  label: string | null;
};

/** A part of a candidate, as the list of candidates shows it. */
export type CandidatePart = {
  categoryId: CategoryId;
  /** "Root / Subcategory", or the root alone. */
  categoryPath: string;
  label: string | null;
};

/** A transaction that might pay an occurrence, as it is read. */
export type CandidateTransaction = {
  id: TransactionId;
  bookingDate: string;
  /** With its sign: below zero for money out. */
  amountMinor: bigint;
  description: string | null;
  accountId: AccountId;
  accountName: string;
  currency: string;
  /** In the order they were written; none for a transaction without a category. */
  parts: CandidatePart[];
};

/** A candidate of one occurrence, with what puts it in its place. */
export type MatchCandidate = CandidateTransaction & {
  /** On the account of the terms of the occurrence. */
  sameAccount: boolean;
  /** With a part in the category and label (by its key) of the occurrence. */
  sameCategory: boolean;
  /** The amount of the transaction without a sign less the amount planned: above zero when it is more. */
  amountDifferenceMinor: bigint;
  /** Days from the due date to the booking date: above zero when it was booked later. */
  dayDifference: number;
};

/** The first and the last booking date a candidate of an occurrence due on `dueDate` may have. */
export function matchWindow(dueDate: string): { from: string; to: string } {
  return { from: addDays(dueDate, -MATCH_WINDOW_DAYS), to: addDays(dueDate, MATCH_WINDOW_DAYS) };
}

/**
 * Whether `transaction` may pay the occurrence `target`: its currency, its
 * direction and its booking date. That it is matched to no other occurrence
 * and not turned down for this one is for the reader to check.
 */
export function fitsOccurrence(target: MatchTarget, transaction: CandidateTransaction): boolean {
  const window = matchWindow(target.dueDate);
  return (
    transaction.currency === target.currency &&
    (target.direction === "income" ? transaction.amountMinor > 0n : transaction.amountMinor < 0n) &&
    transaction.bookingDate >= window.from &&
    transaction.bookingDate <= window.to
  );
}

function absolute(value: bigint): bigint {
  return value < 0n ? -value : value;
}

/** `transaction` as a candidate of the occurrence `target`. */
export function candidateOf(
  target: MatchTarget,
  transaction: CandidateTransaction,
): MatchCandidate {
  const key = target.label === null ? null : labelKey(target.label);
  return {
    ...transaction,
    sameAccount: target.accountId !== null && transaction.accountId === target.accountId,
    sameCategory: transaction.parts.some(
      (part) =>
        part.categoryId === target.categoryId &&
        (part.label === null ? null : labelKey(part.label)) === key,
    ),
    amountDifferenceMinor: absolute(transaction.amountMinor) - target.amountMinor,
    dayDifference: daysBetween(target.dueDate, transaction.bookingDate),
  };
}

function compareCandidates(a: MatchCandidate, b: MatchCandidate): number {
  if (a.sameAccount !== b.sameAccount) {
    return a.sameAccount ? -1 : 1;
  }
  if (a.sameCategory !== b.sameCategory) {
    return a.sameCategory ? -1 : 1;
  }
  const amountA = absolute(a.amountDifferenceMinor);
  const amountB = absolute(b.amountDifferenceMinor);
  if (amountA !== amountB) {
    return amountA < amountB ? -1 : 1;
  }
  const daysA = Math.abs(a.dayDifference);
  const daysB = Math.abs(b.dayDifference);
  if (daysA !== daysB) {
    return daysA - daysB;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The candidates in the order they are offered; a new array. */
export function rankCandidates(candidates: readonly MatchCandidate[]): MatchCandidate[] {
  return [...candidates].sort(compareCandidates);
}

/** The candidate suggested for an occurrence: the first in order, or null for none. */
export function suggestedMatch(candidates: readonly MatchCandidate[]): MatchCandidate | null {
  return rankCandidates(candidates)[0] ?? null;
}

/**
 * The candidates of `target` among `transactions`, in the order they are
 * offered, leaving out those turned down for it (`dismissed`, by ID).
 */
export function candidatesFor(
  target: MatchTarget,
  transactions: readonly CandidateTransaction[],
  dismissed: ReadonlySet<string> = new Set(),
): MatchCandidate[] {
  return rankCandidates(
    transactions
      .filter((transaction) => !dismissed.has(transaction.id) && fitsOccurrence(target, transaction))
      .map((transaction) => candidateOf(target, transaction)),
  );
}
