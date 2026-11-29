// Prints the month totals of the database in DATABASE_URL as CSV on stdout:
// income, expense and its subsets, net, and the classification completeness
// per reporting view, month and currency, counted by the one month totals
// query that the month overview page is to use as well. Reads only; writes
// nothing. Nothing but the CSV goes to stdout, so the output can be compared
// with `diff`.
//
// Exits with a non-zero code and a message on stderr when the variable is
// missing or invalid (naming the variable, never its value) or when the
// connection or the query fails.
//
// Run by plain `node` (type stripping): erasable syntax and relative imports
// with the `.ts` extension only.

import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { readDatabaseUrl } from "../src/lib/db/config.ts";
import { formatMonthTotalsCsv } from "../src/lib/reporting/month-totals-csv.ts";
import { type MonthTotals, monthTotals } from "../src/lib/reporting/month-totals.ts";

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

// Drizzle wraps database errors in one that repeats the whole query; the
// cause carries the PostgreSQL or connection message, which is what matters.
function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  return error.cause instanceof Error ? error.cause.message : error.message;
}

async function main(): Promise<void> {
  const result = readDatabaseUrl("DATABASE_URL");
  if (!result.ok) {
    fail(`Cannot report the month totals: ${result.problem}`);
  }

  const pool = new pg.Pool({ connectionString: result.url, max: 1 });
  let rows: MonthTotals[];
  try {
    rows = await monthTotals(drizzle({ client: pool }));
  } catch (error) {
    await pool.end().catch(() => undefined);
    fail(`Reading the month totals failed: ${describeError(error)}`);
  }
  await pool.end();
  process.stdout.write(formatMonthTotalsCsv(rows));
}

await main();
