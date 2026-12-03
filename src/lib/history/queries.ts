// Reads the history of decisions in the shape the history page shows it: one
// page of entries narrowed by the filters of `filters.ts`, the transaction a
// transaction filter is about, and the current names of the categories the
// entries point at.
//
// Takes the database handle as a parameter and knows nothing about Next, so
// the database tests can load it. Enum values stay the English identifiers and
// amounts stay bigint in minor units; the page translates and formats them.
// The details of every entry are read through the strict schema of its kind
// (`parseHistoryDetails`), the same one they were written with. Imports only
// packages and relative `.ts` paths.

import { and, count, desc, eq, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { categoryFilterOptions } from "../catalog/category-options.ts";
import type { RootCategoryNode } from "../catalog/queries.ts";
import { APP_TIME_ZONE } from "../dates/time-zone.ts";
import { accounts, historyEntries, transactions } from "../db/schema.ts";
import type { CategoryId, HistoryEntryId, TransactionId } from "../ids.ts";
import {
  type HistoryDetails,
  type HistoryEntryKind,
  type HistorySource,
  parseHistoryDetails,
} from "./entries.ts";
import type { HistoryFilters } from "./filters.ts";

type Transaction = typeof transactions.$inferSelect;

export const HISTORY_PAGE_SIZE = 50;

/**
 * The transaction an entry is about, as the history shows it; its description
 * is shown only in its details.
 */
export type HistoryTransaction = Pick<Transaction, "id" | "bookingDate" | "amountMinor"> & {
  accountName: string;
  /** The currency of the account, which is the currency of the transaction. */
  currency: string;
};

/** One entry of the history, its details typed by its kind. */
export type HistoryListItem = {
  [K in HistoryEntryKind]: {
    id: HistoryEntryId;
    recordedAt: Date;
    kind: K;
    source: HistorySource;
    details: HistoryDetails<K>;
    /** The transaction the entry is about, kept when the transaction is gone. */
    transactionId: TransactionId | null;
    /** Null for an entry about no transaction and for a transaction that no longer exists. */
    transaction: HistoryTransaction | null;
  };
}[HistoryEntryKind];

export type HistoryList = {
  items: HistoryListItem[];
  total: number;
  /** The page shown, from 1 to `pageCount`. */
  page: number;
  /** At least 1, even without entries. */
  pageCount: number;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * The conditions of the filters, all of which must hold. The period is made of
 * calendar days in Poland, both inclusive: from midnight of `from` to before
 * midnight of the day after `to`, in `APP_TIME_ZONE` whatever the time zone of
 * the database session, so a day has 23 or 25 hours when the clocks change.
 */
function filterConditions(filters: HistoryFilters): SQL | undefined {
  const conditions: SQL[] = [];
  if (filters.transactionId !== undefined) {
    conditions.push(eq(historyEntries.transactionId, filters.transactionId));
  }
  if (filters.kind !== undefined) {
    conditions.push(eq(historyEntries.kind, filters.kind));
  }
  if (filters.from !== undefined) {
    conditions.push(
      sql`${historyEntries.recordedAt} >=
        ((${filters.from}::date)::timestamp AT TIME ZONE ${APP_TIME_ZONE}::text)`,
    );
  }
  if (filters.to !== undefined) {
    conditions.push(
      sql`${historyEntries.recordedAt} <
        (((${filters.to}::date) + 1)::timestamp AT TIME ZONE ${APP_TIME_ZONE}::text)`,
    );
  }
  return and(...conditions);
}

/**
 * One page of the entries that match the filters, the latest first; entries
 * recorded at the same moment (one database transaction) by ID, the later
 * first (IDs are UUIDv7). A page outside `1…pageCount` gives the nearest one.
 */
export async function listHistoryEntries(
  db: NodePgDatabase,
  filters: HistoryFilters,
  page: number,
): Promise<HistoryList> {
  const where = filterConditions(filters);
  const [{ total }] = await db.select({ total: count() }).from(historyEntries).where(where);
  const pageCount = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
  const shown = clamp(Number.isInteger(page) ? page : 1, 1, pageCount);

  const rows = await db
    .select({
      id: historyEntries.id,
      recordedAt: historyEntries.recordedAt,
      kind: historyEntries.kind,
      source: historyEntries.source,
      details: historyEntries.details,
      transactionId: historyEntries.transactionId,
      // Null when the entry has no transaction or its transaction is gone.
      foundTransactionId: transactions.id,
      bookingDate: transactions.bookingDate,
      amountMinor: transactions.amountMinor,
      accountName: accounts.name,
      currency: accounts.currency,
    })
    .from(historyEntries)
    .leftJoin(transactions, eq(transactions.id, historyEntries.transactionId))
    .leftJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(where)
    // Matches history_entries_recorded_at_id_idx.
    .orderBy(desc(historyEntries.recordedAt), desc(historyEntries.id))
    .limit(HISTORY_PAGE_SIZE)
    .offset((shown - 1) * HISTORY_PAGE_SIZE);

  const items = rows.map((row) => {
    const { foundTransactionId, bookingDate, amountMinor, accountName, currency } = row;
    const transaction =
      foundTransactionId === null ||
      bookingDate === null ||
      amountMinor === null ||
      accountName === null ||
      currency === null
        ? null
        : { id: foundTransactionId, bookingDate, amountMinor, accountName, currency };
    // The details are typed by the kind of the same row, which TypeScript cannot follow.
    return {
      id: row.id,
      recordedAt: row.recordedAt,
      kind: row.kind,
      source: row.source,
      details: parseHistoryDetails(row.kind, row.details),
      transactionId: row.transactionId,
      transaction,
    } as HistoryListItem;
  });

  return { items, total, page: shown, pageCount };
}

/**
 * The transaction a transaction filter is about, also when it has no entries,
 * or null when there is none with this ID.
 */
export async function getHistoryTransaction(
  db: NodePgDatabase,
  id: TransactionId,
): Promise<HistoryTransaction | null> {
  const [row] = await db
    .select({
      id: transactions.id,
      bookingDate: transactions.bookingDate,
      amountMinor: transactions.amountMinor,
      accountName: accounts.name,
      currency: accounts.currency,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(eq(transactions.id, id));
  return row ?? null;
}

/**
 * The current name of every category of the tree, as "Root" or "Root /
 * Subcategory" by `categoryFilterOptions`, by ID. This is the one place where
 * the history turns the category IDs of its entries into names: entries never
 * change, so they show the name a category has now, and a category missing
 * from the map was deleted. When categories can be merged, the mapping of a
 * merged category to the one it went into belongs here, before the lookup.
 */
export function historyCategoryPaths(
  tree: readonly RootCategoryNode[],
): ReadonlyMap<CategoryId, string> {
  return new Map(categoryFilterOptions(tree).map((option) => [option.id, option.label]));
}
