// The gate of the model on a PostgreSQL advisory lock, on the test database:
// two pools (as the app and the bank scheduler) exclude each other, waiting
// tells the job once that the model is busy, an abort or the limit of waiting
// gives the connection back without a lock in `pg_locks`, and a job that
// fails frees the lock. Each run takes a key of its own, so it never meets
// the lock of a real process or of another run, and holds it briefly.

import { randomInt } from "node:crypto";

import pg from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";

import { testDatabaseUrl } from "@/lib/db/test-database";
import { createGpuGate, GPU_LOCK_KEY } from "@/lib/model/gpu-lock";
import { ModelGateTimeoutError, ModelQueue } from "@/lib/model/queue";

// The app and the scheduler, each with its own pool.
const app = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const scheduler = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const observer = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });

/** A key of this run only, far from the key of the model. */
const KEY = BigInt(randomInt(1, 2 ** 40)) * 1000n + 7n;

afterAll(async () => {
  await Promise.all([app.end(), scheduler.end(), observer.end()]);
});

/** How many sessions hold the advisory lock `key` now. */
async function holders(key: bigint = KEY): Promise<number> {
  const result = await observer.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM pg_locks
     WHERE locktype = 'advisory' AND objsubid = 1 AND granted
       AND ((classid::bigint << 32) | objid::bigint) = $1::bigint`,
    [key.toString()],
  );
  return result.rows[0].count;
}

const gateOptions = { key: KEY, pollMs: 20 };

describe("createGpuGate", () => {
  it("uses its own fixed key", () => {
    // Processes of two versions running at once must take the same lock, so the value never changes.
    expect(GPU_LOCK_KEY).toBe(0x46424f475055n);
    expect(KEY).not.toBe(GPU_LOCK_KEY);
  });

  it("lets one of two processes hold the lock at a time and tells the other it is busy", async () => {
    const appGate = createGpuGate(app, gateOptions);
    const schedulerGate = createGpuGate(scheduler, gateOptions);

    const release = await schedulerGate.acquire();
    expect(await holders()).toBe(1);

    let busy = 0;
    let appHolds = false;
    const waiting = appGate.acquire(undefined, () => (busy += 1)).then((free) => {
      appHolds = true;
      return free;
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(appHolds).toBe(false);
    expect(busy).toBe(1);

    await release();
    const appRelease = await waiting;
    expect(appHolds).toBe(true);
    expect(busy).toBe(1);
    expect(await holders()).toBe(1);
    await appRelease();
    expect(await holders()).toBe(0);
  });

  it("never runs a job of the chat and one of the scheduler at once", async () => {
    const appQueue = new ModelQueue();
    const schedulerQueue = new ModelQueue();
    let running = 0;
    let most = 0;
    const job = async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 40));
      running -= 1;
    };
    await Promise.all([
      appQueue.run(job, { gate: createGpuGate(app, gateOptions) }),
      schedulerQueue.run(job, { gate: createGpuGate(scheduler, gateOptions) }),
      schedulerQueue.run(job, { gate: createGpuGate(scheduler, gateOptions) }),
    ]);
    expect(most).toBe(1);
    expect(await holders()).toBe(0);
  });

  it("gives the connection back without the lock when the signal aborts while it waits", async () => {
    const release = await createGpuGate(scheduler, gateOptions).acquire();
    const controller = new AbortController();

    const waiting = createGpuGate(app, gateOptions).acquire(controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 60));
    controller.abort(new Error("Made-up abort."));
    await expect(waiting).rejects.toThrow("Made-up abort.");

    // The waiting connection is back in the pool, idle, and holds nothing.
    expect(app.totalCount - app.idleCount).toBe(0);
    await release();
    expect(await holders()).toBe(0);
  });

  it("gives up after its limit of waiting without the lock", async () => {
    const release = await createGpuGate(scheduler, gateOptions).acquire();
    const waiting = createGpuGate(app, { ...gateOptions, maxWaitMs: 80 }).acquire();
    await expect(waiting).rejects.toBeInstanceOf(ModelGateTimeoutError);
    expect(app.totalCount - app.idleCount).toBe(0);
    expect(await holders()).toBe(1);
    await release();
    expect(await holders()).toBe(0);
  });

  it("refuses at once a signal that aborted already, without a connection", async () => {
    const before = app.totalCount - app.idleCount;
    await expect(createGpuGate(app, gateOptions).acquire(AbortSignal.abort())).rejects.toBeDefined();
    expect(app.totalCount - app.idleCount).toBe(before);
    expect(await holders()).toBe(0);
  });

  it("frees the lock after a job that fails", async () => {
    const queue = new ModelQueue();
    await expect(
      queue.run(
        async () => {
          expect(await holders()).toBe(1);
          throw new Error("Made-up failure.");
        },
        { gate: createGpuGate(app, gateOptions) },
      ),
    ).rejects.toThrow("Made-up failure.");
    expect(await holders()).toBe(0);
    expect(app.totalCount - app.idleCount).toBe(0);
  });
  it("survives the end of its connection while it holds the lock, logging the code only", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const release = await createGpuGate(app, gateOptions).acquire();
      expect(await holders()).toBe(1);
      const [holder] = (
        await observer.query<{ pid: number }>(
          `SELECT pid FROM pg_locks
           WHERE locktype = 'advisory' AND objsubid = 1 AND granted
             AND ((classid::bigint << 32) | objid::bigint) = $1::bigint`,
          [KEY.toString()],
        )
      ).rows;
      await observer.query("SELECT pg_terminate_backend($1)", [holder.pid]);
      // The connection learns of its end: an error the gate handles.
      for (let attempt = 0; attempt < 100 && logged.mock.calls.length === 0; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      // The end of the session (57P01), then the end of the socket; codes only.
      expect(logged.mock.calls[0]).toEqual(["The connection of the model lock failed: code=57P01"]);
      for (const call of logged.mock.calls) {
        expect(call).toEqual([expect.stringMatching(/^The connection of the model lock failed: code=\w+$/)]);
      }

      await release();
      expect(await holders()).toBe(0);
      expect(app.totalCount - app.idleCount).toBe(0);
    } finally {
      logged.mockRestore();
    }
  });
});
