// The decisions about one suggestion of a category on made-up data: an
// approval writes the part of its target with an entry that names the source
// of the suggestion, every refusal writes nothing, a rejection changes no
// financial data and appends no entry, and every other write that gives the
// transaction its parts ends the suggestion (approved when it took its target,
// overridden otherwise). Also the reads of the current suggestion, and the
// month totals, which never count one.

import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { applyCategorySuggestions } from "@/lib/category-suggestions/apply-write";
import {
  getCurrentCategorySuggestion,
  readSuggestionMarks,
} from "@/lib/category-suggestions/queries";
import {
  approveCategorySuggestion,
  rejectCategorySuggestion,
} from "@/lib/category-suggestions/suggestion-write";
import { applyProposal, createProposal } from "@/lib/chat/proposal-write";
import { updateCategory } from "@/lib/catalog/category-write";
import {
  categorySuggestions,
  historyEntries,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testChatDatabaseUrl, testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import { parseHistoryDetails } from "@/lib/history/entries";
import {
  type AccountId,
  type CategoryId,
  CategorySuggestionIdSchema,
  type TransactionId,
} from "@/lib/ids";
import { MonthSchema } from "@/lib/reporting/month";
import { monthTotals } from "@/lib/reporting/month-totals";
import { containsPattern } from "@/lib/rules/pattern";
import { createRule, deleteRule } from "@/lib/rules/rule-write";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { approveCategory, saveSplit } from "@/lib/transactions/classification-write";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 4 });
const chatPool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

const MARCH = MonthSchema.parse("2026-03");
const MISSING = CategorySuggestionIdSchema.parse("01900000-0000-7000-8000-0000000000e9");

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
  await chatPool.end();
  await pool.end();
});

async function insertTransaction(description: string, amountMinor = -1250n): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate: "2026-03-10", amountMinor, description, origin: "manual" })
    .returning({ id: transactions.id });
  return row.id;
}

async function addRule(text: string, categoryId: CategoryId, label: string | null = null) {
  const result = await createRule(db, {
    pattern: containsPattern(text),
    categoryId,
    label,
    reportingClass: "standard",
    priority: 100,
    direction: null,
    accountId: null,
  });
  if (!result.ok) {
    throw new Error(`The rule was refused: ${result.reason}`);
  }
  return result.id;
}

/** A transaction "Sklep 1" with the pending suggestion of a rule into `categoryId`. */
async function suggested(categoryId: CategoryId = categoryA, label: string | null = null) {
  const transactionId = await insertTransaction("Sklep 1");
  const ruleId = await addRule("sklep 1", categoryId, label);
  await applyCategorySuggestions(db, { scope: "all", trigger: "manual" });
  const suggestion = await getCurrentCategorySuggestion(db, transactionId);
  if (suggestion === null) {
    throw new Error("Expected a suggestion.");
  }
  return { transactionId, ruleId, suggestionId: suggestion.id, version: await versionOf(transactionId) };
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

async function statusesOf(id: TransactionId) {
  const rows = await db
    .select({ status: categorySuggestions.status })
    .from(categorySuggestions)
    .where(eq(categorySuggestions.transactionId, id))
    .orderBy(asc(categorySuggestions.id));
  return rows.map((row) => row.status);
}

async function partsOf(id: TransactionId) {
  return db
    .select({
      categoryId: transactionParts.categoryId,
      label: transactionParts.label,
      reportingClass: transactionParts.reportingClass,
      amountMinor: transactionParts.amountMinor,
      approved: transactionParts.approved,
    })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, id));
}

/** The entries about transactions (the rules' own entries left out). */
async function transactionEntries() {
  const rows = await db
    .select()
    .from(historyEntries)
    .where(sql`${historyEntries.transactionId} IS NOT NULL`)
    .orderBy(asc(historyEntries.id));
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    batchId: row.batchId,
    details: parseHistoryDetails(row.kind, row.details),
  }));
}

describe("approveCategorySuggestion", () => {
  it("approves the target with an entry naming the source of the suggestion", async () => {
    const { transactionId, suggestionId, version } = await suggested();

    expect(await approveCategorySuggestion(db, { suggestionId, version })).toEqual({ ok: true });

    expect(await partsOf(transactionId)).toEqual([
      { categoryId: categoryA, label: null, reportingClass: "standard", amountMinor: -1250n, approved: true },
    ]);
    expect(await statusesOf(transactionId)).toEqual(["approved"]);
    expect(await transactionEntries()).toEqual([
      {
        kind: "classification_assigned",
        source: "manual",
        transactionId,
        batchId: null,
        details: {
          before: [],
          after: [
            { categoryId: categoryA, label: null, reportingClass: "standard", amountMinor: -1250n, approved: true },
          ],
          suggestion: { source: "description_rule" },
        },
      },
    ]);
    expect(await getCurrentCategorySuggestion(db, transactionId)).toBeNull();
  });

  it("gives the label the spelling of its category", async () => {
    const labeled = await insertRootCategory(db, { name: "Kategoria C", kind: "expense", type: "labeled" });
    const other = await insertTransaction("Inny 1");
    await db.insert(transactionParts).values({
      transactionId: other,
      categoryId: labeled,
      amountMinor: -1250n,
      label: "Etykieta A",
      approved: true,
    });
    const { transactionId, suggestionId, version } = await suggested(labeled, "etykieta a");

    expect(await approveCategorySuggestion(db, { suggestionId, version })).toEqual({ ok: true });
    expect(await partsOf(transactionId)).toMatchObject([{ categoryId: labeled, label: "Etykieta A" }]);
  });

  it("refuses a missing, stale, decided or changed suggestion without writing", async () => {
    const { transactionId, suggestionId, version } = await suggested();

    expect(await approveCategorySuggestion(db, { suggestionId: MISSING, version })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await approveCategorySuggestion(db, { suggestionId, version: "1" })).toEqual({
      ok: false,
      reason: "stale",
    });

    // The transaction changed since the suggestion was written.
    await db
      .update(transactions)
      .set({ updatedAt: sql`${transactions.updatedAt} + interval '1 second'` })
      .where(eq(transactions.id, transactionId));
    expect(
      await approveCategorySuggestion(db, { suggestionId, version: await versionOf(transactionId) }),
    ).toEqual({ ok: false, reason: "stale" });

    expect(await partsOf(transactionId)).toEqual([]);
    expect(await transactionEntries()).toEqual([]);
    expect(await statusesOf(transactionId)).toEqual(["pending"]);

    await applyCategorySuggestions(db, { scope: "all", trigger: "manual" });
    const fresh = await versionOf(transactionId);
    expect(await rejectCategorySuggestion(db, { suggestionId })).toEqual({ ok: true });
    expect(await approveCategorySuggestion(db, { suggestionId, version: fresh })).toEqual({
      ok: false,
      reason: "not-pending",
    });
    expect(await transactionEntries()).toEqual([]);
  });

  it("refuses a suggestion whose category no longer takes its target", async () => {
    const { transactionId, suggestionId, version } = await suggested();
    const changed = await updateCategory(db, {
      id: categoryA,
      name: "Kategoria A",
      kind: "expense",
      labeled: true,
    });
    expect(changed.ok).toBe(true);

    expect(await approveCategorySuggestion(db, { suggestionId, version })).toEqual({
      ok: false,
      reason: "label-required",
    });
    expect(await partsOf(transactionId)).toEqual([]);
    expect(await transactionEntries()).toEqual([]);
  });

  it("refuses a conflict as not pending", async () => {
    const transactionId = await insertTransaction("Sklep 1 zakupy");
    await addRule("sklep 1", categoryA);
    await addRule("zakupy", categoryB);
    await applyCategorySuggestions(db, { scope: "all", trigger: "manual" });
    const conflict = await getCurrentCategorySuggestion(db, transactionId);
    expect(conflict).toMatchObject({ status: "conflict", target: null });

    expect(
      await approveCategorySuggestion(db, {
        suggestionId: conflict!.id,
        version: await versionOf(transactionId),
      }),
    ).toEqual({ ok: false, reason: "not-pending" });
    expect(await rejectCategorySuggestion(db, { suggestionId: conflict!.id })).toEqual({
      ok: false,
      reason: "not-pending",
    });
  });
});

describe("approveCategorySuggestion with the target the page showed", () => {
  it("approves when the expected target is the stored one, the label by its key", async () => {
    const labeled = await insertRootCategory(db, { name: "Kategoria C", kind: "expense", type: "labeled" });
    const { transactionId, suggestionId, version } = await suggested(labeled, "Etykieta A");

    expect(
      await approveCategorySuggestion(db, {
        suggestionId,
        version,
        expected: { categoryId: labeled, label: " etykieta a ", reportingClass: "standard" },
      }),
    ).toEqual({ ok: true });

    expect(await partsOf(transactionId)).toMatchObject([
      { categoryId: labeled, label: "Etykieta A", reportingClass: "standard", approved: true },
    ]);
    expect(await statusesOf(transactionId)).toEqual(["approved"]);
    expect(await transactionEntries()).toMatchObject([
      {
        kind: "classification_assigned",
        source: "manual",
        transactionId,
        details: { suggestion: { source: "description_rule" } },
      },
    ]);
  });

  it("refuses another category, label or class as target-changed without writing", async () => {
    const labeled = await insertRootCategory(db, { name: "Kategoria C", kind: "expense", type: "labeled" });
    const { transactionId, suggestionId, version } = await suggested(labeled, "Etykieta A");

    for (const expected of [
      { categoryId: categoryA, label: "Etykieta A", reportingClass: "standard" },
      { categoryId: labeled, label: "Etykieta B", reportingClass: "standard" },
      { categoryId: labeled, label: null, reportingClass: "standard" },
      { categoryId: labeled, label: "Etykieta A", reportingClass: "business_tax" },
    ] as const) {
      expect(await approveCategorySuggestion(db, { suggestionId, version, expected })).toEqual({
        ok: false,
        reason: "target-changed",
      });
    }

    expect(await partsOf(transactionId)).toEqual([]);
    expect(await versionOf(transactionId)).toBe(version);
    expect(await statusesOf(transactionId)).toEqual(["pending"]);
    expect(await transactionEntries()).toEqual([]);
  });
});

describe("rejectCategorySuggestion", () => {
  it("rejects without a part, a new version or an entry", async () => {
    const { transactionId, suggestionId, version } = await suggested();

    expect(await rejectCategorySuggestion(db, { suggestionId })).toEqual({ ok: true });
    expect(await statusesOf(transactionId)).toEqual(["rejected"]);
    expect(await versionOf(transactionId)).toBe(version);
    expect(await partsOf(transactionId)).toEqual([]);
    expect(await transactionEntries()).toEqual([]);

    expect(await rejectCategorySuggestion(db, { suggestionId })).toEqual({
      ok: false,
      reason: "not-pending",
    });
    expect(await rejectCategorySuggestion(db, { suggestionId: MISSING })).toEqual({
      ok: false,
      reason: "not-found",
    });
  });
});

describe("the end of a suggestion in other writes of parts", () => {
  it("is overridden by an approval of another target", async () => {
    const { transactionId, version } = await suggested();

    const result = await approveCategory(db, {
      transactionId,
      version,
      categoryId: categoryB,
      label: null,
      reportingClass: "standard",
    });
    expect(result.ok).toBe(true);
    expect(await statusesOf(transactionId)).toEqual(["overridden"]);
    const [entry] = await transactionEntries();
    expect(entry.details).not.toHaveProperty("suggestion");
  });

  it("is approved by an approval of its target through the form", async () => {
    const { transactionId, version } = await suggested();

    await approveCategory(db, {
      transactionId,
      version,
      categoryId: categoryA,
      label: null,
      reportingClass: "standard",
    });
    expect(await statusesOf(transactionId)).toEqual(["approved"]);
  });

  it("is overridden by a saved split, even of one part", async () => {
    const { transactionId, version } = await suggested();

    const result = await saveSplit(db, {
      transactionId,
      version,
      parts: [{ categoryId: categoryA, amount: "12,50", label: null, reportingClass: "standard" }],
    });
    expect(result.ok).toBe(true);
    expect(await statusesOf(transactionId)).toEqual(["overridden"]);
  });

  it("is approved by an applied proposal of the chat with the same target", async () => {
    const { transactionId } = await suggested();
    const proposal = await createProposal(db, chatPool, {
      transactionsQuery: `SELECT t.id, 'standard' AS reporting_class FROM transactions t WHERE t.id = '${transactionId}'`,
      categoryId: categoryA,
      label: null,
      modelName: "model 1",
    });
    if (!proposal.ok) {
      throw new Error(`Expected a proposal, got ${proposal.reason}`);
    }

    expect((await applyProposal(db, proposal.id, { confirmApproved: false })).ok).toBe(true);
    expect(await statusesOf(transactionId)).toEqual(["approved"]);
    const [entry] = await transactionEntries();
    expect(entry.source).toBe("chat");
    expect(entry.details).not.toHaveProperty("suggestion");
  });
});

describe("the reads of the current suggestion", () => {
  it("reads the target, the rules in words and the marks of the list", async () => {
    const { transactionId, ruleId, suggestionId } = await suggested();
    const other = await insertTransaction("Kawiarnia 2");

    expect(await getCurrentCategorySuggestion(db, transactionId)).toEqual({
      id: suggestionId,
      status: "pending",
      source: "description_rule",
      target: { categoryId: categoryA, categoryPath: "Kategoria A", label: null, reportingClass: "standard" },
      confidenceBps: null,
      reason: null,
      historyShare: null,
      rules: [
        {
          id: ruleId,
          match: { mode: "contains", text: "sklep 1" },
          priority: 100,
          categoryPath: "Kategoria A",
          label: null,
          reportingClass: "standard",
          deleted: false,
        },
      ],
    });
    expect(await readSuggestionMarks(db, [transactionId, other])).toEqual(
      new Map([
        [
          transactionId,
          {
            status: "pending",
            id: suggestionId,
            source: "description_rule",
            categoryId: categoryA,
            categoryPath: "Kategoria A",
            label: null,
            reportingClass: "standard",
          },
        ],
      ]),
    );

    // A deleted rule is still named until the next run withdraws the suggestion.
    await deleteRule(db, { id: ruleId });
    expect((await getCurrentCategorySuggestion(db, transactionId))?.rules).toMatchObject([
      { id: ruleId, deleted: true },
    ]);
  });

  it("reads no suggestion that is stale", async () => {
    const { transactionId } = await suggested();
    await db
      .update(transactions)
      .set({ updatedAt: sql`${transactions.updatedAt} + interval '1 second'` })
      .where(eq(transactions.id, transactionId));

    expect(await getCurrentCategorySuggestion(db, transactionId)).toBeNull();
    expect(await readSuggestionMarks(db, [transactionId])).toEqual(new Map());
  });

  it("leaves the month totals as they were", async () => {
    await insertTransaction("Sklep 1");
    const before = await monthTotals(db, { month: MARCH });
    await addRule("sklep 1", categoryA);
    await applyCategorySuggestions(db, { scope: "all", trigger: "manual" });

    expect(await monthTotals(db, { month: MARCH })).toEqual(before);
  });
});
