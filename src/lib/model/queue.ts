// One model job at a time per process: the home computer has one GPU, and two
// questions at once would slow both down and could run it out of memory. A
// job waits its turn in order of arrival and hears its place in the line
// while it waits; a job whose signal aborts while it waits leaves the line.
//
// The queue keeps the order within this process only; the model pass of the
// category suggestions runs in another process (the bank scheduler).
//
// Loaded by plain `node` scripts and tests, so it imports nothing.

export type QueueOptions = {
  signal?: AbortSignal;
  /**
   * Called while the job waits, with its place in the line: 1 when only the
   * running job is ahead of it. Called again whenever the place changes;
   * not called for a job that starts at once.
   */
  onWaiting?: (position: number) => void;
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
   * Runs `job` when every job that came before it has finished, and resolves
   * or rejects as it does. Rejects without running it when `signal` aborts
   * first.
   */
  async run<T>(job: () => Promise<T>, { signal, onWaiting }: QueueOptions = {}): Promise<T> {
    if (signal?.aborted === true) {
      throw abortReason(signal);
    }
    await this.#enter(signal, onWaiting);
    try {
      return await job();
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
