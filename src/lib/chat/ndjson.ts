// The stream of an answer between the Route Handler and the page: one event of
// `events.ts` per line of JSON (NDJSON). The handler writes each event with
// `encodeChatEvent`; the page splits what arrives into lines, which may come
// cut anywhere (even inside a character), and parses each line with
// `ChatEventSchema`. A line that is no event becomes the error `failed`, so
// nothing the page did not expect is shown.
//
// Read in the browser and by plain `node` tests, so it imports only packages
// and relative `.ts` paths.

import { type ChatEvent, ChatEventSchema } from "./events.ts";

/** The content type of the stream; a response without it is no answer. */
export const CHAT_STREAM_CONTENT_TYPE = "application/x-ndjson; charset=utf-8";

/** Whether a response's `Content-Type` is the stream of an answer. */
export function isChatStream(contentType: string | null): boolean {
  return contentType?.split(";")[0].trim().toLowerCase() === "application/x-ndjson";
}

/** One event as a line of the stream, with its newline. */
export function encodeChatEvent(event: ChatEvent): string {
  return `${JSON.stringify(event)}\n`;
}

const FAILED: ChatEvent = { type: "error", code: "failed" };

/** The event of one line; a line that is not JSON or no known event is the error `failed`. */
export function parseChatEventLine(line: string): ChatEvent {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return FAILED;
  }
  const event = ChatEventSchema.safeParse(value);
  return event.success ? event.data : FAILED;
}

/**
 * Splits text that arrives in pieces into whole lines: `push` returns the
 * lines a piece completes, `flush` the last line without a newline. Empty
 * lines are left out, and a `\r` before a newline is dropped.
 */
export class LineSplitter {
  #rest = "";

  push(piece: string): string[] {
    const parts = (this.#rest + piece).split("\n");
    this.#rest = parts.pop() ?? "";
    return parts.map(trimLine).filter((line) => line !== "");
  }

  flush(): string[] {
    const line = trimLine(this.#rest);
    this.#rest = "";
    return line === "" ? [] : [line];
  }
}

function trimLine(line: string): string {
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}

/**
 * The events of a stream of bytes, one per line, as they arrive. Bytes of one
 * character may come in two pieces; the decoder keeps them together.
 */
export async function* readChatEvents(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<ChatEvent> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const splitter = new LineSplitter();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      for (const line of splitter.push(decoder.decode(value, { stream: true }))) {
        yield parseChatEventLine(line);
      }
    }
    for (const line of splitter.push(decoder.decode())) {
      yield parseChatEventLine(line);
    }
    for (const line of splitter.flush()) {
      yield parseChatEventLine(line);
    }
  } finally {
    reader.releaseLock();
  }
}
