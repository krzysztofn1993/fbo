// The answer loop with a scripted model and scripted tools: no model and no
// database. Each test scripts the turns of the model and checks the events
// the page gets and what the model is sent back.

import { APIError } from "@anthropic-ai/sdk";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";

import { type ChatEvent, ChatEventSchema } from "@/lib/chat/events";
import { CHAT_MAX_TOOL_CALLS } from "@/lib/chat/limits";
import { type AnswerLoopOptions, runAnswerLoop, type ToolRunner } from "@/lib/chat/loop";
import { type ChatToolOutcome, runChatTool, type OwnerDb } from "@/lib/chat/tools";
import type {
  ModelClient,
  ModelMessage,
  ModelToolUseBlock,
  ModelTurnEvent,
  ModelTurnRequest,
} from "@/lib/model/client";
import { type ModelGate, ModelGateTimeoutError, ModelQueue } from "@/lib/model/queue";

type ScriptedTurn =
  | { text?: string[]; tools?: { name: string; input: unknown }[] }
  | ((request: ModelTurnRequest) => AsyncIterable<ModelTurnEvent>);

type SeenRequest = { system: string; messages: ModelMessage[]; toolChoice?: string; signal?: AbortSignal };

/** A model that plays its turns in order and remembers what it was sent. */
class ScriptedClient implements ModelClient {
  readonly requests: SeenRequest[] = [];
  readonly #turns: ScriptedTurn[];
  #nextId = 1;

  constructor(turns: ScriptedTurn[]) {
    this.#turns = [...turns];
  }

  async *streamTurn(request: ModelTurnRequest): AsyncGenerator<ModelTurnEvent> {
    this.requests.push({
      system: request.system,
      messages: structuredClone(request.messages),
      toolChoice: request.toolChoice,
      signal: request.signal,
    });
    const turn = this.#turns.shift();
    if (turn === undefined) {
      throw new Error("The script has no more turns.");
    }
    if (typeof turn === "function") {
      yield* turn(request);
      return;
    }
    for (const delta of turn.text ?? []) {
      yield { type: "text", delta };
    }
    const toolUses: ModelToolUseBlock[] = (turn.tools ?? []).map(({ name, input }) => ({
      type: "tool_use",
      id: `call-${this.#nextId++}`,
      name,
      input,
    }));
    const text = (turn.text ?? []).join("");
    yield {
      type: "message",
      content: [...(text === "" ? [] : [{ type: "text" as const, text }]), ...toolUses],
      stopReason: toolUses.length > 0 ? "tool_use" : "end_turn",
    };
  }
}

const QUESTION = "Ile wydaliśmy w marcu 2026?";

/** A query result as the page gets it, for a made-up query. */
function queryOutcome(sql: string, rows: (string | number)[][] = [["PLN", "12345"]]): ChatToolOutcome {
  return {
    events: [
      { type: "query", sql, columns: ["currency", "expense_minor"], rows, rowCount: rows.length, truncated: false },
    ],
    content: JSON.stringify({ columns: ["currency", "expense_minor"], rows }),
    isError: false,
  };
}

function queryError(sql: string, error: string): ChatToolOutcome {
  return {
    events: [{ type: "query", sql, columns: [], rows: [], rowCount: 0, truncated: false, error }],
    content: `The query failed: ${error}`,
    isError: true,
  };
}

function options(
  client: ModelClient,
  runTool: ToolRunner,
  more: Partial<AnswerLoopOptions> = {},
): AnswerLoopOptions {
  return {
    client,
    history: [],
    question: QUESTION,
    systemPrompt: async () => "Made-up system prompt.",
    runTool,
    queue: new ModelQueue(),
    ...more,
  };
}

async function collect(events: AsyncIterable<ChatEvent>): Promise<ChatEvent[]> {
  const seen: ChatEvent[] = [];
  for await (const event of events) {
    // Every event is one the page can parse.
    expect(ChatEventSchema.parse(event)).toEqual(event);
    seen.push(event);
  }
  return seen;
}

/** The events without the payload of queries and text, to compare their order. */
function kinds(events: ChatEvent[]): string[] {
  return events.map((event) => (event.type === "step" ? `step:${event.kind}` : event.type));
}

function lastUserContent(request: SeenRequest): unknown {
  const last = request.messages.at(-1);
  if (last?.role !== "user") {
    throw new Error("The last message is not the user's.");
  }
  return last.content;
}

/** Pools that fail the test when a tool reaches the database. */
const unusedContext = {
  chatPool: {} as pg.Pool,
  ownerDb: {} as OwnerDb,
  modelName: "model 1",
};

describe("runAnswerLoop", () => {
  it("runs a query, then streams the answer", async () => {
    const sql = "SELECT currency, sum(expense_minor) AS expense_minor FROM category_month_totals";
    const client = new ScriptedClient([
      { tools: [{ name: "run_sql", input: { query: sql } }] },
      { text: ["W marcu 2026 ", "wydaliście 123,45 PLN."] },
    ]);
    const runTool = vi.fn<ToolRunner>(async () => queryOutcome(sql));

    const events = await collect(
      runAnswerLoop(
        options(client, runTool, {
          history: [
            { role: "user", text: "Pytanie 1" },
            { role: "assistant", text: "Odpowiedź 1" },
          ],
        }),
      ),
    );

    expect(kinds(events)).toEqual([
      "step:model",
      "step:query",
      "query",
      "step:model",
      "step:answer",
      "text",
      "text",
      "done",
    ]);
    expect(events.filter((event) => event.type === "text").map((event) => event.delta)).toEqual([
      "W marcu 2026 ",
      "wydaliście 123,45 PLN.",
    ]);
    expect(runTool).toHaveBeenCalledWith("run_sql", { query: sql }, expect.any(AbortSignal));

    const [first, second] = client.requests;
    expect(first.system).toBe("Made-up system prompt.");
    expect(first.toolChoice).toBe("auto");
    expect(first.messages).toEqual([
      { role: "user", content: "Pytanie 1" },
      { role: "assistant", content: "Odpowiedź 1" },
      { role: "user", content: QUESTION },
    ]);
    expect(second.messages.at(-2)).toEqual({
      role: "assistant",
      content: [{ type: "tool_use", id: "call-1", name: "run_sql", input: { query: sql } }],
    });
    expect(lastUserContent(second)).toEqual([
      { type: "tool_result", tool_use_id: "call-1", content: queryOutcome(sql).content },
    ]);
  });

  it("sends earlier messages as one conversation that starts with a question", async () => {
    const client = new ScriptedClient([{ text: ["Odpowiedź"] }]);
    await collect(
      runAnswerLoop(
        options(client, vi.fn<ToolRunner>(), {
          history: [
            { role: "assistant", text: "Odpowiedź 0" },
            { role: "user", text: "Pytanie 1" },
            { role: "user", text: "Pytanie 2" },
          ],
        }),
      ),
    );
    expect(client.requests[0].messages).toEqual([
      { role: "user", content: `Pytanie 1\n\nPytanie 2\n\n${QUESTION}` },
    ]);
  });

  it("gives a query error back to the model, which corrects its query", async () => {
    const wrong = "SELECT expense FROM category_month_totals";
    const right = "SELECT expense_minor FROM category_month_totals";
    const client = new ScriptedClient([
      { tools: [{ name: "run_sql", input: { query: wrong } }] },
      { text: ["Poprawiam zapytanie."], tools: [{ name: "run_sql", input: { query: right } }] },
      { text: ["Wydatki: 123,45 PLN."] },
    ]);
    const runTool = vi.fn<ToolRunner>(async (_, input) => {
      const { query } = input as { query: string };
      return query === wrong
        ? queryError(query, 'column "expense" does not exist')
        : queryOutcome(query);
    });

    const events = await collect(runAnswerLoop(options(client, runTool)));

    const queries = events.filter((event) => event.type === "query");
    expect(queries.map((event) => [event.sql, event.error])).toEqual([
      [wrong, 'column "expense" does not exist'],
      [right, undefined],
    ]);
    expect(events.at(-1)).toEqual({ type: "done" });
    expect(lastUserContent(client.requests[1])).toEqual([
      {
        type: "tool_result",
        tool_use_id: "call-1",
        content: 'The query failed: column "expense" does not exist',
        is_error: true,
      },
    ]);
  });

  it("stops the tool calls at the limit and asks for an answer without tools", async () => {
    const call = { name: "run_sql", input: { query: "SELECT 1" } };
    const client = new ScriptedClient([
      { tools: [call, call, call] },
      { tools: [call, call, call] },
      { tools: [call, call, call] },
      // Asked for an answer without tools, the model still tries one: it is not run.
      { text: ["Odpowiedź z tym, co mam."], tools: [call] },
    ]);
    const runTool = vi.fn<ToolRunner>(async () => queryOutcome("SELECT 1"));

    const events = await collect(runAnswerLoop(options(client, runTool)));

    expect(runTool).toHaveBeenCalledTimes(CHAT_MAX_TOOL_CALLS);
    expect(events.filter((event) => event.type === "query")).toHaveLength(CHAT_MAX_TOOL_CALLS);
    expect(events.at(-1)).toEqual({ type: "done" });
    expect(client.requests.map((request) => request.toolChoice)).toEqual([
      "auto",
      "auto",
      "auto",
      "none",
    ]);
    const lastResults = lastUserContent(client.requests[3]) as { type: string; is_error?: boolean }[];
    expect(lastResults.map((block) => [block.type, block.is_error ?? false])).toEqual([
      ["tool_result", false],
      ["tool_result", false],
      ["tool_result", true],
      ["text", false],
    ]);
    expect(JSON.stringify(lastResults)).toContain("tool call limit");
  });

  it("refuses an invalid tool input and lets the model try again", async () => {
    const client = new ScriptedClient([
      {
        tools: [
          { name: "run_sql", input: { sql: "SELECT 1" } },
          { name: "month_totals", input: { from_month: "2026-13", view: "everything" } },
          { name: "month_totals", input: { from_month: "2026-03", to_month: "2026-01", view: "all" } },
          { name: "drop_table", input: {} },
        ],
      },
      { text: ["Nie udało się policzyć."] },
    ]);
    // The real tools: a refused input never reaches the database.
    const runTool: ToolRunner = (name, input, signal) =>
      runChatTool(name, input, { ...unusedContext, signal });

    const events = await collect(runAnswerLoop(options(client, runTool)));

    expect(kinds(events)).toEqual([
      "step:model",
      "step:query",
      "step:totals",
      "step:totals",
      "step:model",
      "step:answer",
      "text",
      "done",
    ]);
    const results = lastUserContent(client.requests[1]) as {
      content: string;
      is_error?: boolean;
    }[];
    expect(results.every((result) => result.is_error === true)).toBe(true);
    expect(results[0].content).toMatch(/^The input of run_sql is not valid: query: /);
    expect(results[1].content).toMatch(/from_month: .*; view: /);
    expect(results[2].content).toContain("to_month: to_month must not be before from_month.");
    expect(results[3].content).toBe("There is no tool drop_table; use run_sql, month_totals or propose_classification.");
  });

  it("ends without a further event when the signal aborts", async () => {
    const controller = new AbortController();
    let seenSignal: AbortSignal | undefined;
    const client = new ScriptedClient([
      async function* (request) {
        seenSignal = request.signal;
        yield { type: "text", delta: "Zaczynam" };
        await new Promise((_, reject) => {
          request.signal?.addEventListener("abort", () => reject(new Error("Made-up abort.")));
        });
      },
    ]);
    const queue = new ModelQueue();
    const events: ChatEvent[] = [];
    for await (const event of runAnswerLoop(
      options(client, vi.fn<ToolRunner>(), { signal: controller.signal, queue }),
    )) {
      events.push(event);
      if (event.type === "text") {
        controller.abort();
      }
    }

    expect(kinds(events)).toEqual(["step:model", "step:answer", "text"]);
    expect(seenSignal?.aborted).toBe(true);
    // The queue is free again.
    expect(await queue.run(async () => "next")).toBe("next");
  });

  it("aborts the answer when the page stops reading", async () => {
    let seenSignal: AbortSignal | undefined;
    const client = new ScriptedClient([
      async function* (request) {
        seenSignal = request.signal;
        yield { type: "text", delta: "Zaczynam" };
        await new Promise(() => {});
      },
    ]);
    for await (const event of runAnswerLoop(options(client, vi.fn<ToolRunner>()))) {
      if (event.type === "text") {
        break;
      }
    }
    expect(seenSignal?.aborted).toBe(true);
  });

  it("runs two questions one after the other in the queue", async () => {
    const queue = new ModelQueue();
    const log: string[] = [];
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = new ScriptedClient([
      async function* () {
        log.push("first starts");
        await released;
        log.push("first answers");
        yield { type: "message", content: [{ type: "text", text: "Pierwsza" }], stopReason: "end_turn" };
      },
    ]);
    const second = new ScriptedClient([
      async function* () {
        log.push("second starts");
        yield { type: "message", content: [{ type: "text", text: "Druga" }], stopReason: "end_turn" };
      },
    ]);

    // The scripted turns stream no text, so the answers come from the messages.
    const firstEvents = collect(runAnswerLoop(options(first, vi.fn<ToolRunner>(), { queue })));
    const secondEvents: ChatEvent[] = [];
    const secondDone = (async () => {
      for await (const event of runAnswerLoop(options(second, vi.fn<ToolRunner>(), { queue }))) {
        secondEvents.push(event);
        if (event.type === "queued") {
          log.push(`second waits at ${event.position}`);
          release();
        }
      }
    })();
    await Promise.all([firstEvents, secondDone]);

    expect(log).toEqual(["first starts", "second waits at 1", "first answers", "second starts"]);
    expect((await firstEvents).at(-1)).toEqual({ type: "done" });
    expect(kinds(secondEvents)[0]).toBe("queued");
  });

  it("names a failure of the model", async () => {
    const client = new ScriptedClient([
      async function* () {
        yield* [];
        throw APIError.generate(
          402,
          { type: "error", error: { type: "billing_error", message: "Made-up message." } },
          undefined,
          new Headers(),
        );
      },
    ]);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const events = await collect(runAnswerLoop(options(client, vi.fn<ToolRunner>())));
    expect(events.at(-1)).toEqual({ type: "error", code: "out-of-credits" });
    expect(log).toHaveBeenCalledWith("Chat answer failed: out-of-credits");
    log.mockRestore();
  });

  it("gives any other failure as failed, and logs no question", async () => {
    const client = new ScriptedClient([{ tools: [{ name: "run_sql", input: { query: "SELECT 1" } }] }]);
    const runTool = vi.fn<ToolRunner>(async () => {
      throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const events = await collect(runAnswerLoop(options(client, runTool)));
    // A database that cannot be reached is no unavailable model.
    expect(events.at(-1)).toEqual({ type: "error", code: "failed" });
    expect(JSON.stringify(log.mock.calls)).not.toContain(QUESTION);
    log.mockRestore();
  });

  it("stops at the time limit of the question", async () => {
    const client = new ScriptedClient([
      async function* (request) {
        yield { type: "text", delta: "Zaczynam" };
        await new Promise((_, reject) => {
          request.signal?.addEventListener("abort", () => reject(new Error("Made-up abort.")));
        });
      },
    ]);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const events = await collect(
      runAnswerLoop(options(client, vi.fn<ToolRunner>(), { timeLimitMs: 20 })),
    );
    expect(events.at(-1)).toEqual({ type: "error", code: "time-limit" });
    log.mockRestore();
  });

  it("refuses a question over the limit without asking the model", async () => {
    const client = new ScriptedClient([]);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const events = await collect(
      runAnswerLoop(options(client, vi.fn<ToolRunner>(), { question: "x".repeat(2_001) })),
    );
    expect(events).toEqual([{ type: "error", code: "failed" }]);
    expect(client.requests).toEqual([]);
    log.mockRestore();
  });
});

describe("runAnswerLoop with a gate across processes", () => {
  it("says the model is busy in the background, then answers once the gate lets it", async () => {
    let openGate = () => {};
    let freed = 0;
    const gate: ModelGate = {
      async acquire(_signal, onBusy) {
        onBusy?.();
        await new Promise<void>((resolve) => {
          openGate = resolve;
        });
        return async () => {
          freed += 1;
        };
      },
    };
    const client = new ScriptedClient([{ text: ["Odpowiedź"] }]);
    const events: ChatEvent[] = [];
    for await (const event of runAnswerLoop(options(client, vi.fn<ToolRunner>(), { gate }))) {
      events.push(event);
      if (event.type === "busy") {
        expect(client.requests).toEqual([]);
        openGate();
      }
    }
    expect(kinds(events)).toEqual(["busy", "step:model", "step:answer", "text", "done"]);
    expect(freed).toBe(1);
  });

  it("ends with the model unavailable when the other process holds it too long", async () => {
    const gate: ModelGate = {
      async acquire(_signal, onBusy) {
        onBusy?.();
        throw new ModelGateTimeoutError();
      },
    };
    const client = new ScriptedClient([]);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const events = await collect(runAnswerLoop(options(client, vi.fn<ToolRunner>(), { gate })));
    expect(events).toEqual([{ type: "busy" }, { type: "error", code: "model-unavailable" }]);
    expect(client.requests).toEqual([]);
    log.mockRestore();
  });
});
