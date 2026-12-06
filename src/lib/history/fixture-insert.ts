// For tests and fixtures only, never for application code: inserts a history
// entry with a fixed time and with the subjects given by the caller instead of
// those the registry derives from the details, so the history can be tested
// with subjects before a kind that has them exists. The details still go
// through the strict schema of the kind and its serialization, as in
// `appendHistoryEntry`.
//
// Loaded by the Playwright global setup as CommonJS, so it imports only
// packages and relative `.ts` paths and never uses `import.meta`.

import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { historyEntries, historyEntrySubjects } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { HistoryEntryId } from "../ids.ts";
import type { NewHistoryEntry } from "./entries.ts";
import type { HistorySubject } from "./kinds.ts";
import { historyEntryValues } from "./write.ts";

export type FixtureHistoryEntryInput = {
  entry: NewHistoryEntry;
  /** The time of the entry; the database's `now()` when left out. */
  recordedAt?: Date;
  /** The subjects to store, whatever the kind would derive. */
  subjects: readonly HistorySubject[];
};

/**
 * Inserts the entry and its subjects through `handle`, an open database
 * transaction or the plain database handle of a setup script, and gives the
 * ID of the entry. Throws, like `appendHistoryEntry`, when the details do not
 * match the schema of the kind.
 */
export async function insertFixtureHistoryEntry(
  handle: NodePgDatabase | DbTransaction,
  { entry, recordedAt, subjects }: FixtureHistoryEntryInput,
): Promise<HistoryEntryId> {
  const [{ id }] = await handle
    .insert(historyEntries)
    .values({ ...historyEntryValues(entry), recordedAt })
    .returning({ id: historyEntries.id });
  if (subjects.length > 0) {
    await handle.insert(historyEntrySubjects).values(
      subjects.map((subject) => ({ entryId: id, subjectKind: subject.kind, subjectId: subject.id })),
    );
  }
  return id;
}
