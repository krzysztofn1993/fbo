// The version of a budget, as of a transaction (`transactionVersion` and
// `NEXT_VERSION` in `src/lib/transactions/`): `updated_at` of the budget in
// microseconds since the epoch, as text, read and compared in SQL, since a
// JavaScript Date would drop the microseconds. A write that changes the items
// of a budget moves it on, so a draft read before stops matching: the save of
// the plan of a month, and the writes of the catalog that change items (a
// merge of categories, a rename of a label).
//
// Imports only packages and relative `.ts` paths.

import { type SQL, sql } from "drizzle-orm";

import { budgets } from "../db/schema.ts";

/** The version of a budget row, for the select list of a query on `budgets`. */
export const budgetVersion: SQL<string> =
  sql<string>`(extract(epoch from ${budgets.updatedAt}) * 1000000)::bigint::text`;

/**
 * The next version of a budget, for the `updated_at` of an update: `now()`, or
 * one microsecond past the previous version when the clock has not moved past
 * it, so a write always changes the version and never takes it back.
 */
export const NEXT_BUDGET_VERSION = sql`greatest(now(), ${budgets.updatedAt} + interval '1 microsecond')`;
