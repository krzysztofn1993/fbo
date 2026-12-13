// One model job at a time per process: the home computer has one GPU, and two
// questions at once would slow both down and could run it out of memory. A
// job waits its turn in order of arrival and hears its place in the line
// while it waits; a job whose signal aborts while it waits leaves the line.
//
// The queue keeps the order within this process only. The model is asked by
// two processes, the app (the chat) and the bank scheduler (the model pass of
// the suggestions of categories), so a job may also pass a gate across
// processes (`ModelGate`, the advisory lock of `gpu-lock.ts`) once its turn in
// this process has come: it holds the gate while it runs and frees it after,
// so the line of this process waits for the other process too.
//
// Loaded by plain `node` scripts and tests, so it imports nothing.

/** Frees the gate a job held; never throws. */
export type ModelGateRelease = () => Promise<void>;

/**
 * Lets one job of all processes use the model at a time. `acquire` waits
 * until this job may use it and gives the function that frees it; it calls
 * `onBusy` once when another process holds the gate, and rejects without
 * holding it when `signal` aborts or it waited too long
 * (`ModelGateTimeoutError`).
 */
export interface ModelGate {
  acquire(signal?: AbortSignal, onBusy?: () => void): Promise<ModelGateRelease>;
}

/** The gate stayed busy longer than its limit of waiting. */
export class ModelGateTimeoutError extends Error {
  constructor() {
    super("The model stayed busy with another process for too long.");
    this.name = "ModelGateTimeoutError";
  }
}

export type QueueOptions = {
  signal?: AbortSignal;
  /**
   * Called while the job waits, with its place in the line: 1 when only the
   * running job is ahead of it. Called again whenever the place changes;
   * not called for a job that starts at once.
   */
  onWaiting?: (position: number) => void;
  /** The gate across processes the job passes once its turn in this process has come. */
  gate?: ModelGate;
  /** Called once when the job waits for the gate, held by another process. */
  onGateBusy?: () => void;
};

type Waiter = { start: () => void; onWaiting?: (position: number) => void };

/** The reason a job that was aborted while it waited is rejected with. */
function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The job was aborted while it waited.", "AbortError");
}

export class ModelQueue {
  #running = false;
  readonly #waiting: Waiter[] = [];

  /** The number of jobs waiting, without the running one. */
  get waiting(): number {
    return this.#waiting.length;
  }

  /**
   * Runs `job` when every job that came before it has finished and, with a
   * `gate`, once the gate lets it, and resolves or rejects as it does; the
   * gate is freed after the job. Rejects without running it when `signal`
   * aborts first or the gate refuses; the next job of the line goes on.
   */
  async run<T>(
    job: () => Promise<T>,
    { signal, onWaiting, gate, onGateBusy }: QueueOptions = {},
  ): Promise<T> {
    if (signal?.aborted === true) {
      throw abortReason(signal);
    }
    await this.#enter(signal, onWaiting);
    try {
      const release = gate === undefined ? undefined : await gate.acquire(signal, onGateBusy);
      try {
        return await job();
      } finally {
        await release?.();
      }
    } finally {
      this.#next();
    }
  }

  #enter(signal: AbortSignal | undefined, onWaiting: QueueOptions["onWaiting"]): Promise<void> {
    if (!this.#running) {
      this.#running = true;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const index = this.#waiting.indexOf(waiter);
        if (index !== -1) {
          this.#waiting.splice(index, 1);
          this.#announce(index);
        }
        reject(abortReason(signal as AbortSignal));
      };
      const waiter: Waiter = {
        start: () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        },
        onWaiting,
      };
      this.#waiting.push(waiter);
      signal?.addEventListener("abort", onAbort, { once: true });
      onWaiting?.(this.#waiting.length);
    });
  }

  /** Starts the next waiting job, or marks the queue free. */
  #next(): void {
    const waiter = this.#waiting.shift();
    if (waiter === undefined) {
      this.#running = false;
      return;
    }
    // The queue stays taken: the next job runs in place of the finished one.
    waiter.start();
    this.#announce(0);
  }

  /** Tells every job from `index` on its new place in the line. */
  #announce(index: number): void {
    for (let i = index; i < this.#waiting.length; i += 1) {
      this.#waiting[i].onWaiting?.(i + 1);
    }
  }
}

// Kept on globalThis so that every copy of this module in one server process
// shares one line, as the database pool of `src/lib/db/client.ts` is shared.
const GLOBAL_KEY = "__fboModelQueue";

type QueueHolder = { [GLOBAL_KEY]?: ModelQueue };

function processQueue(): ModelQueue {
  const holder = globalThis as typeof globalThis & QueueHolder;
  holder[GLOBAL_KEY] ??= new ModelQueue();
  return holder[GLOBAL_KEY];
}

/** The model queue of this process. */
export const modelQueue: ModelQueue = processQueue();
