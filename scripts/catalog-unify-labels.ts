// Gives every label of every labeled category one spelling with a capital
// first letter, once on a database with data from before the rule that a
// category spells each label one way: the spelling of the most parts wins,
// and the parts, the old classification results and the version of every
// changed transaction follow in one database transaction, with one entry in
// the history of decisions for each category that changed. Prints how many
// categories, labels and parts changed, never the labels themselves; a second
// run changes nothing.
//
// Needs DATABASE_URL. Exits with 0 after the run and with a non-zero code and
// a message on stderr when the variable is missing or the database fails; a
// failure writes nothing.
//
// Run by plain `node` (type stripping): erasable syntax and relative imports
// with the `.ts` extension only.

import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { unifyAllLabelSpellings } from "../src/lib/catalog/label-write.ts";
import { readDatabaseUrl } from "../src/lib/db/config.ts";

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

// Drizzle wraps database errors in a message with the failed query and its
// parameters, which hold labels; the cause carries the PostgreSQL or
// connection message, which is what matters and names no label.
function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  return error.cause instanceof Error ? error.cause.message : error.message;
}

async function main(): Promise<void> {
  const result = readDatabaseUrl("DATABASE_URL");
  if (!result.ok) {
    fail(`Cannot unify the labels: ${result.problem}`);
  }

  const pool = new pg.Pool({ connectionString: result.url, max: 1 });
  let unified;
  try {
    unified = await unifyAllLabelSpellings(drizzle({ client: pool }));
  } catch (error) {
    await pool.end().catch(() => undefined);
    fail(`Nothing was changed: ${describeError(error)}`);
  }
  await pool.end();

  if (unified.labels === 0) {
    process.stdout.write("Every label already has one spelling in its category; nothing changed.\n");
    return;
  }
  process.stdout.write(
    `Labels given one spelling: ${unified.labels} in ${unified.categories} categories, ` +
      `${unified.parts} parts changed.\n` +
      "Each category that changed was recorded in the history of decisions (/history).\n",
  );
}

await main();
