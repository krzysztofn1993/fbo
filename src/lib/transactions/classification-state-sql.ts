// The classification state rule of `classification-state.ts` in SQL: one row
// per transaction with its state, for queries that filter, count or aggregate
// by state in the database. `classification-state-sql.db.test.ts` checks that
// both definitions agree on the cases in `classification-state-cases.ts`.
//
// Built without a database handle, so any query can join it and read
// `classificationStateColumn`. The sum of the
// parts is compared with the amount in SQL as `numeric`, so it stays exact
// beyond the safe integer range. Imports only packages and relative `.ts`
// paths.

import { eq, type SQL, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import { transactionParts, transactions } from "../db/schema.ts";
import { subqueryColumn } from "../db/subquery-column.ts";
import type { ClassificationState } from "./classification-state.ts";

/**
 * `transactionId` and `state` of every transaction: `unclassified` without
 * parts; `approved` when every part is approved and the parts sum to the
 * amount exactly; `needs_review` otherwise.
 */
export const classificationStates = new QueryBuilder()
  .select({
    transactionId: transactions.id,
    state: sql<ClassificationState>`CASE
      WHEN count(${transactionParts.id}) = 0 THEN 'unclassified'
      WHEN bool_and(${transactionParts.approved})
        AND sum(${transactionParts.amountMinor}) = ${transactions.amountMinor} THEN 'approved'
      ELSE 'needs_review'
    END`.as("state"),
  })
  .from(transactions)
  .leftJoin(transactionParts, eq(transactionParts.transactionId, transactions.id))
  .groupBy(transactions.id)
  .as("classification_states");

/**
 * The `state` of `classificationStates`, qualified with its alias, for the
 * select list, `WHERE` and aggregates of a query that joins it.
 */
export const classificationStateColumn: SQL<ClassificationState> = subqueryColumn(
  classificationStates,
  classificationStates.state,
);
