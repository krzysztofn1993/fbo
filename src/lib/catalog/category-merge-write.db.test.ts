import { asc, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { mergeCategories } from "@/lib/catalog/category-merge-write";
import { type CategoryMergeCounts, previewCategoryMerge } from "@/lib/catalog/merge-queries";
import {
  categories,
  chatProposals,
  historyEntries,
  historyEntrySubjects,
  legacyCategoryMap,
  legacyClassificationResults,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import {
  insertAccount,
  insertRootCategory,
  insertSubcategory,
  refundsCategoryId,
} from "@/lib/db/test-rows";
import { parseHistoryDetails } from "@/lib/history/entries";
import {
  type AccountId,
  type CategoryId,
  CategoryIdSchema,
  LegacyCategoryIdSchema,
  LegacyClassificationResultIdSchema,
  type TransactionId,
} from "@/lib/ids";
import { transactionVersion } from "@/lib/transactions/approval-sql";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

const MISSING = CategoryIdSchema.parse("01900000-0000-7000-8000-0000000000c9");

let account: AccountId;
let legacyIds = 0;

beforeEach(async () => {
  account = await insertAccount(db);
  legacyIds = 0;
});

/** A new old ID of the previous version, made up and unique in the test. */
function nextLegacyId(): string {
  legacyIds += 1;
  return `0190a000-0000-7000-8000-${String(legacyIds).padStart(12, "0")}`;
}

/** A transaction of -1,00 with one part of `label` in `categoryId`, approved unless said. */
async function insertPart(
  categoryId: CategoryId,
  label: string | null = null,
  approved = true,
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: account,
      amountMinor: -100n,
      bookingDate: "2026-03-15",
      origin: "legacy_migration",
    })
    .returning({ id: transactions.id });
  await db.insert(transactionParts).values({
    transactionId: row.id,
    categoryId,
    amountMinor: -100n,
    label,
    approved,
  });
  return row.id;
}

/** An old classification result of `transactionId` that chose `categoryId` with `label`. */
async function insertLegacyResult(
  transactionId: TransactionId,
  categoryId: CategoryId,
  label: string | null = null,
): Promise<void> {
  await db.insert(legacyClassificationResults).values({
    legacyId: LegacyClassificationResultIdSchema.parse(nextLegacyId()),
    transactionId,
    categoryId,
    label,
    legacyRuleIds: [],
    classifierType: "regex_rule",
    classifierVersion: "1",
    provenance: {},
    status: "suggested",
    createdAt: new Date("2025-01-16T10:00:00Z"),
    updatedAt: new Date("2025-01-16T10:00:00Z"),
  });
}

/** An old category of the previous version mapped to `categoryId`, with `label` if any. */
async function insertLegacyMap(categoryId: CategoryId, label: string | null = null): Promise<string> {
  const legacyId = LegacyCategoryIdSchema.parse(nextLegacyId());
  await db.insert(legacyCategoryMap).values({ legacyId, categoryId, label });
  return legacyId;
}

/** The category and label of each row of the old-version map, by its old ID. */
async function mapRows(): Promise<Record<string, [CategoryId, string | null]>> {
  const rows = await db.select().from(legacyCategoryMap);
  return Object.fromEntries(rows.map((row) => [row.legacyId, [row.categoryId, row.label]]));
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

/** The category and label of each part, by its transaction. */
async function partsByTransaction(): Promise<Map<TransactionId, [CategoryId, string | null]>> {
  const rows = await db.select().from(transactionParts);
  return new Map(rows.map((row) => [row.transactionId, [row.categoryId, row.label]]));
}

/** The names of the siblings under `parentId` (the roots for null), by position, with it. */
async function siblings(parentId: CategoryId | null): Promise<[string, number][]> {
  const rows = await db
    .select({ name: categories.name, position: categories.position })
    .from(categories)
    .where(parentId === null ? isNull(categories.parentId) : eq(categories.parentId, parentId))
    .orderBy(asc(categories.position));
  return rows.map((row) => [row.name, row.position]);
}

async function historyOf() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    details: parseHistoryDetails(row.kind, row.details),
  }));
}

/** Previews the merge and gives its numbers; fails the test on a refusal. */
async function previewCounts(sourceId: CategoryId, targetId: CategoryId) {
  const preview = await previewCategoryMerge(db, sourceId, targetId);
  if (!preview.ok) {
    throw new Error(`The preview refused: ${preview.reason}`);
  }
  return preview;
}

describe("mergeCategories", () => {
  it("moves the parts, old results and old categories to the target and deletes the source", async () => {
    const root = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
    });
    const sub1 = await insertSubcategory(db, root, {
      name: "Podkategoria 1",
      kind: "expense",
    });
    const source = await insertSubcategory(db, root, {
      name: "Podkategoria 2",
      kind: "expense",
    });
    await insertSubcategory(db, root, {
      name: "Podkategoria 3",
      kind: "expense",
    });
    const other = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
    });
    const target = await insertSubcategory(db, other, {
      name: "Podkategoria 4",
      kind: "expense",
    });
    const approved = await insertPart(source);
    const toReview = await insertPart(source, null, false);
    const untouched = await insertPart(sub1);
    await insertLegacyResult(approved, source);
    await insertLegacyMap(source);
    await insertLegacyMap(source);
    const versions = await Promise.all([approved, toReview, untouched].map(versionOf));

    const preview = await previewCounts(source, target);
    expect(preview).toEqual({
      ok: true,
      source: {
        id: source,
        name: "Podkategoria 2",
        kind: "expense",
        type: "standard",
        path: "Kategoria A / Podkategoria 2",
      },
      target: {
        id: target,
        name: "Podkategoria 4",
        kind: "expense",
        type: "standard",
        path: "Kategoria B / Podkategoria 4",
      },
      counts: {
        parts: 2,
        approvedTransactions: 1,
        labelsAssigned: 0,
        labelsUnified: 0,
        legacyResults: 1,
        budgetItems: 0,
        budgetItemsJoined: 0,
        fixedPlanTerms: 0,
        fixedPlanMatches: 0,
        classificationRules: 0,
        sourceKind: "expense",
        targetKind: "expense",
      },
      kindChange: null,
      labels: [],
    });

    expect(
      await mergeCategories(db, {
        sourceId: source,
        targetId: target,
        expected: preview.counts,
      }),
    ).toEqual({
      ok: true,
      ...preview.counts,
    });

    const parts = await partsByTransaction();
    expect(parts.get(approved)).toEqual([target, null]);
    expect(parts.get(toReview)).toEqual([target, null]);
    expect(parts.get(untouched)).toEqual([sub1, null]);
    const [result] = await db.select().from(legacyClassificationResults);
    expect(result.categoryId).toBe(target);
    expect((await db.select().from(legacyCategoryMap)).map((row) => row.categoryId)).toEqual([
      target,
      target,
    ]);
    expect(await db.select().from(categories).where(eq(categories.id, source))).toEqual([]);
    expect(await siblings(root)).toEqual([
      ["Podkategoria 1", 0],
      ["Podkategoria 3", 1],
    ]);
    // The versions of the transactions whose parts moved move on.
    expect(await versionOf(approved)).not.toBe(versions[0]);
    expect(await versionOf(toReview)).not.toBe(versions[1]);
    expect(await versionOf(untouched)).toBe(versions[2]);

    expect(await historyOf()).toEqual([
      {
        kind: "category_merged",
        source: "manual",
        transactionId: null,
        details: {
          sourceId: source,
          targetId: target,
          removedName: "Podkategoria 2",
          parts: 2,
          legacyResults: 1,
          labelsAssigned: 0,
          labelsUnified: 0,
          kindChanged: null,
        },
      },
    ]);
    expect(
      await db
        .select({
          kind: historyEntrySubjects.subjectKind,
          id: historyEntrySubjects.subjectId,
        })
        .from(historyEntrySubjects)
        .orderBy(asc(historyEntrySubjects.subjectId)),
    ).toEqual(
      [
        { kind: "category", id: source },
        { kind: "category", id: target },
      ].sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
  });

  it("labels the parts and old results without a label by the name of the source, in the target's spelling", async () => {
    const source = await insertRootCategory(db, {
      name: "subskrypcja 1",
      kind: "expense",
    });
    const target = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const first = await insertPart(source);
    const second = await insertPart(source);
    await insertLegacyResult(first, source);
    const inTarget = await insertPart(target, "Etykieta 1");

    const preview = await previewCounts(source, target);
    expect(preview.counts).toEqual({
      parts: 2,
      approvedTransactions: 2,
      labelsAssigned: 2,
      labelsUnified: 0,
      legacyResults: 1,
      budgetItems: 0,
      budgetItemsJoined: 0,
      fixedPlanTerms: 0,
      fixedPlanMatches: 0,
      classificationRules: 0,
      sourceKind: "expense",
      targetKind: "expense",
    });
    // A label new to the target, with a capital first letter.
    expect(preview.labels).toEqual([{ from: null, to: "Subskrypcja 1", parts: 2 }]);
    expect(
      await mergeCategories(db, {
        sourceId: source,
        targetId: target,
        expected: preview.counts,
      }),
    ).toMatchObject({ ok: true, labelsAssigned: 2 });
    const parts = await partsByTransaction();
    expect(parts.get(first)).toEqual([target, "Subskrypcja 1"]);
    expect(parts.get(second)).toEqual([target, "Subskrypcja 1"]);
    expect(parts.get(inTarget)).toEqual([target, "Etykieta 1"]);
    const [result] = await db.select().from(legacyClassificationResults);
    expect(result).toMatchObject({
      categoryId: target,
      label: "Subskrypcja 1",
    });

    // The name of the next source is a label the target already spells its own way.
    const again = await insertRootCategory(db, {
      name: "SUBSKRYPCJA 1",
      kind: "expense",
    });
    const third = await insertPart(again);
    const next = await previewCounts(again, target);
    expect(next.labels).toEqual([{ from: null, to: "Subskrypcja 1", parts: 1 }]);
    expect(
      await mergeCategories(db, {
        sourceId: again,
        targetId: target,
        expected: next.counts,
      }),
    ).toMatchObject({ ok: true });
    expect((await partsByTransaction()).get(third)).toEqual([target, "Subskrypcja 1"]);
  });

  it("gives a label that differs from a label of the target only in case the target's spelling", async () => {
    const source = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const target = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
      type: "labeled",
    });
    const sameCase = await insertPart(source, "Paliwo");
    const otherCase1 = await insertPart(source, "PALIWO");
    const otherCase2 = await insertPart(source, "PALIWO");
    const newLabel = await insertPart(source, "Myjnia");
    await insertLegacyResult(otherCase1, source, "PALIWO");
    await insertLegacyResult(newLabel, source, "Myjnia");
    const inTarget = await insertPart(target, "Paliwo");

    const preview = await previewCounts(source, target);
    // The two parts spelled in another case take the spelling of the target.
    expect(preview.counts).toEqual({
      parts: 4,
      approvedTransactions: 4,
      labelsAssigned: 0,
      labelsUnified: 2,
      legacyResults: 2,
      budgetItems: 0,
      budgetItemsJoined: 0,
      fixedPlanTerms: 0,
      fixedPlanMatches: 0,
      classificationRules: 0,
      sourceKind: "expense",
      targetKind: "expense",
    });
    expect(preview.labels).toEqual([{ from: "PALIWO", to: "Paliwo", parts: 2 }]);

    expect(
      await mergeCategories(db, {
        sourceId: source,
        targetId: target,
        expected: preview.counts,
      }),
    ).toMatchObject({ ok: true, labelsUnified: 2 });
    const parts = await partsByTransaction();
    for (const id of [sameCase, otherCase1, otherCase2, inTarget]) {
      expect(parts.get(id), id).toEqual([target, "Paliwo"]);
    }
    expect(parts.get(newLabel)).toEqual([target, "Myjnia"]);
    expect(
      (await db.select().from(legacyClassificationResults)).map((row) => row.label).sort(),
    ).toEqual(["Myjnia", "Paliwo"]);
    expect((await historyOf())[0].details).toMatchObject({
      labelsUnified: 2,
      labelsAssigned: 0,
    });
  });

  it("moves every proposal of the chat with the label the merge gives a part of its label", async () => {
    const source = await insertRootCategory(db, { name: "subskrypcja 1", kind: "expense" });
    const target = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    await insertPart(source);
    await insertPart(target, "Etykieta 1");
    const proposal = { modelName: "model 1", itemCount: 1 };
    const [pending, rejected] = await db
      .insert(chatProposals)
      .values([
        { ...proposal, categoryId: source, label: null },
        {
          ...proposal,
          categoryId: source,
          label: null,
          status: "rejected",
          decidedAt: new Date("2026-03-20T10:00:00Z"),
        },
      ])
      .returning({ id: chatProposals.id });

    const preview = await previewCounts(source, target);
    expect(
      await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts }),
    ).toMatchObject({ ok: true });

    // A labeled source whose proposal spells a label of the target otherwise.
    const labeled = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
      type: "labeled",
    });
    await insertPart(labeled, "ETYKIETA 1");
    const [respelled] = await db
      .insert(chatProposals)
      .values({ ...proposal, categoryId: labeled, label: "ETYKIETA 1" })
      .returning({ id: chatProposals.id });
    const next = await previewCounts(labeled, target);
    expect(
      await mergeCategories(db, { sourceId: labeled, targetId: target, expected: next.counts }),
    ).toMatchObject({ ok: true });

    const rows = await db
      .select({
        id: chatProposals.id,
        categoryId: chatProposals.categoryId,
        label: chatProposals.label,
        status: chatProposals.status,
      })
      .from(chatProposals)
      .orderBy(asc(chatProposals.id));
    expect(rows).toEqual([
      { id: pending.id, categoryId: target, label: "Subskrypcja 1", status: "pending" },
      { id: rejected.id, categoryId: target, label: "Subskrypcja 1", status: "rejected" },
      { id: respelled.id, categoryId: target, label: "Etykieta 1", status: "pending" },
    ]);
  });

  it("names the old categories of a source without labels after it in a labeled target", async () => {
    const source = await insertRootCategory(db, { name: "refund 1", kind: "income" });
    const target = await refundsCategoryId(db);
    const fromSource = [await insertLegacyMap(source), await insertLegacyMap(source)];
    // Gathered by the migration with a label of its own, which stays.
    const inTarget = await insertLegacyMap(target, "Podatek");
    await insertPart(target, "Podatek");
    await insertPart(source);

    const preview = await previewCounts(source, target);
    expect(
      await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts }),
    ).toMatchObject({ ok: true });
    expect(await mapRows()).toEqual({
      [fromSource[0]]: [target, "Refund 1"],
      [fromSource[1]]: [target, "Refund 1"],
      [inTarget]: [target, "Podatek"],
    });

    // The name of a source that the parts of the target spell otherwise takes their spelling.
    const again = await insertRootCategory(db, { name: "PODATEK", kind: "income" });
    const fromAgain = await insertLegacyMap(again);
    const next = await previewCounts(again, target);
    expect(
      await mergeCategories(db, { sourceId: again, targetId: target, expected: next.counts }),
    ).toMatchObject({ ok: true });
    expect((await mapRows())[fromAgain]).toEqual([target, "Podatek"]);
  });

  it("keeps the old categories of a labeled source without a label, and gives theirs the target's spelling", async () => {
    const source = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const target = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
      type: "labeled",
    });
    const whole = await insertLegacyMap(source);
    const labeled = await insertLegacyMap(source, "PALIWO");
    await insertPart(source, "PALIWO");
    await insertPart(target, "Paliwo");

    const preview = await previewCounts(source, target);
    expect(
      await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts }),
    ).toMatchObject({ ok: true });
    expect(await mapRows()).toEqual({
      [whole]: [target, null],
      [labeled]: [target, "Paliwo"],
    });
  });

  it("keeps the old categories without a label in a merge of two categories without labels", async () => {
    const source = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const target = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const row = await insertLegacyMap(source);

    const preview = await previewCounts(source, target);
    expect(
      await mergeCategories(db, { sourceId: source, targetId: target, expected: preview.counts }),
    ).toMatchObject({ ok: true });
    expect(await mapRows()).toEqual({ [row]: [target, null] });
  });

  it("previews a change of kind with the approved transactions, and records it", async () => {
    const source = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
    });
    const target = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "income",
    });
    const transaction = await insertPart(source);
    await db.insert(transactionParts).values({
      transactionId: transaction,
      categoryId: source,
      amountMinor: 0n,
      approved: true,
    });
    await insertPart(source, null, false);

    const preview = await previewCounts(source, target);
    expect(preview.kindChange).toEqual({ before: "expense", after: "income" });
    expect(preview.counts).toMatchObject({ parts: 3, approvedTransactions: 1 });
    expect(
      await mergeCategories(db, {
        sourceId: source,
        targetId: target,
        expected: preview.counts,
      }),
    ).toMatchObject({ ok: true });
    expect((await historyOf())[0].details).toMatchObject({
      kindChanged: { before: "expense", after: "income" },
    });
  });

  it("takes the built-in category as a target", async () => {
    const refunds = await refundsCategoryId(db);
    const root = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "income",
    });
    const source = await insertSubcategory(db, root, {
      name: "zwrot 1",
      kind: "income",
    });
    const transaction = await insertPart(source);

    const preview = await previewCounts(source, refunds);
    expect(
      await mergeCategories(db, {
        sourceId: source,
        targetId: refunds,
        expected: preview.counts,
      }),
    ).toMatchObject({ ok: true });
    expect((await partsByTransaction()).get(transaction)).toEqual([refunds, "Zwrot 1"]);
  });

  it("refuses the same category, a missing one, the built-in source, subcategories and labels into none", async () => {
    const refunds = await refundsCategoryId(db);
    const parent = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
    });
    const sub = await insertSubcategory(db, parent, {
      name: "Podkategoria 1",
      kind: "expense",
    });
    const standard = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
    });
    const labeled = await insertRootCategory(db, {
      name: "Kategoria C",
      kind: "expense",
      type: "labeled",
    });
    await insertPart(standard);
    await insertPart(labeled, "Etykieta 1");
    const before = await db.select().from(categories).orderBy(asc(categories.id));
    const parts = await db.select().from(transactionParts).orderBy(asc(transactionParts.id));
    const counts: CategoryMergeCounts = {
      parts: 1,
      approvedTransactions: 1,
      labelsAssigned: 0,
      labelsUnified: 0,
      legacyResults: 0,
      budgetItems: 0,
      budgetItemsJoined: 0,
      fixedPlanTerms: 0,
      fixedPlanMatches: 0,
      classificationRules: 0,
      sourceKind: "expense",
      targetKind: "expense",
    };

    const refusals: [CategoryId, CategoryId, string][] = [
      [standard, standard, "same-category"],
      [MISSING, standard, "not-found"],
      [standard, MISSING, "not-found"],
      [refunds, labeled, "builtin-source"],
      [parent, standard, "has-children"],
      [standard, parent, "has-children"],
      [labeled, standard, "labeled-into-standard"],
      [labeled, sub, "labeled-into-standard"],
    ];
    for (const [sourceId, targetId, reason] of refusals) {
      expect(await mergeCategories(db, { sourceId, targetId, expected: counts }), reason).toEqual({
        ok: false,
        reason,
      });
      expect(await previewCategoryMerge(db, sourceId, targetId), reason).toEqual({
        ok: false,
        reason,
      });
    }
    expect(await db.select().from(categories).orderBy(asc(categories.id))).toEqual(before);
    expect(await db.select().from(transactionParts).orderBy(asc(transactionParts.id))).toEqual(
      parts,
    );
    expect(await historyOf()).toEqual([]);
  });

  it("refuses when the numbers changed since the preview, and writes nothing", async () => {
    const source = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
    });
    const target = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
      type: "labeled",
    });
    await insertPart(source);
    const preview = await previewCounts(source, target);
    // A part put in the source after the preview.
    await insertPart(source);
    const before = await db.select().from(transactionParts).orderBy(asc(transactionParts.id));

    expect(
      await mergeCategories(db, {
        sourceId: source,
        targetId: target,
        expected: preview.counts,
      }),
    ).toEqual({ ok: false, reason: "count-changed" });
    // The numbers of another merge, the labels included, are no numbers of this one.
    expect(
      await mergeCategories(db, {
        sourceId: source,
        targetId: target,
        expected: {
          ...preview.counts,
          parts: 2,
          approvedTransactions: 2,
          labelsAssigned: 1,
        },
      }),
    ).toEqual({ ok: false, reason: "count-changed" });
    expect(await db.select().from(transactionParts).orderBy(asc(transactionParts.id))).toEqual(
      before,
    );
    expect(await db.select().from(categories).where(eq(categories.id, source))).toHaveLength(1);
    expect(await historyOf()).toEqual([]);
  });
});
