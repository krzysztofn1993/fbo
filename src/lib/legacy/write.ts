// Writes a translated migration plan to the new database in one transaction.
//
// The transaction first locks every table the migration writes in EXCLUSIVE
// mode, so nothing else can write to them until it ends, and only then checks
// that they are all empty: the migration runs once, into empty tables. IDs
// come from the database, so roots are inserted before their subcategories,
// the legacy maps after the records they point at, and the transactions one by
// one in the order of the plan, so their UUIDv7 IDs follow it. The rows that
// hang off the transactions, the pairs of possible duplicates last, go in
// batches, since PostgreSQL takes at most 65 535 parameters per statement.
// The history of decisions starts with the migration: its entry, with the
// counts of the accounts, categories and transactions moved, is the last
// insert of the same transaction, so it never exists without the data. The
// tables of the history, its entries and their subjects, are locked and
// checked with the others, so any trace of history alone also refuses a
// second run.
//
// The built-in categories (refunds) that a fresh database has are the one
// exception to empty tables: they stay, and under the lock they move after the
// roots of the plan, which take the positions from 0 (two updates, the first
// out of the way of the second, as the positions of siblings are unique at
// every row). A root of the plan named as a built-in category, in any case,
// is a problem that ends the transaction before any write: the name is to be
// changed in the layout file.
//
// The labels of the parts come with a capital first letter from the
// translation; after the parts and the old classification results are in, the
// labels a category spells in several ways get one spelling
// (`unifyLabelSpellings`) without entries of their own: their number goes to
// the entry of the migration.
//
// The people are locked with them but not checked: a fresh database has the
// starter person. Under the lock the people of the layout file are resolved
// against those the database has (`resolveLayoutPeople`); a person the
// database has is not created again, an account without a person in the file
// gets the oldest person of the database, and a problem ends the transaction
// before any write. The new people go in before the accounts.
//
// Loaded by the `legacy:migrate` script under plain `node`, so it imports only
// packages and relative `.ts` paths and uses only erasable syntax.

import { asc, eq, isNotNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  accounts,
  categories,
  historyEntries,
  historyEntrySubjects,
  legacyAccountMap,
  legacyCategoryMap,
  legacyClassificationResults,
  legacyTransactionMap,
  legacyTransactionSources,
  persons,
  possibleDuplicates,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import { unifyLabelSpellings } from "../catalog/label-write.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type {
  AccountId,
  CategoryId,
  LegacyAccountId,
  LegacyCategoryId,
  LegacyTransactionId,
  PersonId,
  TransactionId,
} from "../ids.ts";
import type { MigrationPlan, NewCategory } from "./accounts-categories.ts";
import { type PeopleReport, resolveLayoutPeople } from "./category-layout.ts";
import type { NewDuplicatePair } from "./duplicates.ts";
import type { NewTransaction } from "./transactions.ts";

/**
 * The accounts and categories of the old version with the transactions on
 * them and the pairs of possible duplicates among those transactions.
 */
export type MigrationWritePlan = MigrationPlan & {
  transactions: readonly NewTransaction[];
  duplicates: readonly NewDuplicatePair[];
};

/** A built-in category of the database and the position it took among the roots. */
export type BuiltinCategoryReport = { name: string; position: number };

/** What the write did besides the plan, for the summary. */
export type MigrationWriteReport = {
  people: PeopleReport;
  /** The built-in categories, after the roots of the plan. */
  builtinCategories: BuiltinCategoryReport[];
  /** The labels (a category and a label each) given one spelling. */
  labelSpellingsUnified: number;
};

/** Rows per multi-row insert; the widest table has about 25 columns. */
const BATCH_SIZE = 500;

/** Thrown when any of the migration tables already has rows. */
export class AlreadyMigratedError extends Error {
  constructor() {
    super(
      "Accounts, categories and transactions have already been migrated: the target tables " +
        "are not empty. To try again, start from a fresh database and run `npm run db:migrate` first.",
    );
    this.name = "AlreadyMigratedError";
  }
}

/**
 * Thrown when the people of the layout file do not fit the people of the
 * database; every problem is listed.
 */
export class LayoutPeopleError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`The people of the category layout file do not fit the database:\n${problems.join("\n")}`);
    this.name = "LayoutPeopleError";
    this.problems = problems;
  }
}

/**
 * Thrown when a root category of the plan has the name of a built-in category
 * of the database; every such root is listed.
 */
export class BuiltinNameError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Root categories of the plan have the names of built-in categories:\n${problems.join("\n")}`);
    this.name = "BuiltinNameError";
    this.problems = problems;
  }
}

function batches<T>(rows: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    result.push(rows.slice(start, start + BATCH_SIZE));
  }
  return result;
}

function lookup<K, V>(map: ReadonlyMap<K, V>, key: K, what: string): V {
  const value = map.get(key);
  if (value === undefined) {
    throw new Error(`The plan refers to an unknown ${what} ${String(key)}.`);
  }
  return value;
}

/**
 * Writes the plan; gives what was done about people, the built-in categories
 * and the spellings of labels, for the summary.
 */
export async function writeMigrationPlan(
  db: NodePgDatabase,
  plan: MigrationWritePlan,
): Promise<MigrationWriteReport> {
  return db.transaction(async (tx) => {
    const tables = [
      accounts,
      categories,
      legacyAccountMap,
      legacyCategoryMap,
      transactions,
      transactionParts,
      legacyTransactionMap,
      legacyTransactionSources,
      legacyClassificationResults,
      possibleDuplicates,
      historyEntries,
      historyEntrySubjects,
    ];
    await tx.execute(
      sql`LOCK TABLE ${sql.join(
        [...tables, persons].map((table) => sql`${table}`),
        sql`, `,
      )} IN EXCLUSIVE MODE`,
    );
    // Every table empty but for the built-in categories.
    const existing = await tx.execute<{ has_rows: boolean }>(
      sql`SELECT ${sql.join(
        tables.map((table) =>
          table === categories
            ? sql`EXISTS (SELECT 1 FROM ${categories} WHERE ${categories.builtinRole} IS NULL)`
            : sql`EXISTS (SELECT 1 FROM ${table})`,
        ),
        sql` OR `,
      )} AS has_rows`,
    );
    if (existing.rows[0]?.has_rows !== false) {
      throw new AlreadyMigratedError();
    }

    const existingPeople = await tx
      .select({ id: persons.id, name: persons.name })
      .from(persons)
      .orderBy(asc(persons.id));
    const people = resolveLayoutPeople({
      people: plan.people,
      accounts: plan.accounts.map((account) => ({
        account: account.name,
        person: account.person,
      })),
      existing: existingPeople,
    });
    if (!people.ok) {
      throw new LayoutPeopleError(people.problems);
    }
    // The built-in categories, all roots: none may share a name with a root
    // of the plan.
    const builtins = await tx
      .select({ id: categories.id, name: categories.name, position: categories.position })
      .from(categories)
      .where(isNotNull(categories.builtinRole))
      .orderBy(asc(categories.position));
    const builtinNames = new Set(builtins.map((builtin) => builtin.name.toLowerCase()));
    const collisions = plan.rootCategories
      .filter((root) => builtinNames.has(root.name.toLowerCase()))
      .map(
        (root) =>
          `Root category "${root.name}" has the name of a built-in category of the database; ` +
          "give it another name in the layout file.",
      );
    if (collisions.length > 0) {
      throw new BuiltinNameError(collisions);
    }

    const createdIds = new Map<string, PersonId>();
    for (const name of people.create) {
      const [row] = await tx.insert(persons).values({ name }).returning({ id: persons.id });
      createdIds.set(name, row.id);
    }

    // The IDs given back by `RETURNING` carry their brands from the schema.
    const accountIds = new Map<LegacyAccountId, AccountId>();
    const accountMap: { legacyId: LegacyAccountId; accountId: AccountId }[] = [];
    for (const [index, account] of plan.accounts.entries()) {
      const person = people.people[index];
      const [row] = await tx
        .insert(accounts)
        .values({
          name: account.name,
          type: account.type,
          currency: account.currency,
          reportingScope: account.reportingScope,
          personId:
            "existing" in person ? person.existing : lookup(createdIds, person.create, "person"),
          createdAt: account.createdAt,
          updatedAt: account.updatedAt,
        })
        .returning({ id: accounts.id });
      accountIds.set(account.key, row.id);
      for (const legacyId of account.legacyIds) {
        accountMap.push({ legacyId, accountId: row.id });
      }
    }
    if (accountMap.length > 0) {
      await tx.insert(legacyAccountMap).values(accountMap);
    }

    // Key of a category in the plan → its new ID.
    const categoryIds = new Map<LegacyCategoryId, CategoryId>();
    const categoryMap: { legacyId: LegacyCategoryId; categoryId: CategoryId }[] = [];
    const insertCategory = async (
      category: NewCategory,
      parentId: CategoryId | null,
    ): Promise<CategoryId> => {
      const [row] = await tx
        .insert(categories)
        .values({
          parentId,
          name: category.name,
          kind: category.kind,
          type: category.type,
          position: category.position,
          createdAt: category.createdAt,
          updatedAt: category.updatedAt,
        })
        .returning({ id: categories.id });
      categoryIds.set(category.key, row.id);
      for (const legacyId of category.legacyIds) {
        categoryMap.push({ legacyId, categoryId: row.id });
      }
      return row.id;
    };

    // The built-in categories go after the roots of the plan, first out of
    // the way of every position either side takes.
    const firstAfterRoots =
      plan.rootCategories.reduce((last, root) => Math.max(last, root.position), -1) + 1;
    const builtinCategories = builtins.map((builtin, index) => ({
      id: builtin.id,
      name: builtin.name,
      position: firstAfterRoots + index,
    }));
    const outOfTheWay =
      firstAfterRoots +
      builtins.length +
      builtins.reduce((last, builtin) => Math.max(last, builtin.position), 0) +
      1;
    for (const [index, builtin] of builtinCategories.entries()) {
      await tx
        .update(categories)
        .set({ position: outOfTheWay + index })
        .where(eq(categories.id, builtin.id));
    }
    for (const builtin of builtinCategories) {
      await tx
        .update(categories)
        .set({ position: builtin.position })
        .where(eq(categories.id, builtin.id));
    }

    for (const root of plan.rootCategories) {
      await insertCategory(root, null);
    }
    for (const subcategory of plan.subcategories) {
      const parentId = categoryIds.get(subcategory.parentKey);
      if (parentId === undefined) {
        throw new Error(`Subcategory ${subcategory.key} refers to an unknown root category.`);
      }
      await insertCategory(subcategory, parentId);
    }
    if (categoryMap.length > 0) {
      await tx.insert(legacyCategoryMap).values(categoryMap);
    }

    // One at a time, so the IDs grow in the order of the plan.
    const transactionMap: { legacyId: LegacyTransactionId; transactionId: TransactionId }[] = [];
    for (const transaction of plan.transactions) {
      const [row] = await tx
        .insert(transactions)
        .values({
          accountId: lookup(accountIds, transaction.accountKey, "account"),
          bookingDate: transaction.bookingDate,
          operationDate: transaction.operationDate,
          amountMinor: transaction.amountMinor,
          description: transaction.description,
          reportingScopeOverride: transaction.reportingScopeOverride,
          comment: transaction.comment,
          origin: "legacy_migration",
          createdAt: transaction.createdAt,
          updatedAt: transaction.updatedAt,
        })
        .returning({ id: transactions.id });
      transactionMap.push({ legacyId: transaction.legacyId, transactionId: row.id });
    }

    for (const batch of batches(transactionMap)) {
      await tx.insert(legacyTransactionMap).values(batch);
    }

    const sources = plan.transactions.map((transaction, index) => ({
      transactionId: transactionMap[index].transactionId,
      ...transaction.source,
    }));
    for (const batch of batches(sources)) {
      await tx.insert(legacyTransactionSources).values(batch);
    }

    const parts = plan.transactions.flatMap((transaction, index) =>
      transaction.parts.map((part) => ({
        transactionId: transactionMap[index].transactionId,
        categoryId: lookup(categoryIds, part.categoryKey, "category"),
        amountMinor: part.amountMinor,
        label: part.label,
        reportingClass: part.reportingClass,
        approved: part.approved,
        createdAt: part.createdAt,
        updatedAt: part.updatedAt,
      })),
    );
    for (const batch of batches(parts)) {
      await tx.insert(transactionParts).values(batch);
    }

    const results = plan.transactions.flatMap((transaction, index) =>
      transaction.classificationResults.map((result) => ({
        legacyId: result.legacyId,
        transactionId: transactionMap[index].transactionId,
        categoryId:
          result.categoryKey === null
            ? null
            : lookup(categoryIds, result.categoryKey, "category"),
        label: result.label,
        legacyRuleId: result.legacyRuleId,
        legacyRuleIds: result.legacyRuleIds,
        classifierType: result.classifierType,
        classifierVersion: result.classifierVersion,
        confidenceBps: result.confidenceBps,
        reason: result.reason,
        legacyHistoricalProposalId: result.legacyHistoricalProposalId,
        provenance: result.provenance,
        status: result.status,
        createdAt: result.createdAt,
        updatedAt: result.updatedAt,
      })),
    );
    for (const batch of batches(results)) {
      await tx.insert(legacyClassificationResults).values(batch);
    }

    // One spelling for each label of a category; counted in the entry below.
    const unified = await unifyLabelSpellings(tx, { history: { kind: "none" } });

    // The row from the bank first, the row from the spreadsheet second.
    const transactionIds = new Map(
      transactionMap.map((row) => [row.legacyId, row.transactionId] as const),
    );
    const pairs = plan.duplicates.map((pair) => ({
      firstTransactionId: lookup(transactionIds, pair.bankLegacyId, "transaction"),
      secondTransactionId: lookup(transactionIds, pair.sheetLegacyId, "transaction"),
      dayDifference: pair.dayDifference,
    }));
    for (const batch of batches(pairs)) {
      await tx.insert(possibleDuplicates).values(batch);
    }

    // The same counts as the report: categories are the roots and the subcategories.
    await appendHistoryEntry(tx, {
      kind: "legacy_data_migrated",
      source: "migration",
      transactionId: null,
      details: {
        accounts: plan.accounts.length,
        categories: plan.rootCategories.length + plan.subcategories.length,
        transactions: plan.transactions.length,
        labelSpellingsUnified: unified.labels,
      },
    });
    return {
      people: people.report,
      builtinCategories: builtinCategories.map(({ name, position }) => ({ name, position })),
      labelSpellingsUnified: unified.labels,
    };
  });
}
