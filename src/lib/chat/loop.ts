// The answer to one question: model turns and tool calls in turn, within the
// limits of `limits.ts`, as a stream of events for the page (`events.ts`).
//
// - The question waits its turn in the model queue (one model job per
//   process) and hears its place in the line; with a gate across processes
//   (`gpu-lock.ts`) it then waits for the model to be free of the other
//   process too, and hears once that the model is busy in the background
//   (`busy`). The whole answer, all its turns, is one job of the queue, so the
//   bank scheduler waits for a whole answer and the chat for one question of
//   the scheduler.
// - The model gets the system prompt (`prompt.ts`), the earlier questions and
//   answers of the conversation as text only (tool calls of earlier answers
//   are not sent again), and the question.
// - Each turn streams its text as it comes. Its tool calls run one after the
//   other (`tools.ts`: a query, the month totals, or a proposal, which emits
//   a `proposal` event), and their results go back to the model in the next
//   turn. After `CHAT_MAX_TOOL_CALLS` calls the model is asked once more, for
//   an answer without tools.
// - A question may take `CHAT_QUESTION_TIMEOUT_MS` once it has the model
//   (`time-limit`); one model turn may take the model setting's `timeoutMs`
//   (`model-unavailable`, from the client).
// - When the signal aborts (the page stopped reading), the answer ends with
//   no further event.
//
// Nothing of the question, the queries or the results is logged; a failure
// logs its code only.
//
// `answerQuestion` gives the loop its system prompt and tools from the
// database; `runAnswerLoop` is the loop itself, with both given, so it is
// tested with a scripted model and scripted tools. Takes its pools, handles
// and client as parameters and imports only packages and relative `.ts`
// paths, so tests and scripts load it directly.

import type pg from "pg";

import { dayInWarsaw } from "../dates/day.ts";
import type {
  ModelClient,
  ModelMessage,
  ModelToolResultBlock,
  ModelTurnMessage,
} from "../model/client.ts";
import { classifyModelError } from "../model/errors.ts";
import {
  type ModelGate,
  ModelGateTimeoutError,
  modelQueue,
  type ModelQueue,
} from "../model/queue.ts";
import { listReportingCurrencies } from "../reporting/month-totals.ts";
import {
  type ChatErrorCode,
  type ChatEvent,
  type ChatHistoryMessage,
  ChatRequestSchema,
} from "./events.ts";
import { CHAT_MAX_TOOL_CALLS, CHAT_QUESTION_TIMEOUT_MS, CHAT_TURN_MAX_TOKENS } from "./limits.ts";
import { buildSystemPrompt } from "./prompt.ts";
import { describeChatSchema } from "./schema-description.ts";
import {
  CHAT_TOOLS,
  type ChatToolOutcome,
  type OwnerDb,
  runChatTool,
  toolStep,
} from "./tools.ts";

export type AnswerQuestionOptions = {
  client: ModelClient;
  /** The pool of the chat role, which runs the model's queries. */
  chatPool: pg.Pool;
  ownerDb: OwnerDb;
  /** The name of the configured model, stored with a proposal it makes. */
  modelName: string;
  history: ChatHistoryMessage[];
  question: string;
  signal?: AbortSignal;
  /** The model queue; the one of the process unless a test gives its own. */
  queue?: ModelQueue;
  /** The gate across processes the answer passes once its turn has come; none in tests without a database. */
  gate?: ModelGate;
  /** The moment the question is asked, for today's date in the prompt. */
  now?: Date;
  /** The time limit of the question once it has the model. */
  timeLimitMs?: number;
};

/** Runs a tool call of the model; `runChatTool` with the pools of the question. */
export type ToolRunner = (name: string, input: unknown, signal: AbortSignal) => Promise<ChatToolOutcome>;

/** The loop without the database: the system prompt and the tools are given. */
export type AnswerLoopOptions = Pick<
  AnswerQuestionOptions,
  "client" | "history" | "question" | "signal" | "queue" | "gate" | "timeLimitMs"
> & {
  /** The system prompt, made once the question has the model. */
  systemPrompt: () => Promise<string>;
  runTool: ToolRunner;
};

/** What the model is told when it has used every tool call of the question. */
const TOOL_LIMIT_NOTE =
  "You have used every tool call for this question. Answer now with what you have, without calling tools.";

/** A failure of the model client, so it is told apart from a database failure. */
class ModelTurnError extends Error {
  constructor(cause: unknown) {
    super("The model turn failed.", { cause });
    this.name = "ModelTurnError";
  }
}

/** An answer without text at its end. */
class EmptyAnswerError extends Error {
  constructor() {
    super("The model gave no answer.");
    this.name = "EmptyAnswerError";
  }
}

/**
 * The conversation as the model gets it: the earlier messages as text, then
 * the question; it starts with a question, and two messages of one role in a
 * row become one.
 */
function conversation(history: ChatHistoryMessage[], question: string): ModelMessage[] {
  const messages: { role: "user" | "assistant"; content: string }[] = [];
  for (const { role, text } of [...history, { role: "user" as const, text: question }]) {
    const last = messages.at(-1);
    if (last === undefined && role === "assistant") {
      continue;
    }
    if (last?.role === role) {
      last.content = `${last.content}\n\n${text}`;
    } else {
      messages.push({ role, content: text });
    }
  }
  return messages;
}

/** Events pushed by the work, read by the generator in order. */
class EventChannel {
  readonly #items: ChatEvent[] = [];
  #closed = false;
  #wake: (() => void) | undefined;

  push(event: ChatEvent): void {
    if (!this.#closed) {
      this.#items.push(event);
      this.#wake?.();
    }
  }

  close(): void {
    this.#closed = true;
    this.#wake?.();
  }

  async *drain(): AsyncGenerator<ChatEvent> {
    for (;;) {
      const item = this.#items.shift();
      if (item !== undefined) {
        yield item;
        continue;
      }
      if (this.#closed) {
        return;
      }
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
      this.#wake = undefined;
    }
  }
}

type Emit = (event: ChatEvent) => void;

/**
 * Streams one model turn: emits its text (with the step `answer` before the
 * first piece), or the text of its message when none was streamed, and
 * returns its whole message.
 */
async function streamTurn(
  client: ModelClient,
  request: Parameters<ModelClient["streamTurn"]>[0],
  emit: Emit,
): Promise<ModelTurnMessage & { hasText: boolean }> {
  let hasText = false;
  try {
    for await (const event of client.streamTurn(request)) {
      if (event.type === "text") {
        if (event.delta === "") {
          continue;
        }
        if (!hasText) {
          emit({ type: "step", kind: "answer" });
          hasText = true;
        }
        emit({ type: "text", delta: event.delta });
      } else {
        // A client that streamed no text still has the text in its message.
        const text = event.content.map((block) => (block.type === "text" ? block.text : "")).join("");
        if (!hasText && text !== "") {
          emit({ type: "step", kind: "answer" });
          emit({ type: "text", delta: text });
          hasText = true;
        }
        return { content: event.content, stopReason: event.stopReason, hasText };
      }
    }
  } catch (error) {
    throw new ModelTurnError(error);
  }
  throw new ModelTurnError(new Error("The model turn ended without a message."));
}

/** The turns and tool calls of one question, once it has the model. */
async function answer(
  options: AnswerLoopOptions & { history: ChatHistoryMessage[]; question: string },
  signal: AbortSignal,
  emit: Emit,
): Promise<void> {
  const { client, runTool } = options;
  const system = await options.systemPrompt();
  signal.throwIfAborted();
  const messages = conversation(options.history, options.question);

  let toolCalls = 0;
  let answered = false;
  for (;;) {
    const final = toolCalls >= CHAT_MAX_TOOL_CALLS;
    emit({ type: "step", kind: "model" });
    const turn = await streamTurn(
      client,
      {
        system,
        messages,
        tools: CHAT_TOOLS,
        toolChoice: final ? "none" : "auto",
        maxTokens: CHAT_TURN_MAX_TOKENS,
        signal,
      },
      emit,
    );
    signal.throwIfAborted();
    answered ||= turn.hasText;
    const toolUses = turn.content.filter((block) => block.type === "tool_use");
    if (final || toolUses.length === 0) {
      if (!answered) {
        throw new EmptyAnswerError();
      }
      emit({ type: "done" });
      return;
    }

    messages.push({ role: "assistant", content: turn.content });
    const results: ModelToolResultBlock[] = [];
    for (const use of toolUses) {
      if (toolCalls >= CHAT_MAX_TOOL_CALLS) {
        results.push({
          type: "tool_result",
          tool_use_id: use.id,
          content: "The tool call limit is reached; this call was not run.",
          is_error: true,
        });
        continue;
      }
      toolCalls += 1;
      const step = toolStep(use.name);
      if (step !== undefined) {
        emit({ type: "step", kind: step });
      }
      const outcome = await runTool(use.name, use.input, signal);
      signal.throwIfAborted();
      outcome.events.forEach(emit);
      results.push({
        type: "tool_result",
        tool_use_id: use.id,
        content: outcome.content,
        ...(outcome.isError ? { is_error: true } : {}),
      });
    }
    messages.push({
      role: "user",
      content:
        toolCalls >= CHAT_MAX_TOOL_CALLS
          ? [...results, { type: "text", text: TOOL_LIMIT_NOTE }]
          : results,
    });
  }
}

/** The code of a failure, from the model client or anything else. */
function failureCode(error: unknown): ChatErrorCode {
  // The model stayed busy with the other process past the limit of waiting.
  if (error instanceof ModelGateTimeoutError) {
    return "model-unavailable";
  }
  if (!(error instanceof ModelTurnError)) {
    return "failed";
  }
  const code = classifyModelError(error.cause);
  return code === "model-failed" ? "failed" : code;
}

/** Runs the question in the queue and emits its events; never throws. */
async function run(
  options: AnswerLoopOptions,
  signal: AbortSignal,
  emit: Emit,
): Promise<void> {
  const request = ChatRequestSchema.safeParse({
    question: options.question,
    history: options.history,
  });
  if (!request.success) {
    console.error("Chat answer refused: the question or the conversation is not valid.");
    emit({ type: "error", code: "failed" });
    return;
  }

  const queue = options.queue ?? modelQueue;
  let deadline: AbortSignal | undefined;
  try {
    await queue.run(
      () => {
        deadline = AbortSignal.timeout(options.timeLimitMs ?? CHAT_QUESTION_TIMEOUT_MS);
        return answer({ ...options, ...request.data }, AbortSignal.any([signal, deadline]), emit);
      },
      {
        signal,
        onWaiting: (position) => emit({ type: "queued", position }),
        gate: options.gate,
        onGateBusy: () => emit({ type: "busy" }),
      },
    );
  } catch (error) {
    if (signal.aborted) {
      return;
    }
    const code = deadline?.aborted === true ? "time-limit" : failureCode(error);
    console.error(`Chat answer failed: ${code}`);
    emit({ type: "error", code });
  }
}

/**
 * The events of the answer to `question`, with the system prompt and the
 * tools given: `queued` while it waits for the model in this process and
 * `busy` while another process holds it, then `step`, `text`,
 * `query` and `totals` events, and `done` or one `error` at the end. Nothing
 * follows an abort of `signal`, and stopping to read the events aborts the
 * answer.
 */
export async function* runAnswerLoop(options: AnswerLoopOptions): AsyncGenerator<ChatEvent> {
  if (options.signal?.aborted === true) {
    return;
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener("abort", onAbort, { once: true });

  const channel = new EventChannel();
  const work = run(options, controller.signal, (event) => channel.push(event)).finally(() =>
    channel.close(),
  );
  try {
    yield* channel.drain();
    await work;
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    controller.abort();
  }
}

/**
 * The events of the answer to `question` (see `runAnswerLoop`), with the
 * system prompt made from the views of `chat` and the currencies of the
 * accounts, and the tools on `chatPool` and `ownerDb` (a proposal stored
 * with `modelName`). The `accepted` event
 * and the checks of the configuration belong to the caller.
 */
export function answerQuestion(options: AnswerQuestionOptions): AsyncGenerator<ChatEvent> {
  const { chatPool, ownerDb, modelName } = options;
  return runAnswerLoop({
    ...options,
    systemPrompt: async () => {
      const [description, currencies] = await Promise.all([
        describeChatSchema(chatPool),
        listReportingCurrencies(ownerDb),
      ]);
      return buildSystemPrompt(description, dayInWarsaw(options.now ?? new Date()), currencies);
    },
    runTool: (name, input, signal) =>
      runChatTool(name, input, { chatPool, ownerDb, modelName, signal }),
  });
}
