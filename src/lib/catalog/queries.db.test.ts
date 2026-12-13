import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  CATEGORY_LABELS_LIMIT,
  categoryEditImpact,
  getCategory,
  listAccounts,
  listCategoryLabelGroups,
  listCategoryLabels,
  listCategoryTree,
  listLabeledCategoryLabels,
} from "@/lib/catalog/queries";
import { categories, transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import {
  insertAccount,
  insertPerson,
  insertRootCategory,
  insertSubcategory,
  refundsCategoryId,
} from "@/lib/db/test-rows";
import { type CategoryId, CategoryIdSchema } from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

describe("listAccounts", () => {
  it("returns the display fields with enum values untranslated", async () => {
    const personId = await insertPerson(db, "osoba A");
    await insertAccount(db, {
      name: "bank 1",
      type: "bank",
      currency: "EUR",
      reportingScope: "business",
      personId,
    });

    const [account] = await listAccounts(db);
    expect(account).toEqual({
      id: expect.any(String),
      name: "bank 1",
      type: "bank",
      currency: "EUR",
      reportingScope: "business",
      personId,
      personName: "osoba A",
    });
  });

  it("sorts by name in Polish alphabetical order", async () => {
    // Code point order would put "Ćwiczebne" after "Dom", and a collation
    // without Polish rules would put it before "Cyfrowe".
    for (const name of ["Dom", "Ćwiczebne konto", "bank 2", "Cyfrowe konto", "Bank 1"]) {
      await insertAccount(db, { name });
    }

    const names = (await listAccounts(db)).map((account) => account.name);
    expect(names).toEqual(["Bank 1", "bank 2", "Cyfrowe konto", "Ćwiczebne konto", "Dom"]);
  });

  it("returns an empty list when there are no accounts", async () => {
    expect(await listAccounts(db)).toEqual([]);
  });
});

describe("listCategoryTree", () => {
  it("orders roots and subcategories by position, not by name or insertion", async () => {
    // Inserted in alphabetical order; the positions say otherwise. The
    // built-in refunds of a fresh database are the first root, at position 0.
    const rootA = await insertRootCategory(db, { name: "Kategoria A", kind: "expense", position: 3 });
    const rootB = await insertRootCategory(db, { name: "Kategoria B", kind: "income", position: 1 });
    await insertRootCategory(db, { name: "Kategoria C", kind: "transfer", position: 2 });
    await insertSubcategory(db, rootA, { name: "Podkategoria 1", kind: "expense", position: 1 });
    await insertSubcategory(db, rootA, { name: "Podkategoria 2", kind: "expense", position: 0 });
    await insertSubcategory(db, rootB, { name: "Podkategoria 3", kind: "income", position: 0 });

    const tree = await listCategoryTree(db);
    expect(tree.map((root) => root.name)).toEqual([
      "Zwroty",
      "Kategoria B",
      "Kategoria C",
      "Kategoria A",
    ]);
    expect(tree.map((root) => root.children.map((child) => child.name))).toEqual([
      [],
      ["Podkategoria 3"],
      [],
      ["Podkategoria 2", "Podkategoria 1"],
    ]);
  });

  it("nests each subcategory under its root with kind, type and built-in role untranslated", async () => {
    const refunds = await refundsCategoryId(db);
    const labeled = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const parent = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const child = await insertSubcategory(db, parent, { name: "Podkategoria 1", kind: "transfer" });

    expect(await listCategoryTree(db)).toEqual([
      {
        id: refunds,
        name: "Zwroty",
        kind: "income",
        type: "labeled",
        builtinRole: "refunds",
        children: [],
      },
      {
        id: labeled,
        name: "Kategoria A",
        kind: "expense",
        type: "labeled",
        builtinRole: null,
        children: [],
      },
      {
        id: parent,
        name: "Kategoria B",
        kind: "expense",
        type: "standard",
        builtinRole: null,
        children: [{ id: child, name: "Podkategoria 1", kind: "transfer", type: "standard" }],
      },
    ]);
  });

  it("returns an empty tree when there are no categories", async () => {
    // A fresh database has the built-in refunds; without them, nothing.
    await db.delete(categories);
    expect(await listCategoryTree(db)).toEqual([]);
  });
});

describe("listCategoryLabels", () => {
  let accountCount = 0;

  /** Inserts a transaction on a new account with one part of `label` in `categoryId`. */
  async function insertPart(categoryId: CategoryId, label: string, approved = true): Promise<void> {
    accountCount += 1;
    const account = await insertAccount(db, { name: `konto ${accountCount}` });
    const [row] = await db
      .insert(transactions)
      .values({
        accountId: account,
        amountMinor: -100n,
        bookingDate: "2026-03-15",
        origin: "legacy_migration",
      })
      .returning({ id: transactions.id });
    await db
      .insert(transactionParts)
      .values({ transactionId: row.id, categoryId, amountMinor: -100n, label, approved });
  }

  it("lists the labels of approved parts, the most used first, then in Polish order", async () => {
    const category = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const other = await insertRootCategory(db, { name: "Kategoria B", kind: "income", type: "labeled" });
    for (const label of ["Etykieta B", "Etykieta B", "Ćma", "Cebula", "Dom", "Dom"]) {
      await insertPart(category, label);
    }
    // Not suggested: a label only on a part not approved, and the labels of another category.
    await insertPart(category, "Etykieta Z", false);
    await insertPart(other, "Etykieta C");

    expect(await listCategoryLabels(db, category)).toEqual([
      "Dom",
      "Etykieta B",
      "Cebula",
      "Ćma",
    ]);
    expect(await listCategoryLabels(db, await refundsCategoryId(db))).toEqual([]);
  });

  it("gives a label one entry in the spelling the category uses, the smallest if it has several", async () => {
    const category = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    for (const label of ["Etykieta 1", "ETYKIETA 1", "Etykieta 1", "Etykieta 2"]) {
      await insertPart(category, label);
    }

    expect(await listCategoryLabels(db, category)).toEqual(["ETYKIETA 1", "Etykieta 2"]);
  });

  it("suggests at most the limit of labels for a category", async () => {
    const category = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    for (let index = 0; index <= CATEGORY_LABELS_LIMIT; index += 1) {
      await insertPart(category, `Etykieta ${String(index).padStart(2, "0")}`);
    }

    const labels = await listCategoryLabels(db, category);
    expect(labels).toHaveLength(CATEGORY_LABELS_LIMIT);
    expect(labels[0]).toBe("Etykieta 00");
  });

  it("lists every labeled category with labels at once, and none for no categories", async () => {
    const first = await insertRootCategory(db, { name: "Kategoria A", kind: "expense", type: "labeled" });
    const second = await insertRootCategory(db, { name: "Kategoria B", kind: "income", type: "labeled" });
    await insertPart(first, "Etykieta 1");
    await insertPart(second, "Etykieta 2");

    expect(await listLabeledCategoryLabels(db)).toEqual(
      new Map([
        [first, ["Etykieta 1"]],
        [second, ["Etykieta 2"]],
      ]),
    );
    expect(await listLabeledCategoryLabels(db, [])).toEqual(new Map());
  });
});

describe("getCategory", () => {
  it("gives a category with the root above it, and null for an unknown ID", async () => {
    const refunds = await refundsCategoryId(db);
    const parent = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const child = await insertSubcategory(db, parent, { name: "Podkategoria 1", kind: "income" });

    expect(await getCategory(db, child)).toEqual({
      id: child,
      parentId: parent,
      name: "Podkategoria 1",
      kind: "income",
      type: "standard",
      builtinRole: null,
      parent: { id: parent, name: "Kategoria A", kind: "expense", type: "standard" },
    });
    expect(await getCategory(db, refunds)).toMatchObject({
      builtinRole: "refunds",
      parentId: null,
      parent: null,
    });
    expect(
      await getCategory(db, CategoryIdSchema.parse("01900000-0000-7000-8000-0000000000c9")),
    ).toBeNull();
  });
});

describe("categoryEditImpact and listCategoryLabelGroups", () => {
  it("count what an edit touches and the labels with their parts in every state", async () => {
    const account = await insertAccount(db);
    const category = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const empty = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    await insertSubcategory(db, empty, { name: "Podkategoria 1", kind: "expense" });
    const parts: [string | null, boolean][] = [
      ["Bez etykiety", true],
      ["BEZ ETYKIETY", false],
      [null, true],
      ["żurek", true],
      ["Ananas", false],
      ["ananas", true],
    ];
    for (const [label, approved] of parts) {
      const [row] = await db
        .insert(transactions)
        .values({ accountId: account, amountMinor: -100n, bookingDate: "2026-03-15", origin: "manual" })
        .returning({ id: transactions.id });
      await db
        .insert(transactionParts)
        .values({ transactionId: row.id, categoryId: category, amountMinor: -100n, label, approved });
    }

    expect(await categoryEditImpact(db, category)).toEqual({
      parts: 6,
      approvedTransactions: 4,
      mixedSplits: { income: 0, transfer: 0 },
      unlabeledParts: 1,
      unlabeledLabelParts: 2,
      otherLabelParts: 3,
      unlabeledPlanRows: 0,
      unlabeledLabelPlanRows: 0,
      otherLabelPlanRows: 0,
      planItems: { budgetItems: 0, fixedItems: 0 },
      children: 0,
      rules: 0,
      references: 6,
    });
    expect(await categoryEditImpact(db, empty)).toEqual({
      parts: 0,
      approvedTransactions: 0,
      mixedSplits: {},
      unlabeledParts: 0,
      unlabeledLabelParts: 0,
      otherLabelParts: 0,
      unlabeledPlanRows: 0,
      unlabeledLabelPlanRows: 0,
      otherLabelPlanRows: 0,
      planItems: { budgetItems: 0, fixedItems: 0 },
      children: 1,
      rules: 0,
      references: 1,
    });

    // Polish order, "ż" after "z"; of two spellings with a part each, upper case first.
    expect(await listCategoryLabelGroups(db, category)).toEqual([
      { key: "ananas", label: "Ananas", parts: 2, planRows: 0 },
      { key: "bez etykiety", label: "BEZ ETYKIETY", parts: 2, planRows: 0 },
      { key: "żurek", label: "żurek", parts: 1, planRows: 0 },
    ]);
    expect(await listCategoryLabelGroups(db, empty)).toEqual([]);
  });
});
