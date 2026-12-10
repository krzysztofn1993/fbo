// SQL fragments of the current suggestion of a transaction, shared by the
// reads of the suggestions and the filter of the transaction list: a
// suggestion is current when it is pending or a conflict, was written at the
// version the transaction has now, and the transaction has no parts. Any other
// one is stale or decided and shows nowhere; the next run decides about it.
//
// Imports only packages and relative `.ts` paths.

import { and, eq, exists, inArray, notExists, type SQL, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import { categorySuggestions, transactionParts, transactions } from "../db/schema.ts";
import { transactionVersion } from "../transactions/approval-sql.ts";

/** The statuses of a suggestion that is not decided yet. */
export const CURRENT_STATUSES = ["pending", "conflict"] as const;
export type CurrentStatus = (typeof CURRENT_STATUSES)[number];

/**
 * Whether the `category_suggestions` row of the query is the current
 * suggestion of the `transactions` row of the query (the table itself, not an
 * alias of it).
 */
export const isCurrentSuggestion = and(
  eq(categorySuggestions.transactionId, transactions.id),
  inArray(categorySuggestions.status, [...CURRENT_STATUSES]),
  sql`${categorySuggestions.transactionVersion} = ${transactionVersion}`,
  notExists(
    new QueryBuilder()
      .select({ one: sql`1` })
      .from(transactionParts)
      .where(eq(transactionParts.transactionId, transactions.id)),
  ),
) as SQL;

/** Whether the transaction of the enclosing query has a current suggestion with the status `status`. */
export function hasCurrentSuggestion(status: CurrentStatus): SQL {
  return exists(
    new QueryBuilder()
      .select({ one: sql`1` })
      .from(categorySuggestions)
      .where(and(isCurrentSuggestion, eq(categorySuggestions.status, status))),
  );
}
