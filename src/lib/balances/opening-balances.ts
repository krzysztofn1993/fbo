// The opening balances of a selection: for a month, a currency and a reporting
// view, every account with its balance on the first day of the month, stored
// (moved over from the old version or entered by hand) or computed, or none;
// with the difference between a stored balance and the computed one, and the
// sum of the known balances. The month overview reads it, and so will the
// budget.
//
// The rules:
// - The accounts are those in the currency whose reporting scope belongs to
//   the view (`all` is `personal` together with `business`; `excluded`
//   belongs to no view). A scope set by hand on a transaction plays no part:
//   a balance belongs to the account.
// - The computed balance follows the chain rule of
//   `opening-balance-chain-sql.ts`: the nearest stored balance before the
//   month plus every transaction of the account in between.
// - A difference is the stored balance minus the computed one. It is kept
//   while the computed balance is the one remembered with the stored balance
//   (`kept_computed_minor`); otherwise, and when it is not zero, it is
//   unresolved.
//
// Sums leave PostgreSQL as `numeric` read through text and become bigint.
// Takes the database handle as a parameter; imports only packages and
// relative `.ts` paths.

import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { accounts, openingBalances as storedBalances, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { AccountId } from "../ids.ts";
import type { ReportingView } from "../reporting/month-totals.ts";
import { type Month, MonthSchema } from "../reporting/month.ts";
import { hasPossibleDuplicate } from "../transactions/possible-duplicate-sql.ts";
import { monthStartSql, openingBalanceChain } from "./opening-balance-chain-sql.ts";

/** Where the balance of an account on the first day of the month comes from, or that it has none. */
export type OpeningBalanceStatus = "migrated" | "manual" | "computed" | "missing";

/** A computed balance and the month of the stored balance it starts from. */
export type ComputedOpeningBalance = { amountMinor: bigint; fromMonth: Month };

export type OpeningBalanceRow = {
  accountId: AccountId;
  accountName: string;
  status: OpeningBalanceStatus;
  /** The stored balance, else the computed one; null for `missing`. */
  amountMinor: bigint | null;
  /** The computed balance, also next to a stored one; null without an earlier stored balance. */
  computed: ComputedOpeningBalance | null;
  /** The stored balance minus the computed one, when there are both. */
  difference: bigint | null;
  /** Whether the computed balance is the one remembered with the stored balance. */
  differenceKept: boolean;
  /** The transactions of the account in the period of the computed balance that have a possible duplicate. */
  possibleDuplicateCount: number;
};

export type OpeningBalancesSummary = {
  accounts: OpeningBalanceRow[];
  /** The sum of the known balances, stored and computed. */
  total: bigint;
  missingCount: number;
  computedCount: number;
  /** The accounts with a difference that is not zero and not kept. */
  unresolvedDifferenceCount: number;
};

export type OpeningBalancesSelection = { month: Month; currency: string; view: ReportingView };

/** The scopes of the accounts of `view`. */
function scopesOf(view: ReportingView): ("personal" | "business")[] {
  return view === "all" ? ["personal", "business"] : [view];
}

const polishOrder = new Intl.Collator("pl");

/** An `numeric` SQL value as bigint, null kept. */
function nullableBigint(value: SQL): SQL<bigint | null> {
  return sql`(${value})::text`.mapWith(BigInt) as SQL<bigint | null>;
}

/** The month (`YYYY-MM`) of a date column, null kept. */
function monthOf(value: SQL): SQL<Month | null> {
  return sql<Month | null>`to_char(${value}, 'YYYY-MM')`;
}

/**
 * The opening balances of the accounts of the selection, in the order of the
 * list of accounts (by name in Polish alphabetical order, then by ID).
 */
export async function openingBalances(
  db: NodePgDatabase,
  selection: OpeningBalancesSelection,
): Promise<OpeningBalancesSummary> {
  const month = MonthSchema.parse(selection.month);
  const monthStart = monthStartSql(month);
  const fromMonthStart = sql`chain.from_month_start`;
  const rows = await db
    .select({
      accountId: accounts.id,
      accountName: accounts.name,
      source: storedBalances.source,
      storedMinor: storedBalances.amountMinor,
      keptComputedMinor: storedBalances.keptComputedMinor,
      computedMinor: nullableBigint(sql`chain.computed_minor`),
      fromMonth: monthOf(fromMonthStart),
      possibleDuplicateCount: sql`coalesce((
        SELECT count(*)
        FROM ${transactions}
        WHERE ${transactions.accountId} = ${accounts.id}
          AND ${transactions.bookingDate} >= ${fromMonthStart}
          AND ${transactions.bookingDate} < ${monthStart}
          AND ${hasPossibleDuplicate}
      ), 0)`.mapWith(Number),
    })
    .from(accounts)
    .leftJoin(
      storedBalances,
      and(
        eq(storedBalances.accountId, accounts.id),
        sql`${storedBalances.monthStart} = ${monthStart}`,
      ),
    )
    .leftJoin(sql`LATERAL ${openingBalanceChain(accounts.id, monthStart)} AS chain`, sql`true`)
    .where(
      and(
        eq(accounts.currency, selection.currency),
        inArray(accounts.reportingScope, scopesOf(selection.view)),
      ),
    );

  const balances = rows
    .sort(
      (a, b) =>
        polishOrder.compare(a.accountName, b.accountName) || a.accountId.localeCompare(b.accountId),
    )
    .map((row): OpeningBalanceRow => {
      const computed =
        row.computedMinor === null || row.fromMonth === null
          ? null
          : { amountMinor: row.computedMinor, fromMonth: row.fromMonth };
      const stored = row.source === null || row.storedMinor === null ? null : row.storedMinor;
      const status: OpeningBalanceStatus =
        row.source !== null ? row.source : computed !== null ? "computed" : "missing";
      return {
        accountId: row.accountId,
        accountName: row.accountName,
        status,
        amountMinor: stored ?? computed?.amountMinor ?? null,
        computed,
        difference: stored !== null && computed !== null ? stored - computed.amountMinor : null,
        differenceKept:
          stored !== null &&
          computed !== null &&
          row.keptComputedMinor !== null &&
          row.keptComputedMinor === computed.amountMinor,
        possibleDuplicateCount: computed === null ? 0 : row.possibleDuplicateCount,
      };
    });

  return {
    accounts: balances,
    total: balances.reduce((sum, row) => sum + (row.amountMinor ?? 0n), 0n),
    missingCount: balances.filter((row) => row.status === "missing").length,
    computedCount: balances.filter((row) => row.status === "computed").length,
    unresolvedDifferenceCount: balances.filter(isUnresolved).length,
  };
}

/** Whether the row has a difference that is not zero and not kept. */
export function isUnresolved(row: OpeningBalanceRow): boolean {
  return row.difference !== null && row.difference !== 0n && !row.differenceKept;
}

/**
 * The computed balance of the account `accountId` on the first day of
 * `month`, or null without an earlier stored balance. Inside a write, pass
 * its transaction: the balance is computed from what that transaction sees.
 */
export async function computedOpeningBalance(
  db: NodePgDatabase | DbTransaction,
  accountId: AccountId,
  month: Month,
): Promise<ComputedOpeningBalance | null> {
  const [row] = await db
    .select({
      computedMinor: nullableBigint(sql`chain.computed_minor`),
      fromMonth: monthOf(sql`chain.from_month_start`),
    })
    .from(sql`${openingBalanceChain(sql`${accountId}::uuid`, monthStartSql(month))} AS chain`);
  if (row === undefined || row.computedMinor === null || row.fromMonth === null) {
    return null;
  }
  return { amountMinor: row.computedMinor, fromMonth: row.fromMonth };
}
