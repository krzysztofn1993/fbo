// The conversation of the chat page: the events of a stream applied to a turn
// in order, and the earlier questions and answers sent with a new question.

import { describe, expect, it } from "vitest";

import {
  applyChatEvent,
  type ChatTurn,
  chatHistory,
  chatRequest,
  endTurn,
  finishTurn,
  startTurn,
} from "@/lib/chat/conversation";
import { type ChatEvent, ChatRequestSchema } from "@/lib/chat/events";
import { CHAT_HISTORY_MESSAGE_MAX_LENGTH, CHAT_MAX_HISTORY_MESSAGES } from "@/lib/chat/limits";

function play(turn: ChatTurn, events: ChatEvent[]): ChatTurn {
  return events.reduce(applyChatEvent, turn);
}

function answered(id: number, question: string, answer: string): ChatTurn {
  return play(startTurn(id, question), [
    { type: "accepted" },
    { type: "text", delta: answer },
    { type: "done" },
  ]);
}

describe("applyChatEvent", () => {
  it("follows the progress, gathers the evidence and the text, and ends with done", () => {
    const turn = startTurn(1, "Ile wydaliśmy w marcu 2026?");
    expect(turn).toMatchObject({ status: "pending", progress: { kind: "sending" } });

    const steps: [ChatEvent, ChatTurn["progress"]][] = [
      [{ type: "accepted" }, { kind: "accepted" }],
      [{ type: "queued", position: 2 }, { kind: "queued", position: 2 }],
      [{ type: "busy" }, { kind: "busy" }],
      [{ type: "step", kind: "model" }, { kind: "model" }],
      [{ type: "step", kind: "query" }, { kind: "query" }],
    ];
    let current = turn;
    for (const [event, progress] of steps) {
      current = applyChatEvent(current, event);
      expect(current.progress).toEqual(progress);
    }

    current = play(current, [
      {
        type: "query",
        sql: "SELECT 1",
        columns: ["x"],
        rows: [],
        rowCount: 0,
        truncated: false,
        error: "made-up error",
      },
      { type: "query", sql: "SELECT 2", columns: ["x"], rows: [[2]], rowCount: 1, truncated: false },
      { type: "totals", rows: [] },
      { type: "step", kind: "answer" },
      { type: "text", delta: "Wydatki " },
      { type: "text", delta: "wyniosły 10,00 zł." },
    ]);
    expect(current.status).toBe("pending");
    expect(current.answer).toBe("Wydatki wyniosły 10,00 zł.");
    expect(current.evidence).toEqual([
      {
        kind: "query",
        sql: "SELECT 1",
        columns: ["x"],
        rows: [],
        rowCount: 0,
        truncated: false,
        error: "made-up error",
      },
      { kind: "query", sql: "SELECT 2", columns: ["x"], rows: [[2]], rowCount: 1, truncated: false },
      { kind: "totals", rows: [] },
    ]);

    const done = applyChatEvent(current, { type: "done" });
    expect(done.status).toBe("done");
    // A finished turn takes no more events.
    expect(applyChatEvent(done, { type: "text", delta: "więcej" })).toBe(done);
    expect(applyChatEvent(done, { type: "error", code: "failed" })).toBe(done);
  });

  it("keeps each proposal the chat stored, for its card under the answer", () => {
    const proposal = {
      id: "01900000-0000-7000-8000-000000000a01",
      categoryPath: "Kategoria B / Podkategoria 2",
      label: null,
      itemCount: 3,
      approvedCount: 1,
      skippedSplit: 1,
      skippedUnchanged: 0,
    };
    const turn = play(startTurn(1, "Zaproponuj kategorię"), [
      { type: "accepted" },
      { type: "proposal", ...proposal },
      { type: "text", delta: "Zapisałem propozycję." },
      { type: "done" },
    ]);
    expect(startTurn(2, "Pytanie").proposals).toEqual([]);
    expect(turn).toMatchObject({ status: "done", answer: "Zapisałem propozycję." });
    expect(turn.proposals).toEqual([proposal]);
    expect(turn.evidence).toEqual([]);
  });

  it("stores at done the amounts of the answer that no result has", () => {
    expect(startTurn(1, "Pytanie").amountMismatches).toEqual([]);
    const evidence: ChatEvent[] = [
      {
        type: "query",
        sql: "SELECT currency, expense_minor FROM category_month_totals",
        columns: ["currency", "expense_minor"],
        rows: [["PLN", "266656"]],
        rowCount: 1,
        truncated: false,
      },
      { type: "text", delta: "Wydatki: 266 656,00 zł." },
    ];
    const pending = play(startTurn(1, "Ile wydaliśmy?"), [{ type: "accepted" }, ...evidence]);
    expect(pending.amountMismatches).toEqual([]);
    expect(applyChatEvent(pending, { type: "done" }).amountMismatches).toEqual([
      { text: "266 656,00 zł", amountMinor: 26665600n, currency: "PLN" },
    ]);

    const exact = play(startTurn(2, "Ile wydaliśmy?"), [
      ...evidence.slice(0, 1),
      { type: "text", delta: "Wydatki: 2 666,56 zł." },
      { type: "done" },
    ]);
    expect(exact).toMatchObject({ status: "done", amountMismatches: [] });
  });

  it("passes the amounts of the question and of earlier answers that passed the check", () => {
    const marchQuery: ChatEvent = {
      type: "query",
      sql: "SELECT currency, expense_minor FROM category_month_totals",
      columns: ["currency", "expense_minor"],
      rows: [["PLN", "246656"]],
      rowCount: 1,
      truncated: false,
    };
    const march = play(startTurn(1, "Ile wydaliśmy w marcu?"), [
      marchQuery,
      { type: "text", delta: "W marcu 2 466,56 zł, a nie 99,00 zł." },
      { type: "done" },
    ]);
    expect(march.amountMismatches).toEqual([
      { text: "99,00 zł", amountMinor: 9900n, currency: "PLN" },
    ]);

    const februaryQuery: ChatEvent = { ...marchQuery, rows: [["PLN", "184550"]] };
    const february = play(startTurn(2, "A w lutym? Było więcej niż 1 000 zł?", [march]), [
      februaryQuery,
      {
        type: "text",
        delta: "W lutym 1 845,50 zł, więcej niż 1 000 zł i mniej niż 2 466,56 zł w marcu; 99,00 zł.",
      },
      { type: "done" },
    ]);
    // The question's amount and the March amount are known; the amount the
    // March answer got wrong stays flagged.
    expect(february.amountMismatches).toEqual([
      { text: "99,00 zł", amountMinor: 9900n, currency: "PLN" },
    ]);
  });

  it("checks no amounts of a turn that failed or was stopped", () => {
    const events: ChatEvent[] = [{ type: "accepted" }, { type: "text", delta: "Wydatki: 99,00 zł." }];
    const failed = play(startTurn(1, "Pytanie"), [...events, { type: "error", code: "failed" }]);
    expect(failed).toMatchObject({ status: "failed", amountMismatches: [] });
    const aborted = endTurn(play(startTurn(2, "Pytanie"), events), "aborted");
    expect(aborted).toMatchObject({ status: "failed", amountMismatches: [] });
    expect(finishTurn(play(startTurn(3, "Pytanie"), events)).amountMismatches).toEqual([]);
  });

  it("ends the turn with the code of an error and keeps what came before", () => {
    const turn = play(startTurn(1, "Pytanie"), [
      { type: "accepted" },
      { type: "text", delta: "Część" },
      { type: "error", code: "time-limit" },
    ]);
    expect(turn).toMatchObject({ status: "failed", problem: "time-limit", answer: "Część" });
  });
});

describe("endTurn and finishTurn", () => {
  it("end a pending turn only", () => {
    const pending = startTurn(1, "Pytanie");
    expect(endTurn(pending, "aborted")).toMatchObject({ status: "failed", problem: "aborted" });
    expect(endTurn(pending, "session-expired")).toMatchObject({ problem: "session-expired" });
    // A stream that ends without done or an error is an incomplete answer.
    expect(finishTurn(pending)).toMatchObject({ status: "failed", problem: "failed" });
    const done = answered(2, "Pytanie", "Odpowiedź");
    expect(endTurn(done, "aborted")).toBe(done);
    expect(finishTurn(done)).toBe(done);
  });
});

describe("chatHistory and chatRequest", () => {
  it("send the questions and answers of the answered turns only", () => {
    const turns = [
      answered(1, "Pierwsze", "  Odpowiedź 1  "),
      endTurn(startTurn(2, "Przerwane"), "aborted"),
      play(startTurn(3, "Bez tekstu"), [{ type: "done" }]),
      answered(4, "Drugie", "Odpowiedź 2"),
      startTurn(5, "W toku"),
    ];
    expect(chatHistory(turns)).toEqual([
      { role: "user", text: "Pierwsze" },
      { role: "assistant", text: "Odpowiedź 1" },
      { role: "user", text: "Drugie" },
      { role: "assistant", text: "Odpowiedź 2" },
    ]);
    const request = chatRequest(turns, "Trzecie");
    expect(request.question).toBe("Trzecie");
    expect(ChatRequestSchema.safeParse(request).success).toBe(true);
  });

  it("keeps the newest pairs within the limits, starting with a question", () => {
    const turns = Array.from({ length: CHAT_MAX_HISTORY_MESSAGES }, (_, index) =>
      answered(index, `Pytanie ${index}`, "x".repeat(CHAT_HISTORY_MESSAGE_MAX_LENGTH + 5)),
    );
    const history = chatHistory(turns);
    expect(history).toHaveLength(CHAT_MAX_HISTORY_MESSAGES);
    expect(history[0]).toEqual({
      role: "user",
      text: `Pytanie ${CHAT_MAX_HISTORY_MESSAGES / 2}`,
    });
    expect(history.at(-1)?.text).toHaveLength(CHAT_HISTORY_MESSAGE_MAX_LENGTH);
    expect(ChatRequestSchema.safeParse(chatRequest(turns, "Nowe")).success).toBe(true);
  });
});
