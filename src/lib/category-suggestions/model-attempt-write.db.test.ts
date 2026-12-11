// The record of an answer of the model on made-up data: a suggestion of the
// model with its confidence and reason, an answer without one, a transaction
// that changed since the question (nothing recorded), one answered about
// already, a suggestion of the rules that the model does not replace, and a
// run of the rules and the history that keeps the suggestion of the model.
// Nothing writes a part, moves a version or appends a history entry.

import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { applyCategorySuggestions } from "@/lib/category-suggestions/apply-write";
import type { Candidate } from "@/lib/category-suggestions/cascade";
import { recordModelSuggestion } from "@/lib/category-suggestions/model-attempt-write";
import {
  categorySuggestions,
  historyEntries,
  modelSuggestionAttempts,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";
import { containsPattern } from "@/lib/rules/pattern";
import { createRule } from "@/lib/rules/rule-write";
import { transactionVersion } from "@/lib/transactions/approval-sql";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 4 });
const db = drizzle({ client: pool });

let accountId: AccountId;
let categoryA: CategoryId;
let categoryB: CategoryId;

beforeEach(async () => {
  await truncateTables(pool);
  accountId = await insertAccount(db);
  categoryA = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
  categoryB = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
});

afterAll(async () => {
  await pool.end();
});

async function insertTransaction(description: string): Promise<{ id: TransactionId; version: string }> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate: "2026-03-10", amountMinor: -1250n, description, origin: "manual" })
    .returning({ id: transactions.id });
  return { id: row.id, version: await versionOf(row.id) };
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

function modelCandidate(categoryId: CategoryId): Candidate {
  return {
    kind: "target",
    source: "model",
    ruleIds: [],
    target: { categoryId, label: null, reportingClass: "standard" },
    confidenceBps: 8200,
    reason: "Zakupy w sklepie",
  };
}

async function suggestionsOf(id: TransactionId) {
  return db
    .select({
      status: categorySuggestions.status,
      source: categorySuggestions.source,
      categoryId: categorySuggestions.categoryId,
      confidenceBps: categorySuggestions.confidenceBps,
      reason: categorySuggestions.reason,
    })
    .from(categorySuggestions)
    .where(eq(categorySuggestions.transactionId, id))
    .orderBy(asc(categorySuggestions.id));
}

async function attemptsOf(id: TransactionId) {
  return db
    .select({ outcome: modelSuggestionAttempts.outcome })
    .from(modelSuggestionAttempts)
    .where(eq(modelSuggestionAttempts.transactionId, id));
}

async function writesNothingElse(id: TransactionId, version: string): Promise<void> {
  expect(await versionOf(id)).toBe(version);
  expect(await db.select().from(transactionParts)).toEqual([]);
  const [entries] = await db.select({ count: sql<number>`count(*)::int` }).from(historyEntries);
  expect(entries.count).toBe(0);
}

describe("recordModelSuggestion", () => {
  it("records a suggestion of the model with its confidence and reason", async () => {
    const { id, version } = await insertTransaction("Usługa 1");
    expect(
      await recordModelSuggestion(db, {
        transactionId: id,
        version,
        outcome: "suggested",
        candidate: modelCandidate(categoryA),
      }),
    ).toBe("created");
    expect(await suggestionsOf(id)).toEqual([
      {
        status: "pending",
        source: "model",
        categoryId: categoryA,
        confidenceBps: 8200,
        reason: "Zakupy w sklepie",
      },
    ]);
    expect(await attemptsOf(id)).toEqual([{ outcome: "suggested" }]);
    await writesNothingElse(id, version);
  });

  it("records an answer without a suggestion and an invalid one", async () => {
    const none = await insertTransaction("Usługa 1");
    const invalid = await insertTransaction("Usługa 2");
    for (const [{ id, version }, outcome] of [
      [none, "no_suggestion"],
      [invalid, "invalid_answer"],
    ] as const) {
      expect(
        await recordModelSuggestion(db, {
          transactionId: id,
          version,
          outcome,
          // A candidate given with another outcome is never written.
          candidate: modelCandidate(categoryA),
        }),
      ).toBe("unchanged");
      expect(await suggestionsOf(id)).toEqual([]);
      expect(await attemptsOf(id)).toEqual([{ outcome }]);
    }
  });

  it("records nothing for a transaction that changed since the question or was answered already", async () => {
    const changed = await insertTransaction("Usługa 1");
    await db
      .update(transactions)
      .set({ updatedAt: sql`${transactions.updatedAt} + interval '1 second'` })
      .where(eq(transactions.id, changed.id));
    const answer = { outcome: "suggested" as const, candidate: modelCandidate(categoryA) };
    expect(
      await recordModelSuggestion(db, { transactionId: changed.id, version: changed.version, ...answer }),
    ).toBe("skippedChanged");
    expect(await suggestionsOf(changed.id)).toEqual([]);
    expect(await attemptsOf(changed.id)).toEqual([]);

    const answered = await insertTransaction("Usługa 2");
    await recordModelSuggestion(db, {
      transactionId: answered.id,
      version: answered.version,
      outcome: "no_suggestion",
      candidate: { kind: "none" },
    });
    expect(
      await recordModelSuggestion(db, { transactionId: answered.id, version: answered.version, ...answer }),
    ).toBe("skippedChanged");
    expect(await suggestionsOf(answered.id)).toEqual([]);
    expect(await attemptsOf(answered.id)).toEqual([{ outcome: "no_suggestion" }]);
  });

  it("never replaces a suggestion of the rules, and a run of the rules keeps that of the model", async () => {
    const ruled = await insertTransaction("Sklep 1");
    const rule = await createRule(db, {
      pattern: containsPattern("sklep 1"),
      categoryId: categoryB,
      label: null,
      reportingClass: "standard",
      priority: 100,
      direction: null,
      accountId: null,
    });
    expect(rule.ok).toBe(true);
    await applyCategorySuggestions(db, { scope: "all", trigger: "manual" });
    expect(
      await recordModelSuggestion(db, {
        transactionId: ruled.id,
        version: ruled.version,
        outcome: "suggested",
        candidate: modelCandidate(categoryA),
      }),
    ).toBe("unchanged");
    expect(await suggestionsOf(ruled.id)).toMatchObject([
      { status: "pending", source: "description_rule", categoryId: categoryB },
    ]);
    expect(await attemptsOf(ruled.id)).toEqual([{ outcome: "suggested" }]);

    const modelled = await insertTransaction("Usługa 1");
    await recordModelSuggestion(db, {
      transactionId: modelled.id,
      version: modelled.version,
      outcome: "suggested",
      candidate: modelCandidate(categoryA),
    });
    await applyCategorySuggestions(db, { scope: "all", trigger: "manual" });
    expect(await suggestionsOf(modelled.id)).toMatchObject([
      { status: "pending", source: "model", categoryId: categoryA },
    ]);
  });
});
