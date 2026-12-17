// A fake model for the browser tests of the chat: a `node:http` server on
// 127.0.0.1 that answers `POST /v1/messages` as the Anthropic Messages API
// streams (server-sent events `message_start`, `content_block_start`,
// `content_block_delta`, `content_block_stop`, `message_delta`,
// `message_stop`), so the app's real client, Route Handler, answer loop and
// SQL path run without a model.
//
// What it answers is scripted by a keyword of the question (the last user
// message with text that is not the hidden note of the check of an answer,
// `answerCheckNote` of `loop.ts`), by how many tool results the conversation
// already has after it, and by how many such notes came after it:
// - "wydaliśmy": waits a moment (so the page shows its step), calls
//   `run_sql` with a fixed query of `chat.category_month_totals` for
//   2026-03, then answers with text;
// - "błędem": calls `run_sql` with a column that does not exist, then the
//   corrected query, then answers;
// - "sumy": calls `month_totals` for 2026-03, then answers;
// - "rozbieżność": calls `run_sql` with the query of "wydaliśmy", then
//   answers with a made-up amount that is not in its result, the same in
//   every rewrite the check asks for, so the page gets it after the last one
//   and warns about it;
// - "popraw": calls `run_sql` with the query of "wydaliśmy", answers with a
//   made-up amount that is not in its result, and after the note of the
//   check waits a moment (so the page shows the step `check`) and answers
//   with the PLN amount copied from the result, as the note asks;
// - "środki": answers 402 with a `billing_error`, as a provider out of
//   credits does;
// - "zaproponuj": calls `propose_classification` with the category whose ID
//   the question holds and the transactions whose description starts with
//   the text the question quotes („…”), each with a `reporting_class`
//   (`business_expense` when its description holds "firma", `standard`
//   otherwise), then answers with text;
// - anything else: answers with text at once.
// A question about the category of a transaction (`buildModelRequest` of
// `src/lib/category-suggestions/model.ts`: the tool `suggest_category`, the
// user message the JSON of the transaction) is scripted by its description:
// - "Lot próbny": waits `CATEGORY_DELAY_MS` (so the page shows the mark of
//   the question), then calls `suggest_category` with the first category
//   offered, a confidence of 80 % and a short reason;
// - "Awaria modelu": waits `CATEGORY_DELAY_MS`, then answers 500;
// - anything else: answers with text at once, which the app reads as no
//   suggestion.
// `GET /calls` gives the number of requests to `/v1/messages` so far, for a
// test that checks the model was never asked. It listens on 127.0.0.1 only.
//
// Run with plain `node e2e/fake-model-server.ts`: the port comes from
// `FAKE_MODEL_PORT`. It imports only packages and relative `.ts` paths, uses
// erasable syntax only and never `import.meta`.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { z } from "zod";

/** The fixed query of the expense of March 2026 by currency, in the view `all`. */
export const MARCH_EXPENSE_QUERY = [
  "SELECT currency, sum(expense_minor) AS expense_minor",
  "FROM chat.category_month_totals",
  "WHERE view = 'all' AND month = '2026-03'",
  "GROUP BY currency",
  "ORDER BY currency",
].join("\n");

/** A query of a column the view does not have; the database refuses it. */
export const BROKEN_QUERY =
  "SELECT sum(expense) AS expense_minor FROM chat.category_month_totals WHERE month = '2026-03'";

/**
 * The query of a proposal: the transactions whose description starts with
 * `prefix` (in lower case, as the question is read), with a class per row.
 */
export function proposalQuery(prefix: string): string {
  return [
    "SELECT id,",
    "  CASE WHEN lower(description) LIKE '%firma%' THEN 'business_expense' ELSE 'standard' END",
    "    AS reporting_class",
    "FROM chat.transactions",
    `WHERE lower(description) LIKE '${prefix}%'`,
    "ORDER BY booking_date, id",
  ].join("\n");
}

/** A category ID (UUIDv7) in the question. */
const CATEGORY_ID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/;
/** The quoted start of the descriptions; letters, digits and spaces only, so it is safe in SQL. */
const QUOTED_PREFIX_PATTERN = /„([\p{L}\p{N} ]+)”/u;

/** The answer text of every script. */
export const FAKE_ANSWERS = {
  expense: "Wydatki w marcu 2026 w ujęciu łącznym są w tabeli pod odpowiedzią, osobno dla każdej waluty.",
  corrected: "Po poprawie zapytania: wydatki w marcu 2026 są w tabeli pod odpowiedzią.",
  totals: "Sumy marca 2026 w PLN są pod odpowiedzią.",
  mismatch: "Wydatki w marcu 2026 w ujęciu Łącznie wyniosły 987 654,32 zł.",
  rewritten: (amount: string) => `Wydatki w marcu 2026 w ujęciu Łącznie wyniosły ${amount}.`,
  other: "Na to pytanie fałszywy model nie ma odpowiedzi.",
  proposal: "Zapisałem propozycję. Zatwierdź ją albo odrzuć na stronie Propozycje.",
  proposalRefused: "Nie udało się zapisać propozycji.",
} as const;

/** The first step of the script "wydaliśmy" waits this long, so the page shows its step. */
const FIRST_STEP_DELAY_MS = 1_000;

/** A question about a category waits this long, so the page shows the mark of the question. */
const CATEGORY_DELAY_MS = 1_500;

/** The reason of the scripted suggestion of a category. */
export const FAKE_CATEGORY_REASON = "Opis wskazuje na tę kategorię.";

/** The start of the hidden note of the check of an answer (`answerCheckNote` of `loop.ts`). */
const CHECK_NOTE_START = "Check of your answer:";

const ContentBlockSchema = z.looseObject({
  type: z.string(),
  text: z.string().optional(),
  // The result of a tool, in a `tool_result` block.
  content: z.union([z.string(), z.array(z.looseObject({ text: z.string().optional() }))]).optional(),
});

const RequestSchema = z.looseObject({
  tools: z.array(z.looseObject({ name: z.string() })).optional(),
  messages: z.array(
    z.looseObject({
      role: z.enum(["user", "assistant"]),
      content: z.union([z.string(), z.array(ContentBlockSchema)]),
    }),
  ),
});

type FakeRequest = z.infer<typeof RequestSchema>;

type ToolCall = { name: string; input: Record<string, unknown> };

/** One turn of the fake: text, a tool call, or a refusal with an HTTP status. */
type Turn =
  | { kind: "text"; text: string; delayMs?: number }
  | { kind: "tool"; call: ToolCall; delayMs?: number }
  | { kind: "status"; status: number; body: unknown; delayMs?: number };

/**
 * The question, the number of tool results and of check notes that came
 * after it, and the content of the last tool result.
 */
function readConversation(request: FakeRequest): {
  question: string;
  toolResults: number;
  checkNotes: number;
  lastResult: string;
} {
  let question = "";
  let toolResults = 0;
  let checkNotes = 0;
  let lastResult = "";
  for (const message of request.messages) {
    if (message.role !== "user") {
      continue;
    }
    const blocks =
      typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : message.content;
    const resultBlocks = blocks.filter((block) => block.type === "tool_result");
    const results = resultBlocks.length;
    for (const block of resultBlocks) {
      lastResult =
        typeof block.content === "string"
          ? block.content
          : (block.content ?? []).map((part) => part.text ?? "").join("");
    }
    const text = blocks
      .filter((block) => block.type === "text")
      .map((block) => block.text ?? "")
      .join("\n");
    if (results === 0 && text.startsWith(CHECK_NOTE_START)) {
      checkNotes += 1;
    } else if (results === 0 && text !== "") {
      question = text;
      toolResults = 0;
      checkNotes = 0;
    } else {
      toolResults += results;
    }
  }
  return { question: question.toLowerCase(), toolResults, checkNotes, lastResult };
}

const ResultSchema = z.object({
  columns: z.array(z.string()),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))),
});

/**
 * The PLN expense of a `run_sql` result as the model reads it (text in the
 * main unit, such as "1 234,56 zł"), or a placeholder when it has none.
 */
function plnExpense(result: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(result);
  } catch {
    return "?";
  }
  const read = ResultSchema.safeParse(parsed);
  if (!read.success) {
    return "?";
  }
  const currency = read.data.columns.indexOf("currency");
  const expense = read.data.columns.indexOf("expense");
  const row = read.data.rows.find((cells) => cells[currency] === "PLN");
  return row === undefined ? "?" : String(row[expense]);
}

/**
 * The turn the script of the question plays after `toolResults` tool results
 * and `checkNotes` notes of the check.
 */
function scriptedTurn(
  question: string,
  toolResults: number,
  checkNotes: number,
  lastResult: string,
): Turn {
  if (question.includes("środki")) {
    return {
      kind: "status",
      status: 402,
      body: {
        type: "error",
        error: { type: "billing_error", message: "Made-up: the credit balance is too low." },
      },
    };
  }
  if (question.includes("błędem")) {
    const steps: Turn[] = [
      { kind: "tool", call: { name: "run_sql", input: { query: BROKEN_QUERY } } },
      { kind: "tool", call: { name: "run_sql", input: { query: MARCH_EXPENSE_QUERY } } },
      { kind: "text", text: FAKE_ANSWERS.corrected },
    ];
    return steps[Math.min(toolResults, steps.length - 1)];
  }
  if (question.includes("rozbieżność")) {
    const steps: Turn[] = [
      { kind: "tool", call: { name: "run_sql", input: { query: MARCH_EXPENSE_QUERY } } },
      { kind: "text", text: FAKE_ANSWERS.mismatch },
    ];
    return steps[Math.min(toolResults, steps.length - 1)];
  }
  if (question.includes("popraw")) {
    if (checkNotes > 0) {
      return {
        kind: "text",
        text: FAKE_ANSWERS.rewritten(plnExpense(lastResult)),
        delayMs: FIRST_STEP_DELAY_MS,
      };
    }
    const steps: Turn[] = [
      { kind: "tool", call: { name: "run_sql", input: { query: MARCH_EXPENSE_QUERY } } },
      { kind: "text", text: FAKE_ANSWERS.mismatch },
    ];
    return steps[Math.min(toolResults, steps.length - 1)];
  }
  if (question.includes("sumy")) {
    const steps: Turn[] = [
      {
        kind: "tool",
        call: {
          name: "month_totals",
          input: { from_month: "2026-03", view: "all", currency: "PLN" },
        },
      },
      { kind: "text", text: FAKE_ANSWERS.totals },
    ];
    return steps[Math.min(toolResults, steps.length - 1)];
  }
  if (question.includes("zaproponuj")) {
    const categoryId = CATEGORY_ID_PATTERN.exec(question)?.[0];
    const prefix = QUOTED_PREFIX_PATTERN.exec(question)?.[1];
    if (categoryId === undefined || prefix === undefined) {
      return { kind: "text", text: FAKE_ANSWERS.proposalRefused };
    }
    const steps: Turn[] = [
      {
        kind: "tool",
        call: {
          name: "propose_classification",
          input: { transactions_query: proposalQuery(prefix), category_id: categoryId },
        },
      },
      { kind: "text", text: FAKE_ANSWERS.proposal },
    ];
    return steps[Math.min(toolResults, steps.length - 1)];
  }
  if (question.includes("wydaliśmy")) {
    const steps: Turn[] = [
      {
        kind: "tool",
        call: { name: "run_sql", input: { query: MARCH_EXPENSE_QUERY } },
        delayMs: FIRST_STEP_DELAY_MS,
      },
      { kind: "text", text: FAKE_ANSWERS.expense },
    ];
    return steps[Math.min(toolResults, steps.length - 1)];
  }
  return { kind: "text", text: FAKE_ANSWERS.other };
}

/** The tool of a question about the category of a transaction. */
const SUGGEST_CATEGORY_TOOL = "suggest_category";

/** The fields of that question the script reads. */
const CategoryQuestionSchema = z.looseObject({
  description: z.string().nullable(),
  categories: z.array(z.looseObject({ key: z.string() })),
});

/**
 * The turn that answers a question about the category of a transaction, or
 * null when `request` is no such question.
 */
function categoryTurn(request: FakeRequest): Turn | null {
  if (!(request.tools ?? []).some((tool) => tool.name === SUGGEST_CATEGORY_TOOL)) {
    return null;
  }
  const content = request.messages.find((message) => message.role === "user")?.content;
  let question: unknown;
  try {
    question = typeof content === "string" ? JSON.parse(content) : undefined;
  } catch {
    question = undefined;
  }
  const read = CategoryQuestionSchema.safeParse(question);
  const description = read.success ? (read.data.description ?? "") : "";
  if (read.success && description.includes("Lot próbny")) {
    const [first] = read.data.categories;
    return {
      kind: "tool",
      call: {
        name: SUGGEST_CATEGORY_TOOL,
        input: { category: first?.key ?? null, confidenceBps: 8000, reason: FAKE_CATEGORY_REASON },
      },
      delayMs: CATEGORY_DELAY_MS,
    };
  }
  if (description.includes("Awaria modelu")) {
    return {
      kind: "status",
      status: 500,
      body: { type: "error", error: { type: "api_error", message: "Made-up: the model failed." } },
      delayMs: CATEGORY_DELAY_MS,
    };
  }
  return { kind: "text", text: FAKE_ANSWERS.other };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function writeEvent(response: ServerResponse, event: { type: string } & Record<string, unknown>) {
  response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

/** Streams one assistant message: its text in pieces, or one tool call. */
async function streamTurn(
  response: ServerResponse,
  turn: Extract<Turn, { kind: "text" | "tool" }>,
  number: number,
): Promise<void> {
  response.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  writeEvent(response, {
    type: "message_start",
    message: {
      id: `msg_fake_${number}`,
      type: "message",
      role: "assistant",
      model: "fake",
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 0 },
    },
  });
  if (turn.delayMs !== undefined) {
    await sleep(turn.delayMs);
  }
  if (turn.kind === "text") {
    writeEvent(response, {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    });
    // In words, so the page receives the text in more than one piece.
    for (const piece of turn.text.match(/\S+\s*/g) ?? []) {
      writeEvent(response, {
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: piece },
      });
      await sleep(10);
    }
  } else {
    writeEvent(response, {
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: `toolu_fake_${number}`, name: turn.call.name, input: {} },
    });
    writeEvent(response, {
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: JSON.stringify(turn.call.input) },
    });
  }
  writeEvent(response, { type: "content_block_stop", index: 0 });
  writeEvent(response, {
    type: "message_delta",
    delta: { stop_reason: turn.kind === "text" ? "end_turn" : "tool_use", stop_sequence: null },
    usage: { output_tokens: 1 },
  });
  writeEvent(response, { type: "message_stop" });
  response.end();
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export type FakeModelServer = { url: string; close: () => Promise<void> };

/** Starts the fake model on 127.0.0.1 at `port` (0 for any free port). */
export function startFakeModelServer(options: { port: number }): Promise<FakeModelServer> {
  let calls = 0;
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (request.method === "GET" && path === "/calls") {
      sendJson(response, 200, { calls });
      return;
    }
    if (request.method !== "POST" || path !== "/v1/messages") {
      sendJson(response, 404, { type: "error", error: { type: "not_found_error", message: "Not found." } });
      return;
    }
    calls += 1;
    const number = calls;
    readBody(request)
      .then(async (body) => {
        const parsed = RequestSchema.safeParse(body);
        if (!parsed.success) {
          sendJson(response, 400, {
            type: "error",
            error: { type: "invalid_request_error", message: "The request is not a Messages request." },
          });
          return;
        }
        const { question, toolResults, checkNotes, lastResult } = readConversation(parsed.data);
        const turn =
          categoryTurn(parsed.data) ?? scriptedTurn(question, toolResults, checkNotes, lastResult);
        if (turn.kind === "status") {
          if (turn.delayMs !== undefined) {
            await sleep(turn.delayMs);
          }
          sendJson(response, turn.status, turn.body);
          return;
        }
        await streamTurn(response, turn, number);
      })
      .catch(() => {
        if (!response.headersSent) {
          sendJson(response, 500, { type: "error", error: { type: "api_error", message: "Failed." } });
        } else {
          response.end();
        }
      });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise<void>((done, fail) => {
            server.closeAllConnections();
            server.close((error) => (error ? fail(error) : done()));
          }),
      });
    });
  });
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

/** Started as a script: reads the port and serves until stopped. */
function main(): void {
  const port = Number(process.env.FAKE_MODEL_PORT ?? "");
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    fail("FAKE_MODEL_PORT must be a port number from 1024 to 65535.");
  }
  startFakeModelServer({ port }).then(
    (server) => {
      process.stdout.write(`Fake model at ${server.url}\n`);
      const stop = () => {
        server.close().finally(() => process.exit(0));
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    },
    () => fail(`The fake model cannot listen on 127.0.0.1:${port}.`),
  );
}

if (/fake-model-server\.ts$/.test(process.argv[1] ?? "")) {
  main();
}
