// The one way the chat runs SQL: a query of the model, through the chat role,
// with a bounded result or an error message the model can fix its query from.
//
// The chat role is the boundary: it can read the views of the schema `chat`
// and nothing else (`role.ts`). The runner only limits harm and cost:
// - a transaction `READ ONLY` with its own `statement_timeout` and a
//   `search_path` of `chat` and `pg_catalog`;
// - the query wrapped as a subquery, with newlines on both sides so a
//   trailing `--` comment cannot swallow the closing parenthesis and the
//   limit, and sent over the extended protocol, which refuses more than one
//   statement (`pg` uses it for a query without parameters only with
//   `queryMode: "extended"`); a subquery refuses a data-modifying `WITH`;
// - the rows under the limit kept in the database first, and refused there
//   when their size passes `CHAT_RESULT_MAX_BYTES`, so no large result ever
//   reaches the app's memory;
// - an outer timer, and the abort signal, cancel the backend through the
//   owner pool (`pg_cancel_backend`), whatever the query did to its timeout;
// - `ROLLBACK` and `DISCARD ALL` before the connection goes back to the
//   pool, which also drop session settings and advisory locks; a connection
//   whose query was cancelled is closed instead.
//
// `assertChatRoleIsSafe` checks, before a chat request, that the role has no
// more rights than it should, so a role set up wrong stops the chat instead of
// widening what the model can reach.
//
// Takes its pools as parameters and imports only packages and relative `.ts`
// paths, so tests and scripts load it directly. It uses the pool's `query`,
// never a Drizzle handle: only the role's rights keep it read-only.

import pg from "pg";
import { z } from "zod";

import {
  CHAT_MODEL_MAX_CHARS,
  CHAT_MODEL_MAX_ROWS,
  CHAT_QUERY_MAX_LENGTH,
  CHAT_QUERY_TIMEOUT_MS,
  CHAT_RESULT_MAX_BYTES,
  CHAT_RESULT_MAX_ROWS,
  CHAT_ROLE_CHECK_MAX_AGE_MS,
  CHAT_STATEMENT_TIMEOUT,
} from "./limits.ts";

/** A value of a result: text for every type except booleans and small numbers. */
export type ChatValue = string | number | boolean | null;

export type ChatQueryResult = {
  columns: string[];
  rows: ChatValue[][];
  /** The rows kept, at most `CHAT_RESULT_MAX_ROWS`. */
  rowCount: number;
  /** The query gave more rows than were kept. */
  truncated: boolean;
};

export type ChatQueryOutcome = ChatQueryResult | { error: string };

const ChatQuerySchema = z.string().min(1).max(CHAT_QUERY_MAX_LENGTH);

// Types that become a JavaScript value without losing anything: bool, int2,
// int4, oid, float4, float8. Every other type stays the text PostgreSQL sent,
// so `bigint` and `numeric` never become an inexact number and a date never
// moves by a time zone.
const PARSED_TYPES = new Set([16, 21, 23, 26, 700, 701]);

const resultTypes = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    PARSED_TYPES.has(oid)
      ? pg.types.getTypeParser(oid, format ?? "text")
      : (value: string) => value) as typeof pg.types.getTypeParser,
};

/** The start of the error the wrapper raises for a result larger than its limit. */
const RESULT_TOO_LARGE = "chat result too large:";

/**
 * The query as the runner sends it: one subquery under the row limit, its rows
 * kept in the database (`MATERIALIZED`) and refused there, before the first row
 * is sent, when their size passes `CHAT_RESULT_MAX_BYTES`. The check does not
 * depend on a row, so PostgreSQL runs it once ahead of the rows; it fails by
 * casting a text to an integer, the one way plain SQL raises an error of its
 * own, and `RESULT_TOO_LARGE` marks that error.
 */
export function wrapChatQuery(query: string): string {
  // A trailing semicolon, as a model often writes one, would break the subquery.
  const body = query.replace(/[\s;]+$/, "");
  const size = "(SELECT sum(pg_column_size(r)) FROM chat_result AS r)";
  return [
    "WITH chat_result AS MATERIALIZED (",
    "SELECT * FROM (",
    body,
    `) AS q LIMIT ${CHAT_RESULT_MAX_ROWS + 1}`,
    ")",
    "SELECT chat_result.* FROM chat_result",
    `WHERE CASE WHEN ${size} > ${CHAT_RESULT_MAX_BYTES}`,
    `THEN ('${RESULT_TOO_LARGE} ' || ${size})::int ELSE 1 END = 1`,
  ].join("\n");
}

/** Whether `error` is the wrapper's refusal of a result larger than its limit. */
function isResultTooLarge(error: pg.DatabaseError): boolean {
  return error.code === "22P02" && error.message.includes(RESULT_TOO_LARGE);
}

/** The message of a PostgreSQL error, with its hint. */
function describeDatabaseError(error: pg.DatabaseError): string {
  return error.hint === undefined ? error.message : `${error.message} (hint: ${error.hint})`;
}

/** Whether `signal` has aborted; a function, so each look reads it again. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** Cancels the running query of the backend `pid` through the owner pool. */
async function cancelBackend(ownerPool: pg.Pool, pid: number): Promise<void> {
  try {
    await ownerPool.query("SELECT pg_cancel_backend($1)", [pid]);
  } catch (error) {
    console.error(
      `Cancelling a chat query failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * Runs the model's `query` through `chatPool` (the chat role), read-only and
 * within the limits of `limits.ts`. A PostgreSQL error, a refused query text
 * and a cancellation come back as `{ error }`; a failure to reach the
 * database is thrown.
 */
export async function runChatQuery(
  chatPool: pg.Pool,
  ownerPool: pg.Pool,
  query: string,
  { signal }: { signal?: AbortSignal } = {},
): Promise<ChatQueryOutcome> {
  const parsed = ChatQuerySchema.safeParse(query);
  if (!parsed.success) {
    return { error: `The query must be 1 to ${CHAT_QUERY_MAX_LENGTH} characters long.` };
  }
  if (isAborted(signal)) {
    return { error: "The query was cancelled." };
  }

  const client = await chatPool.connect();
  let cancelled: { reason: "timeout" | "abort"; done: Promise<void> } | undefined;
  let failure: Error | undefined;
  try {
    await client.query("BEGIN READ ONLY");
    await client.query(`SET LOCAL statement_timeout = '${CHAT_STATEMENT_TIMEOUT}'`);
    await client.query("SET LOCAL search_path = chat, pg_catalog");
    const backend = await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const pid = backend.rows[0].pid;
    // A stop while the connection was taken and the transaction began: the
    // query is not sent at all, since a cancel reaches only a running query.
    if (isAborted(signal)) {
      return { error: cancelledMessage("abort") };
    }

    const cancel = (reason: "timeout" | "abort") => {
      cancelled ??= { reason, done: cancelBackend(ownerPool, pid) };
    };
    const timer = setTimeout(() => cancel("timeout"), CHAT_QUERY_TIMEOUT_MS);
    const onAbort = () => cancel("abort");
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      // `queryMode` is not in the types of `pg`, so the config is a variable.
      const config: pg.QueryArrayConfig & { queryMode: "extended" } = {
        text: wrapChatQuery(parsed.data),
        rowMode: "array",
        types: resultTypes,
        queryMode: "extended",
      };
      const result = await client.query<ChatValue[]>(config);
      if (cancelled !== undefined) {
        return { error: cancelledMessage(cancelled.reason) };
      }
      const truncated = result.rows.length > CHAT_RESULT_MAX_ROWS;
      const rows = truncated ? result.rows.slice(0, CHAT_RESULT_MAX_ROWS) : result.rows;
      return {
        columns: result.fields.map((field) => field.name),
        rows,
        rowCount: rows.length,
        truncated,
      };
    } catch (error) {
      if (cancelled !== undefined) {
        return { error: cancelledMessage(cancelled.reason) };
      }
      if (error instanceof pg.DatabaseError) {
        return {
          error: isResultTooLarge(error)
            ? `The result is larger than ${CHAT_RESULT_MAX_BYTES / 1_000_000} MB; select fewer rows or shorter columns.`
            : describeDatabaseError(error),
        };
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error));
    throw error;
  } finally {
    await releaseClean(client, cancelled?.done, failure);
  }
}

function cancelledMessage(reason: "timeout" | "abort"): string {
  return reason === "timeout"
    ? `The query was cancelled after ${CHAT_QUERY_TIMEOUT_MS / 1000} seconds; make it simpler.`
    : "The query was cancelled.";
}

/**
 * Ends the transaction and resets the session before the connection goes
 * back to the pool; closes it instead when its query was cancelled (a late
 * cancel must not hit the next query on it) or anything failed.
 */
async function releaseClean(
  client: pg.PoolClient,
  cancelling: Promise<void> | undefined,
  failure: Error | undefined,
): Promise<void> {
  if (cancelling !== undefined || failure !== undefined) {
    await cancelling;
    client.release(true);
    return;
  }
  try {
    await client.query("ROLLBACK");
    await client.query("DISCARD ALL");
    client.release();
  } catch (error) {
    client.release(error instanceof Error ? error : true);
  }
}

/**
 * The part of a result sent to the model: at most `CHAT_MODEL_MAX_ROWS` rows
 * and about `CHAT_MODEL_MAX_CHARS` characters of them as JSON, `truncated`
 * when anything was left out.
 */
export function limitForModel(result: ChatQueryResult): ChatQueryResult {
  const rows: ChatValue[][] = [];
  let size = 2;
  for (const row of result.rows) {
    if (rows.length === CHAT_MODEL_MAX_ROWS) {
      break;
    }
    const rowSize = JSON.stringify(row).length + 1;
    if (size + rowSize > CHAT_MODEL_MAX_CHARS) {
      break;
    }
    rows.push(row);
    size += rowSize;
  }
  return {
    columns: result.columns,
    rows,
    rowCount: rows.length,
    truncated: result.truncated || rows.length < result.rows.length,
  };
}

/** The chat role has more rights than it should; `problems` name them. */
export class ChatRoleUnsafeError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`The chat role has more rights than it should: ${problems.join("; ")}.`);
    this.name = "ChatRoleUnsafeError";
    this.problems = problems;
  }
}

/**
 * The chat role signs in but cannot read the views of `chat` of this database
 * (`npm run db:chat-role` was not run for it); `views` name the views it
 * cannot read, empty when the schema has none.
 */
export class ChatRoleMissingRightsError extends Error {
  readonly views: string[];

  constructor(views: string[]) {
    super(
      views.length === 0
        ? "The schema chat has no views the chat role can see."
        : `The chat role cannot read the views of chat: ${views.join(", ")}.`,
    );
    this.name = "ChatRoleMissingRightsError";
    this.views = views;
  }
}

async function checkChatRole(chatPool: pg.Pool): Promise<void> {
  const { rows } = await chatPool.query<{
    superuser: boolean;
    public_tables: string[];
    create_on: string[];
    member_of: string[];
    view_count: number;
    unreadable_views: string[];
  }>(
    `SELECT
       (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser,
       ARRAY(
         SELECT c.relname::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
           AND (has_table_privilege(c.oid, 'SELECT, INSERT, UPDATE, DELETE')
             OR has_any_column_privilege(c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
         ORDER BY c.relname
       ) AS public_tables,
       ARRAY(
         SELECT n.nspname::text FROM pg_namespace n
         WHERE n.nspname IN ('public', 'chat') AND has_schema_privilege(n.oid, 'CREATE')
         ORDER BY n.nspname
       ) AS create_on,
       ARRAY(
         SELECT r.rolname::text FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid
         WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = current_user)
         ORDER BY r.rolname
       ) AS member_of,
       (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'chat' AND c.relkind = 'v') AS view_count,
       ARRAY(
         SELECT c.relname::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'chat' AND c.relkind = 'v'
           AND NOT (has_schema_privilege(n.oid, 'USAGE') AND has_table_privilege(c.oid, 'SELECT'))
         ORDER BY c.relname
       ) AS unreadable_views`,
  );
  const row = rows[0];
  const problems: string[] = [];
  if (row.superuser) {
    problems.push("it is a superuser");
  }
  if (row.public_tables.length > 0) {
    problems.push(`it can read or write tables of the schema public (${row.public_tables.join(", ")})`);
  }
  for (const schema of row.create_on) {
    problems.push(`it can create objects in the schema ${schema}`);
  }
  if (row.member_of.length > 0) {
    problems.push(`it is a member of other roles (${row.member_of.join(", ")})`);
  }
  if (problems.length > 0) {
    throw new ChatRoleUnsafeError(problems);
  }
  if (row.view_count === 0 || row.unreadable_views.length > 0) {
    throw new ChatRoleMissingRightsError(row.unreadable_views);
  }
}

const roleChecks = new WeakMap<pg.Pool, { checkedAt: number; outcome: Promise<void> }>();

/**
 * Throws `ChatRoleUnsafeError` when the role of `chatPool` is a superuser,
 * has any of `SELECT`, `INSERT`, `UPDATE` or `DELETE` on a table of the
 * schema `public` or a right on one of its columns, may create objects in
 * `public` or `chat`, or is a member of another role (whose rights it could
 * use). Throws `ChatRoleMissingRightsError` when it cannot read every view of
 * `chat`, or the schema has none. An unsafe result is kept per pool for
 * `CHAT_ROLE_CHECK_MAX_AGE_MS`; missing rights and a failure to reach the
 * database are thrown and not kept, so a role set up meanwhile works at once.
 */
export function assertChatRoleIsSafe(chatPool: pg.Pool, now: number = Date.now()): Promise<void> {
  const cached = roleChecks.get(chatPool);
  if (cached !== undefined && now - cached.checkedAt < CHAT_ROLE_CHECK_MAX_AGE_MS) {
    return cached.outcome;
  }
  const outcome = checkChatRole(chatPool);
  roleChecks.set(chatPool, { checkedAt: now, outcome });
  outcome.catch((error: unknown) => {
    if (!(error instanceof ChatRoleUnsafeError) && roleChecks.get(chatPool)?.outcome === outcome) {
      roleChecks.delete(chatPool);
    }
  });
  return outcome;
}
