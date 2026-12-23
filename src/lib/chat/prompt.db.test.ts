// The SQL examples of the system prompt on the made-up data of the browser
// tests: each runs through the chat role as a query of the model does, so a
// view or a column that is renamed cannot leave a wrong example behind, and
// the queries of the example about a tag give what the control question about
// a tag expects.

import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildSystemPrompt } from "@/lib/chat/prompt";
import { type ChatValue, runChatQuery } from "@/lib/chat/sql-runner";
import { testChatDatabaseUrl, testDatabaseUrl, truncateTables } from "@/lib/db/test-database";

import { writeFixtureData } from "../../../e2e/global-setup";
import {
  categoryIdByPath,
  controlQuestions,
  insertCheckTransactions,
} from "../../../scripts/chat-check-questions";

const ownerPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const chatPool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 1 });
const db = drizzle({ client: ownerPool });

beforeAll(async () => {
  await truncateTables(ownerPool);
  await writeFixtureData(db);
  await insertCheckTransactions(db);
});

afterAll(async () => {
  await chatPool.end();
  await ownerPool.end();
});

const prompt = buildSystemPrompt("", "2026-03-31", ["EUR", "PLN"]);

/** The SQL blocks of `text`, in order. */
function sqlBlocks(text: string): string[] {
  return [...text.matchAll(/```sql\n([\s\S]*?)\n```/g)].map((match) => match[1]);
}

/** The rows of a query of the model, by column; throws on its error. */
async function run(query: string): Promise<Record<string, ChatValue>[]> {
  const outcome = await runChatQuery(chatPool, ownerPool, query);
  if ("error" in outcome) {
    throw new Error(`${outcome.error}\n${query}`);
  }
  return outcome.rows.map((row) =>
    Object.fromEntries(outcome.columns.map((column, index) => [column, row[index]])),
  );
}

describe("the SQL examples of the system prompt", () => {
  it("run on the views of chat through the chat role", async () => {
    const queries = sqlBlocks(prompt);
    // Five examples, the one of a proposal and the two of a tag.
    expect(queries).toHaveLength(8);
    const categoryId = await categoryIdByPath(db, "Kategoria A");
    for (const query of queries) {
      await run(query.replaceAll("<category_id>", categoryId));
    }
  });

  it("give the cost of a tag and its transactions not approved, as the control question expects", async () => {
    const section = /^# Tags\n[\s\S]*?(?=^# )/m.exec(prompt)?.[0] ?? "";
    const queries = sqlBlocks(section);
    expect(queries).toHaveLength(2);
    const [expenseSql, notApprovedSql] = queries.map((query) => {
      expect(query).toContain("%wyjazd B%");
      return query.replaceAll("%wyjazd B%", "%wyjazd A%");
    });
    const control = controlQuestions.find(({ question }) => question === "Ile kosztował wyjazd A?");
    const expected = await control?.expect(db);
    if (expected?.kind !== "amounts") {
      throw new Error("The control question about a tag expects amounts.");
    }

    expect(await run(expenseSql)).toEqual(
      expected.amounts.map(({ currency, amountMinor }) => ({
        tag_name: "wyjazd A",
        currency,
        expense_minor: String(amountMinor),
      })),
    );
    expect(await run(notApprovedSql)).toEqual([
      { tag_name: "wyjazd A", not_approved_count: String(expected.counts[0].value) },
    ]);
  });
});
