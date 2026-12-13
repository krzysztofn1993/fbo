// The model pass on made-up data with a fake model client (no model is ever
// called): one question per transaction, the newest first and at most the
// limit, with a pause between two questions; an answer recorded once and
// not asked again while the categories offered stay the same, an invalid one
// too, and both asked again once a category is added, as is one whose
// suggestion ended with a change of its category (never one rejected); a
// model that cannot be reached, a
// gate busy past its limit or a model outside the home network ends the pass
// without a record; an abort ends it; and a model that is off or set up wrong
// runs no pass.

import { APIConnectionError } from "@anthropic-ai/sdk";
import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { applyCategorySuggestions } from "@/lib/category-suggestions/apply-write";
import { readModelPassStatus } from "@/lib/category-suggestions/model-queries";
import {
  type ModelPassOptions,
  runModelSuggestionPass,
  runScheduledModelPass,
} from "@/lib/category-suggestions/model-pass";
import { createCategory } from "@/lib/catalog/category-write";
import { categorySuggestions, modelSuggestionAttempts, transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";
import type { ModelClient, ModelTurnEvent, ModelTurnRequest } from "@/lib/model/client";
import { readModelConfig } from "@/lib/model/config";
import { type ModelGate, ModelGateTimeoutError, ModelQueue } from "@/lib/model/queue";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 4 });
const db = drizzle({ client: pool });

const CONFIG = { baseUrl: "http://127.0.0.1:11434", model: "model-1:8b" };

let accountId: AccountId;
let categoryA: CategoryId;

beforeEach(async () => {
  await truncateTables(pool);
  accountId = await insertAccount(db);
  categoryA = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
});

afterAll(async () => {
  await pool.end();
});

async function insertTransaction(
  description: string,
  bookingDate: string,
  amountMinor = -1250n,
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate, amountMinor, description, origin: "manual" })
    .returning({ id: transactions.id });
  return row.id;
}

type Answer = { category: string | null; confidenceBps: number; reason: string } | "fail" | "no-tool";

/** A model that answers each question in turn and remembers what it was asked. */
class FakeClient implements ModelClient {
  readonly asked: string[] = [];
  /** The names of the categories offered with each question. */
  readonly offered: string[][] = [];
  constructor(private readonly answers: Answer[]) {}

  async *streamTurn(request: ModelTurnRequest): AsyncGenerator<ModelTurnEvent> {
    const content = JSON.parse(request.messages[0].content as string) as {
      description: string;
      categories: { name: string }[];
    };
    this.asked.push(content.description);
    this.offered.push(content.categories.map((category) => category.name));
    const answer = this.answers.shift() ?? "fail";
    if (answer === "fail") {
      throw new APIConnectionError({ message: "Made-up refused connection." });
    }
    yield {
      type: "message",
      content:
        answer === "no-tool"
          ? [{ type: "text", text: "Nie wiem." }]
          : [{ type: "tool_use", id: "call-1", name: "suggest_category", input: answer }],
      stopReason: "end_turn",
    };
  }
}

const SURE = { category: "k1", confidenceBps: 9100, reason: "Usługa" };

function options(client: ModelClient, more: Partial<ModelPassOptions> = {}): ModelPassOptions {
  return { config: CONFIG, client, queue: new ModelQueue(), pauseMs: 0, ...more };
}

async function attempts() {
  return db
    .select({ transactionId: modelSuggestionAttempts.transactionId, outcome: modelSuggestionAttempts.outcome })
    .from(modelSuggestionAttempts)
    .orderBy(asc(modelSuggestionAttempts.transactionId));
}

async function modelSuggestions() {
  return db
    .select({ transactionId: categorySuggestions.transactionId, categoryId: categorySuggestions.categoryId })
    .from(categorySuggestions)
    .where(eq(categorySuggestions.source, "model"));
}

describe("runModelSuggestionPass", () => {
  it("asks once about each transaction, the newest first, and never again", async () => {
    const older = await insertTransaction("Usługa 1", "2026-03-01");
    const newer = await insertTransaction("Usługa 2", "2026-03-20");
    const client = new FakeClient([SURE, { category: null, confidenceBps: 0, reason: "Brak" }]);

    expect(await runModelSuggestionPass(db, options(client))).toEqual({
      candidates: 2,
      asked: 2,
      suggested: 1,
      noSuggestion: 1,
      invalidAnswer: 0,
      skippedChanged: 0,
      stopped: null,
    });
    expect(client.asked).toEqual(["Usługa 2", "Usługa 1"]);
    expect(await modelSuggestions()).toEqual([{ transactionId: newer, categoryId: categoryA }]);
    expect(await attempts()).toEqual(
      [
        { transactionId: older, outcome: "no_suggestion" },
        { transactionId: newer, outcome: "suggested" },
      ].sort((a, b) => a.transactionId.localeCompare(b.transactionId)),
    );
    expect(await readModelPassStatus(db)).toMatchObject({ lastAnswerAt: expect.any(Date), waiting: 0 });

    const again = new FakeClient([SURE]);
    expect(await runModelSuggestionPass(db, options(again))).toMatchObject({ candidates: 0, asked: 0 });
    expect(again.asked).toEqual([]);
    expect(await db.select().from(transactionParts)).toEqual([]);
  });

  it("records an invalid answer and does not ask about it again", async () => {
    await insertTransaction("Usługa 1", "2026-03-01");
    const client = new FakeClient([{ category: "k9", confidenceBps: 9000, reason: "Tak" }]);
    expect(await runModelSuggestionPass(db, options(client))).toMatchObject({
      asked: 1,
      invalidAnswer: 1,
      stopped: null,
    });
    expect(await attempts()).toMatchObject([{ outcome: "invalid_answer" }]);
    expect(await modelSuggestions()).toEqual([]);
    expect(await runModelSuggestionPass(db, options(new FakeClient([SURE])))).toMatchObject({ asked: 0 });
  });

  it("asks only about transactions without parts, a current suggestion or an answer", async () => {
    const withParts = await insertTransaction("Usługa 1", "2026-03-01");
    await db
      .insert(transactionParts)
      .values({ transactionId: withParts, categoryId: categoryA, amountMinor: -1250n, approved: true });
    await insertTransaction("Usługa 2", "2026-03-02");
    expect(await readModelPassStatus(db)).toEqual({ lastAnswerAt: null, waiting: 1 });
    const client = new FakeClient(["no-tool"]);
    expect(await runModelSuggestionPass(db, options(client))).toMatchObject({
      candidates: 1,
      asked: 1,
      noSuggestion: 1,
    });
    expect(client.asked).toEqual(["Usługa 2"]);
  });

  it("leaves out the transactions no category could be offered for, so they never fill the limit", async () => {
    // The only income category of a fresh database, "Zwroty", has labels, which
    // the model is never offered: an income has nothing to be asked about.
    await insertTransaction("Wpływ 1", "2026-03-20", 50000n);
    await insertTransaction("Wpływ 2", "2026-03-21", 50000n);
    await insertTransaction("Usługa 1", "2026-03-01");
    expect(await readModelPassStatus(db)).toEqual({ lastAnswerAt: null, waiting: 1 });

    const client = new FakeClient([SURE]);
    expect(await runModelSuggestionPass(db, options(client, { limit: 1 }))).toMatchObject({
      candidates: 1,
      asked: 1,
      suggested: 1,
    });
    expect(client.asked).toEqual(["Usługa 1"]);
    expect(await readModelPassStatus(db)).toMatchObject({ waiting: 0 });

    // An income category without labels makes the incomes wait for the model.
    await insertRootCategory(db, { name: "Kategoria W", kind: "income" });
    expect(await readModelPassStatus(db)).toMatchObject({ waiting: 2 });
  });

  it("pauses between two questions and asks at most the limit", async () => {
    for (const day of ["01", "02", "03", "04"]) {
      await insertTransaction(`Usługa ${day}`, `2026-03-${day}`);
    }
    const pauses: number[] = [];
    const client = new FakeClient([SURE, SURE, SURE, SURE]);
    const result = await runModelSuggestionPass(
      db,
      options(client, {
        limit: 3,
        pauseMs: 5000,
        wait: async (ms) => {
          pauses.push(ms);
        },
      }),
    );
    expect(result).toMatchObject({ candidates: 3, asked: 3, suggested: 3 });
    expect(pauses).toEqual([5000, 5000]);
    expect(client.asked).toEqual(["Usługa 04", "Usługa 03", "Usługa 02"]);
    expect(await readModelPassStatus(db)).toMatchObject({ waiting: 1 });
  });

  it("ends without a record when the model cannot be reached, and asks again next time", async () => {
    await insertTransaction("Usługa 1", "2026-03-01");
    await insertTransaction("Usługa 2", "2026-03-02");
    const client = new FakeClient(["fail"]);
    expect(await runModelSuggestionPass(db, options(client))).toMatchObject({
      asked: 0,
      stopped: "model-unavailable",
    });
    expect(client.asked).toEqual(["Usługa 2"]);
    expect(await attempts()).toEqual([]);

    const next = new FakeClient([SURE, SURE]);
    expect(await runModelSuggestionPass(db, options(next))).toMatchObject({ asked: 2, suggested: 2 });
  });

  it("ends without a record when another process holds the model past the limit", async () => {
    await insertTransaction("Usługa 1", "2026-03-01");
    const busy: ModelGate = { acquire: () => Promise.reject(new ModelGateTimeoutError()) };
    const client = new FakeClient([SURE]);
    expect(await runModelSuggestionPass(db, options(client, { gate: busy }))).toMatchObject({
      asked: 0,
      stopped: "model-busy",
    });
    expect(client.asked).toEqual([]);
    expect(await attempts()).toEqual([]);
  });

  it("asks nothing of a model outside the home network", async () => {
    await insertTransaction("Usługa 1", "2026-03-01");
    const client = new FakeClient([SURE]);
    const result = await runModelSuggestionPass(
      db,
      options(client, {
        config: { baseUrl: "http://model.example:11434", model: "model-1:8b" },
        lookup: async () => ["203.0.113.7"],
      }),
    );
    expect(result).toMatchObject({ asked: 0, stopped: "model-not-local" });
    expect(client.asked).toEqual([]);
  });

  it("ends at once when its signal aborts during a pause", async () => {
    await insertTransaction("Usługa 1", "2026-03-01");
    await insertTransaction("Usługa 2", "2026-03-02");
    const controller = new AbortController();
    const client = new FakeClient([SURE, SURE]);
    const result = await runModelSuggestionPass(
      db,
      options(client, {
        signal: controller.signal,
        wait: async () => {
          controller.abort();
          throw new Error("Made-up abort.");
        },
      }),
    );
    expect(result).toMatchObject({ asked: 1, suggested: 1, stopped: "aborted" });
    expect(client.asked).toEqual(["Usługa 2"]);
  });

  it("asks again about a transaction answered without a suggestion once a category is added", async () => {
    const service = await insertTransaction("Usługa testowa 42", "2026-03-03");
    const invalid = await insertTransaction("Usługa testowa 43", "2026-03-02");
    const suggested = await insertTransaction("Usługa 1", "2026-03-01");
    const first = new FakeClient([
      { category: null, confidenceBps: 0, reason: "Brak" },
      { category: "k9", confidenceBps: 9000, reason: "Tak" },
      SURE,
    ]);
    expect(await runModelSuggestionPass(db, options(first))).toMatchObject({
      asked: 3,
      noSuggestion: 1,
      invalidAnswer: 1,
      suggested: 1,
    });
    expect(await runModelSuggestionPass(db, options(new FakeClient([])))).toMatchObject({ asked: 0 });

    // A category of income changes nothing an expense is offered.
    await createCategory(db, { parentId: null, name: "Przychód 1", kind: "income", labeled: false });
    expect(await readModelPassStatus(db)).toMatchObject({ waiting: 0 });

    // A category of expense: the two answers without a suggestion no longer
    // hold; the one with a suggestion does.
    const added = await createCategory(db, {
      parentId: null,
      name: "Usługi",
      kind: "expense",
      labeled: false,
    });
    expect(added.ok).toBe(true);
    expect(await readModelPassStatus(db)).toMatchObject({ waiting: 2 });
    const second = new FakeClient([
      { category: "k2", confidenceBps: 9000, reason: "Usługa" },
      { category: null, confidenceBps: 0, reason: "Brak" },
    ]);
    expect(await runModelSuggestionPass(db, options(second))).toMatchObject({
      candidates: 2,
      asked: 2,
      suggested: 1,
      noSuggestion: 1,
      stopped: null,
    });
    expect(second.asked).toEqual(["Usługa testowa 42", "Usługa testowa 43"]);
    expect(second.offered[0]).toEqual(["Kategoria A", "Usługi"]);
    // The new answers replaced the old ones.
    expect(await attempts()).toEqual(
      [
        { transactionId: service, outcome: "suggested" },
        { transactionId: invalid, outcome: "no_suggestion" },
        { transactionId: suggested, outcome: "suggested" },
      ].sort((a, b) => a.transactionId.localeCompare(b.transactionId)),
    );
    expect(
      (await modelSuggestions()).find((suggestion) => suggestion.transactionId === service),
    ).toEqual({ transactionId: service, categoryId: added.ok ? added.id : null });
    expect(await runModelSuggestionPass(db, options(new FakeClient([])))).toMatchObject({ asked: 0 });
  });

  it("asks again once a suggestion of the model ended with a change of its category, never after a rejection", async () => {
    const withdrawn = await insertTransaction("Usługa 1", "2026-03-02");
    const rejected = await insertTransaction("Usługa 2", "2026-03-01");
    expect(await runModelSuggestionPass(db, options(new FakeClient([SURE, SURE])))).toMatchObject({
      asked: 2,
      suggested: 2,
    });
    await db
      .update(categorySuggestions)
      .set({ status: "rejected", decidedAt: sql`now()` })
      .where(eq(categorySuggestions.transactionId, rejected));

    // A subcategory under "Kategoria A": it takes no parts any more, so the run
    // after the change of the tree withdraws the suggestion that points at it.
    const sub = await createCategory(db, {
      parentId: categoryA,
      name: "Podkategoria 1",
      kind: "expense",
      labeled: false,
    });
    expect(sub.ok).toBe(true);
    await applyCategorySuggestions(db, { scope: "all", trigger: "category_change" });
    expect(
      await db
        .select({ transactionId: categorySuggestions.transactionId, status: categorySuggestions.status })
        .from(categorySuggestions)
        .orderBy(asc(categorySuggestions.transactionId)),
    ).toEqual(
      [
        { transactionId: withdrawn, status: "withdrawn" },
        { transactionId: rejected, status: "rejected" },
      ].sort((a, b) => a.transactionId.localeCompare(b.transactionId)),
    );

    // The model is offered other categories now: asked again about the one
    // whose suggestion ended, not about the rejected one.
    expect(await readModelPassStatus(db)).toMatchObject({ waiting: 1 });
    const again = new FakeClient([{ category: "k1", confidenceBps: 9000, reason: "Usługa" }]);
    expect(await runModelSuggestionPass(db, options(again))).toMatchObject({
      candidates: 1,
      asked: 1,
      suggested: 1,
    });
    expect(again.asked).toEqual(["Usługa 1"]);
    expect(again.offered[0]).toEqual(["Kategoria A / Podkategoria 1"]);
    expect(
      (await modelSuggestions()).filter((suggestion) => suggestion.transactionId === withdrawn).at(-1),
    ).toEqual({ transactionId: withdrawn, categoryId: sub.ok ? sub.id : null });
    expect(await runModelSuggestionPass(db, options(new FakeClient([])))).toMatchObject({ asked: 0 });
  });

  it("asks again about an answer recorded before the key of the categories was kept", async () => {
    const id = await insertTransaction("Usługa 1", "2026-03-01");
    await db.insert(modelSuggestionAttempts).values({ transactionId: id, outcome: "no_suggestion" });
    expect(await readModelPassStatus(db)).toMatchObject({ waiting: 1 });
    const client = new FakeClient([SURE]);
    expect(await runModelSuggestionPass(db, options(client))).toMatchObject({ asked: 1, suggested: 1 });
  });

  it("gives way to a stronger suggestion of a later run of the rules", async () => {
    const id = await insertTransaction("Usługa 1", "2026-03-01");
    await runModelSuggestionPass(db, options(new FakeClient([SURE])));
    // An approved transaction with the same description: the history suggests.
    const twin = await insertTransaction("Usługa 1", "2026-02-01");
    await db
      .insert(transactionParts)
      .values({ transactionId: twin, categoryId: categoryA, amountMinor: -1250n, approved: true });
    await applyCategorySuggestions(db, { scope: "all", trigger: "manual" });
    const current = await db
      .select({ source: categorySuggestions.source, status: categorySuggestions.status })
      .from(categorySuggestions)
      .where(eq(categorySuggestions.transactionId, id))
      .orderBy(asc(categorySuggestions.id));
    expect(current).toEqual([
      { source: "model", status: "superseded" },
      { source: "exact_history", status: "pending" },
    ]);
  });
});

describe("runScheduledModelPass", () => {
  it("runs nothing when the model is off or set up wrong", async () => {
    await insertTransaction("Usługa 1", "2026-03-01");
    const createClient = () => {
      throw new Error("No client may be made.");
    };
    const queue = new ModelQueue();
    expect(await runScheduledModelPass(db, readModelConfig({}), { queue, createClient })).toEqual({
      state: "off",
    });
    expect(
      await runScheduledModelPass(db, readModelConfig({ MODEL_BASE_URL: CONFIG.baseUrl }), {
        queue,
        createClient,
      }),
    ).toEqual({ state: "misconfigured", variables: ["MODEL_NAME"] });
    expect(await attempts()).toEqual([]);
  });

  it("runs the pass with the client of the setting", async () => {
    await insertTransaction("Usługa 1", "2026-03-01");
    const client = new FakeClient([SURE]);
    const result = await runScheduledModelPass(
      db,
      readModelConfig({ MODEL_BASE_URL: CONFIG.baseUrl, MODEL_NAME: CONFIG.model }),
      { queue: new ModelQueue(), pauseMs: 0, createClient: () => client },
    );
    expect(result).toMatchObject({ state: "ran", result: { asked: 1, suggested: 1 } });
  });
});
