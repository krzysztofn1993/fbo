// The registry of references: every column that points at a person, an
// account or a category, with what happens to the rows it is in when that record is deleted
// or merged. The check that a record is in use (`countReferences` in
// `queries.ts`) and the merge of two records (`repointReferences` in
// `reference-write.ts`) read these lists, so a new reference counts as soon as
// it is listed here: a record that any listed row points at, whatever the
// rule, is not deleted (unless the entry says which of its rows count as use,
// `inUseWhen`, and the delete takes the others along), and a merge moves
// every listed row by its rule. The
// foreign keys stay `ON DELETE RESTRICT`: a reference missing from a list ends
// a delete in a database error rather than in a silent loss, and
// `references.db.test.ts` compares the lists with the foreign keys of the
// database, so a new foreign key without its entry fails the tests.
//
// Data only, no reads or writes of its own (a `custom` rule names the write
// function of its area). Loaded by the database tests and by plain
// `node` scripts, so it imports only packages and relative `.ts` paths.

import { eq, isNull, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";

import { mergeOpeningBalances } from "../balances/account-merge-write.ts";
import {
  joinBudgetItemLabels,
  mergeBudgetItems,
  toggleBudgetItemLabels,
} from "../budget/catalog-write.ts";
import {
  accounts,
  bankConnectionAccounts,
  budgetItems,
  bankHeldRecords,
  categories,
  categorySuggestions,
  chatProposals,
  classificationRules,
  fixedPlanItemTerms,
  fixedPlanMatches,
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
 * merge gives the rows of that label (`MergedRecords.relabels`, or with
 * `labels: "like-parts"` the label a part of that label gets,
 * `MergedRecords.labelOf`): a category without labels merged into a labeled
 * one names the rows without a label after itself, and a label the target
 * spells otherwise takes the target's spelling; `custom` merges the rows with
 * a function of the area that owns them (one that sums rows meeting on the
 * same key, say), from that area's own `*-write.ts`.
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
  /**
   * The label a merge of categories gives a row of the source with the label
   * `label` (null for none): the label a part of the source with that label
   * gets (`categoryMergePlan` in `merge-queries.ts`). The `custom` rules of
   * the plan and the `repoint-label` columns with `labels: "like-parts"`
   * take it; none for a merge of accounts, which gives no label.
   */
  labelOf?: (label: string | null) => string | null;
};

/** A column that holds the ID of a record, and its rule. */
export type RecordReference =
  | { column: AnyPgColumn; rule: "block-delete" }
  | {
      column: AnyPgColumn;
      rule: "repoint";
      /**
       * Which rows of the column count as use of the record (a condition on
       * its table); left out, every row does. Only those keep the record from
       * being deleted (`countReferences`), and the delete of a category
       * (`deleteCategory`) deletes the others with it. A merge moves every
       * row, whatever the condition.
       */
      inUseWhen?: SQL;
    }
  | {
      column: AnyPgColumn;
      rule: "repoint-label";
      /** As for `repoint`: the rows that count as use; left out, every row does. */
      inUseWhen?: SQL;
      /** The column of the label, in the same table. */
      labelColumn: AnyPgColumn;
      /**
       * `like-parts`: the rows take the label a part with their label gets
       * (`MergedRecords.labelOf`); left out, the labels of `relabels`.
       */
      labels?: "like-parts";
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
  // The account of the terms of fixed items of the plan, from a month on.
  { column: fixedPlanItemTerms.accountId, rule: "repoint" },
  // The account a classification rule is narrowed to: a merge moves every
  // rule, deleted ones too. Only a rule not deleted keeps the account from
  // being deleted; the deleted ones go with it.
  {
    column: classificationRules.accountId,
    rule: "repoint",
    inUseWhen: isNull(classificationRules.deletedAt),
  },
];

/** Every column that points at a category. */
export const CATEGORY_REFERENCES: readonly RecordReference[] = [
  // The parts of transactions in the category.
  { column: transactionParts.categoryId, rule: "repoint" },
  // The old categories the category was made from, so their later data lands
  // on it, with the label an old category became, if any. Not like the
  // parts: a row without a label of a labeled category stands for the whole
  // old category and keeps none (`legacyMapRelabels`).
  {
    column: legacyCategoryMap.categoryId,
    rule: "repoint-label",
    labelColumn: legacyCategoryMap.label,
  },
  // The classification results of the old version that chose the category.
  { column: legacyClassificationResults.categoryId, rule: "repoint" },
  // The items of budgets in the category: they take the label a part with
  // their label gets, and an item that lands on a label the target already
  // has in the same budget is summed into it (`mergeBudgetItems`).
  { column: budgetItems.categoryId, rule: "custom", merge: mergeBudgetItems },
  // The terms of fixed items of the plan in the category: they take the label
  // a part with their label gets, and are never summed (an item has one term
  // per month it changed from).
  {
    column: fixedPlanItemTerms.categoryId,
    rule: "repoint-label",
    labelColumn: fixedPlanItemTerms.label,
    labels: "like-parts",
  },
  // The category frozen in the match of an occurrence of a fixed item to a
  // transaction: like the terms, it takes the label a part with its label
  // gets, and matches are never summed (one per occurrence).
  {
    column: fixedPlanMatches.resolvedCategoryId,
    rule: "repoint-label",
    labelColumn: fixedPlanMatches.resolvedLabel,
    labels: "like-parts",
  },
  // The category of a proposal of the chat: a merge moves every proposal,
  // finished ones too, with the label a part with its label gets. Only a
  // pending proposal (a stale one too) keeps the category from being
  // deleted; the finished ones go with it.
  {
    column: chatProposals.categoryId,
    rule: "repoint-label",
    labelColumn: chatProposals.label,
    labels: "like-parts",
    inUseWhen: eq(chatProposals.status, "pending"),
  },
  // The category a classification rule suggests: a merge moves every rule,
  // deleted ones too, with the label a part with its label gets. A rule not
  // deleted keeps the category from being deleted, and the delete says so on
  // its own (`has-rules`); the deleted ones go with it.
  {
    column: classificationRules.categoryId,
    rule: "repoint-label",
    labelColumn: classificationRules.label,
    labels: "like-parts",
    inUseWhen: isNull(classificationRules.deletedAt),
  },
  // The category of a suggestion: a merge moves every suggestion, decided
  // ones too, with the label a part with its label gets. Only a pending
  // suggestion (a stale one too) keeps the category from being deleted; the
  // decided ones go with it. A conflict has no category.
  {
    column: categorySuggestions.categoryId,
    rule: "repoint-label",
    labelColumn: categorySuggestions.label,
    labels: "like-parts",
    inUseWhen: eq(categorySuggestions.status, "pending"),
  },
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
 * What a column of labels of another area does when the labels of its
 * category are turned on (`labeled: true`) or off, inside the open database
 * transaction of the edit: the rows of the category without a label take
 * `UNLABELED_PART_LABEL`, or the rows with that label (any case) lose it.
 * Gives how many rows changed.
 */
export type LabelToggle = (
  tx: DbTransaction,
  change: { categoryId: CategoryId; labeled: boolean },
) => Promise<number>;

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
  /**
   * Whether the column follows the labels of its category being turned on or
   * off, as the parts do (`updateCategory` in `category-write.ts`): turning
   * them on gives its rows without a label `UNLABELED_PART_LABEL`, turning
   * them off is refused while a row has another label and else takes that
   * label away. `true` rewrites the column; a function rewrites the rows
   * itself (budget lines that meet on one label, say). Left out for a frozen
   * copy of a label that no one edits, which neither changes nor stops it.
   */
  toggle?: true | LabelToggle;
};

/** Every column that holds a label of a category, besides the parts. */
export const LABEL_REFERENCES: readonly LabelReference[] = [
  // The items of budgets: a rename that lands two items of one budget on the
  // same label sums them into one (`joinBudgetItemLabels`), and so does
  // turning the labels on or off (`toggleBudgetItemLabels`).
  {
    table: budgetItems,
    column: budgetItems.label,
    categoryColumn: budgetItems.categoryId,
    join: joinBudgetItemLabels,
    toggle: toggleBudgetItemLabels,
  },
  // The terms of fixed items: a rename only rewrites the label, two terms of
  // one item are never joined; turning the labels on or off rewrites it too.
  {
    table: fixedPlanItemTerms,
    column: fixedPlanItemTerms.label,
    categoryColumn: fixedPlanItemTerms.categoryId,
    toggle: true,
  },
  // The labels frozen in the matches of occurrences to transactions: a rename
  // rewrites them too, so a paid occurrence stays on the line of its label;
  // two matches are never joined. Turning the labels of the category on or
  // off leaves them as they were, as the old classification results: a copy
  // of the moment of the match that no one edits, which never stops it.
  {
    table: fixedPlanMatches,
    column: fixedPlanMatches.resolvedLabel,
    categoryColumn: fixedPlanMatches.resolvedCategoryId,
  },
  // The labels of the proposals of the chat, in any status: a rename rewrites
  // them, so an apply writes the new name; two proposals that land on one
  // label stay two proposals. Turning the labels of the category on or off
  // leaves them as they were: a pending proposal then shows as stale for its
  // category.
  {
    table: chatProposals,
    column: chatProposals.label,
    categoryColumn: chatProposals.categoryId,
  },
  // The labels of the classification rules, deleted ones too: a rename
  // rewrites them, and two rules that land on one label stay two rules.
  // Turning the labels of the category on or off leaves them as they were:
  // the rule is then marked "Do poprawy" (`ruleProblem`).
  {
    table: classificationRules,
    column: classificationRules.label,
    categoryColumn: classificationRules.categoryId,
  },
  // The labels of the suggestions, in any status: a rename rewrites them, so
  // a pending one is approved with the new name and a rejected one still
  // keeps the same target from coming back. Turning the labels of the
  // category on or off leaves them as they were: the rule they came from is
  // then marked "Do poprawy", and the next run withdraws a pending one.
  {
    table: categorySuggestions,
    column: categorySuggestions.label,
    categoryColumn: categorySuggestions.categoryId,
  },
];
