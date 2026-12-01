// Whether a transaction is in a possible duplicate pair, on either side, as a
// condition in SQL: the transaction list filters by it, so a count of the
// same expression gives the same number as the list.
//
// Correlated with `transactions` of the enclosing query. Imports only packages
// and relative `.ts` paths.

import { eq, exists, or, type SQL, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import { possibleDuplicates, transactions } from "../db/schema.ts";

export const hasPossibleDuplicate: SQL = exists(
  new QueryBuilder()
    .select({ one: sql`1` })
    .from(possibleDuplicates)
    .where(
      or(
        eq(possibleDuplicates.firstTransactionId, transactions.id),
        eq(possibleDuplicates.secondTransactionId, transactions.id),
      ),
    ),
);
