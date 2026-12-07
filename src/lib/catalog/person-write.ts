// Writes the people: adds a person, renames one, deletes one nothing points
// at. Each write runs in one database transaction and appends its entry to the
// history of decisions in it (`person_created`, `person_renamed`,
// `person_deleted`, about the person), so a change without its entry, or an
// entry without its change, cannot be committed. A refused write returns its
// reason as a value and writes nothing, and so does a rename to the very same
// name.
//
// A name follows `checkPersonName` (`person-name.ts`), and two people cannot
// have names that differ only in case. The rename and the
// delete lock the person row first (`FOR UPDATE`): an account that would take
// the person meanwhile waits for the lock, so the count of the rows that point
// at it (`PERSON_REFERENCES`) holds until the delete. The unique index on
// lower(name) and the foreign keys stay the last guard against a race.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, eq, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { persons } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { PersonId } from "../ids.ts";
import { checkPersonName as checkName, type PersonNameProblem } from "./person-name.ts";
import { countReferences } from "./queries.ts";
import { PERSON_REFERENCES } from "./references.ts";

export type CreatePersonResult =
  | { ok: true; id: PersonId }
  | { ok: false; reason: PersonNameProblem };

/** `changed: false` for the very same name: nothing written, no entry. */
export type RenamePersonResult =
  | { ok: true; changed: boolean }
  | { ok: false; reason: PersonNameProblem | "not-found" };

export type DeletePersonResult = { ok: true } | { ok: false; reason: "not-found" | "in-use" };

/** Whether another person (not `except`) has `name`, regardless of case. */
async function nameTaken(tx: DbTransaction, name: string, except?: PersonId): Promise<boolean> {
  const sameName = sql`lower(${persons.name}) = lower(${name})`;
  const [row] = await tx
    .select({ id: persons.id })
    .from(persons)
    .where(except === undefined ? sameName : and(sameName, ne(persons.id, except)))
    .limit(1);
  return row !== undefined;
}

/** Adds a person named `name` (trimmed) and gives its ID. */
export async function createPerson(
  db: NodePgDatabase,
  input: { name: string },
): Promise<CreatePersonResult> {
  const name = checkName(input.name);
  if (!name.ok) {
    return name;
  }
  return db.transaction(async (tx): Promise<CreatePersonResult> => {
    if (await nameTaken(tx, name.name)) {
      return { ok: false, reason: "name-taken" };
    }
    const [row] = await tx.insert(persons).values({ name: name.name }).returning({ id: persons.id });
    await appendHistoryEntry(tx, {
      kind: "person_created",
      source: "manual",
      transactionId: null,
      details: { personId: row.id },
    });
    return { ok: true, id: row.id };
  });
}

/**
 * Gives the person `id` the name `name` (trimmed). A change of case only is a
 * change; the very same name writes nothing and gives `changed: false`.
 */
export async function renamePerson(
  db: NodePgDatabase,
  input: { id: PersonId; name: string },
): Promise<RenamePersonResult> {
  return db.transaction(async (tx): Promise<RenamePersonResult> => {
    const [person] = await tx
      .select({ name: persons.name })
      .from(persons)
      .where(eq(persons.id, input.id))
      .for("update");
    if (person === undefined) {
      return { ok: false, reason: "not-found" };
    }
    // Before the checks, which hold only for a changed name: the migration
    // from the old version limits no length.
    if (input.name.trim() === person.name) {
      return { ok: true, changed: false };
    }
    const name = checkName(input.name);
    if (!name.ok) {
      return name;
    }
    if (await nameTaken(tx, name.name, input.id)) {
      return { ok: false, reason: "name-taken" };
    }
    await tx
      .update(persons)
      .set({ name: name.name, updatedAt: sql`now()` })
      .where(eq(persons.id, input.id));
    await appendHistoryEntry(tx, {
      kind: "person_renamed",
      source: "manual",
      transactionId: null,
      details: { personId: input.id },
    });
    return { ok: true, changed: true };
  });
}

/**
 * Deletes the person `id` when no row points at it (`PERSON_REFERENCES`); its
 * entry keeps a snapshot of its name.
 */
export async function deletePerson(
  db: NodePgDatabase,
  input: { id: PersonId },
): Promise<DeletePersonResult> {
  return db.transaction(async (tx): Promise<DeletePersonResult> => {
    const [person] = await tx
      .select({ name: persons.name })
      .from(persons)
      .where(eq(persons.id, input.id))
      .for("update");
    if (person === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if ((await countReferences(tx, PERSON_REFERENCES, input.id)) > 0) {
      return { ok: false, reason: "in-use" };
    }
    await tx.delete(persons).where(eq(persons.id, input.id));
    await appendHistoryEntry(tx, {
      kind: "person_deleted",
      source: "manual",
      transactionId: null,
      details: { personId: input.id, removedName: person.name },
    });
    return { ok: true };
  });
}
