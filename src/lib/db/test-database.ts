// Prepares disposable databases for tests: the Vitest database tests and the
// browser tests. Preparing drops and recreates the schema, so it refuses any
// database whose name does not mark it as a test database.
//
// Loaded by Vitest and Playwright setup code as well as by tests, so it uses
// only package and relative `.ts` imports, never `@/` or `server-only`.

import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

import { ensureChatRole } from "../chat/role.ts";
import { type Env, nonBlankOr } from "../env.ts";

export const DEFAULT_TEST_DATABASE_URL =
  "postgres://kasa_nostra:kasa_nostra@127.0.0.1:5433/kasa_nostra_test";
export const DEFAULT_TEST_LEGACY_DATABASE_URL =
  "postgres://kasa_nostra:kasa_nostra@127.0.0.1:5433/kasa_nostra_test_legacy";

const DISPOSABLE_SUFFIXES = ["_test", "_test_legacy", "_e2e"];

// Relative to the working directory, the project root for npm scripts, Vitest
// and Playwright: `import.meta.url` would break the CommonJS loader Playwright
// uses for TypeScript in this package.
const MIGRATIONS_FOLDER = resolve("drizzle");

/** Database for the tests of the new version: `TEST_DATABASE_URL` or the local default. */
export function testDatabaseUrl(env: Env = process.env): string {
  return nonBlankOr(env, "TEST_DATABASE_URL", DEFAULT_TEST_DATABASE_URL);
}

/** Database shaped like the old version: `TEST_LEGACY_DATABASE_URL` or the local default. */
export function testLegacyDatabaseUrl(env: Env = process.env): string {
  return nonBlankOr(env, "TEST_LEGACY_DATABASE_URL", DEFAULT_TEST_LEGACY_DATABASE_URL);
}

/**
 * The made-up user and password of the chat role of the local test databases,
 * a local-only credential like `kasa_nostra:kasa_nostra`. Roles belong to the
 * whole cluster, so one role serves every test database, each with its own
 * grants. Its name is one only tests use: the set-up sets this password on the
 * role, so a name an instance might give its own chat role on the same server
 * (`kasa_nostra_chat` in `docs/chat.md`) would lose its password on every test run.
 */
const DEFAULT_TEST_CHAT_CREDENTIALS = {
  user: "kasa_nostra_chat_test",
  password: "kasa_nostra_chat_test",
};

/**
 * The URL of the chat role on the database of `databaseUrl`: its host, port
 * and database, with the user and password of `TEST_CHAT_DATABASE_URL` when
 * that is set, else the made-up `kasa_nostra_chat_test:kasa_nostra_chat_test`.
 */
export function chatRoleUrlOn(databaseUrl: string, env: Env = process.env): string {
  const url = new URL(databaseUrl);
  const given = nonBlankOr(env, "TEST_CHAT_DATABASE_URL", "");
  if (given === "") {
    url.username = DEFAULT_TEST_CHAT_CREDENTIALS.user;
    url.password = DEFAULT_TEST_CHAT_CREDENTIALS.password;
  } else {
    const credentials = new URL(given);
    url.username = credentials.username;
    url.password = credentials.password;
  }
  return url.toString();
}

/**
 * The chat role on the database of the tests: `TEST_CHAT_DATABASE_URL`, or the
 * made-up role on the host, port and database of `testDatabaseUrl()`.
 */
export function testChatDatabaseUrl(env: Env = process.env): string {
  return nonBlankOr(env, "TEST_CHAT_DATABASE_URL", chatRoleUrlOn(testDatabaseUrl(env), env));
}

/**
 * Creates or updates the chat role of `chatUrl` and grants it the views of
 * the test database of `url`, which must have the migrations applied.
 */
export async function prepareChatRole(url: string, chatUrl: string): Promise<void> {
  disposableDatabaseName(url);
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await ensureChatRole(pool, chatUrl);
  } finally {
    await pool.end();
  }
}

/**
 * Returns the database name of `url`, or throws when the name does not end in
 * `_test`, `_test_legacy` or `_e2e`. The message names the database only.
 */
export function disposableDatabaseName(url: string): string {
  let name: string;
  try {
    name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    throw new Error("The test database URL is not a valid URL.");
  }
  if (!DISPOSABLE_SUFFIXES.some((suffix) => name.endsWith(suffix) && name !== suffix)) {
    throw new Error(
      `Refusing to prepare database "${name}": the name of a test database must end in ` +
        `${DISPOSABLE_SUFFIXES.join(", ")}.`,
    );
  }
  return name;
}

function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** Creates the database of `url` when it does not exist, through the `postgres` database. */
async function ensureDatabase(url: string, name: string): Promise<void> {
  const maintenanceUrl = new URL(url);
  maintenanceUrl.pathname = "/postgres";
  const client = new pg.Client({ connectionString: maintenanceUrl.toString() });
  await client.connect();
  try {
    const existing = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (existing.rowCount === 0) {
      try {
        await client.query(`CREATE DATABASE ${quoteIdentifier(name)}`);
      } catch (error) {
        // Another process created it in the meantime.
        if (!(error instanceof Error && "code" in error && error.code === "42P04")) {
          throw error;
        }
      }
    }
  } finally {
    await client.end();
  }
}

export type PrepareOptions = {
  /** Apply the migrations from drizzle/ after recreating the schema (default true). */
  migrations?: boolean;
  /**
   * Apply the migrations only up to the one with this tag (such as
   * `0011_history_entry_subjects_append_only`), so a test can write rows in
   * the shape the data had before a later migration and then apply the rest
   * with `applyMigrations`.
   */
  untilMigration?: string;
};

type Journal = { entries: { tag: string }[] };

/**
 * Applies the migrations of drizzle/ up to and including `tag`: from a copy of
 * the folder in a temporary directory whose journal ends at that migration.
 * Throws when no migration has the tag.
 */
async function migrateUntil(pool: pg.Pool, tag: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "kasa-nostra-migrations-"));
  try {
    await cp(MIGRATIONS_FOLDER, dir, { recursive: true });
    const journalPath = join(dir, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8")) as Journal;
    const last = journal.entries.findIndex((entry) => entry.tag === tag);
    if (last === -1) {
      throw new Error(`No migration has the tag "${tag}".`);
    }
    journal.entries = journal.entries.slice(0, last + 1);
    await writeFile(journalPath, JSON.stringify(journal));
    await migrate(drizzle({ client: pool }), { migrationsFolder: dir });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Makes the database of `url` exist and start empty: creates it if needed,
 * drops the `chat`, `public` and `drizzle` schemas with everything in them, recreates
 * `public` and, unless `migrations` is false, applies the migrations, all of
 * them or those up to `untilMigration`.
 */
export async function prepareTestDatabase(
  url: string,
  options: PrepareOptions = {},
): Promise<void> {
  const name = disposableDatabaseName(url);
  await ensureDatabase(url, name);

  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await pool.query(
      // The views of `chat` depend on `public`, which drops them but not
      // their schema, so `chat` goes first and the migration can create it again.
      "DROP SCHEMA IF EXISTS chat CASCADE;" +
        " DROP SCHEMA IF EXISTS drizzle CASCADE;" +
        " DROP SCHEMA IF EXISTS public CASCADE;" +
        " CREATE SCHEMA public;",
    );
    if (options.untilMigration !== undefined) {
      await migrateUntil(pool, options.untilMigration);
    } else if (options.migrations ?? true) {
      await migrate(drizzle({ client: pool }), { migrationsFolder: MIGRATIONS_FOLDER });
    }
  } finally {
    await pool.end();
  }
}

/**
 * Applies the migrations of drizzle/ that the test database of `url` does not
 * have yet, as `npm run db:migrate` does; after `untilMigration`, the rest.
 */
export async function applyMigrations(url: string): Promise<void> {
  disposableDatabaseName(url);
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await pool.end();
  }
}

/** A pool, a client or a pool client. */
type Queryable = {
  query<R extends pg.QueryResultRow>(text: string): Promise<pg.QueryResult<R>>;
};

/**
 * Empties every table in the `public` schema and then puts back the rows a
 * fresh database starts with (the starter person and the built-in refunds
 * category), through the same SQL
 * function the migration calls, so a test starts from what a new instance
 * has; run between tests. A database without that function (shaped like the
 * old version) is only emptied.
 */
export async function truncateTables(client: Queryable): Promise<void> {
  const result = await client.query<{ name: string }>(
    "SELECT quote_ident(tablename) AS name FROM pg_tables WHERE schemaname = 'public'",
  );
  if (result.rows.length === 0) {
    return;
  }
  const tables = result.rows.map((row) => `public.${row.name}`).join(", ");
  await client.query(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
  const seed = await client.query<{ present: boolean }>(
    "SELECT to_regprocedure('public.kasa_nostra_seed_starter_rows()') IS NOT NULL AS present",
  );
  if (seed.rows[0]?.present === true) {
    await client.query("SELECT public.kasa_nostra_seed_starter_rows()");
  }
}
