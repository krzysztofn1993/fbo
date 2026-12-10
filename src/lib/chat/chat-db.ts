// The connection pool of the chat role: one per process, created on the first
// call and never at import time, so `next build` and pages that never ask the
// chat need no database. It connects as the role of `CHAT_DATABASE_URL`, which
// can read only the views of the schema `chat` (`role.ts`); the runner
// (`sql-runner.ts`) takes it as a parameter.
//
// Only for the server side of the chat.

import "server-only";

import pg from "pg";

import { readDatabaseUrl } from "@/lib/db/config";

export type ChatPoolResult = { ok: true; pool: pg.Pool } | { ok: false };

// Kept on globalThis so that every copy of this module shares one pool, as the
// pool of `src/lib/db/client.ts` is.
const GLOBAL_KEY = "__fboChatPool";

type PoolHolder = { [GLOBAL_KEY]?: pg.Pool };

export function getChatPool(): ChatPoolResult {
  const holder = globalThis as typeof globalThis & PoolHolder;
  const existing = holder[GLOBAL_KEY];
  if (existing !== undefined) {
    return { ok: true, pool: existing };
  }

  const result = readDatabaseUrl("CHAT_DATABASE_URL");
  if (!result.ok) {
    // The problem names the variable only, never its value.
    console.error(`The chat database is not configured: ${result.problem}`);
    return { ok: false };
  }

  const pool = new pg.Pool({
    connectionString: result.url,
    // One question runs at a time per process; the role allows 3 connections.
    max: 2,
    // As the pool of the app: fail visibly instead of waiting on a host that
    // stopped answering.
    connectionTimeoutMillis: 5_000,
  });
  // An idle connection that breaks emits an error on the pool; without a
  // listener it would end the process.
  pool.on("error", (error) => {
    console.error(`An idle chat database connection failed: ${error.message}`);
  });
  holder[GLOBAL_KEY] = pool;
  return { ok: true, pool };
}
