// One run of the migration from the old version: read the layout file and the
// old database, translate the accounts and categories, then the transactions
// that refer to them and the pairs of possible duplicates among those, the
// balance snapshots of the accounts, the budgets with their items, the
// recurring series as fixed items (their stored occurrences checked and left
// out), and the classification rules with the merchants of the transactions
// as the names of their other party, in memory, and write everything to the
// new database in one transaction. Any problem stops the run before the write, and
// a failed write is rolled back, so nothing is left half-written.
//
// Loaded by the `legacy:migrate` script under plain `node`, so it imports only
// packages and relative `.ts` paths and uses only erasable syntax.

import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import {
  type MigrationReport as AccountsCategoriesReport,
  translateAccountsAndCategories,
} from "./accounts-categories.ts";
import { type BalanceReport, translateBalances } from "./balances.ts";
import { type BudgetReport, translateBudgets } from "./budgets.ts";
import { type PeopleReport, readCategoryLayoutFile } from "./category-layout.ts";
import { currentMonth } from "../reporting/month.ts";
import { monthStart } from "../fixed-plan/rules.ts";
import {
  type FixedItemReport,
  type PastOccurrenceReport,
  settlePastOccurrences,
  translateFixedItems,
} from "./fixed-plan.ts";
import { type LegacySnapshotResult, readLegacySnapshot } from "./read.ts";
import { type RuleReport, translateRules } from "./rules.ts";
import { type TransactionReport, translateTransactions } from "./transactions.ts";
import {
  AlreadyMigratedError,
  BuiltinCategoryError,
  LayoutPeopleError,
  type MigrationWriteReport,
  writeMigrationPlan,
} from "./write.ts";

/**
 * What a run moved: the accounts and categories, the transactions on them,
 * the opening balances of the accounts, the budgets, the fixed items, the
 * classification rules with the names of the other party, and the people of the accounts; the
 * built-in categories of the database after the roots, and the number of
 * labels given one spelling.
 */
export type MigrationReport = AccountsCategoriesReport &
  Omit<MigrationWriteReport, "people"> & {
    transactions: TransactionReport;
    balances: BalanceReport;
    budgets: BudgetReport;
    fixedItems: FixedItemReport & PastOccurrenceReport;
    rules: RuleReport;
    people: PeopleReport;
  };

export type MigrationOptions = {
  newDatabaseUrl: string;
  legacyDatabaseUrl: string;
  layoutFile: string;
  /** The clock: the occurrences of the series before its month in Poland are matched or skipped. */
  now: Date;
};

export type MigrationOutcome =
  | { status: "migrated"; report: MigrationReport }
  /** Refused before writing anything: same database on both sides, or already migrated. */
  | { status: "refused"; message: string }
  /** The layout file or the old data break a rule or have an unexpected shape; every problem is listed. */
  | { status: "invalid"; problems: string[] }
  /** A connection or database error. */
  | { status: "failed"; message: string };

const DEFAULT_PORT = "5432";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

type DatabaseIdentity = { host: string; port: string; database: string };

/**
 * Host, port and database name of a PostgreSQL URL, with the defaults `pg`
 * applies: port 5432, and the user name when the URL names no database.
 * Loopback addresses count as one host.
 */
function databaseIdentity(url: string): DatabaseIdentity {
  const parsed = new URL(url);
  const host = (parsed.searchParams.get("host") ?? parsed.hostname).toLowerCase();
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  return {
    host: LOOPBACK_HOSTS.has(host) ? "localhost" : host,
    port: parsed.searchParams.get("port") ?? (parsed.port || DEFAULT_PORT),
    database: database || decodeURIComponent(parsed.username),
  };
}

/** True when both URLs point at the same host, port and database. */
export function isSameDatabase(first: string, second: string): boolean {
  const a = databaseIdentity(first);
  const b = databaseIdentity(second);
  return a.host === b.host && a.port === b.port && a.database === b.database;
}

/**
 * Keeps the first error a connection emits outside a query, for example when
 * the server closes an idle connection. Without a listener `pg` raises such an
 * error as an uncaught `error` event and ends the process; with it, the next
 * query on that connection fails and the run reports a failure.
 */
function connectionErrorTrap(): { listener: (error: Error) => void; message: () => string } {
  let first: Error | undefined;
  return {
    listener: (error) => {
      first ??= error;
    },
    message: () => (first === undefined ? "" : `\nThe connection was lost: ${first.message}`),
  };
}

// Drizzle wraps database errors; the cause carries the PostgreSQL message.
function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = error.cause instanceof Error ? `\n${error.cause.message}` : "";
  return `${error.message.trimEnd()}${cause}`;
}

export async function runLegacyMigration(options: MigrationOptions): Promise<MigrationOutcome> {
  if (isSameDatabase(options.newDatabaseUrl, options.legacyDatabaseUrl)) {
    return {
      status: "refused",
      message:
        "DATABASE_URL and LEGACY_DATABASE_URL point at the same database; " +
        "restore the old database into a separate one.",
    };
  }

  const layout = await readCategoryLayoutFile(options.layoutFile);
  if (!layout.ok) {
    return { status: "invalid", problems: layout.problems };
  }

  const legacy = new pg.Client({ connectionString: options.legacyDatabaseUrl });
  const legacyErrors = connectionErrorTrap();
  legacy.on("error", legacyErrors.listener);
  let read: LegacySnapshotResult;
  try {
    await legacy.connect();
    read = await readLegacySnapshot(legacy);
  } catch (error) {
    return {
      status: "failed",
      message: `Reading the old database failed: ${describeError(error)}${legacyErrors.message()}`,
    };
  } finally {
    await legacy.end().catch(() => undefined);
  }

  if (!read.ok) {
    return { status: "invalid", problems: read.problems };
  }

  const translation = translateAccountsAndCategories({ ...read.snapshot, layout: layout.layout });
  if (!translation.ok) {
    return { status: "invalid", problems: translation.problems };
  }
  // The transactions need the keys of the translated accounts and categories,
  // so their problems show only once those translate cleanly.
  const transactions = translateTransactions({ snapshot: read.snapshot, plan: translation.plan });
  if (!transactions.ok) {
    return { status: "invalid", problems: transactions.problems };
  }
  const balances = translateBalances({ snapshot: read.snapshot, plan: translation.plan });
  if (!balances.ok) {
    return { status: "invalid", problems: balances.problems };
  }
  const budgets = translateBudgets({
    snapshot: read.snapshot,
    plan: translation.plan,
    layout: layout.layout,
  });
  if (!budgets.ok) {
    return { status: "invalid", problems: budgets.problems };
  }
  const fixedItems = translateFixedItems({ snapshot: read.snapshot, plan: translation.plan });
  if (!fixedItems.ok) {
    return { status: "invalid", problems: fixedItems.problems };
  }
  const rules = translateRules({ snapshot: read.snapshot, plan: translation.plan });
  if (!rules.ok) {
    return { status: "invalid", problems: rules.problems };
  }
  const pastOccurrences = settlePastOccurrences({
    items: fixedItems.items,
    transactions: transactions.transactions,
    plan: translation.plan,
    migrationMonthStart: monthStart(currentMonth(options.now)),
  });

  const pool = new pg.Pool({ connectionString: options.newDatabaseUrl, max: 1 });
  const writeErrors = connectionErrorTrap();
  // The pool emits errors of idle connections; a connection checked out for
  // the transaction emits them itself, so it gets the listener as well.
  pool.on("error", writeErrors.listener);
  pool.on("connect", (client) => client.on("error", writeErrors.listener));
  let written: MigrationWriteReport;
  try {
    written = await writeMigrationPlan(drizzle({ client: pool }), {
      ...translation.plan,
      transactions: transactions.transactions,
      duplicates: transactions.duplicates,
      openingBalances: balances.balances,
      budgets: budgets.budgets,
      fixedItems: fixedItems.items,
      skippedOccurrences: fixedItems.report.skippedOccurrences,
      pastOccurrences,
      rules: rules.rules,
      ruleLabelsDropped: rules.report.labelsDropped,
      counterparties: rules.counterparties,
    });
  } catch (error) {
    if (error instanceof AlreadyMigratedError) {
      return { status: "refused", message: error.message };
    }
    // Found under the lock of the write, against the people of the database.
    if (error instanceof LayoutPeopleError) {
      return { status: "invalid", problems: error.problems };
    }
    // Found under the lock of the write, against the built-in categories of the database.
    if (error instanceof BuiltinCategoryError) {
      return { status: "invalid", problems: error.problems };
    }
    return {
      status: "failed",
      message: `Writing the new database failed: ${describeError(error)}${writeErrors.message()}`,
    };
  } finally {
    await pool.end().catch(() => undefined);
  }

  return {
    status: "migrated",
    report: {
      ...translation.report,
      transactions: transactions.report,
      balances: balances.report,
      budgets: budgets.report,
      fixedItems: { ...fixedItems.report, ...pastOccurrences.report },
      rules: rules.report,
      ...written,
    },
  };
}
