// The expectations of the control questions of the chat (`npm run
// chat:check`) compute on the made-up data of the browser tests: the rows of
// `writeFixtureData` written into the test database after `truncateTables()`.
// The model is never asked; only what a right answer must hold is checked.

import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";

import { writeFixtureData } from "../../../e2e/global-setup";
import {
  type ControlQuestion,
  controlQuestions,
  type Expectation,
} from "../../../scripts/chat-check-questions";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeAll(async () => {
  await truncateTables(pool);
  await writeFixtureData(db);
});

afterAll(async () => {
  await pool.end();
});

function question(topic: string): ControlQuestion {
  const found = controlQuestions.find((control) => control.topic === topic);
  if (found === undefined) {
    throw new Error(`No control question about ${topic}.`);
  }
  return found;
}

function amountsOf(expectation: Expectation) {
  if (expectation.kind !== "amounts") {
    throw new Error(`Expected amounts, got ${expectation.kind}.`);
  }
  return expectation.amounts;
}

describe("the control questions of the chat on the fixtures", () => {
  it("has fourteen questions, the two new ones last", () => {
    expect(controlQuestions).toHaveLength(14);
    expect(controlQuestions.slice(-2).map((control) => control.topic)).toEqual([
      "a total of two months per currency",
      "one person in a foreign currency",
    ]);
  });

  it("expects one expense total of February and March per currency", async () => {
    const amounts = amountsOf(await question("a total of two months per currency").expect(db));
    const currencies = amounts.map((amount) => amount.currency);
    expect(new Set(currencies).size).toBe(currencies.length);
    expect(currencies.length).toBeGreaterThanOrEqual(2);
    for (const amount of amounts) {
      expect(amount.measure).toBe("expense 2026-02..03");
      expect(amount.amountMinor).toBeGreaterThan(0n);
    }
  });

  it("expects exactly one amount in euro for the person", async () => {
    const amounts = amountsOf(await question("one person in a foreign currency").expect(db));
    expect(amounts).toHaveLength(1);
    expect(amounts[0].currency).toBe("EUR");
    expect(amounts[0].amountMinor).toBeGreaterThan(0n);
  });
});
