// The migrations of drizzle/ on data written before them: a database is
// migrated up to the step before a change, gets rows in the shape of that
// time, then the rest of the migrations. It has its own database, named like
// the one of the other database tests with `_migrations_test` in place of its
// name, so their database stays as the global setup left it.

import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  applyMigrations,
  chatRoleUrlOn,
  prepareChatRole,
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
  url.pathname = "/kasa_nostra_migrations_test";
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

    await db.query("SELECT kasa_nostra_seed_starter_rows()");
    expect(await persons()).toHaveLength(1);

    await db.query("UPDATE persons SET name = 'osoba A'");
    await db.query("SELECT kasa_nostra_seed_starter_rows()");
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

/** The last migration before the category kinds without `mixed` and the built-in refunds. */
const BEFORE_CATEGORY_KINDS = "0021_transaction_origin_required";

type CategoryRow = { name: string; kind: string; type: string; position: number; builtin_role: string | null };

async function rootCategories(): Promise<CategoryRow[]> {
  const result = await connect().query<CategoryRow>(
    "SELECT name, kind::text, type::text, position, builtin_role::text FROM categories" +
      " WHERE parent_id IS NULL ORDER BY position",
  );
  return result.rows;
}

describe("the migration of the category kinds and the built-in refunds", () => {
  it("stops with a message that names the categories of the kind mixed", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_CATEGORY_KINDS });
    await connect().query(
      "INSERT INTO categories (name, kind, position) VALUES" +
        " ('Kategoria B', 'mixed', 0), ('Kategoria A', 'mixed', 1), ('Kategoria C', 'expense', 2)",
    );
    await pool?.end();
    pool = undefined;

    // Drizzle wraps the error of the database, which `npm run db:migrate` prints.
    await expect(applyMigrations(url)).rejects.toMatchObject({
      cause: {
        message:
          'The category kind "mixed" is no longer supported, but categories "Kategoria A", ' +
          '"Kategoria B" have it. Give each of them the kind income, expense or transfer, then run ' +
          "the migrations again.",
      },
    });
    // Nothing of the change went in: the kind is still there to be changed.
    const kinds = await connect().query<{ kind: string }>(
      "SELECT DISTINCT kind::text FROM categories ORDER BY 1",
    );
    expect(kinds.rows).toEqual([{ kind: "expense" }, { kind: "mixed" }]);
  });

  it("keeps the kinds of a database without mixed and puts the refunds after its roots", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_CATEGORY_KINDS });
    await connect().query(
      "INSERT INTO categories (name, kind, type, position) VALUES" +
        " ('Kategoria B', 'income', 'standard', 0), ('Kategoria A', 'expense', 'labeled', 1)",
    );
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    expect(await rootCategories()).toEqual([
      { name: "Kategoria B", kind: "income", type: "standard", position: 0, builtin_role: null },
      { name: "Kategoria A", kind: "expense", type: "labeled", position: 1, builtin_role: null },
      { name: "Zwroty", kind: "income", type: "labeled", position: 2, builtin_role: "refunds" },
    ]);
    await expect(
      connect().query("INSERT INTO categories (name, kind, position) VALUES ('Kategoria C', 'mixed', 3)"),
    ).rejects.toMatchObject({ code: "22P02" });
  });

  it("stops with a message when a root category already has the name of the refunds", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_CATEGORY_KINDS });
    await connect().query(
      "INSERT INTO categories (name, kind, position) VALUES ('ZWROTY', 'expense', 0)",
    );
    await pool?.end();
    pool = undefined;

    await expect(applyMigrations(url)).rejects.toMatchObject({
      cause: {
        message:
          'A root category is already named "Zwroty", the name of the built-in category of ' +
          "refunds. Rename that root category, then run the migrations again.",
      },
    });
  });

  it("starts a fresh database with the refunds, again after the tables are emptied, and takes one only", async () => {
    await prepareTestDatabase(url);
    const fresh = [
      { name: "Zwroty", kind: "income", type: "labeled", position: 0, builtin_role: "refunds" },
    ];
    expect(await rootCategories()).toEqual(fresh);

    // The function adds none while a category has the role, whatever its name.
    const db = connect();
    await db.query("UPDATE categories SET name = 'Kategoria A'");
    await db.query("SELECT kasa_nostra_seed_starter_rows()");
    expect((await rootCategories()).map((row) => row.name)).toEqual(["Kategoria A"]);

    await expect(
      db.query(
        "INSERT INTO categories (name, kind, type, position, builtin_role)" +
          " VALUES ('Kategoria B', 'income', 'labeled', 1, 'refunds')",
      ),
    ).rejects.toMatchObject({ code: "23505", constraint: "categories_builtin_role_key" });

    await truncateTables(db);
    expect(await rootCategories()).toEqual(fresh);
  });
});

/** The last migration before the connections to banks. */
const BEFORE_BANK_CONNECTION = "0029_opening_balances";

describe("the migration of the connections to banks", () => {
  it("keeps a transaction migrated from a bank and its trace, without a counterparty, and indexes the hash of its entry", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_BANK_CONNECTION });
    const db = connect();
    await db.query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons",
    );
    await db.query(
      "INSERT INTO transactions (account_id, booking_date, operation_date, amount_minor, description, origin)" +
        " SELECT id, '2026-03-01', '2026-02-28', -1250, 'opis 1', 'legacy_migration' FROM accounts",
    );
    await db.query(
      "INSERT INTO legacy_transaction_sources" +
        " (transaction_id, source_kind, bank_record_id_hash, bank_provider, bank_name, bank_country, bank_sync_started_at)" +
        " SELECT id, 'bank_api', repeat('a1', 32), 'enable_banking', 'bank 1', 'PL', '2026-03-02T08:00:00Z'" +
        " FROM transactions",
    );
    const snapshot = async () => ({
      transactions: (await connect().query("SELECT to_jsonb(t) AS row FROM transactions t")).rows,
      sources: (await connect().query("SELECT to_jsonb(s) AS row FROM legacy_transaction_sources s"))
        .rows,
    });
    const before = await snapshot();
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    const after = await snapshot();
    const [transaction] = after.transactions.map(({ row }) => row as Record<string, unknown>);
    expect(transaction.counterparty_name).toBeNull();
    // The other columns stay as they were (`toEqual` passes over an undefined property).
    expect({ ...transaction, counterparty_name: undefined }).toEqual(before.transactions[0].row);
    expect(after.sources).toEqual(before.sources);
    const index = await connect().query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes" +
        " WHERE tablename = 'legacy_transaction_sources'" +
        " AND indexname = 'legacy_transaction_sources_bank_record_id_hash_idx'",
    );
    expect(index.rows.map((row) => row.indexdef)).toEqual([
      expect.stringContaining("(bank_record_id_hash)"),
    ]);
  });
});

/** The last migration before the budgets. */
const BEFORE_BUDGETS = "0035_bank_connection_renewed";

describe("the migration of the budget tables", () => {
  it("keeps the categories and transactions that exist and starts with no budget", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_BUDGETS });
    const db = connect();
    await db.query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons",
    );
    await db.query(
      "INSERT INTO categories (name, kind, type, position)" +
        " SELECT 'Kategoria A', 'expense', 'labeled', coalesce(max(position) + 1, 0)" +
        " FROM categories WHERE parent_id IS NULL",
    );
    await db.query(
      "INSERT INTO transactions (account_id, booking_date, amount_minor, origin)" +
        " SELECT id, '2026-03-01', -1250, 'manual' FROM accounts",
    );
    await db.query(
      "INSERT INTO transaction_parts (transaction_id, category_id, amount_minor, label, approved)" +
        " SELECT t.id, c.id, -1250, 'Etykieta 1', true FROM transactions t, categories c" +
        " WHERE c.name = 'Kategoria A'",
    );
    const snapshot = async () => ({
      categories: (await connect().query("SELECT to_jsonb(c) AS row FROM categories c ORDER BY id"))
        .rows,
      transactions: (await connect().query("SELECT to_jsonb(t) AS row FROM transactions t")).rows,
      parts: (await connect().query("SELECT to_jsonb(p) AS row FROM transaction_parts p")).rows,
    });
    const before = await snapshot();
    expect(before.parts).toHaveLength(1);
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    expect(await snapshot()).toEqual(before);
    for (const table of ["budgets", "budget_items", "legacy_budget_map", "legacy_budget_items"]) {
      const rows = await connect().query<{ rows: number }>(
        `SELECT count(*)::int AS rows FROM ${table}`,
      );
      expect(rows.rows[0].rows, table).toBe(0);
    }
    const index = await connect().query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes" +
        " WHERE tablename = 'budget_items'" +
        " AND indexname = 'budget_items_budget_id_category_id_label_key'",
    );
    expect(index.rows.map((row) => row.indexdef)).toEqual([
      expect.stringMatching(/^CREATE UNIQUE INDEX .*lower\(btrim\(label, .*NULLS NOT DISTINCT$/s),
    ]);
  });
});

/** The last migration before the views of the chat. */
const BEFORE_CHAT_VIEWS = "0041_fixed_plan_matches";

describe("the migration of the chat views", () => {
  it("shows the rows that exist in the views of chat, and a reset drops the schema chat", async () => {
    // Preparing and migrating need the connection of the test closed.
    const disconnect = async () => {
      await pool?.end();
      pool = undefined;
    };
    await prepareTestDatabase(url, { untilMigration: BEFORE_CHAT_VIEWS });
    const db = connect();
    await db.query("INSERT INTO persons (name) VALUES ('Osoba A')");
    await db.query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons WHERE name = 'Osoba A'",
    );
    await db.query(
      "INSERT INTO categories (name, kind, type, position)" +
        " SELECT 'Kategoria A', 'expense', 'labeled', coalesce(max(position) + 1, 0)" +
        " FROM categories WHERE parent_id IS NULL",
    );
    await db.query(
      "INSERT INTO transactions (account_id, booking_date, amount_minor, description, origin)" +
        " SELECT id, '2026-03-01', -1250, 'opis 1', 'manual' FROM accounts",
    );
    await db.query(
      "INSERT INTO transaction_parts (transaction_id, category_id, amount_minor, label, approved)" +
        " SELECT t.id, c.id, -1250, 'Etykieta 1', true FROM transactions t, categories c" +
        " WHERE c.name = 'Kategoria A'",
    );
    await disconnect();

    await applyMigrations(url);

    const read = async (query: string) => (await connect().query(query)).rows;
    expect(await read("SELECT name FROM chat.persons ORDER BY name")).toEqual([
      { name: "Osoba A" },
      { name: "Wspólne" },
    ]);
    expect(await read("SELECT name, person_name FROM chat.accounts")).toEqual([
      { name: "bank 1", person_name: "Osoba A" },
    ]);
    expect(
      await read("SELECT path, kind, type, selectable FROM chat.categories WHERE name = 'Kategoria A'"),
    ).toEqual([{ path: "Kategoria A", kind: "expense", type: "labeled", selectable: true }]);
    expect(
      await read(
        "SELECT month, amount_minor::text AS amount, description, classification_state," +
          " effective_person_name FROM chat.transactions",
      ),
    ).toEqual([
      {
        month: "2026-03",
        amount: "-1250",
        description: "opis 1",
        classification_state: "approved",
        effective_person_name: "Osoba A",
      },
    ]);
    expect(
      await read(
        "SELECT category_path, label_key, expense_minor::text AS expense FROM chat.transaction_parts",
      ),
    ).toEqual([{ category_path: "Kategoria A", label_key: "etykieta 1", expense: "1250" }]);
    await disconnect();

    // `public` dropped alone would leave an empty `chat`, and the migration
    // would then fail to create it again.
    await prepareTestDatabase(url);
    const views = await connect().query<{ name: string }>(
      "SELECT table_name AS name FROM information_schema.views WHERE table_schema = 'chat'" +
        " ORDER BY table_name",
    );
    expect(views.rows.map((row) => row.name)).toEqual([
      "accounts",
      "business_tax_labels",
      "categories",
      "category_month_totals",
      "month_status",
      "persons",
      "tags",
      "transaction_parts",
      "transaction_tags",
      "transactions",
    ]);
  });
});

/** The last migration before the proposals of the chat. */
const BEFORE_CHAT_PROPOSALS = "0042_chat_views";

describe("the migration of the chat proposals", () => {
  it("applies on a database with data and keeps the status and the time of a decision consistent", async () => {
    const disconnect = async () => {
      await pool?.end();
      pool = undefined;
    };
    await prepareTestDatabase(url, { untilMigration: BEFORE_CHAT_PROPOSALS });
    const db = connect();
    await db.query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons",
    );
    await db.query(
      "INSERT INTO categories (name, kind, type, position)" +
        " SELECT 'Kategoria A', 'expense', 'standard', coalesce(max(position) + 1, 0)" +
        " FROM categories WHERE parent_id IS NULL",
    );
    await db.query(
      "INSERT INTO transactions (account_id, booking_date, amount_minor, origin)" +
        " SELECT id, '2026-03-01', -1250, 'manual' FROM accounts",
    );
    await db.query(
      "INSERT INTO history_entries (kind, source, transaction_id, details)" +
        " SELECT 'classification_assigned', 'manual', id, '{\"before\": [], \"after\": []}' FROM transactions",
    );
    const snapshot = async () => ({
      transactions: (await connect().query("SELECT to_jsonb(t) AS row FROM transactions t")).rows,
      history: (await connect().query("SELECT to_jsonb(h) AS row FROM history_entries h")).rows,
    });
    const before = await snapshot();
    await disconnect();

    await applyMigrations(url);

    expect(await snapshot()).toEqual(before);
    for (const table of ["chat_proposals", "chat_proposal_items"]) {
      const rows = await connect().query<{ rows: number }>(
        `SELECT count(*)::int AS rows FROM ${table}`,
      );
      expect(rows.rows[0].rows, table).toBe(0);
    }
    const sources = await connect().query<{ value: string }>(
      "SELECT unnest(enum_range(NULL::history_entry_source))::text AS value",
    );
    expect(sources.rows.map((row) => row.value)).toEqual(["manual", "migration", "bank", "chat"]);

    const insert = (status: string, decided: boolean) =>
      connect().query(
        "INSERT INTO chat_proposals (status, category_id, model_name, item_count, decided_at)" +
          ` SELECT $1, id, 'model 1', 1, ${decided ? "now()" : "NULL"} FROM categories WHERE name = 'Kategoria A'`,
        [status],
      );
    await insert("pending", false);
    await insert("rejected", true);
    await expect(insert("expired", true)).rejects.toThrow(/invalid input value for enum/);
    await expect(insert("pending", true)).rejects.toThrow(/chat_proposals_decided_at_check/);
    await expect(insert("applied", false)).rejects.toThrow(/chat_proposals_decided_at_check/);
    await expect(
      connect().query(
        "INSERT INTO chat_proposals (status, category_id, model_name, item_count, decided_at, applied_batch_id)" +
          " SELECT 'rejected', id, 'model 1', 1, now(), uuidv7() FROM categories WHERE name = 'Kategoria A'",
      ),
    ).rejects.toThrow(/chat_proposals_applied_batch_id_check/);
  });
});

/** The last migration before the classification rules. */
const BEFORE_RULES = "0043_chat_proposals";

describe("the migration of the classification rules", () => {
  it("applies on a database with data, leaves it as it was and refuses a rule that breaks its rules", async () => {
    const disconnect = async () => {
      await pool?.end();
      pool = undefined;
    };
    await prepareTestDatabase(url, { untilMigration: BEFORE_RULES });
    const db = connect();
    await db.query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons",
    );
    await db.query(
      "INSERT INTO categories (name, kind, type, position)" +
        " SELECT 'Kategoria A', 'expense', 'standard', coalesce(max(position) + 1, 0)" +
        " FROM categories WHERE parent_id IS NULL",
    );
    await db.query(
      "INSERT INTO transactions (account_id, booking_date, amount_minor, description, origin)" +
        " SELECT id, '2026-03-01', -1250, 'sklep 1', 'manual' FROM accounts",
    );
    await db.query(
      "INSERT INTO history_entries (kind, source, transaction_id, details)" +
        " SELECT 'classification_assigned', 'manual', id, '{\"before\": [], \"after\": []}' FROM transactions",
    );
    const snapshot = async () => ({
      transactions: (await connect().query("SELECT to_jsonb(t) AS row FROM transactions t")).rows,
      categories: (await connect().query("SELECT to_jsonb(c) AS row FROM categories c")).rows,
      history: (await connect().query("SELECT to_jsonb(h) AS row FROM history_entries h")).rows,
    });
    const before = await snapshot();
    await disconnect();

    await applyMigrations(url);

    expect(await snapshot()).toEqual(before);
    const rules = await connect().query<{ rows: number }>(
      "SELECT count(*)::int AS rows FROM classification_rules",
    );
    expect(rules.rows[0].rows).toBe(0);
    const subjects = await connect().query<{ value: string }>(
      "SELECT unnest(enum_range(NULL::history_subject_kind))::text AS value",
    );
    expect(subjects.rows.map((row) => row.value)).toContain("classification_rule");

    const insert = (columns: Record<string, string | number>) => {
      const names = Object.keys(columns);
      return connect().query(
        `INSERT INTO classification_rules (category_id, origin, ${names.join(", ")})` +
          ` SELECT id, 'manual', ${names.map((_, index) => `$${index + 1}`).join(", ")}` +
          " FROM categories WHERE name = 'Kategoria A'",
        Object.values(columns),
      );
    };
    await insert({ kind: "description_pattern", pattern: "^sklep 1$" });
    await insert({ kind: "counterparty_exact", counterparty_name: "SKLEP 1", priority: 0 });
    const stored = await connect().query<{ priority: number; usage: number; class: string }>(
      "SELECT priority, usage_count AS usage, reporting_class::text AS class" +
        " FROM classification_rules WHERE kind = 'description_pattern'",
    );
    expect(stored.rows).toEqual([{ priority: 100, usage: 0, class: "standard" }]);
    await expect(insert({ kind: "description_pattern" })).rejects.toThrow(
      /classification_rules_kind_check/,
    );
    await expect(
      insert({ kind: "description_pattern", pattern: "sklep", counterparty_name: "SKLEP" }),
    ).rejects.toThrow(/classification_rules_kind_check/);
    await expect(insert({ kind: "counterparty_exact", pattern: "sklep" })).rejects.toThrow(
      /classification_rules_kind_check/,
    );
    await expect(insert({ kind: "description_pattern", pattern: "a".repeat(257) })).rejects.toThrow(
      /classification_rules_pattern_check/,
    );
    await expect(
      insert({ kind: "description_pattern", pattern: "sklep", priority: 10001 }),
    ).rejects.toThrow(/classification_rules_priority_check/);
    await expect(
      insert({ kind: "description_pattern", pattern: "sklep", priority: -1 }),
    ).rejects.toThrow(/classification_rules_priority_check/);
    await expect(
      insert({ kind: "description_pattern", pattern: "sklep", usage_count: -1 }),
    ).rejects.toThrow(/classification_rules_usage_count_check/);
    await expect(
      insert({ kind: "description_pattern", pattern: "sklep", label: " " }),
    ).rejects.toThrow(/classification_rules_label_check/);
    await expect(
      insert({ kind: "counterparty_exact", counterparty_name: "S".repeat(201) }),
    ).rejects.toThrow(/classification_rules_counterparty_name_check/);
  });
});

/** The last migration before the suggestions of categories. */
const BEFORE_SUGGESTIONS = "0044_classification_rules";

describe("the migration of the suggestions of categories", () => {
  it("applies on a database with data, leaves it as it was and keeps one current suggestion per transaction", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_SUGGESTIONS });
    const db = connect();
    await db.query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons",
    );
    await db.query(
      "INSERT INTO categories (name, kind, type, position)" +
        " SELECT 'Kategoria A', 'expense', 'standard', coalesce(max(position) + 1, 0)" +
        " FROM categories WHERE parent_id IS NULL",
    );
    await db.query(
      "INSERT INTO transactions (account_id, booking_date, amount_minor, description, origin)" +
        " SELECT id, '2026-03-01', -1250, 'sklep 1', 'manual' FROM accounts",
    );
    await db.query(
      "INSERT INTO classification_rules (category_id, origin, kind, pattern)" +
        " SELECT id, 'manual', 'description_pattern', 'sklep' FROM categories WHERE name = 'Kategoria A'",
    );
    const snapshot = async () => ({
      transactions: (await connect().query("SELECT to_jsonb(t) AS row FROM transactions t")).rows,
      rules: (await connect().query("SELECT to_jsonb(r) AS row FROM classification_rules r")).rows,
    });
    const before = await snapshot();
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    expect(await snapshot()).toEqual(before);
    const count = await connect().query<{ rows: number }>(
      "SELECT count(*)::int AS rows FROM category_suggestions",
    );
    expect(count.rows[0].rows).toBe(0);

    const insert = (columns: Record<string, string | null>, category = true) => {
      const names = Object.keys(columns);
      const values = names.map((_, index) => `$${index + 1}`);
      return connect().query(
        `INSERT INTO category_suggestions (transaction_id, transaction_version, source${category ? ", category_id, reporting_class" : ""}, ${names.join(", ")})` +
          ` SELECT t.id, '1', 'description_rule'${category ? ", c.id, 'standard'" : ""}, ${values.join(", ")}` +
          " FROM transactions t, categories c WHERE c.name = 'Kategoria A'",
        Object.values(columns),
      );
    };
    await insert({ status: "pending" });
    await expect(insert({ status: "pending" })).rejects.toThrow(/category_suggestions_current_key/);
    await expect(insert({ status: "conflict" }, false)).rejects.toThrow(
      /category_suggestions_current_key/,
    );
    // Decided suggestions do not count against the one current suggestion.
    await insert({ status: "rejected", decided_at: "2026-03-02T10:00:00Z" });
    await insert({ status: "withdrawn", decided_at: "2026-03-02T10:00:00Z" }, false);

    await expect(insert({ status: "rejected" })).rejects.toThrow(
      /category_suggestions_decided_at_check/,
    );
    await connect().query("DELETE FROM category_suggestions WHERE status = 'pending'");
    await expect(
      insert({ status: "pending", decided_at: "2026-03-02T10:00:00Z" }),
    ).rejects.toThrow(/category_suggestions_decided_at_check/);
    await expect(insert({ status: "pending" }, false)).rejects.toThrow(
      /category_suggestions_target_check/,
    );
    await expect(insert({ status: "conflict" })).rejects.toThrow(
      /category_suggestions_target_check/,
    );
    await insert({ status: "conflict" }, false);
  });
});

/** The last migration before the map of the old classification rules. */
const BEFORE_LEGACY_RULE_MAP = "0045_category_suggestions";

describe("the migration of the map of the old classification rules", () => {
  it("applies on a database with rules, maps one old rule to one rule and goes with its rule", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_LEGACY_RULE_MAP });
    const db = connect();
    await db.query(
      "INSERT INTO categories (name, kind, type, position)" +
        " SELECT 'Kategoria A', 'expense', 'standard', coalesce(max(position) + 1, 0)" +
        " FROM categories WHERE parent_id IS NULL",
    );
    await db.query(
      "INSERT INTO classification_rules (category_id, origin, kind, pattern)" +
        " SELECT id, 'legacy', 'description_pattern', 'sklep' FROM categories WHERE name = 'Kategoria A'",
    );
    const snapshot = async () =>
      (await connect().query("SELECT to_jsonb(r) AS row FROM classification_rules r")).rows;
    const before = await snapshot();
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    expect(await snapshot()).toEqual(before);
    const legacyId = "f6000000-0000-4000-8000-000000000001";
    const map = (id: string) =>
      connect().query(
        "INSERT INTO legacy_classification_rule_map (legacy_id, rule_id)" +
          " SELECT $1, id FROM classification_rules",
        [id],
      );
    await map(legacyId);
    const stored = await connect().query<{ legacy_id: string; migrated: boolean }>(
      "SELECT legacy_id::text, migrated_at IS NOT NULL AS migrated FROM legacy_classification_rule_map",
    );
    expect(stored.rows).toEqual([{ legacy_id: legacyId, migrated: true }]);
    // One rule per old rule and one old rule per rule.
    await expect(map(legacyId)).rejects.toThrow(/legacy_classification_rule_map_pkey/);
    await expect(map("f6000000-0000-4000-8000-000000000002")).rejects.toThrow(
      /legacy_classification_rule_map_rule_id_key/,
    );
    // A rule deleted for good takes its row of the map along.
    await connect().query("DELETE FROM classification_rules");
    const left = await connect().query<{ rows: number }>(
      "SELECT count(*)::int AS rows FROM legacy_classification_rule_map",
    );
    expect(left.rows[0].rows).toBe(0);
  });
});

/** The last migration before the dismissed proposals of rules. */
const BEFORE_RULE_PROPOSAL_DISMISSALS = "0046_legacy_classification_rule_map";

describe("the migration of the dismissed proposals of rules", () => {
  it("applies on a database with rules, keeps them and stores one dismissal per description and direction", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_RULE_PROPOSAL_DISMISSALS });
    const db = connect();
    await db.query(
      "INSERT INTO categories (name, kind, type, position)" +
        " SELECT 'Kategoria A', 'expense', 'standard', coalesce(max(position) + 1, 0)" +
        " FROM categories WHERE parent_id IS NULL",
    );
    await db.query(
      "INSERT INTO classification_rules (category_id, origin, kind, pattern)" +
        " SELECT id, 'history_proposal', 'description_pattern', '^sklep 1$' FROM categories WHERE name = 'Kategoria A'",
    );
    const snapshot = async () =>
      (await connect().query("SELECT to_jsonb(r) AS row FROM classification_rules r")).rows;
    const before = await snapshot();
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    expect(await snapshot()).toEqual(before);
    const dismiss = (description: string, direction: string) =>
      connect().query(
        "INSERT INTO rule_proposal_dismissals (normalized_description, direction) VALUES ($1, $2)",
        [description, direction],
      );
    await dismiss("SKLEP 1", "expense");
    await dismiss("SKLEP 1", "income");
    const stored = await connect().query<{ normalized_description: string; direction: string; dated: boolean }>(
      "SELECT normalized_description, direction::text, created_at IS NOT NULL AS dated" +
        " FROM rule_proposal_dismissals ORDER BY direction",
    );
    expect(stored.rows).toEqual([
      { normalized_description: "SKLEP 1", direction: "expense", dated: true },
      { normalized_description: "SKLEP 1", direction: "income", dated: true },
    ]);
    await expect(dismiss("SKLEP 1", "expense")).rejects.toThrow(
      /rule_proposal_dismissals_normalized_description_direction_pk/,
    );
    await expect(dismiss("  ", "expense")).rejects.toThrow(
      /rule_proposal_dismissals_normalized_description_check/,
    );
    await expect(dismiss("x".repeat(2001), "expense")).rejects.toThrow(
      /rule_proposal_dismissals_normalized_description_check/,
    );
  });
});

/** The last migration before the questions to the model. */
const BEFORE_MODEL_SUGGESTION_ATTEMPTS = "0047_rule_proposal_dismissals";

describe("the migration of the questions to the model", () => {
  it("applies on a database with transactions, keeps them and stores one answer per transaction", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_MODEL_SUGGESTION_ATTEMPTS });
    const db = connect();
    await db.query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons LIMIT 1",
    );
    await db.query(
      "INSERT INTO transactions (account_id, booking_date, amount_minor, description, origin)" +
        " SELECT id, '2026-03-02', -1250, 'Sklep 1', 'manual' FROM accounts",
    );
    const snapshot = async () =>
      (await connect().query("SELECT to_jsonb(t) AS row FROM transactions t")).rows;
    const before = await snapshot();
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    expect(await snapshot()).toEqual(before);
    const attempt = (outcome: string) =>
      connect().query(
        "INSERT INTO model_suggestion_attempts (transaction_id, outcome) SELECT id, $1 FROM transactions",
        [outcome],
      );
    await attempt("no_suggestion");
    const stored = await connect().query<{ outcome: string; dated: boolean }>(
      "SELECT outcome::text, attempted_at IS NOT NULL AS dated FROM model_suggestion_attempts",
    );
    expect(stored.rows).toEqual([{ outcome: "no_suggestion", dated: true }]);
    // One answer per transaction, of a known outcome.
    await expect(attempt("suggested")).rejects.toThrow(/model_suggestion_attempts_pkey/);
    await connect().query("DELETE FROM model_suggestion_attempts");
    await expect(attempt("maybe")).rejects.toThrow(/model_suggestion_outcome/);
    // The answer goes with its transaction.
    await attempt("invalid_answer");
    await connect().query("DELETE FROM transactions");
    const left = await connect().query<{ rows: number }>(
      "SELECT count(*)::int AS rows FROM model_suggestion_attempts",
    );
    expect(left.rows[0].rows).toBe(0);
  });
});

/** The last migration before the key of the categories offered to the model. */
const BEFORE_OFFERED_CATEGORIES_KEY = "0048_model_suggestion_attempts";

describe("the migration of the key of the categories offered to the model", () => {
  it("keeps the answers without a key, and takes only a SHA-256 in hexadecimal", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_OFFERED_CATEGORIES_KEY });
    const db = connect();
    await db.query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons LIMIT 1",
    );
    await db.query(
      "INSERT INTO transactions (account_id, booking_date, amount_minor, description, origin)" +
        " SELECT id, '2026-03-02', -1250, 'Sklep 1', 'manual' FROM accounts",
    );
    await db.query(
      "INSERT INTO model_suggestion_attempts (transaction_id, outcome)" +
        " SELECT id, 'no_suggestion' FROM transactions",
    );
    const snapshot = async () =>
      (
        await connect().query(
          "SELECT transaction_id, attempted_at, outcome::text FROM model_suggestion_attempts",
        )
      ).rows;
    const before = await snapshot();
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    // The answer from before stays, without a key, so it holds for no list.
    expect(await snapshot()).toEqual(before);
    const keys = await connect().query<{ key: string | null }>(
      "SELECT offered_categories_key AS key FROM model_suggestion_attempts",
    );
    expect(keys.rows).toEqual([{ key: null }]);
    const setKey = (key: string) =>
      connect().query("UPDATE model_suggestion_attempts SET offered_categories_key = $1", [key]);
    await setKey("a".repeat(64));
    await expect(setKey("A".repeat(64))).rejects.toThrow(
      /model_suggestion_attempts_offered_categories_key_check/,
    );
    await expect(setKey("a".repeat(63))).rejects.toThrow(
      /model_suggestion_attempts_offered_categories_key_check/,
    );
  });
});

/** The last migration before the reporting scope without `excluded`. */
const BEFORE_REPORTING_SCOPE = "0049_model_attempt_offered_categories";

/** The views of chat that read the reporting scope, which that migration drops and recreates. */
const SCOPE_CHAT_VIEWS = [
  "accounts",
  "category_month_totals",
  "month_status",
  "transaction_parts",
  "transactions",
];

describe("the migration of the reporting scope without excluded", () => {
  it("keeps the scopes, recreates the views of chat with their comments, and the chat role reads them", async () => {
    const disconnect = async () => {
      await pool?.end();
      pool = undefined;
    };
    await prepareTestDatabase(url, { untilMigration: BEFORE_REPORTING_SCOPE });
    // As on a database where `npm run db:chat-role` ran before the update.
    const chatUrl = chatRoleUrlOn(url);
    await prepareChatRole(url, chatUrl);
    const db = connect();
    await db.query("INSERT INTO persons (name) VALUES ('Osoba A')");
    await db.query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT account.name, 'bank', 'PLN', account.scope::reporting_scope, p.id" +
        " FROM (VALUES ('bank 1', 'personal'), ('bank 2', 'business')) AS account (name, scope)," +
        " persons p WHERE p.name = 'Osoba A'",
    );
    await db.query(
      "INSERT INTO categories (name, kind, type, position)" +
        " SELECT 'Kategoria A', 'expense', 'standard', coalesce(max(position) + 1, 0)" +
        " FROM categories WHERE parent_id IS NULL",
    );
    // On the business account: one set to personal by hand, one taking its scope.
    await db.query(
      "INSERT INTO transactions" +
        " (account_id, booking_date, amount_minor, description, reporting_scope_override, origin)" +
        " SELECT a.id, '2026-03-01', t.amount, t.description, t.override::reporting_scope, 'manual'" +
        " FROM (VALUES (-1000, 'opis 1', 'personal'), (-250, 'opis 2', NULL))" +
        " AS t (amount, description, override), accounts a WHERE a.name = 'bank 2'",
    );
    await db.query(
      "INSERT INTO transaction_parts (transaction_id, category_id, amount_minor, approved)" +
        " SELECT t.id, c.id, t.amount_minor, true FROM transactions t, categories c" +
        " WHERE c.name = 'Kategoria A'",
    );
    await disconnect();

    await applyMigrations(url);

    const read = async (query: string) => (await connect().query(query)).rows;
    expect(await read("SELECT enum_range(NULL::reporting_scope)::text AS scopes")).toEqual([
      { scopes: "{personal,business}" },
    ]);
    expect(
      await read(
        "SELECT table_name, column_name, udt_name FROM information_schema.columns" +
          " WHERE table_schema = 'public'" +
          " AND column_name IN ('reporting_scope', 'reporting_scope_override') ORDER BY table_name",
      ),
    ).toEqual([
      { table_name: "accounts", column_name: "reporting_scope", udt_name: "reporting_scope" },
      {
        table_name: "transactions",
        column_name: "reporting_scope_override",
        udt_name: "reporting_scope",
      },
    ]);
    expect(await read("SELECT name, reporting_scope::text AS scope FROM accounts ORDER BY name")).toEqual([
      { name: "bank 1", scope: "personal" },
      { name: "bank 2", scope: "business" },
    ]);
    expect(
      await read(
        "SELECT description, reporting_scope_override::text AS override FROM transactions" +
          " ORDER BY description",
      ),
    ).toEqual([
      { description: "opis 1", override: "personal" },
      { description: "opis 2", override: null },
    ]);

    // Every view and column of the recreated views has its comment again, and
    // no comment of chat names the retired scope.
    const comments = await connect().query<{ name: string; comment: string }>(
      "SELECT c.relname || coalesce('.' || a.attname, '') AS name," +
        " coalesce(CASE WHEN a.attnum IS NULL THEN obj_description(c.oid, 'pg_class')" +
        "   ELSE col_description(c.oid, a.attnum) END, '') AS comment" +
        " FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace" +
        " CROSS JOIN LATERAL (" +
        "   SELECT NULL::name AS attname, NULL::smallint AS attnum" +
        "   UNION ALL SELECT attname, attnum FROM pg_attribute" +
        "   WHERE attrelid = c.oid AND attnum > 0 AND NOT attisdropped" +
        " ) a" +
        " WHERE n.nspname = 'chat' AND c.relname = ANY($1::name[])" +
        " ORDER BY 1",
      [SCOPE_CHAT_VIEWS],
    );
    // The five views and their 65 columns.
    expect(comments.rows).toHaveLength(70);
    expect(comments.rows.filter((row) => row.comment === "").map((row) => row.name)).toEqual([]);
    const named = await read(
      "SELECT d.description FROM pg_description d" +
        " JOIN pg_class c ON d.classoid = 'pg_class'::regclass AND d.objoid = c.oid" +
        " JOIN pg_namespace n ON n.oid = c.relnamespace" +
        " WHERE n.nspname = 'chat' AND d.description ILIKE '%excluded%'" +
        " UNION ALL SELECT obj_description(oid, 'pg_namespace') FROM pg_namespace" +
        " WHERE nspname = 'chat' AND obj_description(oid, 'pg_namespace') ILIKE '%excluded%'",
    );
    expect(named).toEqual([]);
    await disconnect();

    // Read as the chat role: the default privileges granted the recreated views.
    const chat = new pg.Pool({ connectionString: chatUrl, max: 1 });
    try {
      const asChat = async (query: string) => (await chat.query(query)).rows;
      expect(await asChat("SELECT name, reporting_scope FROM chat.accounts ORDER BY name")).toEqual([
        { name: "bank 1", reporting_scope: "personal" },
        { name: "bank 2", reporting_scope: "business" },
      ]);
      expect(
        await asChat("SELECT description, effective_scope FROM chat.transactions ORDER BY description"),
      ).toEqual([
        { description: "opis 1", effective_scope: "personal" },
        { description: "opis 2", effective_scope: "business" },
      ]);
      expect(
        await asChat(
          "SELECT effective_scope, expense_minor::text AS expense FROM chat.transaction_parts" +
            " ORDER BY effective_scope",
        ),
      ).toEqual([
        { effective_scope: "business", expense: "250" },
        { effective_scope: "personal", expense: "1000" },
      ]);
      // The view all sums both scopes, each scope its own.
      expect(
        await asChat(
          "SELECT view, expense_minor::text AS expense FROM chat.category_month_totals" +
            " WHERE month = '2026-03' ORDER BY view",
        ),
      ).toEqual([
        { view: "all", expense: "1250" },
        { view: "business", expense: "250" },
        { view: "personal", expense: "1000" },
      ]);
      expect(
        await asChat(
          "SELECT view, transaction_count::int AS count, approved_count::int AS approved" +
            " FROM chat.month_status WHERE month = '2026-03' ORDER BY view",
        ),
      ).toEqual([
        { view: "all", count: 2, approved: 2 },
        { view: "business", count: 1, approved: 1 },
        { view: "personal", count: 1, approved: 1 },
      ]);
    } finally {
      await chat.end();
    }
  });

  it("refuses an account that still has excluded and leaves the database as it was", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_REPORTING_SCOPE });
    await connect().query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'excluded', id FROM persons LIMIT 1",
    );
    const applied = async () =>
      (await connect().query("SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id")).rows;
    const before = await applied();
    await pool?.end();
    pool = undefined;

    // The cast of the recreated type fails on the value; Drizzle wraps the error.
    await expect(applyMigrations(url)).rejects.toMatchObject({
      cause: { code: "22P02", message: expect.stringContaining('"excluded"') },
    });

    // One transaction: nothing of the three migrations went in.
    expect(await applied()).toEqual(before);
    const read = async (query: string) => (await connect().query(query)).rows;
    expect(await read("SELECT enum_range(NULL::reporting_scope)::text AS scopes")).toEqual([
      { scopes: "{personal,business,excluded}" },
    ]);
    expect(await read("SELECT name, reporting_scope::text AS scope FROM accounts")).toEqual([
      { name: "bank 1", scope: "excluded" },
    ]);
    expect(await read("SELECT name, reporting_scope FROM chat.accounts")).toEqual([
      { name: "bank 1", reporting_scope: "excluded" },
    ]);
  });
});

/** The last migration before the function of the starter rows took the new name of the app. */
const BEFORE_STARTER_ROWS_RENAME = "0052_chat_views_recreate_without_excluded";

describe("the migration of the name of the function of the starter rows", () => {
  /** Which of the two names of the function the database has. */
  async function starterRowsFunctions(): Promise<{ old: boolean; renamed: boolean }> {
    const result = await connect().query<{ old: boolean; renamed: boolean }>(
      "SELECT to_regprocedure('public.fbo_seed_starter_rows()') IS NOT NULL AS old," +
        " to_regprocedure('public.kasa_nostra_seed_starter_rows()') IS NOT NULL AS renamed",
    );
    return result.rows[0];
  }

  it("renames the function and leaves the starter rows the user renamed as they were", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_STARTER_ROWS_RENAME });
    await connect().query("UPDATE persons SET name = 'osoba A'");
    await connect().query("UPDATE categories SET name = 'Kategoria A' WHERE builtin_role = 'refunds'");
    await connect().query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons",
    );
    const snapshot = async () => ({
      persons: (await connect().query("SELECT to_jsonb(p) AS row FROM persons p ORDER BY id")).rows,
      categories: (await connect().query("SELECT to_jsonb(c) AS row FROM categories c ORDER BY id"))
        .rows,
      accounts: (await connect().query("SELECT to_jsonb(a) AS row FROM accounts a ORDER BY id"))
        .rows,
    });
    const before = await snapshot();
    expect(before).toEqual({
      persons: [{ row: expect.objectContaining({ name: "osoba A" }) }],
      categories: [
        { row: expect.objectContaining({ name: "Kategoria A", builtin_role: "refunds" }) },
      ],
      accounts: [{ row: expect.objectContaining({ name: "bank 1" }) }],
    });
    expect(await starterRowsFunctions()).toEqual({ old: true, renamed: false });
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    expect(await starterRowsFunctions()).toEqual({ old: false, renamed: true });
    expect(await snapshot()).toEqual(before);

    // Both starter rows are there under other names, so the function adds none.
    const db = connect();
    await db.query("SELECT kasa_nostra_seed_starter_rows()");
    expect(await snapshot()).toEqual(before);

    // The helper finds the function by its new name; without it, it would only empty the tables.
    await truncateTables(db);
    expect((await persons()).map((person) => person.name)).toEqual(["Wspólne"]);
    expect(await rootCategories()).toEqual([
      { name: "Zwroty", kind: "income", type: "labeled", position: 0, builtin_role: "refunds" },
    ]);
  });
});

/** The last migration before the tags. */
const BEFORE_TAGS = "0053_rename_starter_rows_function";

describe("the migration of the tags", () => {
  it("leaves the transactions as they were, keeps one tag per name key and drops links with either side", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_TAGS });
    await connect().query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons LIMIT 1",
    );
    await connect().query(
      "INSERT INTO transactions (account_id, booking_date, amount_minor, origin)" +
        " SELECT id, booked, -100, 'manual' FROM accounts," +
        " unnest(ARRAY['2026-03-01', '2026-03-02']::date[]) AS booked",
    );
    const snapshot = async () =>
      (await connect().query("SELECT to_jsonb(t) AS row FROM transactions t ORDER BY id")).rows;
    const before = await snapshot();
    expect(before).toHaveLength(2);
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    expect(await snapshot()).toEqual(before);
    const read = async (query: string) => (await connect().query(query)).rows;
    expect(await read("SELECT count(*)::int AS rows FROM transaction_tags")).toEqual([{ rows: 0 }]);
    expect(await read("SELECT unnest(enum_range(NULL::history_subject_kind))::text AS value")).toContainEqual(
      { value: "tag" },
    );

    const insertTag = (name: string, key: string) =>
      connect().query("INSERT INTO tags (name, name_key, color) VALUES ($1, $2, 'tag_1')", [
        name,
        key,
      ]);
    await insertTag("Wyjazd A", "wyjazd a");
    await insertTag("remont", "remont");
    await insertTag("x".repeat(60), "x");
    await expect(insertTag("wyjazd a", "wyjazd a")).rejects.toThrow(/tags_name_key_key/);
    for (const name of ["", "   ", "x".repeat(61)]) {
      await expect(insertTag(name, "inny"), JSON.stringify(name)).rejects.toThrow(
        /tags_name_check/,
      );
    }

    // Both tags on both transactions, each link once.
    const link = () =>
      connect().query(
        "INSERT INTO transaction_tags (transaction_id, tag_id)" +
          " SELECT t.id, g.id FROM transactions t, tags g WHERE g.name_key <> 'x'",
      );
    await link();
    await expect(link()).rejects.toThrow(/transaction_tags_transaction_id_tag_id_pk/);
    const links = () =>
      read(
        "SELECT t.booking_date::text AS booked, g.name FROM transaction_tags l" +
          " JOIN transactions t ON t.id = l.transaction_id JOIN tags g ON g.id = l.tag_id" +
          " ORDER BY booked, g.name_key",
      );
    expect(await links()).toHaveLength(4);
    await connect().query("DELETE FROM transactions WHERE booking_date = '2026-03-01'");
    expect(await links()).toEqual([
      { booked: "2026-03-02", name: "remont" },
      { booked: "2026-03-02", name: "Wyjazd A" },
    ]);
    await connect().query("DELETE FROM tags WHERE name_key = 'remont'");
    expect(await links()).toEqual([{ booked: "2026-03-02", name: "Wyjazd A" }]);
    expect(await snapshot()).toEqual([before[1]]);
  });
});

/** The last migration before the views of the tags for the chat. */
const BEFORE_CHAT_TAG_VIEWS = "0054_transaction_tags";

describe("the migration of the views of the tags for the chat", () => {
  /** The SQL of every view of chat, by name. */
  async function viewDefinitions(): Promise<Map<string, string>> {
    const result = await connect().query<{ name: string; definition: string }>(
      "SELECT viewname AS name, definition FROM pg_views WHERE schemaname = 'chat'",
    );
    return new Map(result.rows.map((row) => [row.name, row.definition]));
  }

  it("adds two views the chat role reads at once and leaves the others as they were", async () => {
    await prepareTestDatabase(url, { untilMigration: BEFORE_CHAT_TAG_VIEWS });
    // As on a database where `npm run db:chat-role` ran before the update.
    const chatUrl = chatRoleUrlOn(url);
    await prepareChatRole(url, chatUrl);
    await connect().query(
      "INSERT INTO accounts (name, type, currency, reporting_scope, person_id)" +
        " SELECT 'bank 1', 'bank', 'PLN', 'personal', id FROM persons LIMIT 1",
    );
    await connect().query(
      "INSERT INTO transactions (account_id, booking_date, amount_minor, origin)" +
        " SELECT id, '2026-03-01', -100, 'manual' FROM accounts",
    );
    await connect().query(
      "INSERT INTO tags (name, name_key, color)" +
        " VALUES ('Wyjazd A', 'wyjazd a', 'tag_1'), ('remont', 'remont', 'tag_2')",
    );
    await connect().query(
      "INSERT INTO transaction_tags (transaction_id, tag_id)" +
        " SELECT t.id, g.id FROM transactions t, tags g WHERE g.name = 'Wyjazd A'",
    );
    const before = await viewDefinitions();
    expect(before.size).toBeGreaterThan(0);
    expect(before.has("tags") || before.has("transaction_tags")).toBe(false);
    await pool?.end();
    pool = undefined;

    await applyMigrations(url);

    const after = await viewDefinitions();
    expect([...after.keys()].filter((name) => !before.has(name)).sort()).toEqual([
      "tags",
      "transaction_tags",
    ]);
    for (const [name, definition] of before) {
      expect(after.get(name), name).toBe(definition);
    }

    // Read as the chat role: the default privileges granted the new views.
    const chat = new pg.Pool({ connectionString: chatUrl, max: 1 });
    try {
      const asChat = async (query: string) => (await chat.query(query)).rows;
      expect(await asChat("SELECT name FROM chat.tags ORDER BY lower(name)")).toEqual([
        { name: "remont" },
        { name: "Wyjazd A" },
      ]);
      expect(
        await asChat(
          "SELECT t.booking_date::text AS booked, tt.tag_name, tt.tag_id = g.id AS same_tag" +
            " FROM chat.transaction_tags tt JOIN chat.transactions t ON t.id = tt.transaction_id" +
            " JOIN chat.tags g ON g.name = tt.tag_name",
        ),
      ).toEqual([{ booked: "2026-03-01", tag_name: "Wyjazd A", same_tag: true }]);
    } finally {
      await chat.end();
    }
  });
});
