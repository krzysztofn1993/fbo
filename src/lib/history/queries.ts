// Reads the history of decisions in the shape the history page shows it: one
// page of entries narrowed by the filters of `filters.ts`, the transaction a
// transaction filter is about, and the current names of the categories the
// entries point at.
//
// Takes the database handle as a parameter and knows nothing about Next, so
// the database tests can load it. Enum values stay the English identifiers and
// amounts stay bigint in minor units; the page translates and formats them.
// The details of every entry are read through the strict schema of its kind
// (`parseHistoryDetails`), the same one they were written with. An entry this
// version cannot read (a kind, a source or a field written by a newer version,
// still there after the deployment is rolled back) is listed as unreadable and
// its problem logged, so one entry does not take the whole history down.
// Imports only packages and relative `.ts` paths.

import { and, count, eq, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";

import { categoryFilterOptions } from "../catalog/category-options.ts";
import type { RootCategoryNode } from "../catalog/queries.ts";
import { APP_TIME_ZONE } from "../dates/time-zone.ts";
import { accounts, historyEntries, historySource, transactions } from "../db/schema.ts";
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

const HistorySourceSchema = z.enum(historySource.enumValues);

/**
 * The transaction an entry is about, as the history shows it; its description
 * is shown only in its details.
 */
export type HistoryTransaction = Pick<Transaction, "id" | "bookingDate" | "amountMinor"> & {
  accountName: string;
  /** The currency of the account, which is the currency of the transaction. */
  currency: string;
};

/** What every entry of the list has, whether it can be read or not. */
type HistoryListItemBase = {
  id: HistoryEntryId;
  recordedAt: Date;
  /** The transaction the entry is about, kept when the transaction is gone. */
  transactionId: TransactionId | null;
  /** Null for an entry about no transaction and for a transaction that no longer exists. */
  transaction: HistoryTransaction | null;
};

/** One entry of the history, its details typed by its kind. */
export type ReadableHistoryListItem = {
  [K in HistoryEntryKind]: HistoryListItemBase & {
    kind: K;
    source: HistorySource;
    details: HistoryDetails<K>;
  };
}[HistoryEntryKind];

/**
 * An entry whose kind, source or details do not match what this version
 * knows; it keeps only what every entry has, and `kind` is null.
 */
export type UnreadableHistoryListItem = HistoryListItemBase & { kind: null };

/** One entry of the list: readable, or unreadable and shown as such. */
export type HistoryListItem = ReadableHistoryListItem | UnreadableHistoryListItem;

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
    // NULLS LAST matches history_entries_recorded_at_id_idx, so the page is read
    // from the index; a plain DESC means NULLS FIRST, which PostgreSQL does not
    // take as the same order even on NOT NULL columns, and sorts every entry.
    .orderBy(
      sql`${historyEntries.recordedAt} DESC NULLS LAST`,
      sql`${historyEntries.id} DESC NULLS LAST`,
    )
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
    const base = {
      id: row.id,
      recordedAt: row.recordedAt,
      transactionId: row.transactionId,
      transaction,
    };
    try {
      // The details are typed by the kind of the same row, which TypeScript cannot follow.
      return {
        ...base,
        kind: row.kind,
        source: HistorySourceSchema.parse(row.source),
        details: parseHistoryDetails(row.kind, row.details),
      } as ReadableHistoryListItem;
    } catch (error) {
      // The problem names the kind, paths and codes, never a value.
      const problem =
        error instanceof z.ZodError
          ? "its source is not known"
          : error instanceof Error
            ? error.message
            : "unknown problem";
      console.error(`History entry ${row.id} cannot be read: ${problem}`);
      return { ...base, kind: null } satisfies UnreadableHistoryListItem;
    }
  });

  return { items, total, page: shown, pageCount };
}

/**
 * The transaction of a transaction filter: found, gone but with entries about
 * it (so it was deleted), or unknown, with neither the transaction nor an
 * entry about it (an address with a typo, or a transaction deleted before it
 * had any entry, which the history cannot tell apart).
 */
export type HistoryTransactionLookup =
  | { status: "found"; transaction: HistoryTransaction }
  | { status: "deleted" }
  | { status: "unknown" };

/** The transaction a transaction filter is about, also when it has no entries. */
export async function getHistoryTransaction(
  db: NodePgDatabase,
  id: TransactionId,
): Promise<HistoryTransactionLookup> {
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
  if (row !== undefined) {
    return { status: "found", transaction: row };
  }
  const [entry] = await db
    .select({ id: historyEntries.id })
    .from(historyEntries)
    .where(eq(historyEntries.transactionId, id))
    .limit(1);
  return entry === undefined ? { status: "unknown" } : { status: "deleted" };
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
