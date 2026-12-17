// A condition that a UUID column is one of a list of IDs, sent as a single
// array parameter. `inArray` sends one parameter per ID, and PostgreSQL takes
// at most 65,535 parameters in a statement, so a write over every transaction
// of a large database would fail as a whole; one array has no such limit.
//
// Imports only packages, so any query or write module, and the scripts, can
// use it.

import { type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

/** `column` is one of `ids`, in one parameter however many there are. */
export function uuidIn(column: AnyPgColumn, ids: Iterable<string>): SQL {
  return sql`${column} = any(${sql.param([...ids])}::uuid[])`;
}

/** `column` is none of `ids`, in one parameter however many there are. */
export function uuidNotIn(column: AnyPgColumn, ids: Iterable<string>): SQL {
  return sql`${column} <> all(${sql.param([...ids])}::uuid[])`;
}
