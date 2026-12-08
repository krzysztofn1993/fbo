// The rule of a computed opening balance in SQL, in its two forms. The balance
// of an account on the first day of a month M is computed from the anchor, the
// nearest stored balance of the account in a month before M, plus the amounts
// of every transaction of the account booked from the first day of the
// anchor's month up to the first day of M (exclusive): every transaction,
// whatever its classification, view or category, transfers and possible
// duplicates included. Without an anchor there is no computed balance. The
// chain ends at the nearest stored balance, so a computed balance is never
// stored and a change of an older transaction moves it on the next read.
//
// - `openingBalanceChain` computes it for one account and month from the
//   anchor, as a subquery to join `LATERAL` (or to select from): the opening
//   balances of a selection read it for every account at once.
// - `storedOpeningBalanceChain` computes it for every stored balance from the
//   stored balance of the account before it (`lag` over the month), the form
//   the migration from the old version uses to remember the computed balance
//   of each balance it moves over.
//
// Both give the same amount for a stored balance, which the database test of
// the opening balances checks. Sums stay `numeric`, so callers read them
// through text into `bigint`, exact at any magnitude.
//
// Loaded by plain `node` scripts (the migration from the old version), so it
// imports only packages and relative `.ts` paths.

import { type SQL, sql } from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";

import { openingBalances, transactions } from "../db/schema.ts";

// An alias renders as its name only in a template, so each `FROM` names the
// table and the alias itself.

/** The stored balance a computed one starts from. */
const anchor = alias(openingBalances, "anchor");
const anchorFrom = sql`${openingBalances} AS ${sql.identifier("anchor")}`;

/** The transactions of the chain, apart from any `transactions` of the enclosing query. */
const chained = alias(transactions, "chained_transactions");
const chainedFrom = sql`${transactions} AS ${sql.identifier("chained_transactions")}`;

/** The first day of `month` (`YYYY-MM`) as an SQL date. */
export function monthStartSql(month: string): SQL {
  return sql`${`${month}-01`}::date`;
}

/**
 * The sum of the amounts of the transactions of `accountId` booked on `from`
 * or later and before `to`, as `numeric`; 0 without any.
 */
function transactionsBetween(
  accountId: SQL | AnyPgColumn,
  from: SQL | AnyPgColumn,
  to: SQL | AnyPgColumn,
): SQL {
  return sql`coalesce((
    SELECT sum(${chained.amountMinor})
    FROM ${chainedFrom}
    WHERE ${chained.accountId} = ${accountId}
      AND ${chained.bookingDate} >= ${from}
      AND ${chained.bookingDate} < ${to}
  ), 0)`;
}

/**
 * The computed balance of the account `accountId` on `monthStart` (an SQL
 * date, the first day of a month), as a subquery of at most one row with the
 * columns `from_month_start` (the month of the anchor, a date) and
 * `computed_minor` (`numeric`); no row without an anchor. `accountId` may be
 * a column of the enclosing query when the subquery is joined `LATERAL`.
 */
export function openingBalanceChain(accountId: SQL | AnyPgColumn, monthStart: SQL): SQL {
  return sql`(
    SELECT
      ${anchor.monthStart} AS from_month_start,
      ${anchor.amountMinor}::numeric
        + ${transactionsBetween(anchor.accountId, anchor.monthStart, monthStart)} AS computed_minor
    FROM ${anchorFrom}
    WHERE ${anchor.accountId} = ${accountId}
      AND ${anchor.monthStart} < ${monthStart}
    ORDER BY ${anchor.monthStart} DESC
    LIMIT 1
  )`;
}

/**
 * Every stored balance with the balance computed for its month from the
 * stored balance of the account before it, as a subquery with the columns
 * `id`, `account_id`, `month_start`, `from_month_start` (the month of the
 * balance before it, a date) and `computed_minor` (`numeric`); both null for
 * the first stored balance of an account.
 */
export function storedOpeningBalanceChain(): SQL {
  return sql`(
    SELECT
      stored.id,
      stored.account_id,
      stored.month_start,
      stored.previous_month_start AS from_month_start,
      stored.previous_amount_minor::numeric
        + ${transactionsBetween(
          sql`stored.account_id`,
          sql`stored.previous_month_start`,
          sql`stored.month_start`,
        )} AS computed_minor
    FROM (
      SELECT
        ${openingBalances.id} AS id,
        ${openingBalances.accountId} AS account_id,
        ${openingBalances.monthStart} AS month_start,
        lag(${openingBalances.monthStart}) OVER by_account AS previous_month_start,
        lag(${openingBalances.amountMinor}) OVER by_account AS previous_amount_minor
      FROM ${openingBalances}
      WINDOW by_account AS (
        PARTITION BY ${openingBalances.accountId} ORDER BY ${openingBalances.monthStart}
      )
    ) AS stored
  )`;
}
