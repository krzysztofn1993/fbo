import { asc, eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { CATEGORY_NAME_MAX_LENGTH } from "@/lib/catalog/category-fields";
import { previewCategoryMove } from "@/lib/catalog/category-move-queries";
import {
  createCategory,
  deleteCategory,
  moveCategory,
  moveCategoryDown,
  moveCategoryUp,
  renumberSiblings,
  updateCategory,
} from "@/lib/catalog/category-write";
import {
  categories,
  chatProposalItems,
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

async function subjectsOf() {
  return db
    .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
    .from(historyEntrySubjects);
}

/** Inserts a transaction with one approved part of `label` in `categoryId`. */
async function insertPart(
  accountId: AccountId,
  categoryId: CategoryId,
  label: string | null = null,
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, amountMinor: -100n, bookingDate: "2026-03-15", origin: "legacy_migration" })
    .returning({ id: transactions.id });
  await db
    .insert(transactionParts)
    .values({ transactionId: row.id, categoryId, amountMinor: -100n, label, approved: true });
  return row.id;
}

async function labelOf(id: TransactionId): Promise<string | null> {
  const [row] = await db
    .select({ label: transactionParts.label })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, id));
  return row.label;
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

/** An old classification result of the transaction `transactionId` that chose `categoryId`. */
async function insertLegacyResult(
  transactionId: TransactionId,
  categoryId: CategoryId,
): Promise<void> {
  await db.insert(legacyClassificationResults).values({
    legacyId: LegacyClassificationResultIdSchema.parse("0190a000-0000-7000-8000-0000000000f1"),
    transactionId,
    categoryId,
    label: null,
    legacyRuleIds: [],
    classifierType: "regex_rule",
    classifierVersion: "1",
    provenance: {},
    status: "suggested",
    createdAt: new Date("2025-01-16T10:00:00Z"),
    updatedAt: new Date("2025-01-16T10:00:00Z"),
  });
}

describe("createCategory", () => {
  it("adds a root at the end of the roots and a subcategory at the end of its siblings", async () => {
    const root = await createCategory(db, {
      parentId: null,
      name: "  Kategoria A ",
      kind: "expense",
      labeled: false,
    });
    expect(root).toEqual({ ok: true, id: expect.any(String) });
    if (!root.ok) {
      return;
    }
    const labeled = await createCategory(db, {
      parentId: null,
      name: "Kategoria B",
      kind: "income",
      labeled: true,
    });
    const first = await createCategory(db, {
      parentId: root.id,
      name: "Podkategoria 1",
      kind: "expense",
      labeled: false,
    });
    // A subcategory may have a kind of its own.
    const second = await createCategory(db, {
      parentId: root.id,
      name: "Podkategoria 2",
      kind: "transfer",
      labeled: false,
    });
    expect([labeled.ok, first.ok, second.ok]).toEqual([true, true, true]);

    expect(await siblings(null)).toEqual([
      ["Zwroty", 0],
      ["Kategoria A", 1],
      ["Kategoria B", 2],
    ]);
    expect(await siblings(root.id)).toEqual([
      ["Podkategoria 1", 0],
      ["Podkategoria 2", 1],
    ]);
    const [added] = await db
      .select({ kind: categories.kind, type: categories.type, builtinRole: categories.builtinRole })
      .from(categories)
      .where(eq(categories.name, "Kategoria B"));
    expect(added).toEqual({ kind: "income", type: "labeled", builtinRole: null });

    const history = await historyOf();
    expect(history.map((entry) => entry.kind)).toEqual([
      "category_created",
      "category_created",
      "category_created",
      "category_created",
    ]);
    expect(history[0]).toEqual({
      kind: "category_created",
      source: "manual",
      transactionId: null,
      details: { categoryId: root.id, parentId: null, kind: "expense", type: "standard" },
    });
    expect(history[3].details).toEqual({
      categoryId: second.ok ? second.id : null,
      parentId: root.id,
      kind: "transfer",
      type: "standard",
    });
    expect(await subjectsOf()).toContainEqual({ kind: "category", id: root.id });
  });

  it("refuses every rule of the tree and writes nothing", async () => {
    const account = await insertAccount(db);
    const root = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const sub = await insertSubcategory(db, root, { name: "Podkategoria 1", kind: "expense" });
    const labeled = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
      type: "labeled",
    });
    const used = await insertRootCategory(db, { name: "Kategoria C", kind: "expense" });
    await insertPart(account, used);
    const before = await db.select().from(categories).orderBy(asc(categories.id));

    const cases: [Parameters<typeof createCategory>[1], string][] = [
      [{ parentId: null, name: "  ", kind: "expense", labeled: false }, "name-required"],
      [
        {
          parentId: null,
          name: "x".repeat(CATEGORY_NAME_MAX_LENGTH + 1),
          kind: "expense",
          labeled: false,
        },
        "name-too-long",
      ],
      // Unique among the roots regardless of case, the built-in included.
      [{ parentId: null, name: "kategoria a", kind: "income", labeled: false }, "name-taken"],
      [{ parentId: null, name: "ZWROTY", kind: "income", labeled: false }, "name-taken"],
      [{ parentId: root, name: "PODKATEGORIA 1", kind: "expense", labeled: false }, "name-taken"],
      [{ parentId: MISSING, name: "Nowa", kind: "expense", labeled: false }, "parent-not-found"],
      [{ parentId: sub, name: "Nowa", kind: "expense", labeled: false }, "parent-not-root"],
      [{ parentId: labeled, name: "Nowa", kind: "expense", labeled: false }, "parent-labeled"],
      [{ parentId: used, name: "Nowa", kind: "expense", labeled: false }, "parent-has-parts"],
      [{ parentId: root, name: "Nowa", kind: "expense", labeled: true }, "labeled-needs-root"],
    ];
    for (const [input, reason] of cases) {
      expect(await createCategory(db, input), reason).toEqual({ ok: false, reason });
    }

    expect(await db.select().from(categories).orderBy(asc(categories.id))).toEqual(before);
    expect(await historyOf()).toEqual([]);
  });

  it("takes a name of another level", async () => {
    const root = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    expect(
      await createCategory(db, {
        parentId: root,
        name: "kategoria a",
        kind: "expense",
        labeled: false,
      }),
    ).toMatchObject({ ok: true });
  });
});

describe("updateCategory", () => {
  it("renames a category, also in its case only, and changes the kind of a subcategory", async () => {
    const root = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const sub = await insertSubcategory(db, root, { name: "Podkategoria 1", kind: "expense" });

    expect(
      await updateCategory(db, { id: root, name: "kategoria a", kind: "expense", labeled: false }),
    ).toEqual({ ok: true, changed: true });
    expect(
      await updateCategory(db, { id: sub, name: "Podkategoria 1", kind: "income", labeled: false }),
    ).toEqual({ ok: true, changed: true });

    const rows = await db
      .select({ name: categories.name, kind: categories.kind })
      .from(categories)
      .where(sql`${categories.id} in (${root}, ${sub})`)
      .orderBy(asc(categories.id));
    expect(rows).toEqual([
      { name: "kategoria a", kind: "expense" },
      { name: "Podkategoria 1", kind: "income" },
    ]);
    expect((await historyOf()).map((entry) => entry.details)).toEqual([
      { categoryId: root, nameChanged: true, before: {}, after: {} },
      { categoryId: sub, nameChanged: false, before: { kind: "expense" }, after: { kind: "income" } },
    ]);
  });

  it("writes nothing for the very same fields", async () => {
    const root = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    expect(
      await updateCategory(db, { id: root, name: " Kategoria A ", kind: "expense", labeled: false }),
    ).toEqual({ ok: true, changed: false });
    expect(await historyOf()).toEqual([]);
  });

  it("refuses a taken name, a missing category and labels where they cannot be", async () => {
    const root = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const sub = await insertSubcategory(db, root, { name: "Podkategoria 1", kind: "expense" });
    await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const before = await db.select().from(categories).orderBy(asc(categories.id));

    const cases: [Parameters<typeof updateCategory>[1], string][] = [
      [{ id: root, name: "", kind: "expense", labeled: false }, "name-required"],
      [
        { id: root, name: "x".repeat(CATEGORY_NAME_MAX_LENGTH + 1), kind: "expense", labeled: false },
        "name-too-long",
      ],
      [{ id: root, name: "KATEGORIA B", kind: "expense", labeled: false }, "name-taken"],
      [{ id: MISSING, name: "Nowa", kind: "expense", labeled: false }, "not-found"],
      [{ id: sub, name: "Podkategoria 1", kind: "expense", labeled: true }, "labeled-needs-root"],
      [{ id: root, name: "Kategoria A", kind: "expense", labeled: true }, "labeled-has-children"],
    ];
    for (const [input, reason] of cases) {
      expect(await updateCategory(db, input), reason).toEqual({ ok: false, reason });
    }
    expect(await db.select().from(categories).orderBy(asc(categories.id))).toEqual(before);
    expect(await historyOf()).toEqual([]);
  });

  it("keeps the kind and the labels of the built-in category, and lets its name change", async () => {
    const refunds = await refundsCategoryId(db);
    expect(
      await updateCategory(db, { id: refunds, name: "Zwroty", kind: "expense", labeled: true }),
    ).toEqual({ ok: false, reason: "builtin-locked" });
    expect(
      await updateCategory(db, { id: refunds, name: "Zwroty", kind: "income", labeled: false }),
    ).toEqual({ ok: false, reason: "builtin-locked" });
    expect(await historyOf()).toEqual([]);

    expect(
      await updateCategory(db, { id: refunds, name: "Zwroty 1", kind: "income", labeled: true }),
    ).toEqual({ ok: true, changed: true });
    expect(await siblings(null)).toEqual([["Zwroty 1", 0]]);
  });

  it("labels the parts without a label when the labels are turned on, and moves their versions", async () => {
    const account = await insertAccount(db);
    const root = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const other = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const first = await insertPart(account, root);
    const second = await insertPart(account, root);
    const elsewhere = await insertPart(account, other);
    const versions = {
      first: await versionOf(first),
      second: await versionOf(second),
      elsewhere: await versionOf(elsewhere),
    };

    expect(
      await updateCategory(db, { id: root, name: "Kategoria A", kind: "expense", labeled: true }),
    ).toEqual({ ok: true, changed: true });

    expect([await labelOf(first), await labelOf(second), await labelOf(elsewhere)]).toEqual([
      "Bez etykiety",
      "Bez etykiety",
      null,
    ]);
    expect(await versionOf(first)).not.toBe(versions.first);
    expect(await versionOf(second)).not.toBe(versions.second);
    expect(await versionOf(elsewhere)).toBe(versions.elsewhere);
    expect(await historyOf()).toEqual([
      {
        kind: "category_labels_enabled",
        source: "manual",
        transactionId: null,
        details: { categoryId: root, parts: 2 },
      },
    ]);
  });

  it("takes the label of parts without one away again, in any case, when the labels are turned off", async () => {
    const account = await insertAccount(db);
    const root = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const first = await insertPart(account, root, "Bez etykiety");
    const second = await insertPart(account, root, " bez ETYKIETY ");
    const version = await versionOf(first);

    expect(
      await updateCategory(db, { id: root, name: "Kategoria A", kind: "income", labeled: false }),
    ).toEqual({ ok: true, changed: true });

    expect([await labelOf(first), await labelOf(second)]).toEqual([null, null]);
    expect(await versionOf(first)).not.toBe(version);
    const [row] = await db
      .select({ type: categories.type, kind: categories.kind })
      .from(categories)
      .where(eq(categories.id, root));
    expect(row).toEqual({ type: "standard", kind: "income" });
    // One entry for the kind, one for the labels.
    expect((await historyOf()).map((entry) => [entry.kind, entry.details])).toEqual([
      [
        "category_updated",
        { categoryId: root, nameChanged: false, before: { kind: "expense" }, after: { kind: "income" } },
      ],
      ["category_labels_disabled", { categoryId: root, parts: 2 }],
    ]);
  });

  it("keeps the labels on while a part has another label", async () => {
    const account = await insertAccount(db);
    const root = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const unlabeled = await insertPart(account, root, "Bez etykiety");
    const labeled = await insertPart(account, root, "Etykieta 1");
    const version = await versionOf(unlabeled);

    expect(
      await updateCategory(db, { id: root, name: "Kategoria B", kind: "expense", labeled: false }),
    ).toEqual({ ok: false, reason: "labels-in-use", parts: 1, references: [] });

    expect([await labelOf(unlabeled), await labelOf(labeled)]).toEqual([
      "Bez etykiety",
      "Etykieta 1",
    ]);
    expect(await versionOf(unlabeled)).toBe(version);
    expect(await siblings(null)).toContainEqual(["Kategoria A", 1]);
    expect(await historyOf()).toEqual([]);
  });

  it("turns the labels of a category without parts on and off with an entry each", async () => {
    const root = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    await updateCategory(db, { id: root, name: "Kategoria A", kind: "expense", labeled: true });
    await updateCategory(db, { id: root, name: "Kategoria A", kind: "expense", labeled: false });
    expect((await historyOf()).map((entry) => [entry.kind, entry.details])).toEqual([
      ["category_labels_enabled", { categoryId: root, parts: 0 }],
      ["category_labels_disabled", { categoryId: root, parts: 0 }],
    ]);
  });
});

describe("moveCategoryUp and moveCategoryDown", () => {
  it("swap a category with its neighbour and keep the positions contiguous", async () => {
    const first = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const third = await insertRootCategory(db, { name: "Kategoria C", kind: "expense" });
    const sub1 = await insertSubcategory(db, first, { name: "Podkategoria 1", kind: "expense" });
    await insertSubcategory(db, first, { name: "Podkategoria 2", kind: "expense" });

    expect(await moveCategoryUp(db, { id: third })).toEqual({ ok: true, changed: true });
    expect(await siblings(null)).toEqual([
      ["Zwroty", 0],
      ["Kategoria A", 1],
      ["Kategoria C", 2],
      ["Kategoria B", 3],
    ]);
    expect(await moveCategoryDown(db, { id: sub1 })).toEqual({ ok: true, changed: true });
    expect(await siblings(first)).toEqual([
      ["Podkategoria 2", 0],
      ["Podkategoria 1", 1],
    ]);
    // The roots stay as they were.
    expect((await siblings(null)).map(([name]) => name)).toEqual([
      "Zwroty",
      "Kategoria A",
      "Kategoria C",
      "Kategoria B",
    ]);

    expect(await historyOf()).toEqual([
      {
        kind: "category_reordered",
        source: "manual",
        transactionId: null,
        details: { categoryId: third, fromPosition: 3, toPosition: 2 },
      },
      {
        kind: "category_reordered",
        source: "manual",
        transactionId: null,
        details: { categoryId: sub1, fromPosition: 0, toPosition: 1 },
      },
    ]);
  });

  it("leave the first category up and the last one down as they are", async () => {
    const refunds = await refundsCategoryId(db);
    const last = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    expect(await moveCategoryUp(db, { id: refunds })).toEqual({ ok: true, changed: false });
    expect(await moveCategoryDown(db, { id: last })).toEqual({ ok: true, changed: false });
    expect(await moveCategoryUp(db, { id: MISSING })).toEqual({ ok: false, reason: "not-found" });
    expect(await siblings(null)).toEqual([
      ["Zwroty", 0],
      ["Kategoria A", 1],
    ]);
    expect(await historyOf()).toEqual([]);
  });
});

describe("renumberSiblings", () => {
  it("gives the siblings the positions 0, 1, 2… in the order given, from any positions", async () => {
    const root = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const a = await insertSubcategory(db, root, { name: "a", kind: "expense", position: 7 });
    const b = await insertSubcategory(db, root, { name: "b", kind: "expense", position: 2 });
    const c = await insertSubcategory(db, root, { name: "c", kind: "expense", position: 0 });

    await db.transaction((tx) => renumberSiblings(tx, [b, a, c]));
    expect(await siblings(root)).toEqual([
      ["b", 0],
      ["a", 1],
      ["c", 2],
    ]);
  });
});

describe("deleteCategory", () => {
  it("deletes a category nothing points at and closes the gap among its siblings", async () => {
    const first = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const second = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    await insertRootCategory(db, { name: "Kategoria C", kind: "expense" });
    const sub1 = await insertSubcategory(db, first, { name: "Podkategoria 1", kind: "expense" });
    await insertSubcategory(db, first, { name: "Podkategoria 2", kind: "expense" });

    expect(await deleteCategory(db, { id: second })).toEqual({ ok: true });
    expect(await deleteCategory(db, { id: sub1 })).toEqual({ ok: true });

    expect(await siblings(null)).toEqual([
      ["Zwroty", 0],
      ["Kategoria A", 1],
      ["Kategoria C", 2],
    ]);
    expect(await siblings(first)).toEqual([["Podkategoria 2", 0]]);
    expect(await historyOf()).toEqual([
      {
        kind: "category_deleted",
        source: "manual",
        transactionId: null,
        details: { categoryId: second, removedName: "Kategoria B" },
      },
      {
        kind: "category_deleted",
        source: "manual",
        transactionId: null,
        details: { categoryId: sub1, removedName: "Podkategoria 1" },
      },
    ]);
  });

  it("refuses the built-in category, a root with subcategories and a category in use", async () => {
    const account = await insertAccount(db);
    const parent = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    await insertSubcategory(db, parent, { name: "Podkategoria 1", kind: "expense" });
    const withParts = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    await insertPart(account, withParts);
    const mapped = await insertRootCategory(db, { name: "Kategoria C", kind: "expense" });
    await db.insert(legacyCategoryMap).values({
      legacyId: LegacyCategoryIdSchema.parse("0190a000-0000-7000-8000-0000000000e1"),
      categoryId: mapped,
    });
    // Pointed at only by a classification result of the old version.
    const onlyResults = await insertRootCategory(db, { name: "Kategoria D", kind: "expense" });
    const holder = await insertPart(account, withParts);
    await insertLegacyResult(holder, onlyResults);
    const before = await db.select().from(categories).orderBy(asc(categories.id));

    expect(await deleteCategory(db, { id: await refundsCategoryId(db) })).toEqual({
      ok: false,
      reason: "builtin",
    });
    expect(await deleteCategory(db, { id: parent })).toEqual({
      ok: false,
      reason: "has-children",
    });
    for (const id of [withParts, mapped, onlyResults]) {
      expect(await deleteCategory(db, { id })).toEqual({ ok: false, reason: "in-use" });
    }
    expect(await deleteCategory(db, { id: MISSING })).toEqual({ ok: false, reason: "not-found" });

    expect(await db.select().from(categories).orderBy(asc(categories.id))).toEqual(before);
    expect(await historyOf()).toEqual([]);
  });
});

describe("deleteCategory with proposals of the chat", () => {
  /** A proposal of the chat in `categoryId` with one item, in `status`. */
  async function insertProposal(
    categoryId: CategoryId,
    status: "pending" | "applied" | "rejected" | "superseded",
    transactionId: TransactionId,
  ) {
    const [row] = await db
      .insert(chatProposals)
      .values({
        categoryId,
        modelName: "model 1",
        itemCount: 1,
        status,
        decidedAt: status === "pending" ? null : new Date("2026-03-20T10:00:00Z"),
      })
      .returning({ id: chatProposals.id });
    await db.insert(chatProposalItems).values({
      proposalId: row.id,
      transactionId,
      transactionVersion: await versionOf(transactionId),
      reportingClass: "standard",
      wasApproved: false,
    });
    return row.id;
  }

  it("refuses a category with a pending proposal, and writes nothing", async () => {
    const account = await insertAccount(db);
    const other = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const proposed = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const transaction = await insertPart(account, other);
    const pending = await insertProposal(proposed, "pending", transaction);
    await insertProposal(proposed, "rejected", transaction);

    expect(await deleteCategory(db, { id: proposed })).toEqual({ ok: false, reason: "in-use" });

    expect(await siblings(null)).toEqual([
      ["Zwroty", 0],
      ["Kategoria A", 1],
      ["Kategoria B", 2],
    ]);
    const proposals = await db.select({ id: chatProposals.id }).from(chatProposals);
    expect(proposals).toHaveLength(2);
    expect(proposals.map((row) => row.id)).toContain(pending);
    expect(await historyOf()).toEqual([]);
  });

  it("deletes the finished proposals with their category, and says nothing of them in its entry", async () => {
    const account = await insertAccount(db);
    const other = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const proposed = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const transaction = await insertPart(account, other);
    await insertProposal(proposed, "rejected", transaction);
    await insertProposal(proposed, "applied", transaction);
    await insertProposal(proposed, "superseded", transaction);
    // A proposal of another category stays.
    const kept = await insertProposal(other, "rejected", transaction);

    expect(await deleteCategory(db, { id: proposed })).toEqual({ ok: true });

    expect(await siblings(null)).toEqual([
      ["Zwroty", 0],
      ["Kategoria A", 1],
    ]);
    expect(await db.select({ id: chatProposals.id }).from(chatProposals)).toEqual([{ id: kept }]);
    expect(
      await db.select({ proposalId: chatProposalItems.proposalId }).from(chatProposalItems),
    ).toEqual([{ proposalId: kept }]);
    expect(await historyOf()).toEqual([
      {
        kind: "category_deleted",
        source: "manual",
        transactionId: null,
        details: { categoryId: proposed, removedName: "Kategoria B" },
      },
    ]);
  });
});

describe("moveCategory", () => {
  it("moves a subcategory under another root and to the roots, at the end, closing the gap", async () => {
    const rootA = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
    });
    const rootB = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
    });
    const sub1 = await insertSubcategory(db, rootA, {
      name: "Podkategoria 1",
      kind: "income",
    });
    await insertSubcategory(db, rootA, {
      name: "Podkategoria 2",
      kind: "expense",
    });
    await insertSubcategory(db, rootA, {
      name: "Podkategoria 3",
      kind: "expense",
    });
    await insertSubcategory(db, rootB, {
      name: "Podkategoria 4",
      kind: "expense",
    });
    const sub2 = (
      await db.select().from(categories).where(eq(categories.name, "Podkategoria 2"))
    )[0].id;

    expect(await moveCategory(db, { id: sub1, newParentId: rootB })).toEqual({
      ok: true,
    });
    expect(await siblings(rootA)).toEqual([
      ["Podkategoria 2", 0],
      ["Podkategoria 3", 1],
    ]);
    expect(await siblings(rootB)).toEqual([
      ["Podkategoria 4", 0],
      ["Podkategoria 1", 1],
    ]);
    // Its kind stays, though it differs from the kind of its new root.
    const [moved] = await db.select().from(categories).where(eq(categories.id, sub1));
    expect(moved).toMatchObject({ parentId: rootB, kind: "income" });

    expect(await moveCategory(db, { id: sub2, newParentId: null })).toEqual({
      ok: true,
    });
    expect(await siblings(rootA)).toEqual([["Podkategoria 3", 0]]);
    expect(await siblings(null)).toEqual([
      ["Zwroty", 0],
      ["Kategoria A", 1],
      ["Kategoria B", 2],
      ["Podkategoria 2", 3],
    ]);

    expect(await historyOf()).toEqual([
      {
        kind: "category_moved",
        source: "manual",
        transactionId: null,
        details: { categoryId: sub1, fromParentId: rootA, toParentId: rootB },
      },
      {
        kind: "category_moved",
        source: "manual",
        transactionId: null,
        details: { categoryId: sub2, fromParentId: rootA, toParentId: null },
      },
    ]);
    expect(await subjectsOf()).toEqual(
      expect.arrayContaining([
        { kind: "category", id: sub1 },
        { kind: "category", id: sub2 },
      ]),
    );
    expect(await subjectsOf()).toHaveLength(2);
  });

  it("moves a root without subcategories, with its parts, under another root", async () => {
    const account = await insertAccount(db);
    const first = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
    });
    const target = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
    });
    await insertRootCategory(db, { name: "Kategoria C", kind: "expense" });
    const transaction = await insertPart(account, first);
    const version = await versionOf(transaction);

    expect(await moveCategory(db, { id: first, newParentId: target })).toEqual({
      ok: true,
    });
    expect(await siblings(null)).toEqual([
      ["Zwroty", 0],
      ["Kategoria B", 1],
      ["Kategoria C", 2],
    ]);
    expect(await siblings(target)).toEqual([["Kategoria A", 0]]);
    // The part stays in the category, and the transaction is not touched.
    const [part] = await db.select().from(transactionParts);
    expect(part.categoryId).toBe(first);
    expect(await versionOf(transaction)).toBe(version);
  });

  it("refuses every rule of the tree and writes nothing", async () => {
    const account = await insertAccount(db);
    const refunds = await refundsCategoryId(db);
    const rootA = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
    });
    const sub1 = await insertSubcategory(db, rootA, {
      name: "Podkategoria 1",
      kind: "expense",
    });
    const rootB = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
    });
    await insertSubcategory(db, rootB, {
      name: "PODKATEGORIA 1",
      kind: "expense",
    });
    const labeled = await insertRootCategory(db, {
      name: "Kategoria C",
      kind: "expense",
      type: "labeled",
    });
    const withParts = await insertRootCategory(db, {
      name: "Kategoria D",
      kind: "expense",
    });
    await insertPart(account, withParts);
    const alone = await insertRootCategory(db, {
      name: "Kategoria E",
      kind: "expense",
    });
    const before = await db.select().from(categories).orderBy(asc(categories.id));

    const refusals: [Parameters<typeof moveCategory>[1], string][] = [
      [{ id: MISSING, newParentId: null }, "not-found"],
      [{ id: refunds, newParentId: alone }, "builtin"],
      [{ id: sub1, newParentId: rootA }, "same-parent"],
      [{ id: alone, newParentId: null }, "same-parent"],
      [{ id: alone, newParentId: alone }, "same-parent"],
      [{ id: rootA, newParentId: alone }, "has-children"],
      [{ id: labeled, newParentId: alone }, "labeled-needs-root"],
      [{ id: alone, newParentId: MISSING }, "parent-not-found"],
      [{ id: alone, newParentId: sub1 }, "parent-not-root"],
      [{ id: sub1, newParentId: labeled }, "parent-labeled"],
      [{ id: sub1, newParentId: withParts }, "parent-has-parts"],
      // The name of a sibling there, in another case.
      [{ id: sub1, newParentId: rootB }, "name-taken"],
    ];
    for (const [input, reason] of refusals) {
      expect(await moveCategory(db, input), reason).toEqual({
        ok: false,
        reason,
      });
      // The preview refuses the same.
      expect(await previewCategoryMove(db, input.id, input.newParentId), reason).toEqual({
        ok: false,
        reason,
      });
    }
    expect(await db.select().from(categories).orderBy(asc(categories.id))).toEqual(before);
    expect(await historyOf()).toEqual([]);
  });

  it("refuses a name taken among the roots when a subcategory goes to their level", async () => {
    const rootA = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
    });
    const sub = await insertSubcategory(db, rootA, {
      name: "zwroty",
      kind: "expense",
    });

    expect(await moveCategory(db, { id: sub, newParentId: null })).toEqual({
      ok: false,
      reason: "name-taken",
    });
    expect(await historyOf()).toEqual([]);
  });

  it("previews where a category goes", async () => {
    const rootA = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
    });
    const rootB = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
    });
    const sub = await insertSubcategory(db, rootA, {
      name: "Podkategoria 1",
      kind: "income",
    });

    expect(await previewCategoryMove(db, sub, rootB)).toEqual({
      ok: true,
      category: {
        id: sub,
        name: "Podkategoria 1",
        kind: "income",
        type: "standard",
      },
      from: { id: rootA, name: "Kategoria A" },
      to: { id: rootB, name: "Kategoria B" },
    });
    expect(await previewCategoryMove(db, sub, null)).toMatchObject({
      ok: true,
      to: null,
    });
    expect(await historyOf()).toEqual([]);
  });
});
