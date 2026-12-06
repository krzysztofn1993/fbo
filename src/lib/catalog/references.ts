// The registry of references: every column that points at a person, with what
// happens to the rows it is in when that record is deleted. The check that a
// record is in use (`countReferences` in `queries.ts`) reads this list, so a
// new reference counts as soon as it is listed here. The foreign keys stay
// `ON DELETE RESTRICT`: a reference missing from the list ends a delete in a
// database error rather than in a silent loss.
//
// Data only, no reads or writes. Loaded by the database tests and by plain
// `node` scripts, so it imports only packages and relative `.ts` paths.

import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { accounts } from "../db/schema.ts";

/**
 * What a reference does to the record it points at: `block-delete` keeps the
 * record while any row points at it.
 */
export type ReferenceRule = "block-delete";

/** A column that holds the ID of a record, and its rule. */
export type RecordReference = {
  column: AnyPgColumn;
  rule: ReferenceRule;
};

/** Every column that points at a person. */
export const PERSON_REFERENCES: readonly RecordReference[] = [
  // The person of an account, which its transactions take.
  { column: accounts.personId, rule: "block-delete" },
];
