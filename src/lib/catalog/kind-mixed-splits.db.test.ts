import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { mergeCategories } from "@/lib/catalog/category-merge-write";
import { updateCategory } from "@/lib/catalog/category-write";
import { previewCategoryMerge } from "@/lib/catalog/merge-queries";
import { categoryEditImpact, splitsMixingKinds } from "@/lib/catalog/queries";
import { categories, historyEntries, transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";

// The split rule of S-06 refuses a split of two or more parts that mixes
// kinds. A new kind of a category, or a merge whose parts take the kind of
// the target, must not leave an approved transaction with such a split.

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

let account: AccountId;

beforeEach(async () => {
  await truncateTables(pool);
  account = await insertAccount(db);
});

afterAll(async () => {
  await pool.end();
});

/** An expense of -1,00 split into parts of `[categoryId, amount]`, approved unless said. */
async function insertSplit(
  parts: readonly [CategoryId, bigint][],
  approved = true,
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: account,
      amountMinor: parts.reduce((sum, [, amount]) => sum + amount, 0n),
      bookingDate: "2026-03-15",
      origin: "legacy_migration",
    })
    .returning({ id: transactions.id });
  await db
    .insert(transactionParts)
    .values(
      parts.map(([categoryId, amountMinor]) => ({
        transactionId: row.id,
        categoryId,
        amountMinor,
        approved,
      })),
    );
  return row.id;
}

/** A root with three subcategories: two expense ones and an income one. */
async function tree() {
  const root = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
  const first = await insertSubcategory(db, root, { name: "Podkategoria 1", kind: "expense" });
  const second = await insertSubcategory(db, root, { name: "Podkategoria 2", kind: "expense" });
  const income = await insertSubcategory(db, root, { name: "Podkategoria 3", kind: "income" });
  return { root, first, second, income };
}

async function kindOf(id: CategoryId) {
  const [row] = await db
    .select({ kind: categories.kind })
    .from(categories)
    .where(eq(categories.id, id));
  return row.kind;
}

describe("a new kind of a category", () => {
  it("is refused while an approved split would mix kinds, with their number", async () => {
    const { first, second } = await tree();
    await insertSplit([
      [first, -60n],
      [second, -40n],
    ]);
    await insertSplit([
      [first, -30n],
      [second, -70n],
    ]);
    // Not approved, and a single part: neither stops the change.
    await insertSplit(
      [
        [first, -50n],
        [second, -50n],
      ],
      false,
    );
    await insertSplit([[second, -100n]]);
    const edit = (kind: "income" | "transfer") =>
      updateCategory(db, { id: second, name: "Podkategoria 2", kind, labeled: false });

    expect(await edit("income")).toEqual({
      ok: false,
      reason: "kind-mixes-splits",
      transactions: 2,
    });
    // A transfer among two or more parts mixes them too.
    expect(await edit("transfer")).toEqual({
      ok: false,
      reason: "kind-mixes-splits",
      transactions: 2,
    });
    expect(await kindOf(second)).toBe("expense");
    expect(await db.select().from(historyEntries)).toEqual([]);

    expect((await categoryEditImpact(db, second)).mixedSplits).toEqual({
      income: 2,
      transfer: 2,
    });
  });

  it("goes through when no approved split would mix kinds, or one already does", async () => {
    const { first, second, income } = await tree();
    // Mixes kinds already (data of the old version): the change makes it no worse.
    await insertSplit([
      [first, -60n],
      [income, -40n],
    ]);
    await insertSplit([[second, -100n]]);

    expect(await splitsMixingKinds(db, income, "transfer")).toBe(0);
    expect(
      await updateCategory(db, { id: income, name: "Podkategoria 3", kind: "transfer", labeled: false }),
    ).toEqual({ ok: true, changed: true });
    expect(
      await updateCategory(db, { id: second, name: "Podkategoria 2", kind: "income", labeled: false }),
    ).toEqual({ ok: true, changed: true });
    expect((await categoryEditImpact(db, first)).mixedSplits).toEqual({
      income: 0,
      transfer: 0,
    });
  });
});

describe("a merge into a category of another kind", () => {
  it("is refused in the preview and in the write while an approved split would mix kinds", async () => {
    const { first, second, income } = await tree();
    await insertSplit([
      [first, -60n],
      [second, -40n],
    ]);
    const expenseRoot = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });

    const refused = { ok: false, reason: "kind-mixes-splits", transactions: 1 };
    expect(await previewCategoryMerge(db, second, income)).toEqual(refused);

    const allowed = await previewCategoryMerge(db, second, expenseRoot);
    if (!allowed.ok) {
      throw new Error(`The merge into a category of the same kind is refused: ${allowed.reason}`);
    }
    expect(allowed.counts).toMatchObject({ sourceKind: "expense", targetKind: "expense" });
    // The same numbers, with a target of another kind.
    expect(
      await mergeCategories(db, {
        sourceId: second,
        targetId: income,
        expected: { ...allowed.counts, targetKind: "income" },
      }),
    ).toEqual(refused);
    expect(await db.select().from(historyEntries)).toEqual([]);
  });

  it("is refused as changed when the kind of the target changed after the preview", async () => {
    const { first } = await tree();
    await insertSplit([[first, -100n]]);
    const target = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const preview = await previewCategoryMerge(db, first, target);
    if (!preview.ok) {
      throw new Error(`The merge is refused: ${preview.reason}`);
    }

    expect(
      await updateCategory(db, { id: target, name: "Kategoria B", kind: "income", labeled: false }),
    ).toEqual({ ok: true, changed: true });
    expect(
      await mergeCategories(db, { sourceId: first, targetId: target, expected: preview.counts }),
    ).toEqual({ ok: false, reason: "count-changed" });
    const rows = await db.select({ id: categories.id }).from(categories).orderBy(asc(categories.id));
    expect(rows.map((row) => row.id)).toContain(first);
  });
});
