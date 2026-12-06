// The migrations of drizzle/ on data written before them: a database is
// migrated up to the step before a change, gets rows in the shape of that
// time, then the rest of the migrations. It has its own database, named like
// the one of the other database tests with `_migrations_test` in place of its
// name, so their database stays as the global setup left it.

import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  applyMigrations,
  prepareTestDatabase,
  testDatabaseUrl,
  truncateTables,
} from "@/lib/db/test-database";

/** The last migration before the people. */
const BEFORE_PERSONS = "0011_history_entry_subjects_append_only";

function migrationsDatabaseUrl(): string {
  const url = new URL(testDatabaseUrl());
  url.pathname = "/fbo_migrations_test";
  return url.toString();
}

const url = migrationsDatabaseUrl();
let pool: pg.Pool | undefined;

function connect(): pg.Pool {
  pool ??= new pg.Pool({ connectionString: url, max: 1 });
  return pool;
}

beforeEach(async () => {
  // Preparing drops the schema, so no connection of an earlier test may hold it.
  await pool?.end();
  pool = undefined;
});

afterAll(async () => {
  await pool?.end();
});

async function persons(): Promise<{ id: string; name: string }[]> {
  const result = await connect().query<{ id: string; name: string }>(
    "SELECT id::text, name FROM persons ORDER BY id",
  );
  return result.rows;
}

describe("the migration of the people", () => {
  it("gives every account that exists the starter person", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_PERSONS });
    // An account in the shape it had before the people, as the migration from
    // the old version wrote it.
    await connect().query(
      "INSERT INTO accounts (name, type, currency, reporting_scope)" +
        " VALUES ('bank 1', 'bank', 'PLN', 'personal'), ('gotówka', 'cash', 'EUR', 'business')",
    );
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    const people = await persons();
    expect(people).toEqual([{ id: expect.any(String), name: "Wspólne" }]);
    const accounts = await connect().query<{ name: string; person_id: string }>(
      "SELECT name, person_id::text FROM accounts ORDER BY name",
    );
    expect(accounts.rows).toEqual([
      { name: "bank 1", person_id: people[0].id },
      { name: "gotówka", person_id: people[0].id },
    ]);
  });

  it("starts a fresh database with the starter person and requires a person on an account", async () => {
    await prepareTestDatabase(url);

    expect(await persons()).toEqual([{ id: expect.any(String), name: "Wspólne" }]);
    await expect(
      connect().query(
        "INSERT INTO accounts (name, type, currency, reporting_scope)" +
          " VALUES ('bank 1', 'bank', 'PLN', 'personal')",
      ),
    ).rejects.toMatchObject({ code: "23502", column: "person_id" });
  });

  it("seeds the starter person only into an empty table, also after the tables are emptied", async () => {
    await prepareTestDatabase(url);
    const db = connect();

    await db.query("SELECT fbo_seed_starter_rows()");
    expect(await persons()).toHaveLength(1);

    await db.query("UPDATE persons SET name = 'osoba A'");
    await db.query("SELECT fbo_seed_starter_rows()");
    expect((await persons()).map((person) => person.name)).toEqual(["osoba A"]);

    await truncateTables(db);
    expect((await persons()).map((person) => person.name)).toEqual(["Wspólne"]);
  });

  it("keeps the names of people unique regardless of case", async () => {
    await prepareTestDatabase(url);

    await expect(connect().query("INSERT INTO persons (name) VALUES ('WSPÓLNE')")).rejects.toMatchObject(
      { code: "23505", constraint: "persons_lower_name_key" },
    );
  });
});
