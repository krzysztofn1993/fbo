// What a merge of one account into another, or of one category into another,
// would do, for the preview of the merge page and for the merge itself, which
// counts the same numbers again under its locks and refuses when they differ
// from those the preview showed.
//
// Accounts:
//
// A merge moves every transaction of the account that goes away (the source)
// to the account that stays (the target), as a move to another account does
// (`account-move-write.ts`): a transaction with a reporting scope or person set
// by hand keeps it, every other one takes the scope and person of the target.
// Only the effective scope of an approved transaction changes the totals of
// the month overview. The stored opening balances of the source follow the
// rule of `mergeOpeningBalances` (`src/lib/balances/account-merge-write.ts`):
// a month with a balance on both accounts sums them on the target, a balance
// of the source alone is deleted (`accountMergeBalanceCounts`). The terms of
// fixed items of the plan on the source move to the target
// (`fixedPlanTermMergeCounts` in `src/lib/fixed-plan/merge-counts.ts`).
//
// Categories: a merge moves every part, old classification result and old
// category of the previous version from the category that goes away (the
// source) to the category that stays (the target), whose kind the parts take.
// Only categories without subcategories merge, the built-in one only as the
// target, and a labeled category only into a labeled one (its labels would be
// lost). Into a labeled category, a part or old result without a label gets
// the name of the source as its label, with a capital first letter, and a
// label the target already uses (by `labelKey`, any case) gets the one
// spelling the target gives it, so the target keeps one spelling per label.
// The old categories of the previous version that the source was made from
// follow the same rule for the label they keep in the map: a source without
// labels names them after itself in a labeled target, and a label of theirs
// takes the target's spelling; those of a labeled source without a label keep
// none, as their parts bring labels of their own. The items of budgets of the
// source take the label a part with their label gets, and one that lands on a
// label the target has in the same budget is summed into it
// (`budgetItemMergeCounts` in `src/lib/budget/merge-counts.ts`). The terms
// of fixed items of the plan in the source move to the target and take the
// label a part with their label gets (`fixedPlanTermMergeCounts`), and so do
// the matches of occurrences to transactions that froze the source
// (`fixedPlanMatchMergeCounts`). The classification rules of the source move
// to the target too, with the label a part with their label gets, and those
// not deleted are counted (`ruleMergeCounts` in `src/lib/rules/merge-counts.ts`),
// as are those narrowed to the source of a merge of accounts.
//
// Reads only. Takes the database handle, or an open transaction, as a
// parameter and is loaded by the database tests, so it imports only packages
// and relative `.ts` paths.

import { and, count, eq, isNotNull, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  type AccountMergeBalanceCounts,
  accountMergeBalanceCounts,
} from "../balances/account-merge-counts.ts";
import { budgetItemMergeCounts } from "../budget/merge-counts.ts";
import {
  fixedPlanMatchMergeCounts,
  type FixedPlanTermMergeCounts,
  fixedPlanTermMergeCounts,
} from "../fixed-plan/merge-counts.ts";
import { type RuleMergeCounts, ruleMergeCounts } from "../rules/merge-counts.ts";
import {
  bankConnectionAccounts,
  bankConnections,
  bankHeldRecords,
  categories,
  legacyCategoryMap,
  legacyClassificationResults,
  legacyTransactionSources,
  transactionBankSources,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { AccountId, CategoryId } from "../ids.ts";
import {
  classificationStateColumn,
  classificationStates,
} from "../transactions/classification-state-sql.ts";
import { chooseLabelSpelling, type LabelSpelling } from "./label-spelling.ts";
import { capitalizeLabel, labelKey } from "./labels.ts";
import {
  type AccountListItem,
  type CategoryDetails,
  getAccount,
  getCategory,
  splitsMixingKinds,
} from "./queries.ts";
import { LABEL_REFERENCES, type MergeRelabel } from "./references.ts";

/** An account of a merge, as far as the merge changes its transactions. */
export type MergedAccount = Pick<AccountListItem, "id" | "reportingScope" | "personId">;

/**
 * What a merge does to the transactions, stored opening balances, terms of
 * fixed items and classification rules of the source.
 */
export type AccountMergeCounts = AccountMergeBalanceCounts &
  FixedPlanTermMergeCounts &
  RuleMergeCounts & {
  /** Every transaction of the source, all of which move to the target. */
  transactions: number;
  /** The approved ones among them. */
  approved: number;
  /** Those that take another reporting scope from the target: no scope set by hand. */
  scopeChanges: number;
  /** The approved ones among them: their months change their totals. */
  approvedScopeChanges: number;
  /** Those that take another person from the target: no person set by hand. */
  personChanges: number;
};

/**
 * Why two accounts cannot be merged: also when both download from an account
 * of a bank in a connection that is not deleted (`bank-mapped-both`), or when
 * both hold the same operation of a bank (`bank-entry-conflict`).
 */
export type AccountMergeRefusal =
  | "same-account"
  | "currency-mismatch"
  | "not-found"
  | "bank-mapped-both"
  | "bank-entry-conflict";

/** Whether the account `id` downloads from an account of a bank in a connection that is not deleted. */
async function hasLiveBankMapping(
  db: NodePgDatabase | DbTransaction,
  id: AccountId,
): Promise<boolean> {
  const [row] = await db
    .select({ id: bankConnectionAccounts.id })
    .from(bankConnectionAccounts)
    .innerJoin(bankConnections, eq(bankConnections.id, bankConnectionAccounts.connectionId))
    .where(
      and(
        eq(bankConnectionAccounts.accountId, id),
        eq(bankConnectionAccounts.mapping, "assigned"),
        ne(bankConnections.status, "deleted"),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * The hashes of the entries of banks the account `id` knows an operation by:
 * of the transactions downloaded into it, of the operations of banks moved
 * over from the old version onto it, and of the operations of banks that wait
 * for a decision on it.
 */
async function bankEntryHashes(
  db: NodePgDatabase | DbTransaction,
  id: AccountId,
): Promise<Set<string>> {
  // One after another: an open transaction runs one query at a time.
  const downloaded = await db
    .select({ hash: transactionBankSources.entryHash })
    .from(transactionBankSources)
    .where(eq(transactionBankSources.dedupeAccountId, id));
  const migrated = await db
    .select({ hash: legacyTransactionSources.bankRecordIdHash })
    .from(legacyTransactionSources)
    .innerJoin(transactions, eq(transactions.id, legacyTransactionSources.transactionId))
    .where(
      and(
        eq(transactions.accountId, id),
        eq(legacyTransactionSources.sourceKind, "bank_api"),
        isNotNull(legacyTransactionSources.bankRecordIdHash),
      ),
    );
  const held = await db
    .select({ hash: bankHeldRecords.entryHash })
    .from(bankHeldRecords)
    .where(eq(bankHeldRecords.accountId, id));
  return new Set(
    [...downloaded, ...migrated, ...held].flatMap((row) => (row.hash === null ? [] : [row.hash])),
  );
}

/**
 * Why the accounts of a bank keep `sourceId` and `targetId` apart, or null:
 * both download from a bank (the target could take only one assignment), or
 * both know the same operation of a bank (after a merge every download would
 * find it twice). Takes an open transaction too, so the merge checks under its
 * own locks.
 */
export async function accountMergeBankRefusal(
  db: NodePgDatabase | DbTransaction,
  sourceId: AccountId,
  targetId: AccountId,
): Promise<"bank-mapped-both" | "bank-entry-conflict" | null> {
  if ((await hasLiveBankMapping(db, sourceId)) && (await hasLiveBankMapping(db, targetId))) {
    return "bank-mapped-both";
  }
  const source = await bankEntryHashes(db, sourceId);
  if (source.size > 0) {
    const target = await bankEntryHashes(db, targetId);
    if ([...source].some((hash) => target.has(hash))) {
      return "bank-entry-conflict";
    }
  }
  return null;
}

/** An account of the preview, with what the page shows of it. */
export type AccountMergeSide = Pick<
  AccountListItem,
  "id" | "name" | "currency" | "reportingScope" | "personId" | "personName"
>;

export type AccountMergePreview =
  | { ok: true; source: AccountMergeSide; target: AccountMergeSide; counts: AccountMergeCounts }
  | { ok: false; reason: AccountMergeRefusal };

/**
 * What merging `source` into `target` does to the transactions and stored
 * opening balances of `source`. Takes an open transaction too, so the merge
 * counts under its own locks.
 */
export async function accountMergeCounts(
  db: NodePgDatabase | DbTransaction,
  source: MergedAccount,
  target: MergedAccount,
): Promise<AccountMergeCounts> {
  const approved = sql`${classificationStateColumn} = 'approved'`;
  const followsScope = sql`${transactions.reportingScopeOverride} is null`;
  const followsPerson = sql`${transactions.personOverrideId} is null`;
  const [row] = await db
    .select({
      transactions: sql<number>`count(*)::int`,
      approved: sql<number>`(count(*) filter (where ${approved}))::int`,
      followingScope: sql<number>`(count(*) filter (where ${followsScope}))::int`,
      approvedFollowingScope: sql<number>`(count(*) filter (where ${followsScope} and ${approved}))::int`,
      followingPerson: sql<number>`(count(*) filter (where ${followsPerson}))::int`,
    })
    .from(transactions)
    .innerJoin(classificationStates, eq(classificationStates.transactionId, transactions.id))
    .where(eq(transactions.accountId, source.id));
  const counted = row ?? {
    transactions: 0,
    approved: 0,
    followingScope: 0,
    approvedFollowingScope: 0,
    followingPerson: 0,
  };
  // After the query above: an open transaction runs one query at a time.
  const balances = await accountMergeBalanceCounts(db, {
    sourceId: source.id,
    targetId: target.id,
  });
  const terms = await fixedPlanTermMergeCounts(db, { column: "accountId", sourceId: source.id });
  const rules = await ruleMergeCounts(db, { column: "accountId", sourceId: source.id });
  const scopeDiffers = source.reportingScope !== target.reportingScope;
  return {
    transactions: counted.transactions,
    approved: counted.approved,
    scopeChanges: scopeDiffers ? counted.followingScope : 0,
    approvedScopeChanges: scopeDiffers ? counted.approvedFollowingScope : 0,
    personChanges: source.personId !== target.personId ? counted.followingPerson : 0,
    ...balances,
    ...terms,
    ...rules,
  };
}

/** Whether two sets of counts are the same. */
export function sameMergeCounts(a: AccountMergeCounts, b: AccountMergeCounts): boolean {
  return (Object.keys(a) as (keyof AccountMergeCounts)[]).every((key) => a[key] === b[key]);
}

/**
 * What merging the account `sourceId` into the account `targetId` would do, or
 * why they cannot be merged: the same account, a missing one, accounts of two
 * currencies, or accounts the connections to banks keep apart
 * (`accountMergeBankRefusal`).
 */
export async function previewAccountMerge(
  db: NodePgDatabase,
  sourceId: AccountId,
  targetId: AccountId,
): Promise<AccountMergePreview> {
  if (sourceId === targetId) {
    return { ok: false, reason: "same-account" };
  }
  const [source, target] = await Promise.all([getAccount(db, sourceId), getAccount(db, targetId)]);
  if (source === null || target === null) {
    return { ok: false, reason: "not-found" };
  }
  if (source.currency !== target.currency) {
    return { ok: false, reason: "currency-mismatch" };
  }
  const bankRefusal = await accountMergeBankRefusal(db, sourceId, targetId);
  if (bankRefusal !== null) {
    return { ok: false, reason: bankRefusal };
  }
  const side = (account: AccountListItem): AccountMergeSide => ({
    id: account.id,
    name: account.name,
    currency: account.currency,
    reportingScope: account.reportingScope,
    personId: account.personId,
    personName: account.personName,
  });
  return {
    ok: true,
    source: side(source),
    target: side(target),
    counts: await accountMergeCounts(db, source, target),
  };
}

/** What a merge does to the rows of the source category. */
export type CategoryMergeCounts = {
  /** Every part in the source, in any state, all of which move to the target. */
  parts: number;
  /** The transactions with an approved part in the source, whose totals a new kind changes. */
  approvedTransactions: number;
  /** The parts without a label that get the name of the source as their label. */
  labelsAssigned: number;
  /** The parts whose label takes the spelling the target gives it. */
  labelsUnified: number;
  /** The old classification results that chose the source. */
  legacyResults: number;
  /** The items of budgets in the source, all of which move to the target (`mergeBudgetItems`). */
  budgetItems: number;
  /** The items among them summed into an item the target has in the same budget and label. */
  budgetItemsJoined: number;
  /** The terms of fixed items in the source, all of which move to the target. */
  fixedPlanTerms: number;
  /** The matches of occurrences to transactions frozen in the source, all of which move to the target. */
  fixedPlanMatches: number;
  /** The classification rules not deleted in the source; every rule of the source moves to the target. */
  classificationRules: number;
  /** The kind the parts of the source have, and the kind of the target they take. */
  sourceKind: MergedCategory["kind"];
  targetKind: MergedCategory["kind"];
};

/** Why two categories cannot be merged. */
export type CategoryMergeRefusal =
  | "same-category"
  | "not-found"
  | "builtin-source"
  | "has-children"
  | "labeled-into-standard"
  | "kind-mixes-splits";

/**
 * A merge refused, with the number of approved transactions whose split would
 * mix kinds for `kind-mixes-splits`.
 */
export type CategoryMergeRefused =
  | { ok: false; reason: Exclude<CategoryMergeRefusal, "kind-mixes-splits"> }
  | { ok: false; reason: "kind-mixes-splits"; transactions: number };

/**
 * Refuses a merge whose new kind for the parts of `source` would leave an
 * approved transaction with a split that mixes kinds (`splitsMixingKinds`),
 * or gives null. Takes an open transaction too, so the merge counts under its
 * own locks.
 */
export async function mergeKindProblem(
  db: NodePgDatabase | DbTransaction,
  source: Pick<MergedCategory, "id" | "kind">,
  target: Pick<MergedCategory, "kind">,
): Promise<Extract<CategoryMergeRefused, { reason: "kind-mixes-splits" }> | null> {
  if (source.kind === target.kind) {
    return null;
  }
  const transactions = await splitsMixingKinds(db, source.id, target.kind);
  return transactions === 0 ? null : { ok: false, reason: "kind-mixes-splits", transactions };
}

/** A category of a merge, as far as the merge reads it. */
export type MergedCategory = Pick<CategoryDetails, "id" | "name" | "kind" | "type">;

/**
 * A label a merge gives: the parts and old results of the source with the
 * label `from` (null for none) take the label `to`; `parts` of them are parts.
 */
export type CategoryMergeRelabel = {
  from: string | null;
  to: string;
  parts: number;
};

/** What a merge does: its numbers, and the labels that change. */
export type CategoryMergePlan = {
  counts: CategoryMergeCounts;
  /** In the order of their spelling, no label first; only labels that change. */
  relabels: CategoryMergeRelabel[];
  /** The labels the rows of the old-version map of the source take; only those that change. */
  legacyMapRelabels: MergeRelabel[];
  /**
   * The label a part of the source with the label `label` (null for none)
   * takes, every label included; the rows of other areas that follow the
   * parts take it too (`MergedRecords.labelOf`).
   */
  labelOf: (label: string | null) => string | null;
};

/**
 * The one spelling of each label the category `categoryId` uses, by key: of
 * its parts in every state or, for a key no part uses, of the other columns of
 * labels (`LABEL_REFERENCES`), as `canonicalLabel` reads it.
 */
async function categorySpellings(
  db: NodePgDatabase | DbTransaction,
  categoryId: CategoryId,
): Promise<Map<string, string>> {
  const found = new Map<string, LabelSpelling[]>();
  const add = (
    rows: readonly { label: unknown; parts: number }[],
    only: (key: string) => boolean,
  ) => {
    for (const row of rows) {
      if (typeof row.label !== "string" || !only(labelKey(row.label))) {
        continue;
      }
      const key = labelKey(row.label);
      found.set(key, [...(found.get(key) ?? []), { label: row.label, parts: row.parts }]);
    }
  };
  const parts = await db
    .select({ label: transactionParts.label, parts: count() })
    .from(transactionParts)
    .where(eq(transactionParts.categoryId, categoryId))
    .groupBy(transactionParts.label);
  add(parts, () => true);
  const inParts = new Set(found.keys());
  for (const reference of LABEL_REFERENCES) {
    const rows = await db
      .select({ label: reference.column, parts: count() })
      .from(reference.table)
      .where(and(eq(reference.categoryColumn, categoryId), isNotNull(reference.column)))
      .groupBy(reference.column);
    add(rows, (key) => !inParts.has(key));
  }
  return new Map([...found].map(([key, spellings]) => [key, chooseLabelSpelling(spellings)]));
}

/**
 * What merging `source` into `target` does to the rows of `source`: its
 * numbers and the labels that change. Takes an open transaction too, so the
 * merge counts under its own locks. The caller has checked that the two can
 * be merged (`categoryMergeRefusal`).
 */
export async function categoryMergePlan(
  db: NodePgDatabase | DbTransaction,
  source: MergedCategory,
  target: MergedCategory,
): Promise<CategoryMergePlan> {
  // One after another: an open transaction runs one query at a time.
  const partLabels = await db
    .select({ label: transactionParts.label, rows: count() })
    .from(transactionParts)
    .where(eq(transactionParts.categoryId, source.id))
    .groupBy(transactionParts.label);
  const resultLabels = await db
    .select({ label: legacyClassificationResults.label, rows: count() })
    .from(legacyClassificationResults)
    .where(eq(legacyClassificationResults.categoryId, source.id))
    .groupBy(legacyClassificationResults.label);
  const mapLabels = await db
    .selectDistinct({ label: legacyCategoryMap.label })
    .from(legacyCategoryMap)
    .where(eq(legacyCategoryMap.categoryId, source.id));
  const approved = await db
    .select({
      transactions: sql<number>`count(distinct ${transactionParts.transactionId})::int`,
    })
    .from(transactionParts)
    .where(and(eq(transactionParts.categoryId, source.id), eq(transactionParts.approved, true)));

  // Into a category without labels, nothing is labeled: a labeled source is
  // refused before, and a part of a category without labels has none.
  const spellings =
    target.type === "labeled" ? await categorySpellings(db, target.id) : new Map<string, string>();
  const relabel = (label: string | null): string | null => {
    if (target.type !== "labeled") {
      return label;
    }
    const given = label ?? capitalizeLabel(source.name.trim());
    return spellings.get(labelKey(given)) ?? given;
  };

  const budget = await budgetItemMergeCounts(db, {
    sourceId: source.id,
    targetId: target.id,
    labelOf: relabel,
  });
  const terms = await fixedPlanTermMergeCounts(db, { column: "categoryId", sourceId: source.id });
  const matches = await fixedPlanMatchMergeCounts(db, source.id);
  const rules = await ruleMergeCounts(db, { column: "categoryId", sourceId: source.id });

  const relabels = new Map<string | null, CategoryMergeRelabel>();
  const counts: CategoryMergeCounts = {
    parts: 0,
    approvedTransactions: approved[0]?.transactions ?? 0,
    labelsAssigned: 0,
    labelsUnified: 0,
    legacyResults: 0,
    ...budget,
    ...terms,
    ...matches,
    ...rules,
    sourceKind: source.kind,
    targetKind: target.kind,
  };
  for (const { label, rows } of partLabels) {
    counts.parts += rows;
    const to = relabel(label);
    if (to === label || to === null) {
      continue;
    }
    relabels.set(label, { from: label, to, parts: rows });
    if (label === null) {
      counts.labelsAssigned += rows;
    } else {
      counts.labelsUnified += rows;
    }
  }
  for (const { label, rows } of resultLabels) {
    counts.legacyResults += rows;
    const to = relabel(label);
    if (to !== label && to !== null && !relabels.has(label)) {
      relabels.set(label, { from: label, to, parts: 0 });
    }
  }
  // A map row without a label stands for a whole old category: of a source
  // without labels it takes the name of the source, of a labeled one it
  // keeps none.
  const legacyMapRelabels: MergeRelabel[] = [];
  for (const { label } of mapLabels) {
    const to = label === null && source.type === "labeled" ? null : relabel(label);
    if (to !== label && to !== null) {
      legacyMapRelabels.push({ from: label, to });
    }
  }
  const byFrom = (a: { from: string | null }, b: { from: string | null }) =>
    a.from === null ? -1 : b.from === null ? 1 : a.from < b.from ? -1 : a.from > b.from ? 1 : 0;
  return {
    counts,
    relabels: [...relabels.values()].sort(byFrom),
    legacyMapRelabels: legacyMapRelabels.sort(byFrom),
    labelOf: relabel,
  };
}

/** Whether two sets of counts of a category merge are the same. */
export function sameCategoryMergeCounts(a: CategoryMergeCounts, b: CategoryMergeCounts): boolean {
  return (Object.keys(a) as (keyof CategoryMergeCounts)[]).every((key) => a[key] === b[key]);
}

/** A category of a merge with what the rule needs to know of it. */
export type CategoryMergeCandidate = Pick<CategoryDetails, "id" | "type" | "builtinRole"> & {
  /** Its subcategories. */
  children: number;
};

/**
 * Why `source` cannot be merged into `target`, or null when it can: the same
 * category, a built-in source, a category with subcategories on either side
 * (only a category that holds parts merges), or a labeled source into a
 * category without labels.
 */
export function categoryMergeRefusal(
  source: CategoryMergeCandidate,
  target: CategoryMergeCandidate,
): Exclude<CategoryMergeRefusal, "kind-mixes-splits"> | null {
  if (source.id === target.id) {
    return "same-category";
  }
  if (source.builtinRole !== null) {
    return "builtin-source";
  }
  if (source.children > 0 || target.children > 0) {
    return "has-children";
  }
  if (source.type === "labeled" && target.type !== "labeled") {
    return "labeled-into-standard";
  }
  return null;
}

/** The number of subcategories of the category `id`. */
export async function countChildren(
  db: NodePgDatabase | DbTransaction,
  id: CategoryId,
): Promise<number> {
  const [row] = await db
    .select({ rows: count() })
    .from(categories)
    .where(eq(categories.parentId, id));
  return row?.rows ?? 0;
}

/** A category of the preview: its name, its path ("Root / Subcategory"), kind and type. */
export type CategoryMergeSide = MergedCategory & { path: string };

export type CategoryMergePreview =
  | {
      ok: true;
      source: CategoryMergeSide;
      target: CategoryMergeSide;
      counts: CategoryMergeCounts;
      /** The kind the parts had and take, or null when both categories have the same. */
      kindChange: {
        before: MergedCategory["kind"];
        after: MergedCategory["kind"];
      } | null;
      /** The labels the parts get, with their numbers: only those that change. */
      labels: CategoryMergeRelabel[];
    }
  | CategoryMergeRefused;

/** The category as a side of the preview. */
function mergeSide(category: CategoryDetails): CategoryMergeSide {
  return {
    id: category.id,
    name: category.name,
    kind: category.kind,
    type: category.type,
    path: category.parent === null ? category.name : `${category.parent.name} / ${category.name}`,
  };
}

/**
 * What merging the category `sourceId` into the category `targetId` would do,
 * or why they cannot be merged.
 */
export async function previewCategoryMerge(
  db: NodePgDatabase,
  sourceId: CategoryId,
  targetId: CategoryId,
): Promise<CategoryMergePreview> {
  if (sourceId === targetId) {
    return { ok: false, reason: "same-category" };
  }
  const [source, target, sourceChildren, targetChildren] = await Promise.all([
    getCategory(db, sourceId),
    getCategory(db, targetId),
    countChildren(db, sourceId),
    countChildren(db, targetId),
  ]);
  if (source === null || target === null) {
    return { ok: false, reason: "not-found" };
  }
  const refusal = categoryMergeRefusal(
    { ...source, children: sourceChildren },
    { ...target, children: targetChildren },
  );
  if (refusal !== null) {
    return { ok: false, reason: refusal };
  }
  const kindProblem = await mergeKindProblem(db, source, target);
  if (kindProblem !== null) {
    return kindProblem;
  }
  const plan = await categoryMergePlan(db, source, target);
  return {
    ok: true,
    source: mergeSide(source),
    target: mergeSide(target),
    counts: plan.counts,
    kindChange: source.kind === target.kind ? null : { before: source.kind, after: target.kind },
    labels: plan.relabels.filter((relabel) => relabel.parts > 0),
  };
}
