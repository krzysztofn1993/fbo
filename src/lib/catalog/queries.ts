// Reads people, accounts and the category tree in the shape the pages show
// them, how many rows point at a record, what an edit of a category touches
// (with the approved splits a new kind would mix, `splitsMixingKinds`),
// the labels used in labeled categories, which the label fields suggest and
// the page of the labels of a category lists, and what a rename of a label
// would change.
//
// Takes the database handle as a parameter and knows nothing about Next, so
// the database tests and the browser test setup can load it. Enum values stay
// the English identifiers; the pages translate them. Imports only packages and
// relative `.ts` paths.

import { and, asc, count, eq, getTableName, inArray, isNotNull, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { alias } from "drizzle-orm/pg-core";

import {
  accounts,
  categories,
  categoryKind,
  fixedPlanItemTerms,
  openingBalances,
  persons,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { AccountId, CategoryId, PersonId } from "../ids.ts";
import { type LabelProblem, normalizeLabel } from "../transactions/classification-approval.ts";
import { labelKeySql } from "./label-sql.ts";
import { chooseLabelSpelling } from "./label-spelling.ts";
import { labelKey, UNLABELED_PART_LABEL } from "./labels.ts";
import {
  ACCOUNT_REFERENCES,
  CATEGORY_REFERENCES,
  LABEL_REFERENCES,
  type RecordReference,
} from "./references.ts";

type Account = typeof accounts.$inferSelect;
type Category = typeof categories.$inferSelect;
type CategoryKind = (typeof categoryKind.enumValues)[number];

export type AccountListItem = Pick<
  Account,
  "id" | "name" | "type" | "currency" | "reportingScope" | "personId"
> & {
  /** The name of the person of the account. */
  personName: string;
};

export type CategoryNode = Pick<Category, "id" | "name" | "kind" | "type">;

export type RootCategoryNode = CategoryNode & { children: CategoryNode[] };

/**
 * A root of the tree as `listCategoryTree` gives it: only a root may be built
 * in, and `builtinRole` says what for (null for every other root).
 */
export type CategoryTreeRoot = RootCategoryNode & Pick<Category, "builtinRole">;

const polishOrder = new Intl.Collator("pl");

/** Accounts with their person, `where` narrowing them. */
function selectAccounts(db: NodePgDatabase, where?: SQL) {
  return db
    .select({
      id: accounts.id,
      name: accounts.name,
      type: accounts.type,
      currency: accounts.currency,
      reportingScope: accounts.reportingScope,
      personId: accounts.personId,
      personName: persons.name,
    })
    .from(accounts)
    .innerJoin(persons, eq(persons.id, accounts.personId))
    .where(where);
}

/** Every account with its person, by name in Polish alphabetical order (C before Ć before D). */
export async function listAccounts(db: NodePgDatabase): Promise<AccountListItem[]> {
  const rows = await selectAccounts(db);
  // Sorted here rather than in SQL: the database collation need not be Polish.
  return rows.sort((a, b) => polishOrder.compare(a.name, b.name) || a.id.localeCompare(b.id));
}

/** One account with its person, or null when there is none with this ID. */
export async function getAccount(
  db: NodePgDatabase,
  id: AccountId,
): Promise<AccountListItem | null> {
  const [row] = await selectAccounts(db, eq(accounts.id, id));
  return row ?? null;
}

/** What an edit of an account touches, for the texts of its form. */
export type AccountEditImpact = {
  /** The transactions on the account; with any, its currency is locked. */
  transactions: number;
  /** The stored opening balances of the account, amounts in its currency; with any, it is locked too. */
  openingBalances: number;
  /** The terms of fixed items of the plan with the account, in its currency; with any, it is locked too. */
  fixedPlanTerms: number;
  /** Those that take the reporting scope of the account: no scope set by hand. */
  followingScope: number;
  /** Those that take the person of the account: no person set by hand. */
  followingPerson: number;
  /**
   * Every row that points at the account (`ACCOUNT_REFERENCES`): the
   * transactions, the old accounts it was made from, the stored opening
   * balances and their trace from the old version, the terms of fixed items.
   * With any, the account is not deleted.
   */
  references: number;
};

/** What an edit of the account `id` touches; zeros for an account that is not there. */
export async function accountEditImpact(
  db: NodePgDatabase,
  id: AccountId,
): Promise<AccountEditImpact> {
  const [row] = await db
    .select({
      transactions: sql<number>`count(*)::int`,
      followingScope: sql<number>`(count(*) filter (where ${transactions.reportingScopeOverride} is null))::int`,
      followingPerson: sql<number>`(count(*) filter (where ${transactions.personOverrideId} is null))::int`,
    })
    .from(transactions)
    .where(eq(transactions.accountId, id));
  const counted = row ?? { transactions: 0, followingScope: 0, followingPerson: 0 };
  const [balances] = await db
    .select({ rows: count() })
    .from(openingBalances)
    .where(eq(openingBalances.accountId, id));
  const [terms] = await db
    .select({ rows: count() })
    .from(fixedPlanItemTerms)
    .where(eq(fixedPlanItemTerms.accountId, id));
  return {
    transactions: counted.transactions,
    openingBalances: balances?.rows ?? 0,
    fixedPlanTerms: terms?.rows ?? 0,
    followingScope: counted.followingScope,
    followingPerson: counted.followingPerson,
    references: await countReferences(db, ACCOUNT_REFERENCES, id),
  };
}

/**
 * A person as the people page shows it: with the number of its accounts and
 * of the transactions it was set on by hand. With either, it is not deleted.
 */
export type PersonListItem = {
  id: PersonId;
  name: string;
  accountCount: number;
  overrideCount: number;
};

/** People with the number of their accounts and transactions, `where` narrowing them. */
function selectPeople(db: NodePgDatabase, where?: SQL) {
  return db
    .select({
      id: persons.id,
      name: persons.name,
      accountCount: sql<number>`count(${accounts.id})::int`,
      overrideCount: sql<number>`(select count(*) from ${transactions}
        where ${transactions.personOverrideId} = ${persons.id})::int`,
    })
    .from(persons)
    .leftJoin(accounts, eq(accounts.personId, persons.id))
    .where(where)
    .groupBy(persons.id);
}

/** Every person with the numbers of `PersonListItem`, by name in Polish alphabetical order. */
export async function listPeople(db: NodePgDatabase): Promise<PersonListItem[]> {
  const rows = await selectPeople(db);
  return rows.sort((a, b) => polishOrder.compare(a.name, b.name) || a.id.localeCompare(b.id));
}

/** One person with the numbers of `PersonListItem`, or null when there is none with this ID. */
export async function getPerson(db: NodePgDatabase, id: PersonId): Promise<PersonListItem | null> {
  const [row] = await selectPeople(db, eq(persons.id, id));
  return row ?? null;
}

/**
 * How many rows point at the record `id` through the columns of `references`
 * (a list of `references.ts`), all together: zero means nothing uses it. Takes
 * an open transaction too, so a write counts under its own locks.
 */
export async function countReferences(
  db: NodePgDatabase | DbTransaction,
  references: readonly RecordReference[],
  id: string,
): Promise<number> {
  let total = 0;
  for (const { column } of references) {
    const [row] = await db.select({ rows: count() }).from(column.table).where(eq(column, id));
    total += row?.rows ?? 0;
  }
  return total;
}

/**
 * Root categories by `position`, each with its subcategories by `position`.
 * The schema allows two levels, so only direct children of a root are listed.
 */
export async function listCategoryTree(db: NodePgDatabase): Promise<CategoryTreeRoot[]> {
  const rows = await db
    .select({
      id: categories.id,
      parentId: categories.parentId,
      name: categories.name,
      kind: categories.kind,
      type: categories.type,
      builtinRole: categories.builtinRole,
    })
    .from(categories)
    .orderBy(asc(categories.position), asc(categories.id));

  const roots: CategoryTreeRoot[] = [];
  const rootsById = new Map<CategoryId, CategoryTreeRoot>();
  for (const { parentId, ...node } of rows) {
    if (parentId === null) {
      const root = { ...node, children: [] };
      roots.push(root);
      rootsById.set(root.id, root);
    }
  }
  // Only a root may be built in, so a subcategory leaves the field out.
  for (const { parentId, id, name, kind, type } of rows) {
    if (parentId !== null) {
      rootsById.get(parentId)?.children.push({ id, name, kind, type });
    }
  }
  return roots;
}

/** A category as its edit page shows it, with the root above it, if any. */
export type CategoryDetails = Pick<
  Category,
  "id" | "parentId" | "name" | "kind" | "type" | "builtinRole"
> & {
  parent: Pick<Category, "id" | "name" | "kind" | "type"> | null;
};

/** One category with the root above it, or null when there is none with this ID. */
export async function getCategory(
  db: NodePgDatabase,
  id: CategoryId,
): Promise<CategoryDetails | null> {
  const parents = alias(categories, "parents");
  const [row] = await db
    .select({
      id: categories.id,
      parentId: categories.parentId,
      name: categories.name,
      kind: categories.kind,
      type: categories.type,
      builtinRole: categories.builtinRole,
      parentName: parents.name,
      parentKind: parents.kind,
      parentType: parents.type,
    })
    .from(categories)
    .leftJoin(parents, eq(parents.id, categories.parentId))
    .where(eq(categories.id, id));
  if (row === undefined) {
    return null;
  }
  const { parentName, parentKind, parentType, ...category } = row;
  return {
    ...category,
    parent:
      category.parentId === null || parentName === null || parentKind === null || parentType === null
        ? null
        : { id: category.parentId, name: parentName, kind: parentKind, type: parentType },
  };
}

/**
 * How many approved transactions with two or more parts would mix kinds if the
 * parts in the category `categoryId` were of the kind `kind` (a change of its
 * kind, or a merge into a category of that kind), while they do not mix them
 * now: the split rule of S-06 (`kindsMixed` in `classification-approval.ts`)
 * refuses a split with a transfer among two or more parts, or with income and
 * expense together, so such a change is refused, and a split that already
 * mixes them does not stop it. Takes an open transaction too, so a write
 * counts under its own locks.
 */
export async function splitsMixingKinds(
  db: NodePgDatabase | DbTransaction,
  categoryId: CategoryId,
  kind: CategoryKind,
): Promise<number> {
  const after = sql`(case when ${transactionParts.categoryId} = ${categoryId}
    then ${kind}::category_kind else ${categories.kind} end)`;
  const mixes = (kinds: SQL) =>
    sql`(bool_or(${kinds} = 'transfer') or count(distinct ${kinds}) > 1)`;
  const mixed = db
    .select({ id: transactionParts.transactionId })
    .from(transactionParts)
    .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
    .where(
      inArray(
        transactionParts.transactionId,
        db
          .select({ id: transactionParts.transactionId })
          .from(transactionParts)
          .where(eq(transactionParts.categoryId, categoryId)),
      ),
    )
    .groupBy(transactionParts.transactionId)
    .having(
      sql`count(*) >= 2 and bool_and(${transactionParts.approved})
        and ${mixes(after)} and not ${mixes(sql`${categories.kind}`)}`,
    )
    .as("mixed");
  const [row] = await db.select({ transactions: count() }).from(mixed);
  return row?.transactions ?? 0;
}

/** What an edit of a category touches, for the texts of its form. */
export type CategoryEditImpact = {
  /** Every part in the category, in any state; with any, no subcategory goes under it. */
  parts: number;
  /** The transactions with an approved part in it, whose totals a new kind changes. */
  approvedTransactions: number;
  /**
   * For each other kind, the approved transactions whose split would mix kinds
   * with it (`splitsMixingKinds`); a change to a kind with any is refused.
   */
  mixedSplits: Partial<Record<CategoryKind, number>>;
  /** Its parts without a label, which turning its labels on labels. */
  unlabeledParts: number;
  /** Its parts labeled `UNLABELED_PART_LABEL` (any case), which turning its labels off clears. */
  unlabeledLabelParts: number;
  /** Its parts with any other label, which keep its labels on. */
  otherLabelParts: number;
  /** Its subcategories. */
  children: number;
  /**
   * Every row that points at it (`CATEGORY_REFERENCES`): its parts, the old
   * categories it was made from, old classification results, subcategories.
   * With any, it is not deleted.
   */
  references: number;
};

/** What an edit of the category `id` touches; zeros for a category that is not there. */
export async function categoryEditImpact(
  db: NodePgDatabase,
  id: CategoryId,
): Promise<CategoryEditImpact> {
  const unlabeledKey = labelKey(UNLABELED_PART_LABEL);
  const key = labelKeySql(transactionParts.label);
  const [row] = await db
    .select({
      parts: sql<number>`count(*)::int`,
      approvedTransactions: sql<number>`(count(distinct ${transactionParts.transactionId}) filter (where ${transactionParts.approved}))::int`,
      unlabeledParts: sql<number>`(count(*) filter (where ${transactionParts.label} is null))::int`,
      unlabeledLabelParts: sql<number>`(count(*) filter (where ${key} = ${unlabeledKey}))::int`,
      otherLabelParts: sql<number>`(count(*) filter (where ${transactionParts.label} is not null and ${key} <> ${unlabeledKey}))::int`,
    })
    .from(transactionParts)
    .where(eq(transactionParts.categoryId, id));
  const [children] = await db
    .select({ rows: count() })
    .from(categories)
    .where(eq(categories.parentId, id));
  const [category] = await db
    .select({ kind: categories.kind })
    .from(categories)
    .where(eq(categories.id, id));
  const mixedSplits: Partial<Record<CategoryKind, number>> = {};
  if (category !== undefined && (row?.approvedTransactions ?? 0) > 0) {
    for (const kind of categoryKind.enumValues) {
      if (kind !== category.kind) {
        mixedSplits[kind] = await splitsMixingKinds(db, id, kind);
      }
    }
  }
  return {
    parts: row?.parts ?? 0,
    approvedTransactions: row?.approvedTransactions ?? 0,
    mixedSplits,
    unlabeledParts: row?.unlabeledParts ?? 0,
    unlabeledLabelParts: row?.unlabeledLabelParts ?? 0,
    otherLabelParts: row?.otherLabelParts ?? 0,
    children: children?.rows ?? 0,
    references: await countReferences(db, CATEGORY_REFERENCES, id),
  };
}

/** A label of a category with its parts, in every state. */
export type CategoryLabelGroup = {
  /** The key of the label (`labelKey`), which names it in the address of its rename. */
  key: string;
  /** Its spelling in the category. */
  label: string;
  parts: number;
};

/** The labels of the parts of the category `categoryId` (`key` narrowing them), by key. */
async function labelGroups(
  db: NodePgDatabase,
  categoryId: CategoryId,
  keys?: readonly string[],
): Promise<CategoryLabelGroup[]> {
  const key = labelKeySql(transactionParts.label);
  const rows = await db
    .select({ key, label: transactionParts.label, parts: count() })
    .from(transactionParts)
    .where(
      and(
        eq(transactionParts.categoryId, categoryId),
        isNotNull(transactionParts.label),
        keys === undefined ? undefined : inArray(key, [...keys]),
      ),
    )
    .groupBy(key, transactionParts.label);
  const groups = new Map<string, { label: string; parts: number }[]>();
  for (const row of rows) {
    if (row.label !== null) {
      groups.set(row.key, [...(groups.get(row.key) ?? []), { label: row.label, parts: row.parts }]);
    }
  }
  return [...groups].map(([groupKey, spellings]) => ({
    key: groupKey,
    // One spelling in a category; should there still be several, the one
    // the unification would keep.
    label: spellings.length === 1 ? spellings[0].label : chooseLabelSpelling(spellings),
    parts: spellings.reduce((sum, spelling) => sum + spelling.parts, 0),
  }));
}

/**
 * Every label of the parts of the category `categoryId`, in any state, with
 * its parts, in Polish alphabetical order.
 */
export async function listCategoryLabelGroups(
  db: NodePgDatabase,
  categoryId: CategoryId,
): Promise<CategoryLabelGroup[]> {
  const groups = await labelGroups(db, categoryId);
  return groups.sort((a, b) => polishOrder.compare(a.label, b.label) || a.key.localeCompare(b.key));
}

/** What a rename of a label would change, or why it cannot be done. */
export type LabelRenamePreview =
  | {
      ok: true;
      from: CategoryLabelGroup;
      /** The new name as it would be saved: trimmed, with a capital first letter. */
      to: string;
      /** The other label of the category the new name names, which the rename joins. */
      joined: CategoryLabelGroup | null;
      /** For each column of another area with labels of the category, its rows that would change. */
      references: { table: string; rows: number }[];
    }
  | { ok: false; reason: "label-not-found" | LabelProblem | "unchanged" };

/**
 * What renaming the label `fromKey` of the category `categoryId` to `to`
 * would change: its parts, the parts of the label it would join, and the rows
 * of other areas; the numbers the form sends back with the rename.
 */
export async function previewLabelRename(
  db: NodePgDatabase,
  { categoryId, fromKey, to }: { categoryId: CategoryId; fromKey: string; to: string },
): Promise<LabelRenamePreview> {
  const normalized = normalizeLabel("labeled", to);
  if (!normalized.ok) {
    return normalized;
  }
  if (normalized.label === null) {
    return { ok: false, reason: "label-required" };
  }
  const name = normalized.label;
  const toKey = labelKey(name);
  const keys = [...new Set([fromKey, toKey])];
  const groups = await labelGroups(db, categoryId, keys);
  const from = groups.find((group) => group.key === fromKey);
  if (from === undefined) {
    return { ok: false, reason: "label-not-found" };
  }
  const joined = toKey === fromKey ? null : (groups.find((group) => group.key === toKey) ?? null);
  if (joined === null && toKey === fromKey) {
    const [other] = await db
      .select({ rows: count() })
      .from(transactionParts)
      .where(
        and(
          eq(transactionParts.categoryId, categoryId),
          eq(labelKeySql(transactionParts.label), fromKey),
          sql`${transactionParts.label} <> ${name}`,
        ),
      );
    if ((other?.rows ?? 0) === 0) {
      return { ok: false, reason: "unchanged" };
    }
  }
  const references: { table: string; rows: number }[] = [];
  for (const reference of LABEL_REFERENCES) {
    const [row] = await db
      .select({ rows: count() })
      .from(reference.table)
      .where(
        and(
          eq(reference.categoryColumn, categoryId),
          inArray(labelKeySql(reference.column), keys),
        ),
      );
    references.push({ table: getTableName(reference.table), rows: row?.rows ?? 0 });
  }
  return { ok: true, from, to: name, joined, references };
}

/** The most labels a label field suggests for one category. */
export const CATEGORY_LABELS_LIMIT = 50;

/**
 * The labels used in the approved parts of each labeled category, or of the
 * categories `categoryIds` only: per category at most `CATEGORY_LABELS_LIMIT`,
 * the most used first, then in Polish alphabetical order. A label is one by
 * its key (`labelKey`, any case) and comes in the one spelling the category
 * gives it; should a category still spell it in several ways, the smallest
 * spelling stands for them all. A category without such parts has no entry.
 */
export async function listLabeledCategoryLabels(
  db: NodePgDatabase,
  categoryIds?: readonly CategoryId[],
): Promise<Map<CategoryId, string[]>> {
  if (categoryIds !== undefined && categoryIds.length === 0) {
    return new Map();
  }
  const key = labelKeySql(transactionParts.label);
  const rows = await db
    .select({
      categoryId: transactionParts.categoryId,
      label: sql<string>`min(${transactionParts.label})`,
      parts: count(),
    })
    .from(transactionParts)
    .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
    .where(
      and(
        eq(categories.type, "labeled"),
        eq(transactionParts.approved, true),
        sql`${transactionParts.label} IS NOT NULL`,
        categoryIds === undefined ? undefined : inArray(transactionParts.categoryId, [...categoryIds]),
      ),
    )
    .groupBy(transactionParts.categoryId, key);

  const byCategory = new Map<CategoryId, { label: string; parts: number }[]>();
  for (const row of rows) {
    const labels = byCategory.get(row.categoryId) ?? [];
    labels.push({ label: row.label, parts: row.parts });
    byCategory.set(row.categoryId, labels);
  }
  // Sorted here rather than in SQL: the database collation need not be Polish.
  return new Map(
    [...byCategory].map(([categoryId, labels]) => [
      categoryId,
      labels
        .sort((a, b) => b.parts - a.parts || polishOrder.compare(a.label, b.label))
        .slice(0, CATEGORY_LABELS_LIMIT)
        .map((entry) => entry.label),
    ]),
  );
}

/** The labels a label field suggests for the category `categoryId` (`listLabeledCategoryLabels`). */
export async function listCategoryLabels(
  db: NodePgDatabase,
  categoryId: CategoryId,
): Promise<string[]> {
  return (await listLabeledCategoryLabels(db, [categoryId])).get(categoryId) ?? [];
}
