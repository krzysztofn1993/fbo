// The registry of references: every column that points at a person or an
// account, with what happens to the rows it is in when that record is deleted
// or merged. The check that a record is in use (`countReferences` in
// `queries.ts`) reads these lists, so a new reference counts as soon as it is
// listed here: a record that any listed row points at, whatever the rule, is
// not deleted. The foreign keys stay `ON DELETE RESTRICT`: a reference missing
// from a list ends a delete in a database error rather than in a silent loss.
//
// Data only, no reads or writes. Loaded by the database tests and by plain
// `node` scripts, so it imports only packages and relative `.ts` paths.

import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { accounts, legacyAccountMap, transactions } from "../db/schema.ts";

/**
 * What a reference does to the record it points at. Both keep the record
 * while any row points at it. `block-delete` only does that; `repoint` also
 * says that merging the record into another moves the row to the other one.
 */
export type ReferenceRule = "block-delete" | "repoint";

/** A column that holds the ID of a record, and its rule. */
export type RecordReference = {
  column: AnyPgColumn;
  rule: ReferenceRule;
};

/** Every column that points at a person. */
export const PERSON_REFERENCES: readonly RecordReference[] = [
  // The person of an account, which its transactions take.
  { column: accounts.personId, rule: "block-delete" },
  // The person of a transaction set by hand in place of the person of its account.
  { column: transactions.personOverrideId, rule: "block-delete" },
];

/** Every column that points at an account. */
export const ACCOUNT_REFERENCES: readonly RecordReference[] = [
  // The transactions on the account.
  { column: transactions.accountId, rule: "repoint" },
  // The old accounts the account was made from, so their later data lands on it.
  { column: legacyAccountMap.accountId, rule: "repoint" },
];
