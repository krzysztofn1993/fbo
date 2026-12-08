// Which parts are refunds, in SQL: the parts of the built-in refunds category
// (`categories.builtin_role = 'refunds'`), booked on it or on a subcategory
// of it. The month totals count the income of these parts as `incomeRefunds`,
// a share of the income. A positive part in an expense category, as the old
// version recorded refunds, is not one of them: it lowers the expense, and the
// filter "income-in-expense" of the transaction list finds it.
//
// The condition references `categories` as the category of the part, so the
// query must join it. Imports only packages and relative `.ts` paths.

import { eq, type SQL, sql } from "drizzle-orm";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

import { categories } from "../db/schema.ts";

const refundsRoots = alias(categories, "refunds_roots");

/** The ID of the built-in refunds category; one at most (`categories_builtin_role_key`). */
const refundsRootIds = new QueryBuilder()
  .select({ id: refundsRoots.id })
  .from(refundsRoots)
  .where(eq(refundsRoots.builtinRole, "refunds"));

/** The part is in the built-in refunds category or in a subcategory of it. */
export const inRefundsCategory: SQL = sql`coalesce(${categories.parentId}, ${categories.id})
  IN (${refundsRootIds})`;
