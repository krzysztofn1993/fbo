// The proposals of rules out of the approved history on made-up data: a
// description approved twice with one target gives one, with how many
// transactions without parts it would cover; a third approval with another
// target, a split one, a rule that already suggests the description, a
// dismissal or a sheet of the old version keeps it away, while a label in
// another case is the same target. Accepting one adds its rule "opis jest
// równy" with its entry `rule_created`, and the proposal is gone; dismissing
// one stores its key and appends no entry.

import { asc } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  classificationRules,
  historyEntries,
  legacyTransactionSources,
  ruleProposalDismissals,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import { parseHistoryDetails } from "@/lib/history/entries";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";
import { containsPattern } from "@/lib/rules/pattern";
import { acceptRuleProposal, dismissRuleProposal } from "@/lib/rules/proposal-write";
import { listRuleProposals, type RuleProposalKey } from "@/lib/rules/proposals";
import { createRule } from "@/lib/rules/rule-write";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

let account: AccountId;
let euroAccount: AccountId;
let categoryA: CategoryId;
let categoryB: CategoryId;
let labeled: CategoryId;

let day = 0;

beforeEach(async () => {
  day = 0;
  await truncateTables(pool);
  account = await insertAccount(db);
  euroAccount = await insertAccount(db, { name: "bank 2", currency: "EUR" });
  categoryA = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
  categoryB = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
  labeled = await insertRootCategory(db, { name: "Kategoria C", kind: "expense", type: "labeled" });
});

afterAll(async () => {
  await pool.end();
});

type Part = { categoryId: CategoryId; amountMinor: bigint; approved?: boolean; label?: string };

/** A transaction of "bank 1" with its parts: by default one approved part in "Kategoria A". */
async function insertTransaction(
  description: string,
  input: {
    amountMinor?: bigint;
    accountId?: AccountId;
    parts?: (amountMinor: bigint) => Part[];
  } = {},
): Promise<TransactionId> {
  const amountMinor = input.amountMinor ?? -1250n;
  day += 1;
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: input.accountId ?? account,
      bookingDate: `2026-03-${String(day).padStart(2, "0")}`,
      amountMinor,
      description,
      origin: "manual",
    })
    .returning({ id: transactions.id });
  const parts = input.parts?.(amountMinor) ?? [{ categoryId: categoryA, amountMinor }];
  if (parts.length > 0) {
    await db.insert(transactionParts).values(
      parts.map((part) => ({
        transactionId: row.id,
        categoryId: part.categoryId,
        amountMinor: part.amountMinor,
        label: part.label ?? null,
        approved: part.approved ?? true,
      })),
    );
  }
  return row.id;
}

const unclassified = () => [];

const KEY: RuleProposalKey = { normalizedDescription: "SKLEP 1", direction: "expense" };

describe("listRuleProposals", () => {
  it("proposes a description approved twice with one target, with what it would cover", async () => {
    await insertTransaction("sklep 1");
    await insertTransaction("  SKLEP   1 ", { accountId: euroAccount });
    await insertTransaction("Sklep 1", { parts: unclassified });
    // Another direction and a single approval give nothing.
    await insertTransaction("Sklep 1", { amountMinor: 1250n });
    await insertTransaction("Sklep 2");

    const proposals = await listRuleProposals(db);
    expect(proposals).toEqual([
      {
        key: KEY,
        description: expect.stringMatching(/^sklep 1$/i),
        target: { categoryId: categoryA, label: null, reportingClass: "standard" },
        categoryPath: "Kategoria A",
        approved: 2,
        unclassified: 1,
      },
    ]);
  });

  it("needs two approvals: one, or approvals waiting for review, give nothing", async () => {
    await insertTransaction("Sklep 1");
    await insertTransaction("Sklep 1", {
      parts: (amount) => [{ categoryId: categoryA, amountMinor: amount, approved: false }],
    });

    expect(await listRuleProposals(db)).toEqual([]);
  });

  it("gives nothing when an approved transaction of the description has another target", async () => {
    await insertTransaction("Sklep 1");
    await insertTransaction("Sklep 1");
    await insertTransaction("Sklep 1", {
      parts: (amount) => [{ categoryId: categoryB, amountMinor: amount }],
    });
    await insertTransaction("Sklep 2");
    await insertTransaction("Sklep 2");
    await insertTransaction("Sklep 2", {
      parts: (amount) => [
        { categoryId: categoryA, amountMinor: amount / 2n },
        { categoryId: categoryB, amountMinor: amount - amount / 2n },
      ],
    });

    expect(await listRuleProposals(db)).toEqual([]);
  });

  it("counts a label in another case as the same target, with the spelling of the newest", async () => {
    await insertTransaction("Sklep 1", {
      parts: (amount) => [{ categoryId: labeled, amountMinor: amount, label: "etykieta a" }],
    });
    await insertTransaction("Sklep 1", {
      parts: (amount) => [{ categoryId: labeled, amountMinor: amount, label: "Etykieta A" }],
    });

    const proposals = await listRuleProposals(db);
    expect(proposals.map((proposal) => [proposal.target, proposal.approved])).toEqual([
      [{ categoryId: labeled, label: "Etykieta A", reportingClass: "standard" }, 2],
    ]);
  });

  it("leaves out a description an active rule already suggests, but not one a deleted rule did", async () => {
    await insertTransaction("Sklep 1");
    await insertTransaction("Sklep 1");
    const rule = await createRule(db, {
      pattern: containsPattern("sklep"),
      categoryId: categoryB,
      label: null,
      reportingClass: "standard",
      priority: 100,
      direction: null,
      accountId: null,
    });
    expect(await listRuleProposals(db)).toEqual([]);

    await db.update(classificationRules).set({ deletedAt: new Date() });
    expect((await listRuleProposals(db)).map((proposal) => proposal.key)).toEqual([KEY]);
    expect(rule.ok).toBe(true);
  });

  it("does not count transactions from a sheet of the old version", async () => {
    await insertTransaction("Sklep 1");
    const sheet = await insertTransaction("Sklep 1");
    await db.insert(legacyTransactionSources).values({ transactionId: sheet, sourceKind: "legacy_excel" });

    expect(await listRuleProposals(db)).toEqual([]);
  });

  it("leaves out a dismissed proposal, which does not come back", async () => {
    await insertTransaction("Sklep 1");
    await insertTransaction("Sklep 1");

    expect(await dismissRuleProposal(db, { ...KEY, normalizedDescription: " sklep  1" })).toEqual({
      ok: true,
      dismissed: true,
    });
    expect(await listRuleProposals(db)).toEqual([]);
    await insertTransaction("Sklep 1");
    expect(await listRuleProposals(db)).toEqual([]);

    // Dismissed again, it stays as it was; a proposal is no decision, so no entry.
    expect(await dismissRuleProposal(db, KEY)).toEqual({ ok: true, dismissed: false });
    expect(await db.select().from(ruleProposalDismissals)).toEqual([
      { normalizedDescription: "SKLEP 1", direction: "expense", createdAt: expect.any(Date) },
    ]);
    expect(await db.select().from(historyEntries)).toEqual([]);
    expect(await dismissRuleProposal(db, { ...KEY, normalizedDescription: "  " })).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  it("leaves out a target that no longer fits its category", async () => {
    await insertTransaction("Sklep 1");
    await insertTransaction("Sklep 1");
    // A root with a subcategory takes no part: its old parts teach nothing.
    await insertSubcategory(db, categoryA, { name: "Podkategoria 1", kind: "expense" });

    expect(await listRuleProposals(db)).toEqual([]);
  });
});

describe("acceptRuleProposal", () => {
  it("adds the rule of the proposal with its entry, and the proposal is gone", async () => {
    await insertTransaction("Sklep 1");
    await insertTransaction("Sklep 1");

    const result = await acceptRuleProposal(db, KEY);
    expect(result).toEqual({ ok: true, id: expect.any(String) });
    const rules = await db.select().from(classificationRules);
    expect(rules).toEqual([
      expect.objectContaining({
        kind: "description_pattern",
        pattern: "^Sklep 1$",
        categoryId: categoryA,
        label: null,
        reportingClass: "standard",
        priority: 100,
        direction: "expense",
        accountId: null,
        origin: "history_proposal",
        sourceTransactionId: null,
      }),
    ]);
    const entries = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
    expect(
      entries.map((entry) => ({
        kind: entry.kind,
        source: entry.source,
        details: parseHistoryDetails(entry.kind, entry.details),
      })),
    ).toEqual([
      {
        kind: "rule_created",
        source: "manual",
        details: {
          ruleId: rules[0].id,
          kind: "description_pattern",
          categoryId: categoryA,
          label: null,
          reportingClass: "standard",
          priority: 100,
          direction: "expense",
          accountId: null,
          origin: "history_proposal",
        },
      },
    ]);
    expect(await listRuleProposals(db)).toEqual([]);

    // Accepted again, it is no longer there, and nothing more is written.
    expect(await acceptRuleProposal(db, KEY)).toEqual({ ok: false, reason: "not-found" });
    expect(await db.select().from(classificationRules)).toHaveLength(1);
    expect(await db.select().from(historyEntries)).toHaveLength(1);
  });

  it("adds one rule when the same proposal is accepted twice at once", async () => {
    await insertTransaction("Sklep 1");
    await insertTransaction("Sklep 1");

    const results = await Promise.all([acceptRuleProposal(db, KEY), acceptRuleProposal(db, KEY)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, reason: "not-found" }]);
    expect(await db.select().from(classificationRules)).toHaveLength(1);
    expect(await db.select().from(historyEntries)).toHaveLength(1);
  });

  it("refuses a key with no proposal, and writes nothing", async () => {
    await insertTransaction("Sklep 1");

    expect(await acceptRuleProposal(db, KEY)).toEqual({ ok: false, reason: "not-found" });
    expect(await db.select().from(classificationRules)).toEqual([]);
    expect(await db.select().from(historyEntries)).toEqual([]);
  });
});
