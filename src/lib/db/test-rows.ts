// For tests and the preparation of the browser tests only, never for
// application code: inserts the people, accounts, categories and tags that
// tests need, filling what a test does not care about. An account gets the starter
// person when the test names none, and a category goes at the end of its
// siblings when the test gives no position, so a test written today keeps
// working when the database starts with more rows: a fresh database, and
// `truncateTables()`, start with the starter person and the built-in refunds
// category, the first root at position 0.
//
// Loaded by the Playwright global setup as CommonJS, so it imports only
// packages and relative `.ts` paths and never uses `import.meta`.

import { asc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import type { AccountId, CategoryId, PersonId, TagId } from "../ids.ts";
import type { TagColor } from "../tags/colors.ts";
import { tagNameKey } from "../tags/tag-name.ts";
import { accounts, categories, persons, tags } from "./schema.ts";
import type { DbTransaction } from "./transaction.ts";

/** The plain database handle of a test or a setup script, or an open transaction. */
export type TestDbHandle = NodePgDatabase | DbTransaction;

type NewAccount = typeof accounts.$inferInsert;
type NewCategory = typeof categories.$inferInsert;

/** The fields of an account a test may set; the rest are filled. */
export type TestAccountFields = Partial<Omit<NewAccount, "id">>;

/** The fields of a category a test sets: a name and a kind at least. */
export type TestCategoryFields = Omit<NewCategory, "id" | "parentId" | "position"> & {
  /** At the end of the siblings when left out. */
  position?: number;
};

/**
 * The starter person: the oldest person of the database, which a fresh
 * database and `truncateTables()` give. Throws when there is no person.
 */
export async function starterPersonId(db: TestDbHandle): Promise<PersonId> {
  const [row] = await db
    .select({ id: persons.id })
    .from(persons)
    .orderBy(asc(persons.id))
    .limit(1);
  if (row === undefined) {
    throw new Error("The test database has no person; empty it with truncateTables().");
  }
  return row.id;
}

/**
 * The built-in refunds category, which a fresh database and `truncateTables()`
 * give. Throws when there is none.
 */
export async function refundsCategoryId(db: TestDbHandle): Promise<CategoryId> {
  const [row] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.builtinRole, "refunds"));
  if (row === undefined) {
    throw new Error("The test database has no refunds category; empty it with truncateTables().");
  }
  return row.id;
}

/** Inserts a person named `name` and gives its ID. */
export async function insertPerson(db: TestDbHandle, name: string): Promise<PersonId> {
  const [row] = await db.insert(persons).values({ name }).returning({ id: persons.id });
  return row.id;
}

/**
 * Inserts an account and gives its ID: "bank 1", a bank account in PLN,
 * personal, of the starter person, unless `fields` say otherwise.
 */
export async function insertAccount(
  db: TestDbHandle,
  fields: TestAccountFields = {},
): Promise<AccountId> {
  const personId = fields.personId ?? (await starterPersonId(db));
  const [row] = await db
    .insert(accounts)
    .values({
      name: "bank 1",
      type: "bank",
      currency: "PLN",
      reportingScope: "personal",
      ...fields,
      personId,
    })
    .returning({ id: accounts.id });
  return row.id;
}

/** One past the last position among the children of `parentId` (the roots for null). */
function endOfSiblings(parentId: CategoryId | null) {
  return sql<number>`(select coalesce(max(${categories.position}) + 1, 0) from ${categories}
    where ${categories.parentId} is not distinct from ${parentId})`;
}

/** Inserts a root category, at the end of the roots unless `fields` give a position. */
export async function insertRootCategory(
  db: TestDbHandle,
  fields: TestCategoryFields,
): Promise<CategoryId> {
  const [row] = await db
    .insert(categories)
    .values({ ...fields, parentId: null, position: fields.position ?? endOfSiblings(null) })
    .returning({ id: categories.id });
  return row.id;
}

/**
 * Inserts a subcategory of `parentId`, at the end of its siblings unless
 * `fields` give a position.
 */
export async function insertSubcategory(
  db: TestDbHandle,
  parentId: CategoryId,
  fields: TestCategoryFields,
): Promise<CategoryId> {
  const [row] = await db
    .insert(categories)
    .values({ ...fields, parentId, position: fields.position ?? endOfSiblings(parentId) })
    .returning({ id: categories.id });
  return row.id;
}

/** Inserts a tag, of the first colour unless the test names one, without an entry in the history. */
export async function insertTag(
  db: TestDbHandle,
  name: string,
  color: TagColor = "tag_1",
): Promise<TagId> {
  const [row] = await db
    .insert(tags)
    .values({ name, nameKey: tagNameKey(name), color })
    .returning({ id: tags.id });
  return row.id;
}
