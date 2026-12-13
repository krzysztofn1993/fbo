// The record of an answer of the model on made-up data: a suggestion of the
// model with its confidence and reason, an answer without one, a transaction
// that changed since the question (nothing recorded), one answered about
// already, an answer without a suggestion replaced once the categories offered
// changed, a suggestion of the rules that the model does not replace, and a
// run of the rules and the history that keeps the suggestion of the model,
// refreshed at a new version of its transaction while its category fits it.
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
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";
import { containsPattern } from "@/lib/rules/pattern";
import { createRule } from "@/lib/rules/rule-write";
import { transactionVersion } from "@/lib/transactions/approval-sql";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 4 });
const db = drizzle({ client: pool });

/** Made-up keys of two lists of categories offered to the model. */
const KEY_1 = "1".repeat(64);
const KEY_2 = "2".repeat(64);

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
        offeredCategoriesKey: KEY_1,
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
          offeredCategoriesKey: KEY_1,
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
    const answer = {
      outcome: "suggested" as const,
      candidate: modelCandidate(categoryA),
      offeredCategoriesKey: KEY_1,
    };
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
      offeredCategoriesKey: KEY_1,
    });
    expect(
      await recordModelSuggestion(db, { transactionId: answered.id, version: answered.version, ...answer }),
    ).toBe("skippedChanged");
    expect(await suggestionsOf(answered.id)).toEqual([]);
    expect(await attemptsOf(answered.id)).toEqual([{ outcome: "no_suggestion" }]);
  });

  it("replaces an answer without a suggestion about other categories, and keeps one about the same", async () => {
    const { id, version } = await insertTransaction("Usługa 1");
    const record = (outcome: "suggested" | "no_suggestion", offeredCategoriesKey: string) =>
      recordModelSuggestion(db, {
        transactionId: id,
        version,
        outcome,
        candidate: outcome === "suggested" ? modelCandidate(categoryA) : { kind: "none" },
        offeredCategoriesKey,
      });
    const stored = () =>
      db
        .select({
          outcome: modelSuggestionAttempts.outcome,
          key: modelSuggestionAttempts.offeredCategoriesKey,
          at: modelSuggestionAttempts.attemptedAt,
        })
        .from(modelSuggestionAttempts)
        .where(eq(modelSuggestionAttempts.transactionId, id));

    expect(await record("no_suggestion", KEY_1)).toBe("unchanged");
    const [first] = await stored();
    expect(first).toMatchObject({ outcome: "no_suggestion", key: KEY_1 });
    // Another pass about the same categories: the answer holds, nothing is written.
    expect(await record("suggested", KEY_1)).toBe("skippedChanged");
    expect(await suggestionsOf(id)).toEqual([]);

    // The categories changed (one was added): the new answer replaces the old one.
    expect(await record("suggested", KEY_2)).toBe("created");
    const [second] = await stored();
    expect(second).toMatchObject({ outcome: "suggested", key: KEY_2 });
    expect(second.at.getTime()).toBeGreaterThanOrEqual(first.at.getTime());
    expect(await suggestionsOf(id)).toMatchObject([{ status: "pending", source: "model" }]);

    // A suggestion holds only for its categories too: a later answer about
    // other ones (a pass that overlapped with a change of the tree) replaces
    // it, and an answer without a suggestion withdraws the suggestion.
    expect(await record("no_suggestion", KEY_1)).toBe("withdrawn");
    expect(await stored()).toMatchObject([{ outcome: "no_suggestion", key: KEY_1 }]);
    expect(await suggestionsOf(id)).toMatchObject([{ status: "withdrawn", source: "model" }]);
    await writesNothingElse(id, version);
  });

  it("records nothing once the user rejected a suggestion of the model, whatever the categories", async () => {
    const { id, version } = await insertTransaction("Usługa 1");
    const record = (outcome: "suggested" | "no_suggestion", offeredCategoriesKey: string) =>
      recordModelSuggestion(db, {
        transactionId: id,
        version,
        outcome,
        candidate: outcome === "suggested" ? modelCandidate(categoryA) : { kind: "none" },
        offeredCategoriesKey,
      });
    expect(await record("suggested", KEY_1)).toBe("created");
    await db
      .update(categorySuggestions)
      .set({ status: "rejected", decidedAt: sql`now()` })
      .where(eq(categorySuggestions.transactionId, id));

    expect(await record("no_suggestion", KEY_2)).toBe("skippedChanged");
    expect(await record("suggested", KEY_2)).toBe("skippedChanged");
    expect(await attemptsOf(id)).toEqual([{ outcome: "suggested" }]);
    expect(await suggestionsOf(id)).toMatchObject([{ status: "rejected", source: "model" }]);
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
        offeredCategoriesKey: KEY_1,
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
      offeredCategoriesKey: KEY_1,
    });
    await applyCategorySuggestions(db, { scope: "all", trigger: "manual" });
    expect(await suggestionsOf(modelled.id)).toMatchObject([
      { status: "pending", source: "model", categoryId: categoryA },
    ]);
  });
  it("refreshes a suggestion of the model when its transaction changes, and withdraws it once its category no longer fits", async () => {
    const modelled = await insertTransaction("Usługa 1");
    await recordModelSuggestion(db, {
      transactionId: modelled.id,
      version: modelled.version,
      outcome: "suggested",
      candidate: modelCandidate(categoryA),
      offeredCategoriesKey: KEY_1,
    });
    // The bank fills in the other party: a new version of the transaction.
    await db
      .update(transactions)
      .set({ counterpartyName: "Kontrahent 1", updatedAt: sql`${transactions.updatedAt} + interval '1 second'` })
      .where(eq(transactions.id, modelled.id));
    const changed = await versionOf(modelled.id);
    expect(changed).not.toBe(modelled.version);

    expect(await applyCategorySuggestions(db, { scope: "all", trigger: "manual" })).toMatchObject({
      refreshed: 1,
    });
    const refreshed = await db
      .select({ status: categorySuggestions.status, version: categorySuggestions.transactionVersion })
      .from(categorySuggestions)
      .where(eq(categorySuggestions.transactionId, modelled.id));
    expect(refreshed).toEqual([{ status: "pending", version: changed }]);

    // A first subcategory makes the root unselectable: the target no longer fits.
    await insertSubcategory(db, categoryA, { name: "Podkategoria 1", kind: "expense" });
    await db
      .update(transactions)
      .set({ updatedAt: sql`${transactions.updatedAt} + interval '1 second'` })
      .where(eq(transactions.id, modelled.id));
    expect(await applyCategorySuggestions(db, { scope: "all", trigger: "manual" })).toMatchObject({
      withdrawn: 1,
    });
    expect(await suggestionsOf(modelled.id)).toMatchObject([{ status: "withdrawn", source: "model" }]);
  });
});
