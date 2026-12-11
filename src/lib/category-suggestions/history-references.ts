// The references of the history layers of the suggestions: only sure and
// whole decisions of the user. A reference is a transaction with a description
// and with exactly one part, approved, of the whole amount of the transaction,
// that did not come from a sheet of the old version (`legacy_excel`, whose
// cells sum many purchases); a part whose target no longer fits its category
// teaches nothing. They are kept by the currency of the account and the
// direction of the amount, since income never teaches expense, the newest
// 1000 of each (by booking date, then ID), read once per run.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, exists, isNotNull, lte, ne, not, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

import {
  accounts,
  categories,
  legacyTransactionSources,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import { ruleProblem } from "../rules/rule-problem.ts";
import type { RuleDirection } from "../rules/rule-write.ts";
import { categoryHasChildren } from "../transactions/approval-sql.ts";
import { type HistoryReference, historyText, historyTokens } from "./history.ts";

/** The most references of one currency and direction. */
export const HISTORY_REFERENCE_LIMIT = 1000;

/** The references by currency and direction, newest first; read with `historyReferencesFor`. */
export type HistoryReferenceSets = ReadonlyMap<string, readonly HistoryReference[]>;

function setKey(currency: string, direction: RuleDirection): string {
  return `${currency}:${direction}`;
}

/** The references of a currency and direction; none for an amount of zero (no direction). */
export function historyReferencesFor(
  sets: HistoryReferenceSets,
  currency: string,
  direction: RuleDirection | null,
): readonly HistoryReference[] {
  return direction === null ? [] : (sets.get(setKey(currency, direction)) ?? []);
}

const otherParts = alias(transactionParts, "other_parts");

/** Reads the references of every currency and direction. */
export async function loadHistoryReferences(db: NodePgDatabase): Promise<HistoryReferenceSets> {
  const income = sql<boolean>`${transactions.amountMinor} > 0`;
  const ranked = db
    .select({
      id: transactions.id,
      description: transactions.description,
      currency: accounts.currency,
      income: income.as("income"),
      categoryId: transactionParts.categoryId,
      label: transactionParts.label,
      reportingClass: transactionParts.reportingClass,
      parentId: categories.parentId,
      type: categories.type,
      hasChildren: categoryHasChildren.as("has_children"),
      rank: sql<number>`row_number() OVER (
        PARTITION BY ${accounts.currency}, ${income}
        ORDER BY ${transactions.bookingDate} DESC, ${transactions.id} DESC
      )`.as("rank"),
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(transactionParts, eq(transactionParts.transactionId, transactions.id))
    .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
    .where(
      and(
        eq(transactionParts.approved, true),
        eq(transactionParts.amountMinor, transactions.amountMinor),
        ne(transactions.amountMinor, 0n),
        isNotNull(transactions.description),
        sql`btrim(${transactions.description}) <> ''`,
        not(
          exists(
            new QueryBuilder()
              .select({ one: sql`1` })
              .from(otherParts)
              .where(
                and(
                  eq(otherParts.transactionId, transactions.id),
                  ne(otherParts.id, transactionParts.id),
                ),
              ),
          ),
        ),
        not(
          exists(
            new QueryBuilder()
              .select({ one: sql`1` })
              .from(legacyTransactionSources)
              .where(
                and(
                  eq(legacyTransactionSources.transactionId, transactions.id),
                  eq(legacyTransactionSources.sourceKind, "legacy_excel"),
                ),
              ),
          ),
        ),
      ),
    )
    .as("ranked");
  const rows = await db
    .select()
    .from(ranked)
    .where(lte(ranked.rank, HISTORY_REFERENCE_LIMIT))
    .orderBy(asc(ranked.currency), asc(ranked.income), asc(ranked.rank));

  const sets = new Map<string, HistoryReference[]>();
  for (const row of rows) {
    const text = historyText(row.description);
    if (text === null || ruleProblem(row, row) !== null) {
      continue;
    }
    const key = setKey(row.currency, row.income ? "income" : "expense");
    const list = sets.get(key) ?? [];
    list.push({
      transactionId: row.id,
      normalizedDescription: text,
      tokens: historyTokens(text),
      target: { categoryId: row.categoryId, label: row.label, reportingClass: row.reportingClass },
    });
    sets.set(key, list);
  }
  return sets;
}
