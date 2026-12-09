// The transactions that may pay the occurrences of fixed items of the plan,
// read from the database: those of one occurrence (`matchCandidates`), and
// those of many at once (`occurrenceCandidates`, for the occurrences of a
// month or the overdue ones), with one query for the transactions of all
// their windows and one for the candidates turned down. Which of them fit and
// in which order is the pure rule of `matching-rank.ts`.
//
// A transaction matched to any occurrence is no candidate of another; one
// turned down for an occurrence is no candidate of that occurrence.
//
// Reads only. Takes the database handle, or an open transaction (the writes
// of `match-write.ts` check a match against the candidates under their
// locks), and is loaded by the database tests, so it imports only packages
// and relative `.ts` paths.

import { and, asc, eq, gte, inArray, lte, notExists, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { alias } from "drizzle-orm/pg-core";

import {
  accounts,
  categories,
  fixedPlanDismissedCandidates,
  fixedPlanItems,
  fixedPlanItemTerms,
  fixedPlanMatches,
  fixedPlanOccurrences,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { FixedPlanItemId, TransactionId } from "../ids.ts";
import type { ReportingClass } from "../transactions/filters.ts";
import {
  type CandidateTransaction,
  candidatesFor,
  type MatchCandidate,
  type MatchTarget,
  matchWindow,
} from "./matching-rank.ts";
import { termFor } from "./occurrences.ts";
import { isDueDate, monthOfDate } from "./recurrence.ts";
import { isIsoDate } from "./rules.ts";

type Reader = NodePgDatabase | DbTransaction;

const parentCategories = alias(categories, "matching_parent_categories");

/** The key of an occurrence in the maps of this module. */
export function occurrenceKey(occurrence: { itemId: FixedPlanItemId; dueDate: string }): string {
  return `${occurrence.itemId}:${occurrence.dueDate}`;
}

/** The windows of the due dates, joined where they meet or overlap, by their first day. */
function joinedWindows(dueDates: readonly string[]): { from: string; to: string }[] {
  const windows = [...new Set(dueDates)].sort().map(matchWindow);
  const joined: { from: string; to: string }[] = [];
  for (const window of windows) {
    const last = joined.at(-1);
    if (last !== undefined && window.from <= last.to) {
      last.to = window.to > last.to ? window.to : last.to;
    } else {
      joined.push({ ...window });
    }
  }
  return joined;
}

/**
 * The transactions in `currency` booked in any of the windows of `dueDates`
 * and matched to no occurrence, each with its parts. One query.
 */
async function readCandidateTransactions(
  db: Reader,
  currency: string,
  dueDates: readonly string[],
): Promise<CandidateTransaction[]> {
  const windows = joinedWindows(dueDates);
  if (windows.length === 0) {
    return [];
  }
  const rows = await db
    .select({
      id: transactions.id,
      bookingDate: transactions.bookingDate,
      amountMinor: transactions.amountMinor,
      description: transactions.description,
      accountId: transactions.accountId,
      accountName: accounts.name,
      currency: accounts.currency,
      partId: transactionParts.id,
      categoryId: transactionParts.categoryId,
      categoryName: categories.name,
      parentName: parentCategories.name,
      label: transactionParts.label,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(transactionParts, eq(transactionParts.transactionId, transactions.id))
    .leftJoin(categories, eq(categories.id, transactionParts.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(
      and(
        eq(accounts.currency, currency),
        or(
          ...windows.map((window) =>
            and(gte(transactions.bookingDate, window.from), lte(transactions.bookingDate, window.to)),
          ),
        ),
        notExists(
          db
            .select({ one: sql`1` })
            .from(fixedPlanMatches)
            .where(eq(fixedPlanMatches.transactionId, transactions.id)),
        ),
      ),
    )
    .orderBy(asc(transactions.bookingDate), asc(transactions.id), asc(transactionParts.id));
  const found = new Map<TransactionId, CandidateTransaction>();
  for (const row of rows) {
    let transaction = found.get(row.id);
    if (transaction === undefined) {
      transaction = {
        id: row.id,
        bookingDate: row.bookingDate,
        amountMinor: row.amountMinor,
        description: row.description,
        accountId: row.accountId,
        accountName: row.accountName,
        currency: row.currency,
        parts: [],
      };
      found.set(row.id, transaction);
    }
    if (row.categoryId !== null && row.categoryName !== null) {
      transaction.parts.push({
        categoryId: row.categoryId,
        categoryPath:
          row.parentName === null ? row.categoryName : `${row.parentName} / ${row.categoryName}`,
        label: row.label,
      });
    }
  }
  return [...found.values()];
}

/** The transactions turned down for the occurrences of the items, by occurrence (`occurrenceKey`). */
async function readDismissed(
  db: Reader,
  itemIds: readonly FixedPlanItemId[],
): Promise<Map<string, Set<string>>> {
  const byOccurrence = new Map<string, Set<string>>();
  if (itemIds.length === 0) {
    return byOccurrence;
  }
  const rows = await db
    .select({
      itemId: fixedPlanDismissedCandidates.itemId,
      dueDate: fixedPlanDismissedCandidates.dueDate,
      transactionId: fixedPlanDismissedCandidates.transactionId,
    })
    .from(fixedPlanDismissedCandidates)
    .where(inArray(fixedPlanDismissedCandidates.itemId, [...new Set(itemIds)]));
  for (const row of rows) {
    const key = occurrenceKey(row);
    byOccurrence.set(key, (byOccurrence.get(key) ?? new Set()).add(row.transactionId));
  }
  return byOccurrence;
}

/**
 * The candidates of each occurrence of `targets`, all in one currency, by
 * occurrence (`occurrenceKey`), each list in the order it is offered.
 */
export async function occurrenceCandidates(
  db: Reader,
  currency: string,
  targets: readonly MatchTarget[],
): Promise<Map<string, MatchCandidate[]>> {
  const byOccurrence = new Map<string, MatchCandidate[]>();
  if (targets.length === 0) {
    return byOccurrence;
  }
  // One after another: an open transaction runs one query at a time.
  const pool = await readCandidateTransactions(
    db,
    currency,
    targets.map((target) => target.dueDate),
  );
  const dismissed = await readDismissed(
    db,
    targets.map((target) => target.itemId),
  );
  for (const target of targets) {
    const key = occurrenceKey(target);
    byOccurrence.set(key, candidatesFor(target, pool, dismissed.get(key)));
  }
  return byOccurrence;
}

/** An occurrence as matching needs it, with what was decided about it. */
export type MatchableOccurrence = {
  target: MatchTarget;
  /** The reporting class of the terms of its month, which a match freezes with the rest. */
  reportingClass: ReportingClass;
  skipped: boolean;
  /** The transaction it was matched to, or null. */
  matchedTransactionId: TransactionId | null;
};

/**
 * The occurrence of the item `itemId` due on `dueDate`, or null when the
 * item is gone or the date is not a due date of it.
 */
export async function readMatchableOccurrence(
  db: Reader,
  { itemId, dueDate }: { itemId: FixedPlanItemId; dueDate: string },
): Promise<MatchableOccurrence | null> {
  const [item] = await db
    .select({
      direction: fixedPlanItems.direction,
      currency: fixedPlanItems.currency,
      frequency: fixedPlanItems.frequency,
      interval: fixedPlanItems.interval,
      startDate: fixedPlanItems.startDate,
      endDate: fixedPlanItems.endDate,
    })
    .from(fixedPlanItems)
    .where(eq(fixedPlanItems.id, itemId));
  if (item === undefined || !isIsoDate(dueDate) || !isDueDate(item, dueDate)) {
    return null;
  }
  const terms = termFor(
    await db
      .select({
        effectiveFrom: fixedPlanItemTerms.effectiveFrom,
        amountMinor: fixedPlanItemTerms.amountMinor,
        categoryId: fixedPlanItemTerms.categoryId,
        label: fixedPlanItemTerms.label,
        reportingClass: fixedPlanItemTerms.reportingClass,
        accountId: fixedPlanItemTerms.accountId,
      })
      .from(fixedPlanItemTerms)
      .where(eq(fixedPlanItemTerms.itemId, itemId)),
    monthOfDate(dueDate),
  );
  if (terms === null) {
    return null;
  }
  const [event] = await db
    .select({
      skipped: fixedPlanOccurrences.skipped,
      amountOverrideMinor: fixedPlanOccurrences.amountOverrideMinor,
      matchedTransactionId: fixedPlanMatches.transactionId,
    })
    .from(fixedPlanOccurrences)
    .leftJoin(
      fixedPlanMatches,
      and(
        eq(fixedPlanMatches.itemId, fixedPlanOccurrences.itemId),
        eq(fixedPlanMatches.dueDate, fixedPlanOccurrences.dueDate),
      ),
    )
    .where(and(eq(fixedPlanOccurrences.itemId, itemId), eq(fixedPlanOccurrences.dueDate, dueDate)));
  return {
    target: {
      itemId,
      dueDate,
      direction: item.direction,
      currency: item.currency,
      amountMinor: event?.amountOverrideMinor ?? terms.amountMinor,
      accountId: terms.accountId,
      categoryId: terms.categoryId,
      label: terms.label,
    },
    reportingClass: terms.reportingClass,
    skipped: event?.skipped ?? false,
    matchedTransactionId: event?.matchedTransactionId ?? null,
  };
}

/**
 * The transactions that may pay the occurrence of the item `itemId` due on
 * `dueDate`, in the order they are offered, without those turned down for
 * it. None for an occurrence that is not there, skipped or matched already.
 */
export async function matchCandidates(
  db: Reader,
  occurrence: { itemId: FixedPlanItemId; dueDate: string },
): Promise<MatchCandidate[]> {
  const found = await readMatchableOccurrence(db, occurrence);
  if (found === null || found.skipped || found.matchedTransactionId !== null) {
    return [];
  }
  const candidates = await occurrenceCandidates(db, found.target.currency, [found.target]);
  return candidates.get(occurrenceKey(found.target)) ?? [];
}
