// A run of the suggestions of categories on made-up data: a suggestion
// created from a rule and kept by a second run, refreshed at a new version,
// withdrawn after its rule is deleted or marked "Do poprawy", superseded by a
// stronger rule, a conflict and its withdrawal, a rejected suggestion that
// does not come back, a transaction with parts that gets none, the counts of
// use of the rules, and two runs at once or a run that a rejection overtakes;
// and the suggestions of the approved history with the same or a similar
// description, withdrawn when the history no longer agrees.
// No run writes a part, moves a version or appends a history entry.

import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { applyCategorySuggestions } from "@/lib/category-suggestions/apply-write";
import { getCurrentCategorySuggestion } from "@/lib/category-suggestions/queries";
import { rejectCategorySuggestion } from "@/lib/category-suggestions/suggestion-write";
import { updateCategory } from "@/lib/catalog/category-write";
import {
  categorySuggestionRules,
  categorySuggestions,
  classificationRules,
  historyEntries,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import type {
  AccountId,
  CategoryId,
  ClassificationRuleId,
  TransactionId,
} from "@/lib/ids";
import { containsPattern } from "@/lib/rules/pattern";
import { createRule, deleteRule } from "@/lib/rules/rule-write";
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

const EMPTY = {
  created: 0,
  replaced: 0,
  withdrawn: 0,
  overridden: 0,
  refreshed: 0,
  unchanged: 0,
  conflicts: 0,
  skippedChanged: 0,
};

async function insertTransaction(description: string, amountMinor = -1250n): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate: "2026-03-10", amountMinor, description, origin: "manual" })
    .returning({ id: transactions.id });
  return row.id;
}

async function addRule(
  text: string,
  categoryId: CategoryId,
  input: { priority?: number; label?: string | null } = {},
): Promise<ClassificationRuleId> {
  const result = await createRule(db, {
    pattern: containsPattern(text),
    categoryId,
    label: input.label ?? null,
    reportingClass: "standard",
    priority: input.priority ?? 100,
    direction: null,
    accountId: null,
  });
  if (!result.ok) {
    throw new Error(`The rule was refused: ${result.reason}`);
  }
  return result.id;
}

function run() {
  return applyCategorySuggestions(db, { scope: "all", trigger: "manual" });
}

/** The suggestions of a transaction, oldest first, with their rules. */
async function suggestionsOf(id: TransactionId) {
  const rows = await db
    .select({
      id: categorySuggestions.id,
      status: categorySuggestions.status,
      source: categorySuggestions.source,
      categoryId: categorySuggestions.categoryId,
      label: categorySuggestions.label,
      transactionVersion: categorySuggestions.transactionVersion,
      decided: sql<boolean>`${categorySuggestions.decidedAt} IS NOT NULL`,
    })
    .from(categorySuggestions)
    .where(eq(categorySuggestions.transactionId, id))
    .orderBy(asc(categorySuggestions.id));
  const links = await db
    .select({ suggestionId: categorySuggestionRules.suggestionId, ruleId: categorySuggestionRules.ruleId })
    .from(categorySuggestionRules)
    .orderBy(asc(categorySuggestionRules.ruleId));
  return rows.map((row) => ({
    ...row,
    ruleIds: links.filter((link) => link.suggestionId === row.id).map((link) => link.ruleId),
  }));
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

async function usageOf(id: ClassificationRuleId) {
  const [row] = await db
    .select({ usage: classificationRules.usageCount, used: sql<boolean>`${classificationRules.lastUsedAt} IS NOT NULL` })
    .from(classificationRules)
    .where(eq(classificationRules.id, id));
  return row;
}

async function touch(id: TransactionId): Promise<void> {
  await db
    .update(transactions)
    .set({ updatedAt: sql`${transactions.updatedAt} + interval '1 second'` })
    .where(eq(transactions.id, id));
}

async function entryCount(): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(historyEntries);
  return row.count;
}

describe("applyCategorySuggestions", () => {
  it("creates a pending suggestion from a matching rule without touching the transaction", async () => {
    const id = await insertTransaction("Sklep 1 zakupy");
    const other = await insertTransaction("Kawiarnia 2");
    const rule = await addRule("sklep 1", categoryA);
    const version = await versionOf(id);
    const entries = await entryCount();

    expect(await run()).toEqual({ ...EMPTY, created: 1 });

    expect(await suggestionsOf(id)).toEqual([
      {
        id: expect.any(String),
        status: "pending",
        source: "description_rule",
        categoryId: categoryA,
        label: null,
        transactionVersion: version,
        decided: false,
        ruleIds: [rule],
      },
    ]);
    expect(await suggestionsOf(other)).toEqual([]);
    expect(await versionOf(id)).toBe(version);
    expect(await db.select().from(transactionParts)).toEqual([]);
    expect(await entryCount()).toBe(entries);
    expect(await usageOf(rule)).toEqual({ usage: 1, used: true });
  });

  it("suggests from a rule on the other party before a rule on the description", async () => {
    const [row] = await db
      .insert(transactions)
      .values({
        accountId,
        bookingDate: "2026-03-10",
        amountMinor: -1250n,
        description: "Sklep 1 zakupy",
        counterpartyName: " sklep  żabka 1",
        origin: "bank",
      })
      .returning({ id: transactions.id });
    await addRule("sklep 1", categoryA, { priority: 0 });
    const result = await createRule(db, {
      kind: "counterparty_exact",
      counterpartyName: "Sklep Żabka 1",
      categoryId: categoryB,
      label: null,
      reportingClass: "standard",
      priority: 10000,
      direction: null,
      accountId: null,
    });
    if (!result.ok) {
      throw new Error(`The rule was refused: ${result.reason}`);
    }

    expect(await run()).toEqual({ ...EMPTY, created: 1 });
    expect(await suggestionsOf(row.id)).toMatchObject([
      { status: "pending", source: "counterparty_rule", categoryId: categoryB, ruleIds: [result.id] },
    ]);
    expect(await usageOf(result.id)).toEqual({ usage: 1, used: true });
  });

  it("keeps the same suggestion on a second run, counting no new use", async () => {
    const id = await insertTransaction("Sklep 1");
    const rule = await addRule("sklep 1", categoryA);
    await run();
    const before = await suggestionsOf(id);

    expect(await run()).toEqual({ ...EMPTY, unchanged: 1 });
    expect(await suggestionsOf(id)).toEqual(before);
    expect(await usageOf(rule)).toEqual({ usage: 1, used: true });
  });

  it("refreshes the version of a suggestion whose transaction changed", async () => {
    const id = await insertTransaction("Sklep 1");
    const rule = await addRule("sklep 1", categoryA);
    await run();
    await touch(id);

    expect(await run()).toEqual({ ...EMPTY, refreshed: 1 });
    const [suggestion] = await suggestionsOf(id);
    expect(suggestion).toMatchObject({ status: "pending", transactionVersion: await versionOf(id) });
    expect(await usageOf(rule)).toEqual({ usage: 1, used: true });
  });

  it("withdraws a suggestion after its rule is deleted", async () => {
    const id = await insertTransaction("Sklep 1");
    const rule = await addRule("sklep 1", categoryA);
    await run();
    await deleteRule(db, { id: rule });

    expect(await run()).toEqual({ ...EMPTY, withdrawn: 1 });
    expect(await suggestionsOf(id)).toMatchObject([
      { status: "withdrawn", decided: true, ruleIds: [rule] },
    ]);
  });

  it("withdraws a suggestion after its rule is marked to fix", async () => {
    const id = await insertTransaction("Sklep 1");
    await addRule("sklep 1", categoryA);
    await run();
    // A first subcategory makes the root unselectable: the rule is "Do poprawy".
    await insertSubcategory(db, categoryA, { name: "Podkategoria 1", kind: "expense" });

    expect(await run()).toEqual({ ...EMPTY, withdrawn: 1 });
    expect(await suggestionsOf(id)).toMatchObject([{ status: "withdrawn" }]);
  });

  it("supersedes a suggestion with the one of a rule of a lower priority", async () => {
    const id = await insertTransaction("Sklep 1 zakupy");
    const weak = await addRule("sklep 1", categoryA);
    await run();
    const strong = await addRule("zakupy", categoryB, { priority: 10 });

    expect(await run()).toEqual({ ...EMPTY, replaced: 1 });
    expect(await suggestionsOf(id)).toMatchObject([
      { status: "superseded", categoryId: categoryA, decided: true, ruleIds: [weak] },
      { status: "pending", categoryId: categoryB, decided: false, ruleIds: [strong] },
    ]);
    expect(await usageOf(strong)).toEqual({ usage: 1, used: true });
  });

  it("gives one suggestion with both rules of one target, labels in another case included", async () => {
    const labeled = await insertRootCategory(db, {
      name: "Kategoria C",
      kind: "expense",
      type: "labeled",
    });
    const id = await insertTransaction("Sklep 1 zakupy");
    const first = await addRule("sklep 1", labeled, { label: "Etykieta A" });
    const second = await addRule("zakupy", labeled, { label: "etykieta a" });

    expect(await run()).toEqual({ ...EMPTY, created: 1 });
    const [suggestion] = await suggestionsOf(id);
    expect(suggestion).toMatchObject({ status: "pending", label: "Etykieta A" });
    expect([...suggestion.ruleIds].sort()).toEqual([first, second].sort());
  });

  it("gives a conflict for rules of equal priority with different targets, and withdraws it", async () => {
    const id = await insertTransaction("Sklep 1 zakupy");
    const first = await addRule("sklep 1", categoryA);
    const second = await addRule("zakupy", categoryB);

    expect(await run()).toEqual({ ...EMPTY, conflicts: 1 });
    const [conflict] = await suggestionsOf(id);
    expect(conflict).toMatchObject({ status: "conflict", categoryId: null, decided: false });
    expect([...conflict.ruleIds].sort()).toEqual([first, second].sort());
    // A conflict counts no use.
    expect(await usageOf(first)).toEqual({ usage: 0, used: false });

    await deleteRule(db, { id: second });
    expect(await run()).toEqual({ ...EMPTY, replaced: 1 });
    expect(await suggestionsOf(id)).toMatchObject([
      { status: "superseded", categoryId: null },
      { status: "pending", categoryId: categoryA, ruleIds: [first] },
    ]);
  });

  it("withdraws a conflict when no rule matches any longer", async () => {
    const id = await insertTransaction("Sklep 1 zakupy");
    const first = await addRule("sklep 1", categoryA);
    const second = await addRule("zakupy", categoryB);
    await run();
    await deleteRule(db, { id: first });
    await deleteRule(db, { id: second });

    expect(await run()).toEqual({ ...EMPTY, withdrawn: 1 });
    expect(await suggestionsOf(id)).toMatchObject([{ status: "withdrawn", categoryId: null }]);
  });

  it("does not bring a rejected suggestion back", async () => {
    const id = await insertTransaction("Sklep 1");
    await addRule("sklep 1", categoryA);
    await run();
    const [suggestion] = await suggestionsOf(id);
    expect(await rejectCategorySuggestion(db, { suggestionId: suggestion.id })).toEqual({ ok: true });

    expect(await run()).toEqual(EMPTY);
    expect(await suggestionsOf(id)).toMatchObject([{ status: "rejected" }]);
  });

  it("suggests again with another set of rules after a rejection", async () => {
    const id = await insertTransaction("Sklep 1 zakupy");
    await addRule("sklep 1", categoryA);
    await run();
    const [suggestion] = await suggestionsOf(id);
    await rejectCategorySuggestion(db, { suggestionId: suggestion.id });
    await addRule("zakupy", categoryA);

    expect(await run()).toEqual({ ...EMPTY, created: 1 });
    expect(await suggestionsOf(id)).toMatchObject([{ status: "rejected" }, { status: "pending" }]);
  });

  it("gives no suggestion to a transaction with parts, and overrides the one it had", async () => {
    const withParts = await insertTransaction("Sklep 1 z częścią");
    await db.insert(transactionParts).values({
      transactionId: withParts,
      categoryId: categoryB,
      amountMinor: -1250n,
      approved: false,
    });
    const later = await insertTransaction("Sklep 1 później");
    await addRule("sklep 1", categoryA);

    expect(await run()).toEqual({ ...EMPTY, created: 1 });
    expect(await suggestionsOf(withParts)).toEqual([]);

    // Parts written by hand, not through a write that ends the suggestion.
    await db.insert(transactionParts).values({
      transactionId: later,
      categoryId: categoryB,
      amountMinor: -1250n,
      approved: true,
    });
    expect(await run()).toEqual({ ...EMPTY, overridden: 1 });
    expect(await suggestionsOf(later)).toMatchObject([{ status: "overridden", decided: true }]);
  });

  it("runs on the transactions of the scope only", async () => {
    const first = await insertTransaction("Sklep 1 a");
    const second = await insertTransaction("Sklep 1 b");
    await addRule("sklep 1", categoryA);

    expect(
      await applyCategorySuggestions(db, { scope: [second], trigger: "rule_created" }),
    ).toEqual({ ...EMPTY, created: 1 });
    expect(await suggestionsOf(first)).toEqual([]);
    expect(await suggestionsOf(second)).toMatchObject([{ status: "pending" }]);
    expect(await applyCategorySuggestions(db, { scope: [], trigger: "manual" })).toEqual(EMPTY);
  });

  it("leaves a rule with labels turned on under it out until it is fixed", async () => {
    const id = await insertTransaction("Sklep 1");
    await addRule("sklep 1", categoryA);
    await run();
    const result = await updateCategory(db, {
      id: categoryA,
      name: "Kategoria A",
      kind: "expense",
      labeled: true,
    });
    expect(result.ok).toBe(true);

    expect(await run()).toEqual({ ...EMPTY, withdrawn: 1 });
    expect(await suggestionsOf(id)).toMatchObject([{ status: "withdrawn" }]);
  });

  it("keeps one current suggestion when two runs meet on a transaction", async () => {
    const id = await insertTransaction("Sklep 1");
    const rule = await addRule("sklep 1", categoryA);

    const [first, second] = await Promise.all([run(), run()]);
    const total = (key: keyof typeof EMPTY) => first[key] + second[key];
    expect(total("created")).toBe(1);
    expect(total("skippedChanged") + total("unchanged")).toBe(1);
    expect(await suggestionsOf(id)).toMatchObject([{ status: "pending" }]);
    expect(await usageOf(rule)).toEqual({ usage: 1, used: true });
  });

  it("skips a transaction whose suggestion was rejected after the reads", async () => {
    const id = await insertTransaction("Sklep 1 zakupy");
    await addRule("sklep 1", categoryA);
    await run();
    const [suggestion] = await suggestionsOf(id);
    await addRule("zakupy", categoryB, { priority: 10 });

    // A second client holds the lock of the transaction, as a rejection does,
    // so the run reads, decides to supersede the suggestion and waits.
    const blocker = await pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM transactions WHERE id = $1 FOR NO KEY UPDATE", [id]);
      const running = run();
      await waitForLockWait();
      await blocker.query(
        "UPDATE category_suggestions SET status = 'rejected', decided_at = now() WHERE id = $1",
        [suggestion.id],
      );
      await blocker.query("COMMIT");
      expect(await running).toEqual({ ...EMPTY, skippedChanged: 1 });
    } finally {
      blocker.release();
    }
    expect(await suggestionsOf(id)).toMatchObject([{ status: "rejected" }]);

    // The next run reads the rejection and gives the stronger rule's suggestion.
    expect(await run()).toEqual({ ...EMPTY, created: 1 });
  });
});

/** Gives the transaction one approved part of its whole amount in `categoryId`, as an approval would. */
async function approve(id: TransactionId, categoryId: CategoryId, amountMinor = -1250n): Promise<void> {
  await db.insert(transactionParts).values({ transactionId: id, categoryId, amountMinor, approved: true });
}

describe("applyCategorySuggestions with the history", () => {
  it("suggests the target of an approved transaction with the same description", async () => {
    await approve(await insertTransaction("Piekarnia 1"), categoryA);
    const id = await insertTransaction("piekarnia  1");
    const entries = await entryCount();

    expect(await run()).toEqual({ ...EMPTY, created: 1 });
    expect(await suggestionsOf(id)).toMatchObject([
      { status: "pending", source: "exact_history", categoryId: categoryA, ruleIds: [] },
    ]);
    const [row] = await db
      .select({ confidence: categorySuggestions.confidenceBps, reason: categorySuggestions.reason })
      .from(categorySuggestions)
      .where(eq(categorySuggestions.transactionId, id));
    expect(row).toEqual({ confidence: 7500, reason: "1/1" });
    expect(await getCurrentCategorySuggestion(db, id)).toMatchObject({
      source: "exact_history",
      confidenceBps: 7500,
      historyShare: { agreeing: 1, total: 1 },
      rules: [],
    });
    expect(await entryCount()).toBe(entries);
  });

  it("suggests from a similar description, and nothing from another currency or direction", async () => {
    await approve(await insertTransaction("Piekarnia 1 zakupy"), categoryA);
    await approve(await insertTransaction("Piekarnia 7 zwrot", 1250n), categoryB, 1250n);
    const similar = await insertTransaction("Piekarnia 2 zakupy");
    const income = await insertTransaction("Piekarnia 3 zakupy", 900n);

    expect(await run()).toEqual({ ...EMPTY, created: 1 });
    expect(await suggestionsOf(similar)).toMatchObject([
      { status: "pending", source: "similar_history", categoryId: categoryA },
    ]);
    expect(await suggestionsOf(income)).toEqual([]);
  });

  it("withdraws a suggestion of the history once the history no longer agrees", async () => {
    await approve(await insertTransaction("Piekarnia 1"), categoryA);
    const id = await insertTransaction("Piekarnia 1");
    await run();
    await approve(await insertTransaction("Piekarnia 1"), categoryB);

    expect(await run()).toEqual({ ...EMPTY, withdrawn: 1 });
    expect(await suggestionsOf(id)).toMatchObject([
      { status: "withdrawn", source: "exact_history", decided: true },
    ]);
  });

  it("lets a rule supersede a suggestion of the history", async () => {
    await approve(await insertTransaction("Piekarnia 1"), categoryA);
    const id = await insertTransaction("Piekarnia 1");
    await run();
    const rule = await addRule("piekarnia", categoryB);

    expect(await run()).toEqual({ ...EMPTY, replaced: 1 });
    expect(await suggestionsOf(id)).toMatchObject([
      { status: "superseded", source: "exact_history" },
      { status: "pending", source: "description_rule", categoryId: categoryB, ruleIds: [rule] },
    ]);
  });

  it("does not bring a rejected suggestion of the history back", async () => {
    await approve(await insertTransaction("Piekarnia 1"), categoryA);
    await approve(await insertTransaction("Piekarnia 1"), categoryA);
    const id = await insertTransaction("Piekarnia 1");
    await run();
    const [suggestion] = await suggestionsOf(id);
    expect(await rejectCategorySuggestion(db, { suggestionId: suggestion.id })).toEqual({ ok: true });
    // Its similar layer gives the same target from another source.
    expect(await run()).toEqual({ ...EMPTY, created: 1 });
    const [, similar] = await suggestionsOf(id);
    expect(similar).toMatchObject({ status: "pending", source: "similar_history" });
    expect(await rejectCategorySuggestion(db, { suggestionId: similar.id })).toEqual({ ok: true });

    expect(await run()).toEqual(EMPTY);
  });
});

/** Waits until a query of the test database waits for a lock. */
async function waitForLockWait(): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const result = await pool.query<{ waiting: number }>(
      "SELECT count(*)::int AS waiting FROM pg_stat_activity" +
        " WHERE datname = current_database() AND wait_event_type = 'Lock'",
    );
    if (result.rows[0].waiting > 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("No query waited for a lock.");
}
