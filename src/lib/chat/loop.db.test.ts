// The answer loop on the real database with a scripted model: the
// `month_totals` tool gives the numbers of `monthTotals`, the one query of the
// reports, for one month and for a range, and `run_sql` reads the views
// through the chat role. The system prompt describes the views from their
// comments.

import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import type { ChatEvent, ChatTotalsRow } from "@/lib/chat/events";
import { answerQuestion } from "@/lib/chat/loop";
import { describeChatSchema } from "@/lib/chat/schema-description";
import { totalsRow } from "@/lib/chat/tools";
import { transactionParts, transactions } from "@/lib/db/schema";
import { testChatDatabaseUrl, testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId } from "@/lib/ids";
import type { ModelClient, ModelTurnEvent, ModelTurnRequest } from "@/lib/model/client";
import { ModelQueue } from "@/lib/model/queue";
import { monthTotals } from "@/lib/reporting/month-totals";

const ownerPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const chatPool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 2 });
const ownerDb = drizzle({ client: ownerPool });

beforeEach(async () => {
  await truncateTables(ownerPool);
});

afterAll(async () => {
  await chatPool.end();
  await ownerPool.end();
});

/** A model that calls the given tools, if any, in its first turn and then answers. */
function toolThenAnswer(tools: { name: string; input: unknown }[]): ModelClient & {
  requests: ModelTurnRequest[];
} {
  const requests: ModelTurnRequest[] = [];
  return {
    requests,
    async *streamTurn(request): AsyncGenerator<ModelTurnEvent> {
      requests.push(request);
      if (requests.length === 1 && tools.length > 0) {
        yield {
          type: "message",
          content: tools.map(({ name, input }, index) => ({
            type: "tool_use",
            id: `call-${index + 1}`,
            name,
            input,
          })),
          stopReason: "tool_use",
        };
        return;
      }
      yield { type: "text", delta: "Odpowiedź." };
      yield { type: "message", content: [{ type: "text", text: "Odpowiedź." }], stopReason: "end_turn" };
    },
  };
}

async function ask(client: ModelClient): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  for await (const event of answerQuestion({
    client,
    chatPool,
    ownerDb,
    history: [],
    question: "Ile wydaliśmy?",
    queue: new ModelQueue(),
    now: new Date("2026-04-15T10:00:00Z"),
  })) {
    events.push(event);
  }
  return events;
}

function totalsOf(events: ChatEvent[]): ChatTotalsRow[][] {
  return events.flatMap((event) => (event.type === "totals" ? [event.rows] : []));
}

async function insertTransaction(
  accountId: AccountId,
  bookingDate: string,
  categoryId: CategoryId,
  amountMinor: bigint,
  approved = true,
): Promise<void> {
  const [row] = await ownerDb
    .insert(transactions)
    .values({ accountId, amountMinor, bookingDate, origin: "manual" })
    .returning({ id: transactions.id });
  await ownerDb
    .insert(transactionParts)
    .values({ transactionId: row.id, categoryId, amountMinor, approved });
}

/** Made-up transactions over three months, two currencies and two scopes. */
async function insertFixtures(): Promise<void> {
  const bank1 = await insertAccount(ownerDb, { name: "bank 1", reportingScope: "personal" });
  const bank2 = await insertAccount(ownerDb, { name: "bank 2", reportingScope: "business" });
  const bank3 = await insertAccount(ownerDb, { name: "bank 3", currency: "EUR" });
  const income = await insertRootCategory(ownerDb, { name: "Kategoria 1", kind: "income" });
  const expense = await insertRootCategory(ownerDb, { name: "Kategoria 2", kind: "expense" });

  await insertTransaction(bank1, "2026-01-10", income, 400_000n);
  await insertTransaction(bank1, "2026-01-12", expense, -12_345n);
  await insertTransaction(bank2, "2026-02-03", expense, -50_000n);
  await insertTransaction(bank1, "2026-02-04", expense, -999n, false);
  await insertTransaction(bank3, "2026-02-05", expense, -7_000n);
  await insertTransaction(bank1, "2026-03-20", expense, -1_500n);
  await insertTransaction(bank2, "2026-03-21", income, 30_000n);
}

describe("answerQuestion on the database", () => {
  it("gives the totals of monthTotals for one month", async () => {
    await insertFixtures();
    const client = toolThenAnswer([
      { name: "month_totals", input: { from_month: "2026-02", view: "all" } },
      { name: "month_totals", input: { from_month: "2026-02", view: "personal", currency: "PLN" } },
    ]);

    const events = await ask(client);

    const expectedAll = (await monthTotals(ownerDb, { month: "2026-02", view: "all" })).map(
      totalsRow,
    );
    const expectedPersonal = (
      await monthTotals(ownerDb, { month: "2026-02", view: "personal", currency: "PLN" })
    ).map(totalsRow);
    expect(expectedAll.map((row) => row.currency)).toEqual(["EUR", "PLN"]);
    expect(totalsOf(events)).toEqual([expectedAll, expectedPersonal]);
    expect(expectedPersonal[0]).toMatchObject({ expense: "0", pendingAmountMinor: "-999" });
    expect(events.at(-1)).toEqual({ type: "done" });

    // The model reads the same rows.
    const results = client.requests[1].messages.at(-1)?.content as { content: string }[];
    expect(JSON.parse(results[0].content)).toEqual({ rows: expectedAll });
  });

  it("gives the totals of monthTotals for a range", async () => {
    await insertFixtures();
    const client = toolThenAnswer([
      { name: "month_totals", input: { from_month: "2026-01", to_month: "2026-03", view: "business" } },
      { name: "month_totals", input: { from_month: "2025-01", to_month: "2025-12", view: "all" } },
    ]);

    const events = await ask(client);

    const expected = (
      await monthTotals(ownerDb, { fromMonth: "2026-01", toMonth: "2026-03", view: "business" })
    ).map(totalsRow);
    expect(expected.map((row) => row.month)).toEqual(["2026-02", "2026-03"]);
    expect(totalsOf(events)).toEqual([expected, []]);
    const results = client.requests[1].messages.at(-1)?.content as { content: string }[];
    expect(results[1].content).toBe("No transactions in this period, view and currency.");
  });

  it("runs the model's query through the chat role", async () => {
    await insertFixtures();
    const client = toolThenAnswer([
      {
        name: "run_sql",
        input: {
          query:
            "SELECT currency, sum(expense_minor) AS expense_minor FROM category_month_totals" +
            " WHERE view = 'all' AND month = '2026-02' GROUP BY currency ORDER BY currency",
        },
      },
      { name: "run_sql", input: { query: "SELECT count(*) FROM public.transactions" } },
    ]);

    const events = await ask(client);

    const queries = events.filter((event) => event.type === "query");
    expect(queries[0]).toMatchObject({
      columns: ["currency", "expense_minor"],
      rows: [
        ["EUR", "7000"],
        ["PLN", "50000"],
      ],
      rowCount: 2,
      truncated: false,
    });
    expect(queries[1].error).toContain("permission denied");
    expect(events.at(-1)).toEqual({ type: "done" });
  });

  it("describes the views from their comments in the system prompt", async () => {
    await insertAccount(ownerDb, { name: "bank 1", currency: "EUR" });
    const client = toolThenAnswer([]);

    await ask(client);

    const description = await describeChatSchema(chatPool);
    expect(description).toContain("chat.month_status: How complete the classification");
    expect(description).toContain("- amount_minor (bigint): Amount in the smallest unit");
    const system = client.requests[0].system;
    expect(system).toContain(description);
    expect(system).toContain("Today is 2026-04-15 in Poland.");
    expect(system).toContain("- EUR: 2 decimal places, so amount_minor 100 is 1 EUR.");
  });
});
