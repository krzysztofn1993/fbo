// SQL fragments of the manual classification approval, shared by the writes
// of `classification-write.ts` and the details of `queries.ts`: the version of
// a transaction, which the form sends back and a write compares, and whether
// a category has subcategories, which decides whether it can take a part.
//
// Imports only packages and relative `.ts` paths.

import { eq, exists, type SQL, sql } from "drizzle-orm";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

import { categories, transactions } from "../db/schema.ts";

/**
 * The version of a transaction row: `updated_at` in microseconds since the
 * epoch, as text. For the select list of a query on `transactions`.
 */
export const transactionVersion: SQL<string> =
  sql<string>`(extract(epoch from ${transactions.updatedAt}) * 1000000)::bigint::text`;

const childCategories = alias(categories, "child_categories");

/**
 * Whether the category of the enclosing query (the `categories` table, not an
 * alias of it) has subcategories.
 */
export const categoryHasChildren = sql<boolean>`${exists(
  new QueryBuilder()
    .select({ one: sql`1` })
    .from(childCategories)
    .where(eq(childCategories.parentId, categories.id)),
)}`;
