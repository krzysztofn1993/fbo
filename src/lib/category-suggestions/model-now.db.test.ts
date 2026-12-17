// The questions the app asks the model right after a write, on made-up data
// with a fake model client (no model is ever called): the read of the waiting
// transactions narrowed to given ones and without some; the pass for given
// transactions, which tells of each one done with; the selection, which marks
// the newest of its scope, skips those pending, keeps at most its limit in
// flight for a change of the category tree and leaves no mark when the job
// cannot be queued; and the job, which settles every mark: answered ones
// cleared, unanswered ones of a failed question or a deadline marked failed
// with nothing recorded, and one approved before it ran cleared at once,
// without a question, and never marked failed.

import { APIConnectionError } from "@anthropic-ai/sdk";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  failModelSuggestions,
  markModelPending,
  modelSuggestionState,
  pendingModelSuggestions,
} from "@/lib/category-suggestions/model-in-flight";
import {
  MODEL_NOW_LIMIT,
  runModelSuggestionsNow,
  selectModelSuggestionsNow,
} from "@/lib/category-suggestions/model-now";
import { type ModelPassOptions, runModelSuggestionPass } from "@/lib/category-suggestions/model-pass";
import {
  readModelCategories,
  readModelPassCandidates,
  readModelPassStatus,
} from "@/lib/category-suggestions/model-queries";
import { modelSuggestionAttempts, transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";
import type { ModelClient, ModelTurnEvent, ModelTurnRequest } from "@/lib/model/client";
import { ModelQueue } from "@/lib/model/queue";

// The real question, except for the transactions in `noQuestionFor`, which
// get none, as when no category could be offered. The reads of the pass take
// only transactions some category fits, so with real data this path is only
// a guard; the test of `onSettled` reaches it this way.
const noQuestionFor = vi.hoisted(() => new Set<string>());
vi.mock("@/lib/category-suggestions/model", async (importOriginal) => {
  type Model = typeof import("@/lib/category-suggestions/model");
  const actual = await importOriginal<Model>();
  return {
    ...actual,
    buildModelRequest: (...args: Parameters<Model["buildModelRequest"]>) =>
      noQuestionFor.has((args[0] as { id?: string }).id ?? "") ? null : actual.buildModelRequest(...args),
  };
});

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 4 });
const db = drizzle({ client: pool });

/** A handle whose every query fails: a call that must not read uses it. */
const NO_QUERIES = new Proxy(
  {},
  {
    get() {
      throw new Error("No query may be made.");
    },
  },
) as NodePgDatabase;

const CONFIG = { baseUrl: "http://127.0.0.1:11434", model: "model-1:8b" };
const NOW = 1_800_000_000_000;

let accountId: AccountId;
let categoryA: CategoryId;

function resetRegistry(): void {
  (globalThis as { __fboModelSuggestionsInFlight?: Map<unknown, unknown> }).__fboModelSuggestionsInFlight?.clear();
}

beforeEach(async () => {
  resetRegistry();
  noQuestionFor.clear();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  await truncateTables(pool);
  accountId = await insertAccount(db);
  categoryA = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await pool.end();
});

async function insertTransaction(description: string, bookingDate: string): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate, amountMinor: -1250n, description, origin: "manual" })
    .returning({ id: transactions.id });
  return row.id;
}

/** Five waiting transactions, the newest last. */
async function insertFive(): Promise<TransactionId[]> {
  const ids: TransactionId[] = [];
  for (const day of ["01", "02", "03", "04", "05"]) {
    ids.push(await insertTransaction(`Usługa ${day}`, `2026-03-${day}`));
  }
  return ids;
}

async function approve(id: TransactionId): Promise<void> {
  await db
    .insert(transactionParts)
    .values({ transactionId: id, categoryId: categoryA, amountMinor: -1250n, approved: true });
}

type Answer = { category: string | null; confidenceBps: number; reason: string } | "fail";

/** A model that answers each question in turn and remembers what it was asked. */
class FakeClient implements ModelClient {
  readonly asked: string[] = [];
  constructor(private readonly answers: Answer[]) {}

  async *streamTurn(request: ModelTurnRequest): AsyncGenerator<ModelTurnEvent> {
    const content = JSON.parse(request.messages[0].content as string) as { description: string };
    this.asked.push(content.description);
    const answer = this.answers.shift() ?? "fail";
    if (answer === "fail") {
      throw new APIConnectionError({ message: "Made-up refused connection." });
    }
    yield {
      type: "message",
      content: [{ type: "tool_use", id: "call-1", name: "suggest_category", input: answer }],
      stopReason: "end_turn",
    };
  }
}

const SURE = { category: "k1", confidenceBps: 9100, reason: "Usługa" };
const NONE = { category: null, confidenceBps: 0, reason: "Brak" };

function jobOptions(client: ModelClient, signal?: AbortSignal) {
  return { config: CONFIG, client, queue: new ModelQueue(), signal };
}

async function attemptCount(): Promise<number> {
  return (await db.select().from(modelSuggestionAttempts)).length;
}

describe("readModelPassCandidates with a scope", () => {
  it("reads only the given transactions and leaves out the excluded ones, the newest first", async () => {
    const [d1, d2, d3, d4, d5] = await insertFive();
    const categories = await readModelCategories(db);
    const read = async (scope: Parameters<typeof readModelPassCandidates>[3]) =>
      (await readModelPassCandidates(db, 10, categories, scope)).map((candidate) => candidate.id);

    expect(await read({ ids: [d1, d3, d4] })).toEqual([d4, d3, d1]);
    expect(await read({ ids: [d1, d3, d4], exclude: [d3] })).toEqual([d4, d1]);
    expect(await read({ exclude: [d2, d4] })).toEqual([d5, d3, d1]);
    expect(await read({ exclude: [] })).toHaveLength(5);
    // An approved transaction waits no more, given or not.
    await approve(d4);
    expect(await read({ ids: [d4, d2] })).toEqual([d2]);
    // An empty list reads nothing, without a query.
    expect(await readModelPassCandidates(NO_QUERIES, 10, categories, { ids: [] })).toEqual([]);
  });

  it("takes more IDs than a statement takes parameters", async () => {
    const [d1, d2, d3] = await insertFive();
    const categories = await readModelCategories(db);
    // Made-up IDs of no transaction, beyond the 65,535 parameters of a statement.
    const others = Array.from(
      { length: 70_000 },
      (_, index) => `00000000-0000-7000-8000-${index.toString(16).padStart(12, "0")}` as TransactionId,
    );
    const read = await readModelPassCandidates(db, 10, categories, {
      ids: [...others, d1, d2, d3],
      exclude: [...others, d2],
    });
    expect(read.map((candidate) => candidate.id)).toEqual([d3, d1]);
    expect(await readModelPassStatus(db, { exclude: [...others, d1] })).toMatchObject({ waiting: 4 });
  });

  it("counts the waiting transactions without the excluded ones", async () => {
    const [d1, d2] = await insertFive();
    expect(await readModelPassStatus(db)).toMatchObject({ waiting: 5 });
    expect(await readModelPassStatus(db, { exclude: [d1, d2] })).toMatchObject({ waiting: 3 });
  });
});

describe("runModelSuggestionPass for given transactions", () => {
  it("asks only about them and tells of each one done with", async () => {
    const [d1, , d3, d4] = await insertFive();
    const settled: TransactionId[] = [];
    const client = new FakeClient([SURE, NONE, SURE]);
    const options: ModelPassOptions = {
      config: CONFIG,
      client,
      queue: new ModelQueue(),
      pauseMs: 0,
      transactionIds: [d1, d3, d4],
      onSettled: (id) => settled.push(id),
    };
    expect(await runModelSuggestionPass(db, options)).toMatchObject({
      candidates: 3,
      asked: 3,
      suggested: 2,
      noSuggestion: 1,
      stopped: null,
    });
    expect(client.asked).toEqual(["Usługa 04", "Usługa 03", "Usługa 01"]);
    expect(settled).toEqual([d4, d3, d1]);
  });

  it("tells of a transaction it has nothing to ask about, without a question", async () => {
    const [d1, d2] = await insertFive();
    noQuestionFor.add(d2);
    const settled: TransactionId[] = [];
    const client = new FakeClient([SURE]);
    expect(
      await runModelSuggestionPass(db, {
        config: CONFIG,
        client,
        queue: new ModelQueue(),
        pauseMs: 0,
        transactionIds: [d1, d2],
        onSettled: (id) => settled.push(id),
      }),
    ).toMatchObject({ candidates: 2, asked: 1, suggested: 1, stopped: null });
    expect(client.asked).toEqual(["Usługa 01"]);
    expect(settled).toEqual([d2, d1]);
    expect(await attemptCount()).toBe(1);
  });

  it("tells of nothing when a question fails", async () => {
    const [d1] = await insertFive();
    const settled: TransactionId[] = [];
    const result = await runModelSuggestionPass(db, {
      config: CONFIG,
      client: new FakeClient(["fail"]),
      queue: new ModelQueue(),
      transactionIds: [d1],
      onSettled: (id) => settled.push(id),
    });
    expect(result).toMatchObject({ asked: 0, stopped: "model-unavailable" });
    expect(settled).toEqual([]);
  });
});

describe("selectModelSuggestionsNow", () => {
  it("marks and schedules the newest 3 of the given transactions, and says more were waiting", async () => {
    const [d1, d2, d3, d4, d5] = await insertFive();
    const scheduled: TransactionId[][] = [];
    const selection = await selectModelSuggestionsNow(db, [d1, d2, d3, d4, d5], MODEL_NOW_LIMIT, NOW, (ids) =>
      scheduled.push(ids),
    );
    expect(selection).toEqual({ ids: [d5, d4, d3], more: true });
    expect(scheduled).toEqual([[d5, d4, d3]]);
    expect(pendingModelSuggestions(NOW).sort()).toEqual([d3, d4, d5].sort());

    // Exactly the limit: no more.
    resetRegistry();
    expect(await selectModelSuggestionsNow(db, [d1, d2, d3], MODEL_NOW_LIMIT, NOW, () => {})).toEqual({
      ids: [d3, d2, d1],
      more: false,
    });
  });

  it("skips the transactions pending already, and a failed one is asked again", async () => {
    const [d1, d2, d3] = await insertFive();
    markModelPending([d3], NOW);
    failModelSuggestions([d2], NOW);
    const scheduled: TransactionId[][] = [];
    const selection = await selectModelSuggestionsNow(db, [d1, d2, d3], 1, NOW, (ids) => scheduled.push(ids));
    expect(selection).toEqual({ ids: [d2], more: true });
    expect(scheduled).toEqual([[d2]]);
    expect(modelSuggestionState(d2, NOW)).toBe("pending");
    expect(modelSuggestionState(d1, NOW)).toBe("none");

    // All of them pending or not waiting: nothing to schedule.
    await approve(d1);
    const none = await selectModelSuggestionsNow(db, [d1, d2, d3], 1, NOW, () => {
      throw new Error("Nothing may be scheduled.");
    });
    expect(none).toEqual({ ids: [], more: false });
  });

  it("reads nothing for an empty list of transactions or a limit of 0", async () => {
    const schedule = () => {
      throw new Error("Nothing may be scheduled.");
    };
    expect(await selectModelSuggestionsNow(NO_QUERIES, [], 3, NOW, schedule)).toEqual({ ids: [], more: false });
    expect(await selectModelSuggestionsNow(NO_QUERIES, "all", 0, NOW, schedule)).toEqual({
      ids: [],
      more: false,
    });
  });

  it("lowers the limit of a change of the category tree by the transactions pending", async () => {
    const [d1, , d3, d4, d5] = await insertFive();
    markModelPending([d5, d1], NOW);
    const first = await selectModelSuggestionsNow(db, "all", MODEL_NOW_LIMIT, NOW, () => {});
    expect(first).toEqual({ ids: [d4], more: true });
    expect(pendingModelSuggestions(NOW).sort()).toEqual([d1, d4, d5].sort());

    // Three in flight: none more, and no read.
    expect(
      await selectModelSuggestionsNow(NO_QUERIES, "all", MODEL_NOW_LIMIT, NOW, () => {
        throw new Error("Nothing may be scheduled.");
      }),
    ).toEqual({ ids: [], more: false });

    // Once they are done, the change of the tree picks the newest waiting ones.
    resetRegistry();
    expect(await selectModelSuggestionsNow(db, "all", MODEL_NOW_LIMIT, NOW, () => {})).toEqual({
      ids: [d5, d4, d3],
      more: true,
    });
  });

  it("leaves no mark when the job cannot be queued", async () => {
    const [d1, d2] = await insertFive();
    const selection = await selectModelSuggestionsNow(db, [d1, d2], MODEL_NOW_LIMIT, NOW, () => {
      throw new Error("Made-up failure of after().");
    });
    expect(selection).toEqual({ ids: [], more: false });
    expect(pendingModelSuggestions(Date.now())).toEqual([]);
    expect(modelSuggestionState(d1, NOW)).toBe("none");
  });

  it("gives nothing when the read fails", async () => {
    const failing = new Proxy(
      {},
      {
        get() {
          return () => {
            throw Object.assign(new Error("Made-up failure."), { code: "57P01" });
          };
        },
      },
    ) as NodePgDatabase;
    const id = "01900000-0000-7000-8000-00000000000a" as TransactionId;
    expect(await selectModelSuggestionsNow(failing, [id], 1, NOW, () => {})).toEqual({ ids: [], more: false });
    expect(pendingModelSuggestions(Date.now())).toEqual([]);
    expect(console.error).toHaveBeenCalledWith("Selecting transactions for the model failed: code=57P01");
  });
});

describe("runModelSuggestionsNow", () => {
  it("records the answers and clears every mark", async () => {
    const [d1, d2] = await insertFive();
    const { ids } = await selectModelSuggestionsNow(db, [d1, d2], MODEL_NOW_LIMIT, NOW, () => {});
    const client = new FakeClient([SURE, NONE]);
    expect(await runModelSuggestionsNow(db, ids, jobOptions(client))).toMatchObject({
      candidates: 2,
      asked: 2,
      suggested: 1,
      noSuggestion: 1,
      stopped: null,
    });
    expect(client.asked).toEqual(["Usługa 02", "Usługa 01"]);
    expect(await attemptCount()).toBe(2);
    expect(pendingModelSuggestions(Date.now())).toEqual([]);
    expect(modelSuggestionState(d1, Date.now())).toBe("none");
  });

  it("marks the unanswered transactions failed and records nothing when the model cannot be reached", async () => {
    const [d1, d2] = await insertFive();
    const { ids } = await selectModelSuggestionsNow(db, [d1, d2], MODEL_NOW_LIMIT, NOW, () => {});
    const client = new FakeClient(["fail"]);
    expect(await runModelSuggestionsNow(db, ids, jobOptions(client))).toMatchObject({
      asked: 0,
      stopped: "model-unavailable",
    });
    expect(await attemptCount()).toBe(0);
    expect(pendingModelSuggestions(Date.now())).toEqual([]);
    expect(modelSuggestionState(d1, Date.now())).toBe("failed");
    expect(modelSuggestionState(d2, Date.now())).toBe("failed");
  });

  it("clears an answered transaction and marks the rest failed when a later question fails", async () => {
    const [d1, d2] = await insertFive();
    const { ids } = await selectModelSuggestionsNow(db, [d1, d2], MODEL_NOW_LIMIT, NOW, () => {});
    const client = new FakeClient([SURE, "fail"]);
    expect(await runModelSuggestionsNow(db, ids, jobOptions(client))).toMatchObject({
      asked: 1,
      suggested: 1,
      stopped: "model-unavailable",
    });
    expect(modelSuggestionState(d2, Date.now())).toBe("none");
    expect(modelSuggestionState(d1, Date.now())).toBe("failed");
  });

  it("marks the transactions failed when its deadline passed", async () => {
    const [d1] = await insertFive();
    const { ids } = await selectModelSuggestionsNow(db, [d1], 1, NOW, () => {});
    const client = new FakeClient([SURE]);
    const result = await runModelSuggestionsNow(db, ids, jobOptions(client, AbortSignal.abort()));
    expect(result).toMatchObject({ asked: 0, stopped: "aborted" });
    expect(client.asked).toEqual([]);
    expect(await attemptCount()).toBe(0);
    expect(modelSuggestionState(d1, Date.now())).toBe("failed");
  });

  it("marks the transactions failed when its deadline passes during a question", async () => {
    const [d1] = await insertFive();
    const { ids } = await selectModelSuggestionsNow(db, [d1], 1, NOW, () => {});
    const controller = new AbortController();
    const client: ModelClient = {
      async *streamTurn() {
        controller.abort();
        throw new DOMException("Made-up abort.", "AbortError");
      },
    };
    const result = await runModelSuggestionsNow(db, ids, jobOptions(client, controller.signal));
    expect(result).toMatchObject({ asked: 0, stopped: "aborted" });
    expect(modelSuggestionState(d1, Date.now())).toBe("failed");
  });

  it("clears the mark of a transaction approved before it ran, without a question", async () => {
    const [d1] = await insertFive();
    const { ids } = await selectModelSuggestionsNow(db, [d1], 1, NOW, () => {});
    expect(modelSuggestionState(d1, NOW)).toBe("pending");
    await approve(d1);
    const client = new FakeClient([SURE]);
    expect(await runModelSuggestionsNow(db, ids, jobOptions(client))).toMatchObject({
      candidates: 0,
      asked: 0,
      stopped: null,
    });
    expect(client.asked).toEqual([]);
    expect(modelSuggestionState(d1, NOW)).toBe("none");
    expect(pendingModelSuggestions(Date.now())).toEqual([]);
  });

  it("clears a transaction approved before it ran at once, and marks only the waiting ones failed", async () => {
    const [d1, d2] = await insertFive();
    const { ids } = await selectModelSuggestionsNow(db, [d1, d2], MODEL_NOW_LIMIT, NOW, () => {});
    await approve(d2);
    const statesDuringQuestion: string[] = [];
    const client: ModelClient = {
      async *streamTurn() {
        statesDuringQuestion.push(modelSuggestionState(d2, Date.now()));
        throw new APIConnectionError({ message: "Made-up refused connection." });
      },
    };
    expect(await runModelSuggestionsNow(db, ids, jobOptions(client))).toMatchObject({
      candidates: 1,
      asked: 0,
      stopped: "model-unavailable",
    });
    expect(statesDuringQuestion).toEqual(["none"]);
    expect(modelSuggestionState(d1, Date.now())).toBe("failed");
    expect(modelSuggestionState(d2, Date.now())).toBe("none");
  });
});
