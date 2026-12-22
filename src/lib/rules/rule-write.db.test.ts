// The writes and reads of the classification rules: a rule added with the
// target of an approval and its entry, every refusal without one, a rule
// deleted (hidden) once with its entry, the list in the order rules are tried
// with what each matches in words and whether it is to fix, and the preview,
// which counts the matched transactions by state and target without writing
// anything.

import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  categories,
  classificationRules,
  historyEntries,
  historyEntrySubjects,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import { parseHistoryDetails } from "@/lib/history/entries";
import {
  type AccountId,
  AccountIdSchema,
  type CategoryId,
  CategoryIdSchema,
  type ClassificationRuleId,
  ClassificationRuleIdSchema,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";
import { containsPattern, equalsPattern } from "@/lib/rules/pattern";
import { previewRule } from "@/lib/rules/preview";
import { countCategoryRules, countRuleProblems, listRules } from "@/lib/rules/queries";
import { createRule, type CreateRuleInput, deleteRule } from "@/lib/rules/rule-write";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import type { ReportingClass } from "@/lib/transactions/filters";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

const MISSING_CATEGORY = CategoryIdSchema.parse("01900000-0000-7000-8000-0000000000c9");
const MISSING_ACCOUNT = AccountIdSchema.parse("01900000-0000-7000-8000-0000000000a9");
const MISSING_RULE = ClassificationRuleIdSchema.parse("01900000-0000-7000-8000-0000000000f9");
const MISSING_TRANSACTION = TransactionIdSchema.parse("01900000-0000-7000-8000-0000000000e9");

let accountId: AccountId;

beforeEach(async () => {
  await truncateTables(pool);
  accountId = await insertAccount(db);
});

afterAll(async () => {
  await pool.end();
});

async function historyOf() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    details: parseHistoryDetails(row.kind, row.details),
  }));
}

async function subjectsOf() {
  return db
    .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
    .from(historyEntrySubjects)
    .orderBy(asc(historyEntrySubjects.subjectKind), asc(historyEntrySubjects.subjectId));
}

function expenseCategory(name: string, type: "standard" | "labeled" = "standard") {
  return insertRootCategory(db, { name, kind: "expense", type });
}

/** A new rule on a pattern of the description. */
type PatternRuleInput = Extract<CreateRuleInput, { pattern: string }>;

/** A rule "opis zawiera „sklep”" into `categoryId`, narrowed to nothing, unless `input` says otherwise. */
function ruleInput(
  categoryId: CategoryId,
  input: Partial<PatternRuleInput> = {},
): PatternRuleInput {
  return {
    pattern: containsPattern("sklep"),
    categoryId,
    label: null,
    reportingClass: "standard",
    priority: 100,
    direction: null,
    accountId: null,
    ...input,
  };
}

async function addRule(input: CreateRuleInput): Promise<ClassificationRuleId> {
  const result = await createRule(db, input);
  if (!result.ok) {
    throw new Error(`The rule was refused: ${result.reason}`);
  }
  return result.id;
}

type NewPart = {
  categoryId: CategoryId;
  label?: string | null;
  reportingClass?: ReportingClass;
  approved?: boolean;
  amountMinor?: bigint;
};

/** A transaction with its description and parts (each of the whole amount unless given). */
async function insertTransaction(
  description: string | null,
  parts: NewPart[] = [],
  fields: { amountMinor?: bigint; bookingDate?: string; accountId?: AccountId } = {},
): Promise<TransactionId> {
  const amountMinor = fields.amountMinor ?? -1000n;
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: fields.accountId ?? accountId,
      amountMinor,
      bookingDate: fields.bookingDate ?? "2026-03-15",
      origin: "manual",
      description,
    })
    .returning({ id: transactions.id });
  for (const part of parts) {
    await db.insert(transactionParts).values({ transactionId: row.id, amountMinor, ...part });
  }
  return row.id;
}

describe("createRule", () => {
  it("adds a rule with the target of an approval and records it in the history", async () => {
    const category = await expenseCategory("Kategoria A", "labeled");
    await insertTransaction("Sklep 1", [
      { categoryId: category, label: "Etykieta 1", approved: true },
    ]);

    const id = await addRule(
      ruleInput(category, {
        label: " etykieta 1 ",
        reportingClass: "business_expense",
        priority: 5,
        direction: "expense",
        accountId,
      }),
    );

    const [rule] = await db.select().from(classificationRules);
    expect(rule).toMatchObject({
      id,
      kind: "description_pattern",
      pattern: "sklep",
      counterpartyName: null,
      categoryId: category,
      // The spelling the category uses.
      label: "Etykieta 1",
      reportingClass: "business_expense",
      priority: 5,
      direction: "expense",
      accountId,
      origin: "manual",
      sourceTransactionId: null,
      usageCount: 0,
      lastUsedAt: null,
      deletedAt: null,
    });
    expect(await historyOf()).toEqual([
      {
        kind: "rule_created",
        source: "manual",
        transactionId: null,
        details: {
          ruleId: id,
          kind: "description_pattern",
          categoryId: category,
          label: "Etykieta 1",
          reportingClass: "business_expense",
          priority: 5,
          direction: "expense",
          accountId,
          origin: "manual",
        },
      },
    ]);
    expect(await subjectsOf()).toEqual(
      [
        { kind: "account", id: accountId },
        { kind: "category", id: category },
        { kind: "classification_rule", id },
      ].sort((a, b) => a.kind.localeCompare(b.kind)),
    );
  });

  it("adds a rule on the other party with its name normalised in its own case, recorded with its kind", async () => {
    const category = await expenseCategory("Kategoria A");
    const result = await createRule(db, {
      kind: "counterparty_exact",
      counterpartyName: "  sklep   żuraw 1 ",
      categoryId: category,
      label: null,
      reportingClass: "standard",
      priority: 100,
      direction: null,
      accountId: null,
    });
    expect(result).toEqual({ ok: true, id: expect.any(String) });

    expect(await db.select().from(classificationRules)).toMatchObject([
      {
        kind: "counterparty_exact",
        pattern: null,
        counterpartyName: "sklep żuraw 1",
        categoryId: category,
        origin: "manual",
      },
    ]);
    // The entry names the kind, never the name of the other party.
    const [entry] = await historyOf();
    expect(entry).toMatchObject({ kind: "rule_created", details: { kind: "counterparty_exact" } });
    expect(JSON.stringify(entry.details).toLocaleUpperCase("pl")).not.toContain("SKLEP");
  });

  it("refuses a blank or too long name of the other party, and writes nothing", async () => {
    const category = await expenseCategory("Kategoria A");
    const base = {
      kind: "counterparty_exact" as const,
      categoryId: category,
      label: null,
      reportingClass: "standard" as const,
      priority: 100,
      direction: null,
      accountId: null,
    };
    expect(await createRule(db, { ...base, counterpartyName: "   " })).toEqual({
      ok: false,
      reason: "empty",
    });
    expect(await createRule(db, { ...base, counterpartyName: "s".repeat(201) })).toEqual({
      ok: false,
      reason: "counterparty-too-long",
    });
    expect(await db.select().from(classificationRules)).toEqual([]);
    expect(await historyOf()).toEqual([]);
  });

  it("gives a new label a capital first letter and drops a label of a standard category", async () => {
    const labeled = await expenseCategory("Kategoria A", "labeled");
    const standard = await expenseCategory("Kategoria B");
    await addRule(ruleInput(labeled, { label: "paliwo" }));
    await addRule(ruleInput(standard, { label: "Etykieta 1" }));
    const rules = await db
      .select({ categoryId: classificationRules.categoryId, label: classificationRules.label })
      .from(classificationRules)
      .orderBy(asc(classificationRules.id));
    expect(rules).toEqual([
      { categoryId: labeled, label: "Paliwo" },
      { categoryId: standard, label: null },
    ]);
  });

  it("records a rule made from a transaction with its origin and the transaction", async () => {
    const category = await expenseCategory("Kategoria A");
    const source = await insertTransaction("Sklep 1", [{ categoryId: category, approved: true }]);
    const [{ version: before }] = await db
      .select({ version: transactionVersion })
      .from(transactions)
      .where(eq(transactions.id, source));

    const id = await addRule(
      ruleInput(category, { pattern: equalsPattern("Sklep 1"), sourceTransactionId: source }),
    );

    const [rule] = await db.select().from(classificationRules);
    expect(rule).toMatchObject({ id, origin: "transaction", sourceTransactionId: source });
    const [entry] = await historyOf();
    // An entry about the rule, not a decision about the transaction.
    expect(entry).toMatchObject({
      kind: "rule_created",
      transactionId: null,
      details: { ruleId: id, origin: "transaction" },
    });
    const [{ version: after }] = await db
      .select({ version: transactionVersion })
      .from(transactions)
      .where(eq(transactions.id, source));
    expect(after).toBe(before);
  });

  it("keeps the origin of a rule whose transaction is gone, without the link", async () => {
    const category = await expenseCategory("Kategoria A");
    const id = await addRule(ruleInput(category, { sourceTransactionId: MISSING_TRANSACTION }));
    expect(await db.select().from(classificationRules)).toMatchObject([
      { id, origin: "transaction", sourceTransactionId: null },
    ]);
  });

  it("refuses a bad pattern, target, account or priority, and writes nothing", async () => {
    const standard = await expenseCategory("Kategoria A");
    const labeled = await expenseCategory("Kategoria B", "labeled");
    const root = await expenseCategory("Kategoria C");
    await insertSubcategory(db, root, { name: "Podkategoria 1", kind: "expense" });

    const refusals: [Partial<PatternRuleInput> & { categoryId: CategoryId }, string][] = [
      [{ categoryId: standard, pattern: "" }, "empty"],
      [{ categoryId: standard, pattern: "a".repeat(257) }, "too-long"],
      [{ categoryId: standard, pattern: "(" }, "invalid"],
      [{ categoryId: standard, pattern: "^(a+)+$" }, "unsafe"],
      [{ categoryId: MISSING_CATEGORY }, "category-not-found"],
      [{ categoryId: root }, "category-not-selectable"],
      [{ categoryId: labeled }, "label-required"],
      [{ categoryId: labeled, label: "x".repeat(201) }, "label-too-long"],
      [{ categoryId: standard, accountId: MISSING_ACCOUNT }, "account-not-found"],
      [{ categoryId: standard, priority: -1 }, "priority-out-of-range"],
      [{ categoryId: standard, priority: 10001 }, "priority-out-of-range"],
      [{ categoryId: standard, priority: 1.5 }, "priority-out-of-range"],
    ];
    for (const [input, reason] of refusals) {
      expect(await createRule(db, ruleInput(input.categoryId, input)), reason).toEqual({
        ok: false,
        reason,
      });
    }
    expect(await db.select().from(classificationRules)).toEqual([]);
    expect(await historyOf()).toEqual([]);
  });
});

describe("deleteRule", () => {
  it("hides the rule once, with its entry, and a second time writes nothing", async () => {
    const category = await expenseCategory("Kategoria A");
    const id = await addRule(ruleInput(category, { direction: "income" }));

    expect(await deleteRule(db, { id })).toEqual({ ok: true, deleted: true });
    const [hidden] = await db.select().from(classificationRules);
    expect(hidden.deletedAt).not.toBeNull();
    expect(hidden.updatedAt.getTime()).toBeGreaterThanOrEqual(hidden.createdAt.getTime());

    expect(await deleteRule(db, { id })).toEqual({ ok: true, deleted: false });
    const [again] = await db.select().from(classificationRules);
    expect(again.deletedAt).toEqual(hidden.deletedAt);

    const history = await historyOf();
    expect(history.map((entry) => entry.kind)).toEqual(["rule_created", "rule_deleted"]);
    expect(history[1]).toEqual({
      kind: "rule_deleted",
      source: "manual",
      transactionId: null,
      details: {
        ruleId: id,
        kind: "description_pattern",
        categoryId: category,
        label: null,
        reportingClass: "standard",
        priority: 100,
        direction: "income",
        accountId: null,
        origin: "manual",
      },
    });
  });

  it("refuses a rule that is not there and writes nothing", async () => {
    expect(await deleteRule(db, { id: MISSING_RULE })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await historyOf()).toEqual([]);
  });
});

describe("listRules", () => {
  it("lists the rules not deleted in the order they are tried, with their words and target", async () => {
    const root = await expenseCategory("Kategoria A");
    const child = await insertSubcategory(db, root, { name: "Podkategoria 1", kind: "expense" });
    const labeled = await expenseCategory("Kategoria B", "labeled");
    const later = await addRule(ruleInput(child, { pattern: equalsPattern("Sklep (test). 1") }));
    const stronger = await addRule(
      ruleInput(labeled, { label: "Etykieta 1", priority: 10, accountId }),
    );
    const hidden = await addRule(ruleInput(child, { pattern: "^kawiarnia \\d+" }));
    await deleteRule(db, { id: hidden });
    // A rule of the other party goes first, whatever its priority.
    const [counterparty] = await db
      .insert(classificationRules)
      .values({
        kind: "counterparty_exact",
        counterpartyName: "SKLEP 1",
        categoryId: child,
        priority: 500,
        origin: "legacy",
      })
      .returning({ id: classificationRules.id });

    const listed = await listRules(db, { deleted: false });
    expect(listed.map((rule) => rule.id)).toEqual([counterparty.id, stronger, later]);
    expect(listed[1]).toMatchObject({
      match: { mode: "contains", text: "sklep" },
      categoryPath: "Kategoria B",
      label: "Etykieta 1",
      accountId,
      accountName: "bank 1",
      priority: 10,
      problem: null,
    });
    expect(listed[2]).toMatchObject({
      match: { mode: "equals", text: "Sklep (test). 1" },
      categoryPath: "Kategoria A / Podkategoria 1",
      accountName: null,
      usageCount: 0,
      lastUsedAt: null,
    });
    expect(listed[0].match).toEqual({ mode: "counterparty", text: "SKLEP 1" });

    const deleted = await listRules(db, { deleted: true });
    expect(deleted.map((rule) => [rule.id, rule.match])).toEqual([
      [hidden, { mode: "regex", text: "^kawiarnia \\d+" }],
    ]);
    expect((await listRules(db, { deleted: false, categoryId: labeled })).map((r) => r.id)).toEqual(
      [stronger],
    );
    expect(await countCategoryRules(db, child)).toBe(2);
  });

  it("marks the rules whose target no longer fits their category, and counts them", async () => {
    const root = await expenseCategory("Kategoria A");
    const labeled = await expenseCategory("Kategoria B", "labeled");
    const standard = await expenseCategory("Kategoria C");
    const onRoot = await addRule(ruleInput(root));
    const withLabel = await addRule(ruleInput(labeled, { label: "Etykieta 1" }));
    const fine = await addRule(ruleInput(standard));
    expect(await countRuleProblems(db)).toBe(0);

    // Changes of the catalog no rule refuses, written here as they leave the rows.
    await insertSubcategory(db, root, { name: "Podkategoria 1", kind: "expense" });
    await db.update(categories).set({ type: "standard" }).where(eq(categories.id, labeled));
    await db
      .insert(classificationRules)
      .values({ kind: "description_pattern", pattern: "x", categoryId: labeled, origin: "legacy" })
      .returning({ id: classificationRules.id });
    await db.update(categories).set({ type: "labeled" }).where(eq(categories.id, standard));

    const listed = await listRules(db, { deleted: false });
    expect(Object.fromEntries(listed.map((rule) => [rule.id, rule.problem]))).toMatchObject({
      [onRoot]: "category-not-selectable",
      [withLabel]: "label-not-allowed",
      [fine]: "label-missing",
    });
    expect(await countRuleProblems(db)).toBe(3);
    expect(
      (await listRules(db, { deleted: false, problemOnly: true })).map((rule) => rule.id).sort(),
    ).toEqual([onRoot, withLabel, fine].sort());
  });
});

describe("previewRule", () => {
  it("counts the matched transactions by state and target, narrowed to the direction and account", async () => {
    const labeled = await expenseCategory("Kategoria A", "labeled");
    const other = await expenseCategory("Kategoria B");
    const otherAccount = await insertAccount(db, { name: "bank 2" });
    await insertTransaction("SKLEP 1 zakupy", [], { bookingDate: "2026-03-01" });
    const newest = await insertTransaction("  sklep   1 ", [{ categoryId: other }], {
      bookingDate: "2026-03-20",
    });
    await insertTransaction(
      "Sklep 1",
      [{ categoryId: labeled, label: "etykieta 1", approved: true }],
      { bookingDate: "2026-03-10" },
    );
    await insertTransaction("Sklep 1", [{ categoryId: other, approved: true }], {
      bookingDate: "2026-03-05",
    });
    // Not matched: another text, no description, money in, another account.
    await insertTransaction("Kawiarnia 1");
    await insertTransaction(null);
    await insertTransaction("Sklep 1", [], { amountMinor: 500n });
    await insertTransaction("Sklep 1", [], { accountId: otherAccount });
    const versionsBefore = await db
      .select({ id: transactions.id, version: transactionVersion })
      .from(transactions)
      .orderBy(asc(transactions.id));

    const preview = await previewRule(db, {
      pattern: containsPattern("sklep 1"),
      target: { categoryId: labeled, label: "Etykieta 1", reportingClass: "standard" },
      direction: "expense",
      accountId,
    });

    expect(preview).toMatchObject({
      ok: true,
      matched: 4,
      unclassified: 1,
      needsReview: 1,
      approvedSameTarget: 1,
      approvedOtherTarget: 1,
    });
    if (!preview.ok) {
      throw new Error("The preview refused the pattern.");
    }
    expect(preview.sample.map((item) => item.bookingDate)).toEqual([
      "2026-03-20",
      "2026-03-10",
      "2026-03-05",
      "2026-03-01",
    ]);
    expect(preview.sample[0]).toEqual({
      id: newest,
      bookingDate: "2026-03-20",
      description: "  sklep   1 ",
      amountMinor: "-1000",
      currency: "PLN",
      state: "needs_review",
      category: { path: "Kategoria B", label: null },
      parts: 1,
    });
    expect(preview.sample[3]).toMatchObject({ state: "unclassified", category: null, parts: 0 });

    // Nothing written: no rule, no entry, no transaction changed.
    expect(await db.select().from(classificationRules)).toEqual([]);
    expect(await historyOf()).toEqual([]);
    expect(
      await db
        .select({ id: transactions.id, version: transactionVersion })
        .from(transactions)
        .orderBy(asc(transactions.id)),
    ).toEqual(versionsBefore);
  });

  it("counts every approved one apart without a target, matches both directions, and shows ten", async () => {
    const category = await expenseCategory("Kategoria A");
    for (let day = 1; day <= 12; day += 1) {
      await insertTransaction(`Sklep ${day}`, [], {
        bookingDate: `2026-03-${String(day).padStart(2, "0")}`,
        amountMinor: day % 2 === 0 ? 100n : -100n,
      });
    }
    await insertTransaction("Sklep 13", [{ categoryId: category, approved: true }]);
    const preview = await previewRule(db, {
      pattern: "^sklep \\d+$",
      target: null,
      direction: null,
      accountId: null,
    });
    expect(preview).toMatchObject({
      ok: true,
      matched: 13,
      unclassified: 12,
      approvedSameTarget: null,
      approvedOtherTarget: 1,
    });
    expect(preview.ok && preview.sample).toHaveLength(10);
  });

  it("does not change the counters of the rules", async () => {
    const category = await expenseCategory("Kategoria A");
    await addRule(ruleInput(category));
    await insertTransaction("Sklep 1");
    const before = await db.select().from(classificationRules);
    await previewRule(db, {
      pattern: containsPattern("sklep"),
      target: { categoryId: category, label: null, reportingClass: "standard" },
      direction: null,
      accountId: null,
    });
    expect(await db.select().from(classificationRules)).toEqual(before);
  });

  it("refuses a pattern checkPattern refuses", async () => {
    expect(
      await previewRule(db, { pattern: "(a*)*", target: null, direction: null, accountId: null }),
    ).toEqual({ ok: false, reason: "unsafe" });
  });
});
