// The reporting view rule in SQL, shared by the month totals and the
// transaction list so both place a transaction in a view the same way: its
// effective scope is its override, else the scope of its account; `excluded`
// belongs to no view, and `all` is `personal` together with `business`.
//
// Both expressions reference `accounts`, so the query must join it. Imports
// only packages and relative `.ts` paths.

import { type SQL, sql } from "drizzle-orm";

import { accounts, transactions } from "../db/schema.ts";

/** The scope a transaction counts in: its override, else the scope of its account. */
export const effectiveScope = sql`coalesce(
  ${transactions.reportingScopeOverride},
  ${accounts.reportingScope}
)`;

/** Whether the transaction belongs to the view given as a text expression. */
export function inView(view: SQL): SQL {
  return sql`((${view} = 'all' AND ${effectiveScope} <> 'excluded')
    OR ${view} = ${effectiveScope}::text)`;
}
