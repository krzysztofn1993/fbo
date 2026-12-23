// The expectations of the control questions of the chat (`npm run
// chat:check`) compute on the made-up data of the browser tests: the rows of
// `writeFixtureData` and the transactions the script adds to them, written into
// the test database after `truncateTables()`.
// The model is never asked; only what a right answer must hold is checked.

import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";

import { fixtureAccounts } from "../../../e2e/fixtures/catalog";
import { fixtureTags } from "../../../e2e/fixtures/tags";
import { fixtureTransactions } from "../../../e2e/fixtures/transactions";
import { writeFixtureData } from "../../../e2e/global-setup";
import {
  checkTransactions,
  type ControlQuestion,
  controlQuestions,
  type Expectation,
  insertCheckTransactions,
} from "../../../scripts/chat-check-questions";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeAll(async () => {
  await truncateTables(pool);
  await writeFixtureData(db);
  await insertCheckTransactions(db);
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
  it("has fifteen questions, the one about a tag last", () => {
    expect(controlQuestions).toHaveLength(15);
    expect(controlQuestions.slice(-3).map((control) => control.topic)).toEqual([
      "a total of two months per currency",
      "one person in a foreign currency",
      "the expense of a tag, with its transactions not approved",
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

  it("expects the approved expense of the tag per currency and the number of the others", async () => {
    // The rows the fixtures and the script put the tag on, in the way of the reports.
    const tag = fixtureTags.find(({ name }) => name === "wyjazd A");
    const approved = new Map<string, bigint>();
    for (const fixture of fixtureTransactions) {
      if (fixture.description !== null && tag?.transactions.includes(fixture.description)) {
        const currency = fixtureAccounts.find(({ name }) => name === fixture.account)?.currency ?? "";
        approved.set(currency, (approved.get(currency) ?? 0n) - fixture.amountMinor);
      }
    }
    expect([...approved.keys()].sort()).toEqual(["EUR", "PLN"]);
    const waiting = checkTransactions.filter((transaction) => transaction.tag === "wyjazd A");
    expect(waiting.map((transaction) => transaction.part)).toEqual([undefined]);

    const control = question("the expense of a tag, with its transactions not approved");
    expect(control.question).toBe("Ile kosztował wyjazd A?");
    expect(await control.expect(db)).toEqual({
      kind: "amounts",
      amounts: ["EUR", "PLN"].map((currency) => ({
        measure: "tag expense",
        currency,
        amountMinor: approved.get(currency),
      })),
      counts: [{ measure: "transactions of the tag not approved", value: 1 }],
    });
  });
});
