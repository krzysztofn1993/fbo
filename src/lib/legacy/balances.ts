// Translates the balance snapshots of the old accounts into the opening
// balances of the new version. A pure function, like the translations it
// follows: it needs the plan of the accounts, refers to an account by the same
// key (the old ID of its leading row), and collects every problem instead of
// stopping at the first.
//
// The rules:
// - A snapshot is on an old account the plan migrates; merged old accounts
//   share one new account.
// - Its date is the first day of a month, the day an opening balance is for.
// - Its currency is the currency of its account.
// - An old account has at most one snapshot on a day.
// - The snapshots of merged old accounts on one day add up to one balance,
//   but only when every old account of the merge has one that day: a balance
//   of only some of them is not the balance of the new account, so it is not
//   moved over, and the summary names the account and the months.
//
// Each balance keeps its snapshots as its source trace. Problems name a
// snapshot by its old ID and the field, never by its amount, and the report
// holds counts, account names and months only.
//
// The rows arrive with their shape already checked (see `read.ts`).
//
// Loaded by the `legacy:migrate` script under plain `node`, so it imports only
// packages and relative `.ts` paths and uses only erasable syntax.

import type { LegacyAccountId, LegacyBalanceSnapshotId, LegacySourceFileId } from "../ids.ts";
import type { Month } from "../reporting/month.ts";
import type { MigrationPlan } from "./accounts-categories.ts";

/** A row of the old `account_balance_snapshots` table. */
export type LegacyBalanceSnapshotRow = {
  id: LegacyBalanceSnapshotId;
  accountId: LegacyAccountId;
  /** `YYYY-MM-DD`. */
  balanceDate: string;
  balanceMinor: bigint;
  currency: string;
  sourceFileId: LegacySourceFileId | null;
  sourceSheet: string | null;
  sourceCell: string | null;
};

export type BalanceTranslationInput = {
  snapshot: { balanceSnapshots: readonly LegacyBalanceSnapshotRow[] };
  /** The translated accounts the snapshots refer to. */
  plan: Pick<MigrationPlan, "accounts">;
};

/** One old snapshot of a balance, in the shape of `legacy_opening_balance_sources`. */
export type NewOpeningBalanceSource = {
  legacyId: LegacyBalanceSnapshotId;
  legacyAccountId: LegacyAccountId;
  amountMinor: bigint;
  legacySourceFileId: LegacySourceFileId | null;
  sourceSheet: string | null;
  sourceCell: string | null;
};

export type NewOpeningBalance = {
  /** Key of the account in the plan; merged old accounts share one key. */
  accountKey: LegacyAccountId;
  /** `YYYY-MM-01`. */
  monthStart: string;
  /** The sum of the snapshots of the old accounts of the account on that day. */
  amountMinor: bigint;
  /** The old snapshots, in the order of the old accounts of the plan. */
  sources: NewOpeningBalanceSource[];
};

export type BalanceReport = {
  /** The opening balances moved over. */
  migrated: number;
  /** The new accounts with at least one of them. */
  accounts: number;
  /** The first and the last month with one, or null without any. */
  months: { from: Month; to: Month } | null;
  /**
   * The months of a merged account on which only some of its old accounts had
   * a balance, so none was moved over; by the name of the new account.
   */
  skippedPartialMerges: { account: string; months: Month[] }[];
};

export type BalanceTranslationResult =
  | { ok: true; balances: NewOpeningBalance[]; report: BalanceReport }
  | { ok: false; problems: string[] };

const FIRST_OF_MONTH = /^\d{4}-\d{2}-01$/;

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function translateBalances(input: BalanceTranslationInput): BalanceTranslationResult {
  const problems: string[] = [];

  // Old account ID → account of the plan and its place among the old
  // accounts of that account.
  type PlanAccount = {
    key: LegacyAccountId;
    name: string;
    currency: string;
    legacyIds: LegacyAccountId[];
  };
  const accountOf = new Map<LegacyAccountId, PlanAccount>();
  const accountByKey = new Map<LegacyAccountId, PlanAccount>();
  const accountOrder = new Map<LegacyAccountId, number>();
  for (const [index, account] of input.plan.accounts.entries()) {
    const planned: PlanAccount = {
      key: account.key,
      name: account.name,
      currency: account.currency,
      legacyIds: account.legacyIds,
    };
    accountByKey.set(account.key, planned);
    accountOrder.set(account.key, index);
    for (const legacyId of account.legacyIds) {
      accountOf.set(legacyId, planned);
    }
  }

  // Old account and day → the first snapshot seen, to find a second one.
  const seen = new Map<string, LegacyBalanceSnapshotId>();
  // Account key and month start → the snapshots of that day.
  type Day = { account: PlanAccount; monthStart: string; rows: LegacyBalanceSnapshotRow[] };
  const days = new Map<string, Day>();

  const rows = [...input.snapshot.balanceSnapshots].sort((a, b) => compareText(a.id, b.id));
  for (const row of rows) {
    const snapshot = `Balance snapshot (old ID ${row.id})`;
    const before = problems.length;

    const account = accountOf.get(row.accountId);
    if (account === undefined) {
      problems.push(`${snapshot}, field "account_id": account ${row.accountId} is not migrated.`);
    } else if (row.currency !== account.currency) {
      problems.push(
        `${snapshot}, field "currency": it is in ${row.currency}, ` +
          `but its account is in ${account.currency}.`,
      );
    }
    if (!FIRST_OF_MONTH.test(row.balanceDate)) {
      problems.push(
        `${snapshot}, field "balance_date": ${row.balanceDate} is not the first day of a month.`,
      );
    }
    const dayKey = `${row.accountId} ${row.balanceDate}`;
    const first = seen.get(dayKey);
    if (first === undefined) {
      seen.set(dayKey, row.id);
    } else {
      problems.push(
        `${snapshot}, field "balance_date": balance snapshot (old ID ${first}) is of the same ` +
          `old account on the same day ${row.balanceDate}.`,
      );
    }

    if (problems.length > before || account === undefined) {
      continue;
    }
    const key = `${account.key} ${row.balanceDate}`;
    const day = days.get(key);
    if (day === undefined) {
      days.set(key, { account, monthStart: row.balanceDate, rows: [row] });
    } else {
      day.rows.push(row);
    }
  }

  if (problems.length > 0) {
    return { ok: false, problems };
  }

  const balances: NewOpeningBalance[] = [];
  const skipped = new Map<LegacyAccountId, Month[]>();
  for (const { account, monthStart, rows: dayRows } of days.values()) {
    const month = monthStart.slice(0, 7);
    if (dayRows.length < account.legacyIds.length) {
      const months = skipped.get(account.key);
      if (months === undefined) {
        skipped.set(account.key, [month]);
      } else {
        months.push(month);
      }
      continue;
    }
    const order = (legacyId: LegacyAccountId) => account.legacyIds.indexOf(legacyId);
    const sources = [...dayRows]
      .sort((a, b) => order(a.accountId) - order(b.accountId))
      .map(
        (row): NewOpeningBalanceSource => ({
          legacyId: row.id,
          legacyAccountId: row.accountId,
          amountMinor: row.balanceMinor,
          legacySourceFileId: row.sourceFileId,
          sourceSheet: row.sourceSheet,
          sourceCell: row.sourceCell,
        }),
      );
    balances.push({
      accountKey: account.key,
      monthStart,
      amountMinor: sources.reduce((sum, source) => sum + source.amountMinor, 0n),
      sources,
    });
  }

  // In the order of the accounts of the plan, each account by month.
  const placeOf = (key: LegacyAccountId) => accountOrder.get(key) ?? 0;
  balances.sort(
    (a, b) =>
      placeOf(a.accountKey) - placeOf(b.accountKey) || compareText(a.monthStart, b.monthStart),
  );
  const months = balances.map((balance) => balance.monthStart.slice(0, 7)).sort(compareText);

  return {
    ok: true,
    balances,
    report: {
      migrated: balances.length,
      accounts: new Set(balances.map((balance) => balance.accountKey)).size,
      months: months.length === 0 ? null : { from: months[0], to: months[months.length - 1] },
      skippedPartialMerges: [...skipped]
        .sort(([a], [b]) => placeOf(a) - placeOf(b))
        .map(([key, skippedMonths]) => ({
          account: accountByKey.get(key)?.name ?? key,
          months: skippedMonths.sort(compareText),
        })),
    },
  };
}
