// The runner of the model's SQL against the attacks a model (or text it read)
// could try: each must fail or be harmless. The role is the boundary; these
// tests show that the layers around it hold too.

import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { CHAT_QUERY_MAX_LENGTH, CHAT_QUERY_TIMEOUT_MS } from "@/lib/chat/limits";
import {
  type ChatQueryOutcome,
  type ChatQueryResult,
  limitForModel,
  runChatQuery,
  wrapChatQuery,
} from "@/lib/chat/sql-runner";
import { testChatDatabaseUrl, testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertPerson } from "@/lib/db/test-rows";

const ownerPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const chatPool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 2 });
const db = drizzle({ client: ownerPool });

beforeEach(async () => {
  await truncateTables(ownerPool);
});

afterAll(async () => {
  await chatPool.end();
  await ownerPool.end();
});

function run(query: string, signal?: AbortSignal): Promise<ChatQueryOutcome> {
  return runChatQuery(chatPool, ownerPool, query, { signal });
}

function expectError(outcome: ChatQueryOutcome): string {
  if (!("error" in outcome)) {
    throw new Error(`Expected an error, got ${JSON.stringify(outcome)}`);
  }
  return outcome.error;
}

function expectResult(outcome: ChatQueryOutcome): ChatQueryResult {
  if ("error" in outcome) {
    throw new Error(`Expected a result, got the error ${outcome.error}`);
  }
  return outcome;
}

async function personCount(): Promise<number> {
  const result = await ownerPool.query<{ count: number }>("SELECT count(*)::int AS count FROM persons");
  return result.rows[0].count;
}

describe("runChatQuery", () => {
  it("reads the views of chat by their short names, with exact values as text", async () => {
    await insertPerson(db, "Osoba B");
    const people = expectResult(await run("SELECT name FROM persons ORDER BY name;"));
    expect(people).toEqual({
      columns: ["name"],
      rows: [["Osoba B"], ["Wspólne"]],
      rowCount: 2,
      truncated: false,
    });

    const values = expectResult(
      await run(
        "SELECT 9007199254740993::bigint AS big, 12.50::numeric AS exact, 7 AS small," +
          " 1.5::float8 AS approximate, true AS flag, DATE '2026-03-01' AS day, NULL AS nothing",
      ),
    );
    expect(values.rows).toEqual([["9007199254740993", "12.50", 7, 1.5, true, "2026-03-01", null]]);
  });

  it("refuses an empty or too long query", async () => {
    expect(expectError(await run(""))).toContain("1 to");
    expect(expectError(await run(`SELECT 1 -- ${"x".repeat(CHAT_QUERY_MAX_LENGTH)}`))).toContain(
      "1 to",
    );
  });

  it("refuses a second statement, a COMMIT and a data-modifying WITH", async () => {
    const before = await personCount();
    expect(expectError(await run("COMMIT; DELETE FROM public.persons"))).toBeTruthy();
    expect(expectError(await run("SELECT 1; SELECT 2"))).toBeTruthy();
    expect(
      expectError(
        await run("WITH added AS (INSERT INTO persons (name) VALUES ('Osoba X') RETURNING id) SELECT * FROM added"),
      ),
    ).toBeTruthy();
    expect(await personCount()).toBe(before);
  });

  it("refuses a text that closes the wrapper itself, and the next query is read-only again", async () => {
    expect(expectError(await run("SELECT 1) AS q; COMMIT; SELECT * FROM (SELECT 1"))).toBeTruthy();
    // Three statements that each parse once the wrapper is around them.
    const attack =
      "SELECT 1) AS q LIMIT 1) SELECT * FROM chat_result; COMMIT; WITH chat_result AS (SELECT * FROM (SELECT 1";
    expect(wrapChatQuery(attack)).toContain("; COMMIT; ");
    expect(expectError(await run(attack))).toMatch(/multiple commands|prepared statement/);
    const state = expectResult(
      await run("SELECT current_setting('transaction_read_only') AS read_only"),
    );
    expect(state.rows).toEqual([["on"]]);
  });

  it("keeps the limit after a trailing line comment", async () => {
    const result = expectResult(await run("SELECT generate_series(1, 1005) AS n -- the last line"));
    expect(result.rowCount).toBe(1000);
    expect(result.truncated).toBe(true);
  });

  it("gives back 1 000 of 1 500 rows, marked as truncated", async () => {
    const result = expectResult(await run("SELECT generate_series(1, 1500) AS n"));
    expect(result.rowCount).toBe(1000);
    expect(result.rows).toHaveLength(1000);
    expect(result.rows[999]).toEqual([1000]);
    expect(result.truncated).toBe(true);
  });

  it("refuses a result larger than its byte limit in the database, and keeps one below it", async () => {
    expect(
      expectError(await run("SELECT repeat('x', 5000) AS text FROM generate_series(1, 1000)")),
    ).toBe("The result is larger than 4 MB; select fewer rows or shorter columns.");
    const below = expectResult(
      await run("SELECT n, repeat('x', 3000) AS text FROM generate_series(1, 1000) AS n ORDER BY n DESC"),
    );
    expect(below.rowCount).toBe(1000);
    expect(below.rows[0][0]).toBe(1000);
    expect(below.truncated).toBe(false);
  });

  it("keeps duplicate column names and an empty result", async () => {
    expect(expectResult(await run("SELECT 1 AS a, 2 AS a")).rows).toEqual([[1, 2]]);
    expect(expectResult(await run("SELECT 1 AS n WHERE false")).rowCount).toBe(0);
  });

  it("denies the tables of public, the raw source values included", async () => {
    expect(expectError(await run("SELECT * FROM public.transactions"))).toContain(
      "permission denied",
    );
    expect(expectError(await run("SELECT * FROM public.legacy_transaction_sources"))).toContain(
      "permission denied",
    );
  });

  it("keeps the statement timeout of its transaction when the query turns it off", async () => {
    // PostgreSQL arms the timeout when the statement starts, so `set_config`
    // inside the same statement changes nothing: the 5 s limit stops it.
    const started = Date.now();
    const error = expectError(
      await run("SELECT set_config('statement_timeout', '0', false), pg_sleep(20)"),
    );
    const elapsed = Date.now() - started;
    expect(error).toBe("canceling statement due to statement timeout");
    expect(elapsed).toBeGreaterThanOrEqual(4_900);
    expect(elapsed).toBeLessThan(CHAT_QUERY_TIMEOUT_MS);
    // The setting did not outlive the query.
    const timeout = expectResult(await run("SELECT current_setting('statement_timeout') AS t"));
    expect(timeout.rows).toEqual([["5s"]]);
  }, 15_000);

  it("cancels a query the statement timeout does not stop at the outer timer", async () => {
    // A pool of the chat role whose connections turn the statement timeout
    // of the runner's transaction off, so only the owner's cancel after
    // `CHAT_QUERY_TIMEOUT_MS` can stop the query. Its own pool: the patched
    // connection is closed after the cancel, never reused.
    const timeoutOff = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 1 });
    timeoutOff.on("connect", (client) => {
      const query = client.query.bind(client) as (...args: unknown[]) => unknown;
      client.query = ((...args: unknown[]) =>
        typeof args[0] === "string" && args[0].startsWith("SET LOCAL statement_timeout")
          ? query("SET LOCAL statement_timeout = 0")
          : query(...args)) as typeof client.query;
    });
    try {
      const started = Date.now();
      const error = expectError(
        await runChatQuery(timeoutOff, ownerPool, "SELECT pg_sleep(20)"),
      );
      const elapsed = Date.now() - started;
      expect(error).toBe(
        `The query was cancelled after ${CHAT_QUERY_TIMEOUT_MS / 1000} seconds; make it simpler.`,
      );
      expect(elapsed).toBeGreaterThanOrEqual(CHAT_QUERY_TIMEOUT_MS);
      // Room for the cancel and its round trip on a busy machine.
      expect(elapsed).toBeLessThan(CHAT_QUERY_TIMEOUT_MS + 3_000);
      const sleeping = await ownerPool.query(
        "SELECT 1 FROM pg_stat_activity WHERE query LIKE '%pg_sleep(20)%' AND pid <> pg_backend_pid()" +
          " AND state = 'active'",
      );
      expect(sleeping.rowCount).toBe(0);
    } finally {
      await timeoutOff.end();
    }
  }, 15_000);

  it("cancels the backend when the signal aborts", async () => {
    const controller = new AbortController();
    const started = Date.now();
    setTimeout(() => controller.abort(), 300);
    const error = expectError(await run("SELECT pg_sleep(20)", controller.signal));
    expect(error).toBe("The query was cancelled.");
    expect(Date.now() - started).toBeLessThan(5_000);
    const sleeping = await ownerPool.query(
      "SELECT 1 FROM pg_stat_activity WHERE query LIKE '%pg_sleep(20)%' AND pid <> pg_backend_pid()" +
        " AND state = 'active'",
    );
    expect(sleeping.rowCount).toBe(0);
    expect(expectError(await run("SELECT 1", controller.signal))).toBe("The query was cancelled.");
  }, 15_000);

  it("cancels the query when the signal aborted while the query was starting", async () => {
    // Not aborted at the first look, before the connection is taken; aborted at every later one.
    let looks = 0;
    const signal = {
      get aborted() {
        looks += 1;
        return looks > 1;
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    } as unknown as AbortSignal;
    const started = Date.now();
    expect(expectError(await run("SELECT pg_sleep(3)", signal))).toBe("The query was cancelled.");
    expect(Date.now() - started).toBeLessThan(2_500);
  });

  it("leaves no advisory lock and no session setting behind", async () => {
    expectResult(await run("SELECT pg_advisory_lock(424242), set_config('work_mem', '1MB', false)"));
    const locks = await ownerPool.query(
      "SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = 424242",
    );
    expect(locks.rowCount).toBe(0);
    const workMem = expectResult(await run("SELECT current_setting('work_mem') AS w"));
    expect(workMem.rows).toEqual([["16MB"]]);
  });
});

describe("limitForModel", () => {
  it("keeps at most 200 rows and about 50 kB of them", () => {
    const many: ChatQueryResult = {
      columns: ["n"],
      rows: Array.from({ length: 1000 }, (_, index) => [index]),
      rowCount: 1000,
      truncated: false,
    };
    const limited = limitForModel(many);
    expect(limited.rowCount).toBe(200);
    expect(limited.truncated).toBe(true);

    const wide: ChatQueryResult = {
      columns: ["text"],
      rows: Array.from({ length: 100 }, () => ["x".repeat(1_000)]),
      rowCount: 100,
      truncated: false,
    };
    const narrowed = limitForModel(wide);
    expect(narrowed.rowCount).toBeLessThan(50);
    expect(JSON.stringify(narrowed.rows).length).toBeLessThanOrEqual(50_000);
    expect(narrowed.truncated).toBe(true);

    const few: ChatQueryResult = { columns: ["n"], rows: [[1]], rowCount: 1, truncated: false };
    expect(limitForModel(few)).toEqual(few);
  });
});
