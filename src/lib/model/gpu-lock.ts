// The gate across processes of the model queue (`ModelGate` of `queue.ts`):
// one job of the app (the chat) and of the bank scheduler (the model pass of
// the suggestions of categories) uses the model at a time, because the home
// computer has one GPU. The gate is a PostgreSQL advisory lock of the session
// with a fixed key, held on a connection of its own from the pool given from
// outside, for as long as one job runs.
//
// It is taken with `pg_try_advisory_lock` about once a second, never with the
// blocking `pg_advisory_lock`: that one waits inside its query, which the
// `pg` driver cannot stop by a signal, so a closed tab of the chat would leave
// a connection waiting in the database that later takes the lock with no job
// behind it. Between the tries the gate checks the signal and its limit of
// waiting, and on either it gives the connection back and rejects. It is
// freed in a `finally` of the queue: `pg_advisory_unlock`, then the
// connection goes back to the pool; when that fails the connection is
// destroyed (`release(true)`), and the lock of the session ends with it, so
// it never stays in the pool. While the connection is out of the pool, the
// pool does not listen for its errors, so the gate does: a connection that the
// database ends (a restart, `pg_terminate_backend`) would otherwise raise an
// unhandled error and end the scheduler. It logs the code only.
//
// Loaded by plain `node` scripts and tests, so it imports only packages and
// relative `.ts` paths.

import type pg from "pg";

import { loggableErrorCode } from "../error-code.ts";
import { type ModelGate, type ModelGateRelease, ModelGateTimeoutError } from "./queue.ts";

/**
 * The key of the advisory lock of the model: fixed, the same in every
 * process, and not used by anything else ("FBOGPU" in ASCII). It keeps the
 * former name of the app on purpose: a process of an older version still running
 * takes the lock by this key, and with another one both would use the model at
 * once.
 */
export const GPU_LOCK_KEY = 0x46424f475055n;

/** How long a job waits for another process by default: longer than one model turn may take. */
export const GPU_LOCK_MAX_WAIT_MS = 600_000;

/** How often the lock is tried while another process holds it. */
export const GPU_LOCK_POLL_MS = 1_000;

export type GpuGateOptions = {
  /** The key of the lock; another one only in tests. */
  key?: bigint;
  maxWaitMs?: number;
  pollMs?: number;
};

/** Waits `ms`, or rejects at once with the reason of `signal` when it aborts. */
export function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Tries the lock once on `client`; true when this session holds it now. */
async function tryLock(client: pg.PoolClient, key: bigint): Promise<boolean> {
  const result = await client.query<{ locked: boolean }>(
    "SELECT pg_try_advisory_lock($1::bigint) AS locked",
    [key.toString()],
  );
  return result.rows[0]?.locked === true;
}

/** The gate of the model on the advisory lock `key`, on connections of `pool`. */
export function createGpuGate(pool: pg.Pool, options: GpuGateOptions = {}): ModelGate {
  const key = options.key ?? GPU_LOCK_KEY;
  const maxWaitMs = options.maxWaitMs ?? GPU_LOCK_MAX_WAIT_MS;
  const pollMs = options.pollMs ?? GPU_LOCK_POLL_MS;

  return {
    async acquire(signal, onBusy): Promise<ModelGateRelease> {
      signal?.throwIfAborted();
      const client = await pool.connect();
      const onError = (error: unknown) => {
        console.error(`The connection of the model lock failed: code=${loggableErrorCode(error)}`);
      };
      client.on("error", onError);
      const giveBack = (destroy: boolean) => {
        client.removeListener("error", onError);
        client.release(destroy ? true : undefined);
      };
      const started = Date.now();
      let toldBusy = false;
      let held = false;
      let queryFailed = false;
      try {
        for (;;) {
          try {
            held = await tryLock(client, key);
          } catch (error) {
            queryFailed = true;
            throw error;
          }
          if (held) {
            break;
          }
          if (!toldBusy) {
            toldBusy = true;
            onBusy?.();
          }
          if (Date.now() - started >= maxWaitMs) {
            throw new ModelGateTimeoutError();
          }
          await pause(pollMs, signal);
        }
        // The signal aborted while the last try ran: the job will not run.
        signal?.throwIfAborted();
      } catch (error) {
        // A connection that holds the lock, or whose query failed, is
        // destroyed, so the lock ends with its session; one that only waited
        // goes back to the pool.
        giveBack(held || queryFailed);
        throw error;
      }

      let released = false;
      return async () => {
        if (released) {
          return;
        }
        released = true;
        try {
          await client.query("SELECT pg_advisory_unlock($1::bigint)", [key.toString()]);
          giveBack(false);
        } catch {
          giveBack(true);
        }
      };
    },
  };
}
