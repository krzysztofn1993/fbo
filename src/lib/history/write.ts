// Appends entries to the history of decisions. Every write that records a
// decision about the data appends its entry here, in the same database
// transaction as the change itself, so a change without its entry, or an
// entry without its change, cannot be committed. The details are checked
// against the strict schema of the kind before the insert; the database gives
// the ID and the time of the entry (`now()`, the start of the transaction).
// The subjects of the entry, which the registry in `kinds.ts` derives from its
// details, are written with it in the same transaction.
//
// Loaded by the database tests and by plain `node` scripts, so it imports only
// packages and relative `.ts` paths.

import { historyEntries, historyEntrySubjects } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { HistoryBatchId, TransactionId } from "../ids.ts";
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

/**
 * Appends `entry` to the history inside the open database transaction `tx`,
 * with the subjects the registry derives from its details; it takes no
 * database handle outside a transaction. The time of the entry is always the
 * database's. The batch ID is stored as given.
 */
export async function appendHistoryEntry(tx: DbTransaction, entry: NewHistoryEntry): Promise<void> {
  const values = historyEntryValues(entry);
  const subjects = subjectsOf(entry);
  const [{ id }] = await tx
    .insert(historyEntries)
    .values(values)
    .returning({ id: historyEntries.id });
  if (subjects.length > 0) {
    await tx.insert(historyEntrySubjects).values(
      subjects.map((subject) => ({ entryId: id, subjectKind: subject.kind, subjectId: subject.id })),
    );
  }
}
