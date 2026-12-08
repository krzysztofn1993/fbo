// What a download from a bank needs to know about an account of the app
// before it decides what to do with each transaction of the bank:
// - which entries of the bank the account already holds (`findKnownEntries`),
//   downloaded by this version (`transaction_bank_sources`, by the account
//   the transaction was inserted into) or moved over from the old version
//   (`legacy_transaction_sources.bank_record_id_hash`, by the account the
//   transaction is on), with the data of the transaction as it is now;
// - the versions of those entries that wait or waited for a decision
//   (`findHeldRecords`);
// - the booking date of the last operation the old version downloaded from a
//   bank onto the account (`migratedCutoff`): an unknown transaction booked
//   no later than that may be one the old version had under another ID;
// - the transactions added by hand that a transaction of the bank may be
//   (`findManualMatches`): the same amount on the same account, booked at most
//   `MANUAL_MATCH_DAYS` days before or after.
//
// `findKnownEntries` is the contract a later import of files from a bank
// extends with its own table of sources.
//
// Reads only, through the query builder. Takes the database handle, or an open
// transaction, as a parameter and is loaded by the database tests and by plain
// `node` (the scheduler), so it imports only packages and relative `.ts`
// paths.

import { and, asc, eq, gte, lte, max, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import {
  bankHeldRecords,
  legacyTransactionSources,
  transactionBankSources,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { AccountId, BankHeldRecordId, TransactionId } from "../ids.ts";

type Handle = NodePgDatabase | DbTransaction;

/** How many days before or after a transaction added by hand a transaction of the bank may be booked to look like it. */
export const MANUAL_MATCH_DAYS = 3;

/** An entry of a bank the account already holds, with the data of its transaction now. */
export type KnownEntry = {
  transactionId: TransactionId;
  bookingDate: string;
  amountMinor: bigint;
  description: string | null;
  counterpartyName: string | null;
  /** Downloaded by this version (`bank`), or moved over from the old version (`migrated`). */
  origin: "bank" | "migrated";
};

/**
 * Two different transactions of one account carry the same entry of a bank:
 * the download cannot tell which one the bank means, so it stops before it
 * writes anything. Names the account, never the entry or its data.
 */
export class EntryIdentityConflictError extends Error {
  readonly code = "entry_identity_conflict";
  readonly accountId: AccountId;

  constructor(accountId: AccountId) {
    super("The same entry of a bank is held by two transactions of one account.");
    this.name = "EntryIdentityConflictError";
    this.accountId = accountId;
  }
}

/** `column` is one of `values`, in one parameter however many there are. */
function textIn(column: AnyPgColumn, values: readonly string[]): SQL {
  return sql`${column} = any(${sql.param([...values])}::text[])`;
}

/**
 * The entries among `entryHashes` that the account `accountId` already holds,
 * by hash. Throws `EntryIdentityConflictError` when two different
 * transactions hold the same entry.
 */
export async function findKnownEntries(
  db: Handle,
  accountId: AccountId,
  entryHashes: readonly string[],
): Promise<Map<string, KnownEntry>> {
  const known = new Map<string, KnownEntry>();
  if (entryHashes.length === 0) {
    return known;
  }
  const columns = {
    transactionId: transactions.id,
    bookingDate: transactions.bookingDate,
    amountMinor: transactions.amountMinor,
    description: transactions.description,
    counterpartyName: transactions.counterpartyName,
  };
  const [downloaded, migrated] = await Promise.all([
    db
      .select({ ...columns, entryHash: transactionBankSources.entryHash })
      .from(transactionBankSources)
      .innerJoin(transactions, eq(transactions.id, transactionBankSources.transactionId))
      .where(
        and(
          eq(transactionBankSources.dedupeAccountId, accountId),
          textIn(transactionBankSources.entryHash, entryHashes),
        ),
      )
      .orderBy(asc(transactions.id)),
    db
      .select({ ...columns, entryHash: legacyTransactionSources.bankRecordIdHash })
      .from(legacyTransactionSources)
      .innerJoin(transactions, eq(transactions.id, legacyTransactionSources.transactionId))
      .where(
        and(
          eq(transactions.accountId, accountId),
          textIn(legacyTransactionSources.bankRecordIdHash, entryHashes),
        ),
      )
      .orderBy(asc(transactions.id)),
  ]);
  const rows = [
    ...downloaded.map((row) => ({ ...row, origin: "bank" as const })),
    ...migrated.map((row) => ({ ...row, origin: "migrated" as const })),
  ];
  for (const { entryHash, ...entry } of rows) {
    if (entryHash === null) {
      continue;
    }
    const earlier = known.get(entryHash);
    if (earlier !== undefined && earlier.transactionId !== entry.transactionId) {
      throw new EntryIdentityConflictError(accountId);
    }
    known.set(entryHash, entry);
  }
  return known;
}

/** A version of an entry that waits, or waited, for a decision. */
export type HeldVersion = {
  id: BankHeldRecordId;
  entryHash: string;
  versionHash: string;
  reason: (typeof bankHeldRecords.$inferSelect)["reason"];
  status: (typeof bankHeldRecords.$inferSelect)["status"];
};

/** Every version of the entries among `entryHashes` held on the account `accountId`, by hash. */
export async function findHeldRecords(
  db: Handle,
  accountId: AccountId,
  entryHashes: readonly string[],
): Promise<Map<string, HeldVersion[]>> {
  const held = new Map<string, HeldVersion[]>();
  if (entryHashes.length === 0) {
    return held;
  }
  const rows = await db
    .select({
      id: bankHeldRecords.id,
      entryHash: bankHeldRecords.entryHash,
      versionHash: bankHeldRecords.versionHash,
      reason: bankHeldRecords.reason,
      status: bankHeldRecords.status,
    })
    .from(bankHeldRecords)
    .where(
      and(eq(bankHeldRecords.accountId, accountId), textIn(bankHeldRecords.entryHash, entryHashes)),
    )
    .orderBy(asc(bankHeldRecords.id));
  for (const row of rows) {
    held.set(row.entryHash, [...(held.get(row.entryHash) ?? []), row]);
  }
  return held;
}

/**
 * The booking date of the last operation the old version downloaded from a
 * bank (`bank_api`) onto the account `accountId`, or null when it has none.
 */
export async function migratedCutoff(db: Handle, accountId: AccountId): Promise<string | null> {
  const [row] = await db
    .select({ last: max(transactions.bookingDate) })
    .from(legacyTransactionSources)
    .innerJoin(transactions, eq(transactions.id, legacyTransactionSources.transactionId))
    .where(
      and(eq(transactions.accountId, accountId), eq(legacyTransactionSources.sourceKind, "bank_api")),
    );
  return row?.last ?? null;
}

/** A transaction of the bank to compare with the transactions added by hand. */
export type ManualMatchCandidate = { entryHash: string; bookingDate: string; amountMinor: bigint };

/** A transaction added by hand that a transaction of the bank may be. */
export type ManualMatch = { transactionId: TransactionId; bookingDate: string; amountMinor: bigint };

const DAY_MS = 86_400_000;

function dayNumber(isoDate: string): number {
  return Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS;
}

function shiftDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Code unit order, the order of ISO dates and of UUIDs in the database. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * For each of `candidates`, the transactions added by hand on the account
 * `accountId` with the same amount (with its sign) booked at most
 * `MANUAL_MATCH_DAYS` days before or after it: the nearest date first, then
 * the earlier booking date, then the smaller ID (the older row). A candidate
 * without one is left out. One query for the account.
 */
export async function findManualMatches(
  db: Handle,
  accountId: AccountId,
  candidates: readonly ManualMatchCandidate[],
): Promise<Map<string, ManualMatch[]>> {
  const matches = new Map<string, ManualMatch[]>();
  if (candidates.length === 0) {
    return matches;
  }
  const dates = candidates.map((candidate) => candidate.bookingDate).sort();
  const amounts = [...new Set(candidates.map((candidate) => candidate.amountMinor.toString()))];
  const manual = await db
    .select({
      transactionId: transactions.id,
      bookingDate: transactions.bookingDate,
      amountMinor: transactions.amountMinor,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        eq(transactions.origin, "manual"),
        sql`${transactions.amountMinor} = any(${sql.param(amounts)}::bigint[])`,
        gte(transactions.bookingDate, shiftDays(dates[0], -MANUAL_MATCH_DAYS)),
        lte(transactions.bookingDate, shiftDays(dates[dates.length - 1], MANUAL_MATCH_DAYS)),
      ),
    )
    .orderBy(asc(transactions.bookingDate), asc(transactions.id));
  for (const candidate of candidates) {
    const day = dayNumber(candidate.bookingDate);
    const found = manual
      .filter(
        (row) =>
          row.amountMinor === candidate.amountMinor &&
          Math.abs(dayNumber(row.bookingDate) - day) <= MANUAL_MATCH_DAYS,
      )
      .sort(
        (a, b) =>
          Math.abs(dayNumber(a.bookingDate) - day) - Math.abs(dayNumber(b.bookingDate) - day) ||
          compareText(a.bookingDate, b.bookingDate) ||
          compareText(a.transactionId, b.transactionId),
      );
    if (found.length > 0) {
      matches.set(candidate.entryHash, found);
    }
  }
  return matches;
}
