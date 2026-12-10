import { describe, expect, it } from "vitest";

import { ModelQueue } from "@/lib/model/queue";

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
