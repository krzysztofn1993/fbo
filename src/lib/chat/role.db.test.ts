// The chat role is the boundary of the chat: it reads the views of `chat` and
// nothing else. The `db` global setup has set it up on the test database
// (`prepareChatRole`); these tests check what it may do and that setting it up
// again changes nothing. The role belongs to the whole cluster and other
// databases share it, so a test that widens its rights narrows them again.

import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";

import {
  CHAT_ROLE_SETTINGS,
  ChatRoleError,
  chatRoleCredentials,
  ensureChatRole,
  scramVerifier,
} from "@/lib/chat/role";
import {
  assertChatRoleIsSafe,
  ChatRoleMissingRightsError,
  ChatRoleUnsafeError,
} from "@/lib/chat/sql-runner";
import { testChatDatabaseUrl, testDatabaseUrl } from "@/lib/db/test-database";

const ownerPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const chatPool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 1 });

afterAll(async () => {
  await ownerPool.end();
  await chatPool.end();
});

/** The PostgreSQL error code of the rejection of `promise`. */
async function errorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return error instanceof pg.DatabaseError ? error.code : `not a database error: ${String(error)}`;
  }
  return undefined;
}

describe("the chat role", () => {
  it("cannot read any table of the schema public", async () => {
    const tables = await ownerPool.query<{ name: string }>(
      "SELECT quote_ident(tablename) AS name FROM pg_tables WHERE schemaname = 'public'" +
        " ORDER BY tablename",
    );
    expect(tables.rows.map((row) => row.name)).toEqual(
      expect.arrayContaining(["transactions", "legacy_transaction_sources", "history_entries"]),
    );
    for (const { name } of tables.rows) {
      expect(await errorCode(chatPool.query(`SELECT 1 FROM public.${name} LIMIT 1`)), name).toBe(
        "42501",
      );
    }
  });

  it("reads every view of chat and cannot write into one, even in a read-write transaction", async () => {
    const views = await ownerPool.query<{ name: string }>(
      "SELECT table_name AS name FROM information_schema.views WHERE table_schema = 'chat'",
    );
    expect(views.rows).toHaveLength(10);
    for (const { name } of views.rows) {
      await expect(chatPool.query(`SELECT * FROM chat.${name} LIMIT 1`)).resolves.toBeDefined();
    }

    // Refused for want of the right before the read-only default of the role is even asked.
    expect(await errorCode(chatPool.query("INSERT INTO chat.persons (name) VALUES ('Osoba X')"))).toBe(
      "42501",
    );
    const client = await chatPool.connect();
    try {
      await client.query("BEGIN READ WRITE");
      expect(
        await errorCode(client.query("INSERT INTO chat.persons (name) VALUES ('Osoba X')")),
      ).toBe("42501");
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
    const people = await ownerPool.query("SELECT 1 FROM persons WHERE name = 'Osoba X'");
    expect(people.rowCount).toBe(0);
  });

  it("has its attributes and session defaults", async () => {
    const { role } = chatRoleCredentials(testChatDatabaseUrl());
    const result = await ownerPool.query(
      "SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls, rolreplication," +
        " rolconnlimit, rolconfig FROM pg_roles WHERE rolname = $1",
      [role],
    );
    expect(result.rows).toEqual([
      {
        rolcanlogin: true,
        rolsuper: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolbypassrls: false,
        rolreplication: false,
        rolconnlimit: 3,
        rolconfig: expect.arrayContaining(
          CHAT_ROLE_SETTINGS.map(([name, value]) => `${name}=${value}`),
        ),
      },
    ]);
    const session = await chatPool.query<{ read_only: string; timeout: string }>(
      "SELECT current_setting('default_transaction_read_only') AS read_only," +
        " current_setting('statement_timeout') AS timeout",
    );
    expect(session.rows).toEqual([{ read_only: "on", timeout: "5s" }]);
  });
});

describe("ensureChatRole", () => {
  it("changes nothing when run again", async () => {
    await ensureChatRole(ownerPool, testChatDatabaseUrl());
    const snapshot = async () =>
      (
        await ownerPool.query(
          "SELECT to_jsonb(r) - 'oid' AS role," +
            " (SELECT array_agg(c.relname::text || ':' || coalesce(c.relacl::text, '') ORDER BY c.relname)" +
            "  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace" +
            "  WHERE n.nspname = 'chat') AS views," +
            " (SELECT array_agg(d.defaclacl::text) FROM pg_default_acl d) AS defaults" +
            " FROM pg_roles r WHERE r.rolname = $1",
          [chatRoleCredentials(testChatDatabaseUrl()).role],
        )
      ).rows;
    const before = await snapshot();

    const outcome = await ensureChatRole(ownerPool, testChatDatabaseUrl());

    expect(outcome).toEqual({ changes: [], skippedSettings: [] });
    expect(await snapshot()).toEqual(before);
  });

  it("refuses, before any change, a chat role the owner may not manage, until it has ADMIN OPTION", async () => {
    // Names of their own: roles belong to the whole server, which other runs share.
    const ownerName = "kasa_nostra_owner_other_test";
    const chatName = "kasa_nostra_chat_other_test";
    const ownerUrl = new URL(testDatabaseUrl());
    ownerUrl.username = ownerName;
    ownerUrl.password = "owner-other-1";
    const chatUrl = new URL(testDatabaseUrl());
    chatUrl.username = chatName;
    chatUrl.password = "chat-other-1";
    const otherOwnerPool = new pg.Pool({ connectionString: ownerUrl.toString(), max: 1 });
    const roleRow = async () =>
      (
        await ownerPool.query("SELECT to_jsonb(r) AS role FROM pg_roles r WHERE r.rolname = $1", [
          chatName,
        ])
      ).rows;
    const ownerRefusal = /may not manage it/;
    try {
      await ownerPool.query(`DROP ROLE IF EXISTS ${chatName}`);
      await ownerPool.query(`DROP ROLE IF EXISTS ${ownerName}`);
      await ownerPool.query(
        `CREATE ROLE ${ownerName} LOGIN CREATEROLE PASSWORD ${pg.escapeLiteral(ownerUrl.password)}`,
      );
      // Made by the superuser, so the owner neither created it nor holds ADMIN OPTION on it.
      await ownerPool.query(`CREATE ROLE ${chatName} LOGIN PASSWORD 'x'`);
      const before = await roleRow();

      const refusal = ensureChatRole(otherOwnerPool, chatUrl.toString());
      await expect(refusal).rejects.toThrow(ChatRoleError);
      await expect(refusal).rejects.toThrow(ownerRefusal);
      await expect(refusal).rejects.toThrow(`DROP ROLE "${chatName}"`);
      await expect(refusal).rejects.toThrow(
        `GRANT "${chatName}" TO "${ownerName}" WITH ADMIN OPTION`,
      );
      await expect(refusal).rejects.not.toThrow(chatUrl.password);
      expect(await roleRow()).toEqual(before);

      await ownerPool.query(`GRANT ${chatName} TO ${ownerName} WITH ADMIN OPTION`);
      // It may still fail later (the views of chat belong to another owner); only not for this.
      const message = await ensureChatRole(otherOwnerPool, chatUrl.toString()).then(
        () => "",
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      expect(message).not.toMatch(ownerRefusal);
    } finally {
      await otherOwnerPool.end();
      // A second run that got further may have left grants and default privileges here.
      await ownerPool.query(`DROP OWNED BY ${chatName}, ${ownerName}`).catch(() => undefined);
      await ownerPool.query(`DROP ROLE IF EXISTS ${chatName}`);
      await ownerPool.query(`DROP ROLE IF EXISTS ${ownerName}`);
    }
  });

  it("refuses a URL that names the owner, and one without a usable user or password", async () => {
    const owner = new URL(testDatabaseUrl());
    await expect(ensureChatRole(ownerPool, owner.toString())).rejects.toThrow(ChatRoleError);

    const badName = new URL(testChatDatabaseUrl());
    badName.username = "Chat-Role";
    expect(() => chatRoleCredentials(badName.toString())).toThrow(
      "CHAT_DATABASE_URL must name a user of lower-case letters, digits and underscores.",
    );
    const noPassword = new URL(testChatDatabaseUrl());
    noPassword.password = "";
    expect(() => chatRoleCredentials(noPassword.toString())).toThrow(
      "CHAT_DATABASE_URL must give a password.",
    );
  });
});

describe("scramVerifier", () => {
  it("gives the verifier PostgreSQL stores for a password, so the role is set without the password", async () => {
    const probe = "kasa_nostra_scram_probe_test";
    try {
      for (const password of ["pencil-1", "zażółć gęślą", "a\u00A0b\uFB01"]) {
        await ownerPool.query(`DROP ROLE IF EXISTS ${probe}`);
        await ownerPool.query(`CREATE ROLE ${probe} PASSWORD ${pg.escapeLiteral(password)}`);
        const { rows } = await ownerPool.query<{ stored: string }>(
          "SELECT rolpassword AS stored FROM pg_authid WHERE rolname = $1",
          [probe],
        );
        const stored = rows[0].stored;
        const salt = Buffer.from(stored.split("$")[1].split(":")[1], "base64");
        expect(scramVerifier(password, salt)).toBe(stored);
      }
    } finally {
      await ownerPool.query(`DROP ROLE IF EXISTS ${probe}`);
    }
  });
});

describe("assertChatRoleIsSafe", () => {
  it("passes for the role as set up", async () => {
    const pool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 1 });
    try {
      await expect(assertChatRoleIsSafe(pool)).resolves.toBeUndefined();
    } finally {
      await pool.end();
    }
  });

  it("fails when the role can read a table of public, and keeps that result for a minute", async () => {
    const name = pg.escapeIdentifier(chatRoleCredentials(testChatDatabaseUrl()).role);
    const pool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 1 });
    try {
      await ownerPool.query(`GRANT SELECT ON public.transactions TO ${name}`);
      const now = Date.now();
      const failure = assertChatRoleIsSafe(pool, now);
      await expect(failure).rejects.toThrow(ChatRoleUnsafeError);
      await expect(failure).rejects.toMatchObject({
        problems: ["it can read or write tables of the schema public (transactions)"],
      });

      await ownerPool.query(`REVOKE SELECT ON public.transactions FROM ${name}`);
      await expect(assertChatRoleIsSafe(pool, now + 59_000)).rejects.toThrow(ChatRoleUnsafeError);
      await expect(assertChatRoleIsSafe(pool, now + 61_000)).resolves.toBeUndefined();
    } finally {
      await ownerPool.query(`REVOKE SELECT ON public.transactions FROM ${name}`);
      await pool.end();
    }
  });

  it("fails when the role can read one column of a table of public", async () => {
    const name = pg.escapeIdentifier(chatRoleCredentials(testChatDatabaseUrl()).role);
    const pool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 1 });
    try {
      await ownerPool.query(`GRANT SELECT (description) ON public.transactions TO ${name}`);
      await expect(assertChatRoleIsSafe(pool)).rejects.toMatchObject({
        problems: ["it can read or write tables of the schema public (transactions)"],
      });
    } finally {
      await ownerPool.query(`REVOKE SELECT (description) ON public.transactions FROM ${name}`);
      await pool.end();
    }
  });

  it("fails when the role is a member of another role", async () => {
    const name = pg.escapeIdentifier(chatRoleCredentials(testChatDatabaseUrl()).role);
    const pool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 1 });
    try {
      await ownerPool.query(`GRANT pg_read_server_files TO ${name}`);
      await expect(assertChatRoleIsSafe(pool)).rejects.toMatchObject({
        problems: ["it is a member of other roles (pg_read_server_files)"],
      });
    } finally {
      await ownerPool.query(`REVOKE pg_read_server_files FROM ${name}`);
      await pool.end();
    }
  });

  it("reports missing rights, not kept, when the role cannot read a view of chat", async () => {
    const name = pg.escapeIdentifier(chatRoleCredentials(testChatDatabaseUrl()).role);
    const pool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 1 });
    try {
      await ownerPool.query(`REVOKE SELECT ON chat.persons FROM ${name}`);
      const failure = assertChatRoleIsSafe(pool);
      await expect(failure).rejects.toThrow(ChatRoleMissingRightsError);
      await expect(failure).rejects.toMatchObject({ views: ["persons"] });

      await ownerPool.query(`GRANT SELECT ON chat.persons TO ${name}`);
      await expect(assertChatRoleIsSafe(pool)).resolves.toBeUndefined();
    } finally {
      await ownerPool.query(`GRANT SELECT ON chat.persons TO ${name}`);
      await pool.end();
    }
  });
});
