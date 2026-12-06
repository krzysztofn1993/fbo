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

/** The last migration before the origin of a transaction. */
const BEFORE_TRANSACTION_ORIGIN = "0018_history_account_merged_kind";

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

/** The last migration before the person and the comment of a transaction. */
const BEFORE_TRANSACTION_SETTINGS = "0015_history_account_kinds";

describe("the migration of the person and comment of a transaction", () => {
  it("leaves the transactions that exist with the person and scope of their account and no comment", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_TRANSACTION_SETTINGS });
    await connect().query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons",
    );
    await connect().query(
      "INSERT INTO transactions (account_id, booking_date, amount_minor, description)" +
        " SELECT id, '2026-03-01', -100, 'opis 1' FROM accounts",
    );
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    const rows = await connect().query(
      "SELECT description, person_override_id, reporting_scope_override, comment FROM transactions",
    );
    expect(rows.rows).toEqual([
      {
        description: "opis 1",
        person_override_id: null,
        reporting_scope_override: null,
        comment: null,
      },
    ]);
  });

  it("keeps a comment of 1 to 1000 characters that is not blank, and a person that exists", async () => {
    await prepareTestDatabase(url);
    const db = connect();
    await db.query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons",
    );
    const insert = (comment: string | null, person = "NULL") =>
      db.query(
        "INSERT INTO transactions (account_id, booking_date, amount_minor, comment, person_override_id, origin)" +
          ` SELECT id, '2026-03-01', -100, $1, ${person}, 'legacy_migration' FROM accounts`,
        [comment],
      );

    await insert("ż".repeat(1000));
    await insert(null, "(SELECT id FROM persons)");
    for (const comment of ["", "   ", "x".repeat(1001)]) {
      await expect(insert(comment), JSON.stringify(comment.slice(0, 5))).rejects.toMatchObject({
        code: "23514",
        constraint: "transactions_comment_check",
      });
    }
    await expect(insert(null, "'01900000-0000-7000-8000-0000000000e9'::uuid")).rejects.toMatchObject(
      { code: "23503", constraint: "transactions_person_override_id_persons_id_fk" },
    );
    // A person set on a transaction is not deleted from under it, even with no account of its own.
    const other = await db.query<{ id: string }>(
      "INSERT INTO persons (name) VALUES ('osoba A') RETURNING id::text",
    );
    await db.query("UPDATE accounts SET person_id = $1", [other.rows[0].id]);
    await expect(db.query("DELETE FROM persons WHERE name = 'Wspólne'")).rejects.toMatchObject({
      code: "23001",
      constraint: "transactions_person_override_id_persons_id_fk",
    });
  });
});

describe("the migration of the origin of a transaction", () => {
  it("gives every transaction that exists the origin of the migration from the old version", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_TRANSACTION_ORIGIN });
    await connect().query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons",
    );
    await connect().query(
      "INSERT INTO transactions (account_id, booking_date, amount_minor)" +
        " SELECT id, '2026-03-01', -100 FROM accounts",
    );
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    const rows = await connect().query("SELECT origin FROM transactions");
    expect(rows.rows).toEqual([{ origin: "legacy_migration" }]);
  });

  it("requires an origin of a new transaction, with no default", async () => {
    await prepareTestDatabase(url);
    const db = connect();
    await db.query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons",
    );

    await expect(
      db.query(
        "INSERT INTO transactions (account_id, booking_date, amount_minor)" +
          " SELECT id, '2026-03-01', -100 FROM accounts",
      ),
    ).rejects.toMatchObject({ code: "23502", column: "origin" });
    await db.query(
      "INSERT INTO transactions (account_id, booking_date, amount_minor, origin)" +
        " SELECT id, '2026-03-01', -100, 'manual' FROM accounts",
    );
    expect((await db.query("SELECT origin FROM transactions")).rows).toEqual([{ origin: "manual" }]);
  });
});
