// The registry of references: every column that points at a person, an
// account or a category, with what happens to the rows it is in when that record is deleted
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
// Data only, no reads or writes of its own (a `custom` rule names the write
// function of its area). Loaded by the database tests and by plain
// `node` scripts, so it imports only packages and relative `.ts` paths.

import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";

import { mergeOpeningBalances } from "../balances/account-merge-write.ts";
import {
  accounts,
  bankConnectionAccounts,
  bankHeldRecords,
  categories,
  legacyAccountMap,
  legacyCategoryMap,
  legacyClassificationResults,
  legacyOpeningBalanceSources,
  openingBalances,
  transactionBankSources,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { CategoryId } from "../ids.ts";

/**
 * What a reference does to the record it points at. Every rule keeps the
 * record while any row points at it. `block-delete` only does that, so a
 * record such a row points at cannot be merged away either; `repoint` also
 * says that merging the record into another moves the row to the other one;
 * `repoint-label` moves it too and gives its column of labels the label the
 * merge gives the rows of that label (`MergedRecords.relabels`): a category
 * without labels merged into a labeled one names the rows without a label
 * after itself, and a label the target spells otherwise takes the target's
 * spelling; `custom` merges the rows with a function of the area that owns
 * them (one that sums rows meeting on the same key, say), from that area's
 * own `*-write.ts`.
 */
export type ReferenceRule = "block-delete" | "repoint" | "repoint-label" | "custom";

/** A label a merge gives: the rows with the label `from` (null for none) take the label `to`. */
export type MergeRelabel = { from: string | null; to: string };

/** The records of a merge: the one that goes away and the one that takes its rows. */
export type MergedRecords = {
  sourceId: string;
  targetId: string;
  /**
   * The labels the rows of a `repoint-label` column take, by their label
   * before; a row with a label not listed keeps it. None for a merge that
   * gives no label.
   */
  relabels?: readonly MergeRelabel[];
};

/** A column that holds the ID of a record, and its rule. */
export type RecordReference =
  | { column: AnyPgColumn; rule: "block-delete" | "repoint" }
  | {
      column: AnyPgColumn;
      rule: "repoint-label";
      /** The column of the label, in the same table. */
      labelColumn: AnyPgColumn;
    }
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
  // The stored opening balances of the account: a month with a balance on
  // both accounts sums them on the target, a balance of the source alone is
  // deleted (`mergeOpeningBalances`).
  { column: openingBalances.accountId, rule: "custom", merge: mergeOpeningBalances },
  // The trace of the balances moved over from the old version, by account and
  // month, so it stays with the balances of the account they landed on.
  { column: legacyOpeningBalanceSources.accountId, rule: "repoint" },
  // The accounts of banks downloaded into the account, so their next
  // downloads land on the account merged into.
  { column: bankConnectionAccounts.accountId, rule: "repoint" },
  // The account within which a transaction of a bank is known by its entry,
  // moved with the transactions so a later download still recognises them.
  { column: transactionBankSources.dedupeAccountId, rule: "repoint" },
  // The transactions of banks that wait for a decision on the account.
  { column: bankHeldRecords.accountId, rule: "repoint" },
];

/** Every column that points at a category. */
export const CATEGORY_REFERENCES: readonly RecordReference[] = [
  // The parts of transactions in the category.
  { column: transactionParts.categoryId, rule: "repoint" },
  // The old categories the category was made from, so their later data lands
  // on it, with the label an old category became, if any.
  {
    column: legacyCategoryMap.categoryId,
    rule: "repoint-label",
    labelColumn: legacyCategoryMap.label,
  },
  // The classification results of the old version that chose the category.
  { column: legacyClassificationResults.categoryId, rule: "repoint" },
  // The subcategories of a root: a category with any is neither deleted nor
  // merged, and the delete says so on its own (`has-children`).
  { column: categories.parentId, rule: "block-delete" },
];

/** What a column of labels of another area does when two labels of a category become one. */
export type LabelJoin = (
  tx: DbTransaction,
  change: {
    categoryId: CategoryId;
    /** The key (`labelKey`) of the label renamed. */
    key: string;
    /** The new spelling, which may be the spelling of another label of the category. */
    to: string;
  },
) => Promise<{ updated: number; merged: number }>;

/**
 * A column that holds a label of a labeled category outside the parts of
 * transactions (a budget line, a fixed item, a rule), with the column of the
 * category the label belongs to, in the same table. The spelling of a label in
 * a category (`canonicalLabel` in `label-canonical.ts`) reads these columns
 * when no part uses the label, the unification of spellings
 * (`unifyLabelSpellings` in `label-write.ts`) writes the chosen spelling to
 * them, and a rename of a label (`renameLabel`, same file) writes the new name
 * to them in the same database transaction. Without `join` a rename only
 * rewrites the column; with it, the area itself rewrites its rows and joins
 * those that land on the same label (budget lines of one month, say), and
 * gives how many rows it changed and how many it joined.
 */
export type LabelReference = {
  table: PgTable;
  column: AnyPgColumn;
  categoryColumn: AnyPgColumn;
  join?: LabelJoin;
};

/** Every column that holds a label of a category, besides the parts; none yet. */
export const LABEL_REFERENCES: readonly LabelReference[] = [];
