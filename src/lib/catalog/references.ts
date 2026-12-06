// The registry of references: every column that points at a person or an
// account, with what happens to the rows it is in when that record is deleted
// or merged. The check that a record is in use (`countReferences` in
// `queries.ts`) and the merge of two records (`repointReferences` in
// `reference-write.ts`) read these lists, so a new reference counts as soon as
// it is listed here: a record that any listed row points at, whatever the
// rule, is not deleted, and a merge moves every listed row by its rule. The
// foreign keys stay `ON DELETE RESTRICT`: a reference missing from a list ends
// a delete in a database error rather than in a silent loss, and
// `references.db.test.ts` compares the lists with the foreign keys of the
// database, so a new foreign key without its entry fails the tests.
//
// Data only, no reads or writes. Loaded by the database tests and by plain
// `node` scripts, so it imports only packages and relative `.ts` paths.

import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { accounts, legacyAccountMap, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";

/**
 * What a reference does to the record it points at. Every rule keeps the
 * record while any row points at it. `block-delete` only does that, so a
 * record such a row points at cannot be merged away either; `repoint` also
 * says that merging the record into another moves the row to the other one;
 * `custom` merges the rows with a function of the area that owns them (one
 * that sums rows meeting on the same key, say), from that area's own
 * `*-write.ts`.
 */
export type ReferenceRule = "block-delete" | "repoint" | "custom";

/** The records of a merge: the one that goes away and the one that takes its rows. */
export type MergedRecords = { sourceId: string; targetId: string };

/** A column that holds the ID of a record, and its rule. */
export type RecordReference =
  | { column: AnyPgColumn; rule: "block-delete" | "repoint" }
  | {
      column: AnyPgColumn;
      rule: "custom";
      /**
       * Moves the rows of the source to the target inside the open database
       * transaction of the merge and gives how many rows of the source it
       * took; none may point at the source afterwards.
       */
      merge: (tx: DbTransaction, records: MergedRecords) => Promise<number>;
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

/**
 * A column that holds a label of a labeled category outside the parts of
 * transactions (a budget line, a fixed item, a rule), with the column of the
 * category the label belongs to, in the same table. The spelling of a label in
 * a category (`canonicalLabel` in `label-canonical.ts`) reads these columns
 * when no part uses the label, and the unification of spellings
 * (`unifyLabelSpellings` in `label-write.ts`) writes the chosen spelling to
 * them.
 */
export type LabelReference = { label: AnyPgColumn; category: AnyPgColumn };

/** Every column that holds a label of a category, besides the parts; none yet. */
export const LABEL_REFERENCES: readonly LabelReference[] = [];
