// The stream of an answer: events written as lines by the Route Handler come
// back as the same events on the page, whatever pieces the lines arrive in,
// and a line that is no event becomes the error `failed`.

import { describe, expect, it } from "vitest";

import type { ChatEvent } from "@/lib/chat/events";
import {
  encodeChatEvent,
  isChatStream,
  LineSplitter,
  parseChatEventLine,
  readChatEvents,
} from "@/lib/chat/ndjson";

/** One event of each type, with made-up values. */
const EVENTS: ChatEvent[] = [
  { type: "accepted" },
  { type: "queued", position: 2 },
  { type: "busy" },
  { type: "step", kind: "model" },
  {
    type: "query",
    sql: "SELECT currency, sum(expense_minor) AS expense_minor\nFROM chat.category_month_totals -- note\nGROUP BY currency",
    columns: ["currency", "expense_minor", "approved"],
    rows: [
      ["PLN", "123456", true],
      ["EUR", "-42", null],
    ],
    rowCount: 2,
    truncated: false,
  },
  {
    type: "query",
    sql: "SELECT amount FROM chat.transactions",
    columns: [],
    rows: [],
    rowCount: 0,
    truncated: false,
    error: 'column "amount" does not exist',
  },
  {
    type: "totals",
    rows: [
      {
        view: "all",
        month: "2026-03",
        currency: "PLN",
        income: "900000",
        incomeRefunds: "0",
        expense: "266656",
        businessTax: "30000",
        savingsInvestment: "40000",
        expenseWithoutBusinessTax: "236656",
        expenseWithoutBusinessTaxAndSavings: "196656",
        net: "633344",
        pendingAmountMinor: "-1500",
        transactionCount: 14,
        approvedCount: 12,
        needsReviewCount: 1,
        unclassifiedCount: 1,
        approvedBps: 8571,
      },
    ],
  },
  { type: "text", delta: "Wydatki w marcu: zażółć gęślą jaźń 🙂\nDruga linia." },
  { type: "done" },
  { type: "error", code: "out-of-credits" },
];

/** A stream of the bytes of `text`, cut into pieces of `size` bytes. */
function byteStream(text: string, size: number): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + size));
      offset += size;
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  for await (const event of readChatEvents(stream)) {
    events.push(event);
  }
  return events;
}

describe("encodeChatEvent and parseChatEventLine", () => {
  it("give back every event as it was", () => {
    for (const event of EVENTS) {
      const line = encodeChatEvent(event);
      expect(line.endsWith("\n")).toBe(true);
      // One line per event, whatever newlines its text holds.
      expect(line.slice(0, -1)).not.toContain("\n");
      expect(parseChatEventLine(line.slice(0, -1))).toEqual(event);
    }
  });

  it("turn a line that is not JSON or no known event into the error failed", () => {
    for (const line of [
      "<!DOCTYPE html>",
      "{",
      '{"type":"unknown"}',
      '{"type":"queued","position":0}',
      '{"type":"error","code":"something-else"}',
      '{"type":"done","extra":1}',
      "null",
    ]) {
      expect(parseChatEventLine(line)).toEqual({ type: "error", code: "failed" });
    }
  });
});

describe("LineSplitter", () => {
  it("returns the lines each piece completes and keeps the rest", () => {
    const splitter = new LineSplitter();
    expect(splitter.push('{"a":')).toEqual([]);
    expect(splitter.push('1}\n{"b"')).toEqual(['{"a":1}']);
    expect(splitter.push(":2}\n\n")).toEqual(['{"b":2}']);
    expect(splitter.push("x\r\ny")).toEqual(["x"]);
    expect(splitter.flush()).toEqual(["y"]);
    expect(splitter.flush()).toEqual([]);
  });
});

describe("readChatEvents", () => {
  const text = EVENTS.map(encodeChatEvent).join("");

  it("reads the events of a stream cut into pieces of any size", async () => {
    // Pieces of 1 and 3 bytes cut the Polish letters and the emoji in two.
    for (const size of [1, 3, 7, 64, text.length]) {
      expect(await collect(byteStream(text, size))).toEqual(EVENTS);
    }
  });

  it("reads a last line without a newline", async () => {
    expect(await collect(byteStream('{"type":"accepted"}\n{"type":"done"}', 5))).toEqual([
      { type: "accepted" },
      { type: "done" },
    ]);
  });

  it("turns what is not the stream (a sign-in page) into the error failed", async () => {
    expect(await collect(byteStream("<html>\n<body></body>\n</html>", 8))).toEqual([
      { type: "error", code: "failed" },
      { type: "error", code: "failed" },
      { type: "error", code: "failed" },
    ]);
  });
});

describe("isChatStream", () => {
  it("knows the content type of the stream, with or without its charset", () => {
    expect(isChatStream("application/x-ndjson; charset=utf-8")).toBe(true);
    expect(isChatStream("Application/X-NDJSON")).toBe(true);
    expect(isChatStream("text/html; charset=utf-8")).toBe(false);
    expect(isChatStream("application/json")).toBe(false);
    expect(isChatStream(null)).toBe(false);
  });
});
