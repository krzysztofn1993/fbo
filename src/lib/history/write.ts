// Appends entries to the history of decisions. Every write that records a
// decision about the data appends its entry here, in the same database
// transaction as the change itself, so a change without its entry, or an
// entry without its change, cannot be committed. The details are checked
// against the strict schema of the kind before the insert; the database gives
// the ID and the time of the entry (`now()`, the start of the transaction).
// The subjects of the entry, which the registry in `kinds.ts` derives from its
// details, are written with it in the same transaction.
//
// A decision about many transactions (a move of every transaction of a filter
// to another account) appends one entry for each of them through
// `appendHistoryEntries`: every entry is checked first, then the entries go in
// batches with one insert each, and their subjects after them, also in
// batches, since PostgreSQL takes at most 65 535 parameters per statement.
//
// A decision about many transactions takes its batch ID from the database
// (`newHistoryBatchId`, `SELECT uuidv7()` in the same transaction), as every
// new ID, never from the application.
//
// Loaded by the database tests and by plain `node` scripts, so it imports only
// packages and relative `.ts` paths.

import { sql } from "drizzle-orm";

import { historyEntries, historyEntrySubjects } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { type HistoryBatchId, HistoryBatchIdSchema, type TransactionId } from "../ids.ts";
import {
  detailsProblem,
  detailsSchemaOf,
  type HistoryEntryKind,
  type HistorySource,
  type NewHistoryEntry,
} from "./entries.ts";
import { subjectsOf } from "./kinds.ts";

/** The row to insert for an entry, without the ID and the time the database gives. */
export type HistoryEntryValues = {
  kind: HistoryEntryKind;
  source: HistorySource;
  transactionId: TransactionId | null;
  batchId: HistoryBatchId | null;
  details: unknown;
};

/**
 * Checks the details of `entry` against the schema of its kind and gives the
 * row to insert, with the details in their stored form. Throws an `Error` that
 * names the kind, never a value, when they do not match.
 */
export function historyEntryValues(entry: NewHistoryEntry): HistoryEntryValues {
  const result = detailsSchemaOf(entry.kind).safeEncode(entry.details);
  if (!result.success) {
    throw new Error(detailsProblem(entry.kind, result.error));
  }
  return {
    kind: entry.kind,
    source: entry.source,
    transactionId: entry.transactionId,
    batchId: entry.batchId ?? null,
    details: result.data,
  };
}

/** Entries in one insert: five parameters each. */
const ENTRY_BATCH_SIZE = 1000;
/** Subjects in one insert: three parameters each. */
const SUBJECT_BATCH_SIZE = 5000;

function batches<T>(rows: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < rows.length; start += size) {
    result.push(rows.slice(start, start + size));
  }
  return result;
}

/**
 * Appends `entries` to the history inside the open database transaction `tx`,
 * each with the subjects the registry derives from its details, in the order
 * given; it takes no database handle outside a transaction. Every entry is
 * checked before anything is inserted, so details that do not match their
 * schema throw before the first insert and the transaction, rolled back by the
 * throw, keeps none of them. The entries are inserted in batches, and the ID
 * of each, given by the database, is matched to its subjects by its place in
 * the batch, the order in which `RETURNING` gives the rows of one insert.
 */
export async function appendHistoryEntries(
  tx: DbTransaction,
  entries: readonly NewHistoryEntry[],
): Promise<void> {
  const values = entries.map(historyEntryValues);
  const subjects = entries.map(subjectsOf);
  for (let start = 0; start < values.length; start += ENTRY_BATCH_SIZE) {
    const batch = values.slice(start, start + ENTRY_BATCH_SIZE);
    const ids = await tx
      .insert(historyEntries)
      .values(batch)
      .returning({ id: historyEntries.id });
    if (ids.length !== batch.length) {
      throw new Error("The database returned another number of history entries than inserted.");
    }
    const rows = ids.flatMap(({ id }, index) =>
      subjects[start + index].map((subject) => ({
        entryId: id,
        subjectKind: subject.kind,
        subjectId: subject.id,
      })),
    );
    for (const subjectBatch of batches(rows, SUBJECT_BATCH_SIZE)) {
      await tx.insert(historyEntrySubjects).values(subjectBatch);
    }
  }
}

/**
 * Appends `entry` to the history inside the open database transaction `tx`,
 * with the subjects the registry derives from its details; it takes no
 * database handle outside a transaction. The time of the entry is always the
 * database's. The batch ID is stored as given.
 */
export async function appendHistoryEntry(tx: DbTransaction, entry: NewHistoryEntry): Promise<void> {
  await appendHistoryEntries(tx, [entry]);
}

/**
 * A new batch ID for the entries of one decision about several transactions,
 * from the database (`uuidv7()`) inside the open database transaction `tx`.
 */
export async function newHistoryBatchId(tx: DbTransaction): Promise<HistoryBatchId> {
  const result = await tx.execute<{ id: string }>(sql`SELECT uuidv7()::text AS id`);
  return HistoryBatchIdSchema.parse(result.rows[0].id);
}
