// The answer loop on the real database with a scripted model: the
// `month_totals` tool gives the numbers of `monthTotals`, the one query of the
// reports, for one month and for a range, `run_sql` reads the views through
// the chat role, and `propose_classification` stores a proposal with the
// classes of the rows of its query, or nothing. The system prompt describes
// the views from their comments.

import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  type ChatTotalsRangeSum,
  modelAmountText,
  TOTALS_AMOUNT_FIELDS,
  totalsRangeSums,
} from "@/lib/chat/amounts";
import type { ChatEvent, ChatTotalsRow } from "@/lib/chat/events";
import { answerQuestion } from "@/lib/chat/loop";
import { describeChatSchema } from "@/lib/chat/schema-description";
import { totalsRow } from "@/lib/chat/tools";
import {
  chatProposalItems,
  chatProposals,
  historyEntries,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testChatDatabaseUrl, testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";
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
    modelName: "model 1",
    history: [],
    question: "Ile wydaliśmy?",
    queue: new ModelQueue(),
    now: new Date("2026-04-15T10:00:00Z"),
  })) {
    events.push(event);
  }
  return events;
}

/** A totals row or range sum with its amounts as the model reads them. */
function forModel<T extends ChatTotalsRow | ChatTotalsRangeSum>(row: T): T {
  const converted: T = { ...row };
  for (const field of TOTALS_AMOUNT_FIELDS) {
    converted[field] = modelAmountText(BigInt(row[field]), row.currency);
  }
  return converted;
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

    // The model reads the same rows, with amounts in the main unit and no
    // range totals for one month.
    const results = client.requests[1].messages.at(-1)?.content as { content: string }[];
    expect(JSON.parse(results[0].content)).toEqual({ rows: expectedAll.map(forModel) });
    expect(JSON.parse(results[0].content).rows[1]).toMatchObject({
      currency: "PLN",
      expense: "500,00 zł",
    });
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

    // The model reads the range total of the two months, in the main unit;
    // the event keeps minor units.
    const rangeTotals = totalsRangeSums(expected);
    expect(rangeTotals).toMatchObject([
      { view: "business", currency: "PLN", fromMonth: "2026-02", toMonth: "2026-03" },
    ]);
    expect(JSON.parse(results[0].content)).toEqual({
      rows: expected.map(forModel),
      rangeTotals: rangeTotals.map(forModel),
    });
    expect(JSON.parse(results[0].content).rangeTotals[0]).toMatchObject({
      income: "300,00 zł",
      expense: "500,00 zł",
    });
    expect(totalsOf(events)[0][0]).toMatchObject({ expense: "50000" });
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
      {
        name: "run_sql",
        input: {
          query:
            "SELECT sum(expense_minor) AS expense_minor FROM category_month_totals" +
            " WHERE view = 'all' AND month = '2026-02'",
        },
      },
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

    // The model reads the amounts in the main unit with their currency.
    const results = client.requests[1].messages.at(-1)?.content as {
      content: string;
      is_error?: boolean;
    }[];
    expect(results[0].is_error).toBeUndefined();
    // The amount column is named without _minor, as its cells are no longer
    // in minor units; the page keeps the name of the query.
    expect(JSON.parse(results[0].content)).toEqual({
      columns: ["currency", "expense"],
      rows: [
        ["EUR", "70,00 €"],
        ["PLN", "500,00 zł"],
      ],
      rowCount: 2,
      truncated: false,
    });

    // An amount without a currency is refused with a fix the model can make,
    // and shown as a query with that error.
    expect(results[2].is_error).toBe(true);
    expect(results[2].content).toContain("expense_minor");
    expect(results[2].content).toContain("select the column currency");
    expect(queries[2]).toEqual({
      type: "query",
      sql: expect.stringContaining("SELECT sum(expense_minor)"),
      columns: [],
      rows: [],
      rowCount: 0,
      truncated: false,
      error: expect.stringContaining("select the column currency"),
    });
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
    expect(system).toMatch(/^- EUR$/m);
    expect(system).toContain("Copy each amount into the answer digit for digit");
  });
});

describe("propose_classification on the database", () => {
  /** An unclassified transaction of 2026-03 of `amountMinor`. */
  async function insertUnclassified(accountId: AccountId, amountMinor: bigint): Promise<TransactionId> {
    const [row] = await ownerDb
      .insert(transactions)
      .values({ accountId, amountMinor, bookingDate: "2026-03-10", origin: "manual" })
      .returning({ id: transactions.id });
    return row.id;
  }

  /** The tool results the model read in its second turn. */
  function toolResults(client: ReturnType<typeof toolThenAnswer>) {
    return client.requests[1].messages.at(-1)?.content as { content: string; is_error?: boolean }[];
  }

  it("stores a proposal with the class of each row and emits it", async () => {
    const account = await insertAccount(ownerDb, { name: "bank 1" });
    const category = await insertRootCategory(ownerDb, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const small = await insertUnclassified(account, -300n);
    const large = await insertUnclassified(account, -90_000n);
    const query =
      "SELECT id, CASE WHEN amount_minor < -50000 THEN 'business_expense' ELSE 'standard' END" +
      " AS reporting_class FROM transactions WHERE month = '2026-03'" +
      " AND classification_state = 'unclassified'";
    const client = toolThenAnswer([
      {
        name: "propose_classification",
        input: { transactions_query: query, category_id: category, label: "etykieta 1" },
      },
    ]);

    const events = await ask(client);

    const [stored] = await ownerDb.select().from(chatProposals);
    expect(stored).toMatchObject({
      status: "pending",
      categoryId: category,
      label: "Etykieta 1",
      modelName: "model 1",
      itemCount: 2,
    });
    const items = await ownerDb
      .select({
        transactionId: chatProposalItems.transactionId,
        reportingClass: chatProposalItems.reportingClass,
        wasApproved: chatProposalItems.wasApproved,
      })
      .from(chatProposalItems)
      .where(eq(chatProposalItems.proposalId, stored.id))
      .orderBy(asc(chatProposalItems.transactionId));
    expect(items).toEqual(
      [
        { transactionId: small, reportingClass: "standard", wasApproved: false },
        { transactionId: large, reportingClass: "business_expense", wasApproved: false },
      ].sort((a, b) => (a.transactionId < b.transactionId ? -1 : 1)),
    );

    expect(events.filter((event) => event.type === "proposal")).toEqual([
      {
        type: "proposal",
        id: stored.id,
        categoryPath: "Kategoria A",
        label: "Etykieta 1",
        itemCount: 2,
        approvedCount: 0,
        skippedSplit: 0,
        skippedUnchanged: 0,
      },
    ]);
    // The query of the proposal is shown with the other queries.
    expect(events.filter((event) => event.type === "query")).toEqual([
      expect.objectContaining({ sql: query, columns: ["id", "reporting_class"], rowCount: 2 }),
    ]);
    expect(events.at(-1)).toEqual({ type: "done" });
    const [result] = toolResults(client);
    expect(result.is_error).toBeUndefined();
    expect(result.content).toContain(`/proposals/${stored.id}`);
    expect(result.content).toContain("for 2 transactions, 0 of them approved already");

    // Nothing is decided: no transaction has a part, and the history is empty.
    expect(await ownerDb.select().from(transactionParts)).toEqual([]);
    expect(await ownerDb.select().from(historyEntries)).toEqual([]);
  });

  it("tells the model class-missing for a row without a reporting class, and stores nothing", async () => {
    const account = await insertAccount(ownerDb, { name: "bank 1" });
    const category = await insertRootCategory(ownerDb, { name: "Kategoria A", kind: "expense" });
    await insertUnclassified(account, -300n);
    await insertUnclassified(account, -90_000n);
    const client = toolThenAnswer([
      {
        name: "propose_classification",
        input: {
          transactions_query:
            "SELECT id, CASE WHEN amount_minor < -50000 THEN 'business_expense' END AS reporting_class" +
            " FROM transactions",
          category_id: category,
        },
      },
    ]);

    const events = await ask(client);

    expect(await ownerDb.select().from(chatProposals)).toEqual([]);
    expect(events.some((event) => event.type === "proposal")).toBe(false);
    const [result] = toolResults(client);
    expect(result.is_error).toBe(true);
    expect(result.content).toContain("class-missing");
    expect(result.content).toContain("1 rows have no valid reporting_class");
    expect(events.at(-1)).toEqual({ type: "done" });
  });
});
