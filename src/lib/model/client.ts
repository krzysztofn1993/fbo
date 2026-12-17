// The one client of the model, in the Anthropic Messages format, which the
// model server of the home network speaks (its setting in `config.ts`). Every
// request carries the temperature of the setting, which a provider that
// refuses the field could not take; the home-network guard keeps such a
// provider out of reach. `ModelClient` is the small part of the format the
// chat uses: one streamed turn with text and tool calls. The loop and its
// tests depend on this interface only, so a scripted client stands in for the
// model.
//
// Loaded by plain `node` scripts and tests, so it imports only packages and
// relative `.ts` paths.

import Anthropic, { APIConnectionTimeoutError } from "@anthropic-ai/sdk";

import type { ModelConfig } from "./config.ts";

export type ModelTextBlock = { type: "text"; text: string };

export type ModelToolUseBlock = { type: "tool_use"; id: string; name: string; input: unknown };

export type ModelToolResultBlock = {
  type: "tool_result";
  tool_use_id: string;
  content: string;
  is_error?: boolean;
};

export type ModelMessage =
  | { role: "user"; content: string | (ModelTextBlock | ModelToolResultBlock)[] }
  | { role: "assistant"; content: string | (ModelTextBlock | ModelToolUseBlock)[] };

/** A tool the model may call; `input_schema` is a JSON schema of an object. */
export type ModelTool = {
  name: string;
  description: string;
  input_schema: { type: "object"; [key: string]: unknown };
};

export type ModelTurnRequest = {
  system: string;
  messages: ModelMessage[];
  tools: ModelTool[];
  /** `none` asks for an answer without tool calls; the tools stay described. */
  toolChoice?: "auto" | "none";
  maxTokens: number;
  signal?: AbortSignal;
};

/** The whole assistant message of a turn: its text and its tool calls. */
export type ModelTurnMessage = {
  content: (ModelTextBlock | ModelToolUseBlock)[];
  /** Why the model stopped, such as `end_turn`, `tool_use` or `max_tokens`. */
  stopReason: string | null;
};

export type ModelTurnEvent = { type: "text"; delta: string } | ({ type: "message" } & ModelTurnMessage);

export interface ModelClient {
  /**
   * One turn of the model: yields the text as it arrives, then the whole
   * assistant message once, last. Throws the provider's error on a failure
   * (`classifyModelError` reads it) and stops when `signal` aborts.
   */
  streamTurn(request: ModelTurnRequest): AsyncIterable<ModelTurnEvent>;
}

// Ollama takes any key; the SDK needs one, and an explicit one keeps it from
// looking for credentials in the environment or in files.
const LOCAL_MODEL_KEY = "local-model";

/** Text and tool calls of an assistant message; other blocks (thinking) are left out. */
function turnContent(content: Anthropic.ContentBlock[]): ModelTurnMessage["content"] {
  const blocks: ModelTurnMessage["content"] = [];
  for (const block of content) {
    if (block.type === "text") {
      blocks.push({ type: "text", text: block.text });
    } else if (block.type === "tool_use") {
      blocks.push({ type: "tool_use", id: block.id, name: block.name, input: block.input });
    }
  }
  return blocks;
}

/**
 * The model of `config` through `@anthropic-ai/sdk`. A turn may take
 * `config.timeoutMs` in all, its streamed answer included; after that it
 * throws a connection timeout, which `classifyModelError` maps to an
 * unavailable model. The SDK does not retry, so the limit holds. A redirect
 * is refused, not followed: `assertLocalModel` checked the address of
 * `MODEL_BASE_URL`, and a redirect could lead the data anywhere else.
 */
export function createModelClient(config: ModelConfig): ModelClient {
  const sdk = new Anthropic({
    baseURL: config.baseUrl,
    apiKey: config.apiKey ?? LOCAL_MODEL_KEY,
    timeout: config.timeoutMs,
    maxRetries: 0,
    fetchOptions: { redirect: "error" },
  });

  return {
    async *streamTurn({ system, messages, tools, toolChoice, maxTokens, signal }) {
      const timeout = AbortSignal.timeout(config.timeoutMs);
      const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
      try {
        const stream = sdk.messages.stream(
          {
            model: config.model,
            system,
            messages,
            tools,
            ...(toolChoice === undefined ? {} : { tool_choice: { type: toolChoice } }),
            max_tokens: maxTokens,
            // The SDK's types dropped `temperature` with API version
            // 2026-10-21, but `stream` is generic, so the key passes and is
            // sent in the body; the model server reads it. client.test.ts
            // checks the body.
            temperature: config.temperature,
          },
          { signal: combined },
        );
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            yield { type: "text", delta: event.delta.text };
          }
        }
        const message = await stream.finalMessage();
        yield { type: "message", content: turnContent(message.content), stopReason: message.stop_reason };
      } catch (error) {
        if (timeout.aborted && signal?.aborted !== true) {
          throw new APIConnectionTimeoutError();
        }
        throw error;
      }
    },
  };
}
