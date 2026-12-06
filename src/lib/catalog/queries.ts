// Reads people, accounts and the category tree in the shape the pages show
// them, how many rows point at a record, and the labels used in labeled
// categories, which the label fields suggest.
//
// Takes the database handle as a parameter and knows nothing about Next, so
// the database tests and the browser test setup can load it. Enum values stay
// the English identifiers; the pages translate them. Imports only packages and
// relative `.ts` paths.

import { and, asc, count, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { accounts, categories, persons, transactionParts, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { AccountId, CategoryId, PersonId } from "../ids.ts";
import { labelKeySql } from "./label-sql.ts";
import { ACCOUNT_REFERENCES, type RecordReference } from "./references.ts";

type Account = typeof accounts.$inferSelect;
type Category = typeof categories.$inferSelect;

export type AccountListItem = Pick<
  Account,
  "id" | "name" | "type" | "currency" | "reportingScope" | "personId"
> & {
  /** The name of the person of the account. */
  personName: string;
};

export type CategoryNode = Pick<Category, "id" | "name" | "kind" | "type">;

export type RootCategoryNode = CategoryNode & { children: CategoryNode[] };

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
  /** Those that take the reporting scope of the account: no scope set by hand. */
  followingScope: number;
  /** Those that take the person of the account: no person set by hand. */
  followingPerson: number;
  /**
   * Every row that points at the account (`ACCOUNT_REFERENCES`): the
   * transactions and the old accounts it was made from. With any, the
   * account is not deleted.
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
  return {
    transactions: counted.transactions,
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
export async function listCategoryTree(db: NodePgDatabase): Promise<RootCategoryNode[]> {
  const rows = await db
    .select({
      id: categories.id,
      parentId: categories.parentId,
      name: categories.name,
      kind: categories.kind,
      type: categories.type,
    })
    .from(categories)
    .orderBy(asc(categories.position), asc(categories.id));

  const roots: RootCategoryNode[] = [];
  const rootsById = new Map<CategoryId, RootCategoryNode>();
  for (const { parentId, ...node } of rows) {
    if (parentId === null) {
      const root = { ...node, children: [] };
      roots.push(root);
      rootsById.set(root.id, root);
    }
  }
  for (const { parentId, ...node } of rows) {
    if (parentId !== null) {
      rootsById.get(parentId)?.children.push(node);
    }
  }
  return roots;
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
