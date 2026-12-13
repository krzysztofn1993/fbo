import { describe, expect, it } from "vitest";

import { type ModelGate, ModelGateTimeoutError, ModelQueue } from "@/lib/model/queue";

/** A promise with its resolve function, to finish a job when the test says so. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe("ModelQueue", () => {
  it("runs one job at a time, in order of arrival, and reports the places in the line", async () => {
    const queue = new ModelQueue();
    const log: string[] = [];
    const first = gate();
    const second = gate();

    const job = (name: string, until: Promise<void>) => async () => {
      log.push(`${name} starts`);
      await until;
      log.push(`${name} ends`);
      return name;
    };
    const waiting = (name: string) => (position: number) => log.push(`${name} waits at ${position}`);

    const a = queue.run(job("a", first.promise), { onWaiting: waiting("a") });
    const b = queue.run(job("b", second.promise), { onWaiting: waiting("b") });
    const c = queue.run(job("c", Promise.resolve()), { onWaiting: waiting("c") });
    await Promise.resolve();
    expect(queue.waiting).toBe(2);

    first.open();
    expect(await a).toBe("a");
    second.open();
    expect(await b).toBe("b");
    expect(await c).toBe("c");
    // A job starts a moment after its turn comes, so the places are told first.
    expect(log).toEqual([
      "b waits at 1",
      "c waits at 2",
      "a starts",
      "a ends",
      "c waits at 1",
      "b starts",
      "b ends",
      "c starts",
      "c ends",
    ]);
    expect(queue.waiting).toBe(0);
  });

  it("goes on after a job that fails", async () => {
    const queue = new ModelQueue();
    const failing = queue.run(async () => {
      throw new Error("Made-up failure.");
    });
    const next = queue.run(async () => "next");
    await expect(failing).rejects.toThrow("Made-up failure.");
    expect(await next).toBe("next");
  });

  it("drops a waiting job whose signal aborts and moves the jobs behind it up", async () => {
    const queue = new ModelQueue();
    const first = gate();
    const positions: number[] = [];
    const controller = new AbortController();
    let ranAborted = false;

    const a = queue.run(() => first.promise);
    const b = queue.run(
      async () => {
        ranAborted = true;
      },
      { signal: controller.signal },
    );
    const c = queue.run(async () => "c", { onWaiting: (position) => positions.push(position) });

    controller.abort(new Error("Made-up abort."));
    await expect(b).rejects.toThrow("Made-up abort.");
    first.open();
    await a;
    expect(await c).toBe("c");
    expect(ranAborted).toBe(false);
    expect(positions).toEqual([2, 1]);
  });

  it("refuses a job whose signal has aborted already", async () => {
    const queue = new ModelQueue();
    let ran = false;
    await expect(
      queue.run(
        async () => {
          ran = true;
        },
        { signal: AbortSignal.abort() },
      ),
    ).rejects.toBeDefined();
    expect(ran).toBe(false);
    expect(await queue.run(async () => "free")).toBe("free");
  });

});

/**
 * A gate held by one job of any queue at a time, in memory: the stand-in of
 * the advisory lock, which `gpu-lock.db.test.ts` tests on the database.
 */
class MemoryGate implements ModelGate {
  held = false;
  releases = 0;
  readonly #waiters: (() => void)[] = [];

  async acquire(signal?: AbortSignal, onBusy?: () => void): Promise<() => Promise<void>> {
    if (this.held) {
      onBusy?.();
      await new Promise<void>((resolve, reject) => {
        this.#waiters.push(resolve);
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
    this.held = true;
    return async () => {
      this.releases += 1;
      this.held = false;
      this.#waiters.shift()?.();
    };
  }
}

describe("ModelQueue with a gate across processes", () => {
  it("never runs two jobs of two queues with one gate at once", async () => {
    const gate = new MemoryGate();
    const first = new ModelQueue();
    const second = new ModelQueue();
    const log: string[] = [];
    let running = 0;
    const job = (name: string) => async () => {
      running += 1;
      log.push(`${name} starts with ${running} running`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return name;
    };

    const results = await Promise.all([
      first.run(job("a"), { gate }),
      second.run(job("b"), { gate, onGateBusy: () => log.push("b waits for the gate") }),
      first.run(job("c"), { gate }),
    ]);

    expect(results).toEqual(["a", "b", "c"]);
    expect(log.filter((line) => line.includes("starts"))).toEqual([
      "a starts with 1 running",
      "b starts with 1 running",
      "c starts with 1 running",
    ]);
    expect(log).toContain("b waits for the gate");
    expect(gate.releases).toBe(3);
    expect(gate.held).toBe(false);
  });

  it("frees the gate after a job that fails", async () => {
    const gate = new MemoryGate();
    const queue = new ModelQueue();
    await expect(
      queue.run(
        async () => {
          throw new Error("Made-up failure.");
        },
        { gate },
      ),
    ).rejects.toThrow("Made-up failure.");
    expect(gate.held).toBe(false);
    expect(gate.releases).toBe(1);
  });

  it("does not run a job the gate refuses and goes on with the next one", async () => {
    const refusing: ModelGate = {
      acquire: () => Promise.reject(new ModelGateTimeoutError()),
    };
    const queue = new ModelQueue();
    let ran = false;
    await expect(
      queue.run(
        async () => {
          ran = true;
        },
        { gate: refusing },
      ),
    ).rejects.toBeInstanceOf(ModelGateTimeoutError);
    expect(ran).toBe(false);
    expect(await queue.run(async () => "next")).toBe("next");
  });
});
