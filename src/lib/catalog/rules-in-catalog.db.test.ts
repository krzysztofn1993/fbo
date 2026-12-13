import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { mergeAccounts } from "@/lib/catalog/account-merge-write";
import { deleteAccount } from "@/lib/catalog/account-write";
import { mergeCategories } from "@/lib/catalog/category-merge-write";
import { createCategory, deleteCategory, updateCategory } from "@/lib/catalog/category-write";
import { renameLabel } from "@/lib/catalog/label-write";
import { previewAccountMerge, previewCategoryMerge } from "@/lib/catalog/merge-queries";
import { categoryEditImpact } from "@/lib/catalog/queries";
import { classificationRules, historyEntries } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, ClassificationRuleId } from "@/lib/ids";
import { listRules } from "@/lib/rules/queries";

// The classification rules in the writes of the catalog, on made-up data: a
// merge of categories moves them with the label a part gets and counts the
// rules not deleted in its preview and entry, a rename of a label renames
// them (deleted ones too), a rule not deleted keeps its category from being
// deleted with its own reason and its account as any row would, a deleted
// rule goes with its category or account, a merge of accounts moves them, and
// a change of the category that no longer fits a rule goes through and marks
// the rule "Do poprawy".

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

type RuleFields = {
  categoryId: CategoryId;
  label?: string | null;
  accountId?: AccountId | null;
  deleted?: boolean;
  pattern?: string;
};

/** A rule of a pattern by hand, deleted (hidden) when `deleted`; gives its ID. */
async function insertRule(fields: RuleFields): Promise<ClassificationRuleId> {
  const [row] = await db
    .insert(classificationRules)
    .values({
      kind: "description_pattern",
      pattern: fields.pattern ?? "sklep 1",
      categoryId: fields.categoryId,
      label: fields.label ?? null,
      accountId: fields.accountId ?? null,
      origin: "manual",
      deletedAt: fields.deleted === true ? new Date("2026-03-01T10:00:00Z") : null,
    })
    .returning({ id: classificationRules.id });
  return row.id;
}

async function rules() {
  return db
    .select({
      id: classificationRules.id,
      categoryId: classificationRules.categoryId,
      label: classificationRules.label,
      accountId: classificationRules.accountId,
    })
    .from(classificationRules)
    .orderBy(asc(classificationRules.id));
}

async function historyDetails(): Promise<{ kind: string; details: unknown }[]> {
  return db
    .select({ kind: historyEntries.kind, details: historyEntries.details })
    .from(historyEntries)
    .orderBy(asc(historyEntries.id));
}

describe("a merge of categories", () => {
  it("moves the rules with the label a part gets and counts those not deleted", async () => {
    const source = await insertRootCategory(db, { name: "basen", kind: "expense" });
    const target = await insertRootCategory(db, { name: "Sport", kind: "expense", type: "labeled" });
    const active = await insertRule({ categoryId: source });
    const hidden = await insertRule({ categoryId: source, deleted: true });

    const preview = await previewCategoryMerge(db, source, target);
    if (!preview.ok) {
      throw new Error(`The merge is refused: ${preview.reason}`);
    }
    expect(preview.counts.classificationRules).toBe(1);
    expect(
      await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts }),
    ).toMatchObject({ ok: true, classificationRules: 1 });

    expect(await rules()).toEqual([
      { id: active, categoryId: target, label: "Basen", accountId: null },
      { id: hidden, categoryId: target, label: "Basen", accountId: null },
    ]);
    expect(await historyDetails()).toEqual([
      {
        kind: "category_merged",
        details: expect.objectContaining({ sourceId: source, targetId: target, classificationRules: 1 }),
      },
    ]);
  });

  it("refuses when a rule was added to the source after the preview, writing nothing", async () => {
    const source = await insertRootCategory(db, { name: "basen", kind: "expense" });
    const target = await insertRootCategory(db, { name: "Sport", kind: "expense" });
    const preview = await previewCategoryMerge(db, source, target);
    if (!preview.ok) {
      throw new Error(`The merge is refused: ${preview.reason}`);
    }
    await insertRule({ categoryId: source });

    expect(
      await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts }),
    ).toEqual({ ok: false, reason: "count-changed" });
    expect(await historyDetails()).toEqual([]);
  });

  it("writes no number of rules into the entry of a merge without any", async () => {
    const source = await insertRootCategory(db, { name: "basen", kind: "expense" });
    const target = await insertRootCategory(db, { name: "Sport", kind: "expense" });
    const preview = await previewCategoryMerge(db, source, target);
    if (!preview.ok) {
      throw new Error(`The merge is refused: ${preview.reason}`);
    }
    await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts });

    const [entry] = await historyDetails();
    expect(entry.details).not.toHaveProperty("classificationRules");
  });
});

describe("a rename of a label", () => {
  it("renames the label of the rules of the category, deleted ones too", async () => {
    const category = await insertRootCategory(db, { name: "Sport", kind: "expense", type: "labeled" });
    const other = await insertRootCategory(db, { name: "Rozrywka", kind: "expense", type: "labeled" });
    const active = await insertRule({ categoryId: category, label: "Basen" });
    const hidden = await insertRule({ categoryId: category, label: "basen", deleted: true });
    const elsewhere = await insertRule({ categoryId: other, label: "Basen" });

    expect(
      await renameLabel(db, {
        categoryId: category,
        fromKey: "basen",
        to: "Pływalnia",
        expectedParts: 0,
        expectedJoinedParts: 0,
        expectedPlanRows: 2,
        expectedJoinedPlanRows: 0,
      }),
    ).toEqual({ ok: true, parts: 0, joinedParts: 0 });

    expect(await rules()).toEqual([
      { id: active, categoryId: category, label: "Pływalnia", accountId: null },
      { id: hidden, categoryId: category, label: "Pływalnia", accountId: null },
      { id: elsewhere, categoryId: other, label: "Basen", accountId: null },
    ]);
    expect(await historyDetails()).toEqual([
      {
        kind: "label_renamed",
        details: expect.objectContaining({
          references: expect.arrayContaining([
            { table: "classification_rules", updated: 2, merged: 0 },
            { table: "category_suggestions", updated: 0, merged: 0 },
          ]),
        }),
      },
    ]);
  });
});

describe("a delete of a category", () => {
  it("is refused with the number of its rules while one is not deleted", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    await insertRule({ categoryId: category });
    await insertRule({ categoryId: category, pattern: "sklep 2" });
    await insertRule({ categoryId: category, deleted: true });

    expect((await categoryEditImpact(db, category)).rules).toBe(2);
    expect(await deleteCategory(db, { id: category })).toEqual({
      ok: false,
      reason: "has-rules",
      rules: 2,
    });
    expect(await rules()).toHaveLength(3);
    expect(await historyDetails()).toEqual([]);
  });

  it("takes a deleted rule along", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    await insertRule({ categoryId: category, deleted: true });

    expect((await categoryEditImpact(db, category)).rules).toBe(0);
    expect(await deleteCategory(db, { id: category })).toEqual({ ok: true });
    expect(await rules()).toEqual([]);
    expect(await historyDetails()).toEqual([
      { kind: "category_deleted", details: expect.objectContaining({ categoryId: category }) },
    ]);
  });
});

describe("an account", () => {
  it("is not deleted while a rule not deleted is narrowed to it", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const account = await insertAccount(db, { name: "bank 1" });
    await insertRule({ categoryId: category, accountId: account });

    expect(await deleteAccount(db, { id: account })).toEqual({ ok: false, reason: "in-use" });
    expect(await rules()).toHaveLength(1);
  });

  it("takes a deleted rule narrowed to it along when it is deleted", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const account = await insertAccount(db, { name: "bank 1" });
    await insertRule({ categoryId: category, accountId: account, deleted: true });

    expect(await deleteAccount(db, { id: account })).toEqual({ ok: true });
    expect(await rules()).toEqual([]);
  });

  it("moves its rules with a merge and counts those not deleted in the preview and the entry", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    const active = await insertRule({ categoryId: category, accountId: source });
    const hidden = await insertRule({ categoryId: category, accountId: source, deleted: true });

    const preview = await previewAccountMerge(db, source, target);
    if (!preview.ok) {
      throw new Error(`The merge is refused: ${preview.reason}`);
    }
    expect(preview.counts.classificationRules).toBe(1);
    expect(
      await mergeAccounts(db, { sourceId: source, targetId: target, expected: preview.counts }),
    ).toMatchObject({ ok: true });

    expect(await rules()).toEqual([
      { id: active, categoryId: category, label: null, accountId: target },
      { id: hidden, categoryId: category, label: null, accountId: target },
    ]);
    expect(await historyDetails()).toEqual([
      {
        kind: "account_merged",
        details: expect.objectContaining({ sourceId: source, targetId: target, classificationRules: 1 }),
      },
    ]);
  });
});

describe("a change of the category of a rule", () => {
  it("adds a first subcategory and marks the rule of the root to fix", async () => {
    const root = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    await insertRule({ categoryId: root });
    expect((await listRules(db, { deleted: false }))[0].problem).toBeNull();

    expect(
      await createCategory(db, { parentId: root, name: "Podkategoria 1", kind: "expense", labeled: false }),
    ).toMatchObject({ ok: true });
    expect((await listRules(db, { deleted: false }))[0].problem).toBe("category-not-selectable");
  });

  it("turns labels off and on and marks the rule to fix each time", async () => {
    const category = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    await insertRule({ categoryId: category, label: "Etykieta 1" });

    expect(
      await updateCategory(db, { id: category, name: "Kategoria A", kind: "expense", labeled: false }),
    ).toMatchObject({ ok: true });
    expect((await listRules(db, { deleted: false }))[0]).toMatchObject({
      label: "Etykieta 1",
      problem: "label-not-allowed",
    });

    await db.update(classificationRules).set({ label: null }).where(eq(classificationRules.categoryId, category));
    expect(
      await updateCategory(db, { id: category, name: "Kategoria A", kind: "expense", labeled: true }),
    ).toMatchObject({ ok: true });
    expect((await listRules(db, { deleted: false }))[0]).toMatchObject({
      label: null,
      problem: "label-missing",
    });
  });
});
