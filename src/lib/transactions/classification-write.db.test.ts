import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { accounts, categories, transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import {
  type AccountId,
  type CategoryId,
  CategoryIdSchema,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";
import { monthTotals } from "@/lib/reporting/month-totals";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { approveCategory, approveParts } from "@/lib/transactions/classification-write";
import { getTransaction } from "@/lib/transactions/queries";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

/** Makes category names and positions unique within a test. */
let categoryCount = 0;

beforeEach(async () => {
  await truncateTables(pool);
  categoryCount = 0;
});

afterAll(async () => {
  await pool.end();
});

type Category = typeof categories.$inferInsert;
type NewPart = Omit<typeof transactionParts.$inferInsert, "transactionId">;

/** Made-up IDs that no row has. */
const missingCategory = CategoryIdSchema.parse("0190a000-0000-7000-8000-0000000000c1");
const missingTransaction = TransactionIdSchema.parse("0190a000-0000-7000-8000-0000000000d1");

async function insertAccount(): Promise<AccountId> {
  const [row] = await db
    .insert(accounts)
    .values({ name: "bank 1", type: "bank", currency: "PLN", reportingScope: "personal" })
    .returning({ id: accounts.id });
  return row.id;
}

/** An expense category with a unique name and position, under `parentId` when given. */
async function insertCategory(values: Partial<Category> = {}): Promise<CategoryId> {
  categoryCount += 1;
  const [row] = await db
    .insert(categories)
    .values({
      name: `Kategoria ${categoryCount}`,
      kind: "expense",
      position: categoryCount,
      ...values,
    })
    .returning({ id: categories.id });
  return row.id;
}

/** Inserts one transaction booked on 2026-03-15 with its parts. */
async function insertTransaction(
  accountId: AccountId,
  amountMinor: bigint,
  parts: NewPart[] = [],
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, amountMinor, bookingDate: "2026-03-15" })
    .returning({ id: transactions.id });
  for (const part of parts) {
    await db.insert(transactionParts).values({ transactionId: row.id, ...part });
  }
  return row.id;
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

const partUpdatedAt = sql<string>`(extract(epoch from ${transactionParts.updatedAt}) * 1000000)::bigint::text`;

/** The parts of a transaction by ID, with `updated_at` in microseconds. */
async function partsOf(id: TransactionId) {
  return db
    .select({
      id: transactionParts.id,
      categoryId: transactionParts.categoryId,
      amountMinor: transactionParts.amountMinor,
      label: transactionParts.label,
      reportingClass: transactionParts.reportingClass,
      approved: transactionParts.approved,
      updatedAt: partUpdatedAt,
    })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, id))
    .orderBy(asc(transactionParts.id));
}

/** Everything a write may change, to show that a refused one changed nothing. */
async function snapshot(id: TransactionId) {
  return { version: await versionOf(id), parts: await partsOf(id) };
}

async function stateOf(id: TransactionId) {
  return (await getTransaction(db, id))?.state;
}

/** The expense and the approved count of 2026-03 in PLN, personal view. */
async function marchTotals() {
  const [row] = await monthTotals(db, { month: "2026-03", currency: "PLN", view: "personal" });
  return { expense: row.expense, approvedCount: row.approvedCount };
}

describe("approveCategory", () => {
  it("puts a transaction without parts into one approved part that the month totals count", async () => {
    const account = await insertAccount();
    const category = await insertCategory();
    const id = await insertTransaction(account, -1250n);
    expect(await stateOf(id)).toBe("unclassified");
    expect(await marchTotals()).toEqual({ expense: 0n, approvedCount: 0 });

    const result = await approveCategory(db, {
      transactionId: id,
      version: await versionOf(id),
      categoryId: category,
      label: null,
    });

    expect(result).toEqual({ ok: true });
    expect(await partsOf(id)).toEqual([
      expect.objectContaining({
        categoryId: category,
        amountMinor: -1250n,
        label: null,
        reportingClass: "standard",
        approved: true,
      }),
    ]);
    expect(await stateOf(id)).toBe("approved");
    expect(await marchTotals()).toEqual({ expense: 1250n, approvedCount: 1 });
  });

  it("changes the category of an approved part in place and keeps its reporting class", async () => {
    const account = await insertAccount();
    const labeled = await insertCategory({ type: "labeled" });
    const root = await insertCategory();
    const child = await insertCategory({ parentId: root, name: "Podkategoria 1" });
    const id = await insertTransaction(account, -1250n, [
      {
        categoryId: labeled,
        amountMinor: -1250n,
        label: "etykieta 1",
        reportingClass: "business_tax",
        approved: true,
      },
    ]);
    const [before] = await partsOf(id);

    const toStandard = await approveCategory(db, {
      transactionId: id,
      version: await versionOf(id),
      categoryId: child,
      label: "etykieta 1",
    });
    expect(toStandard).toEqual({ ok: true });
    expect(await partsOf(id)).toEqual([
      expect.objectContaining({
        id: before.id,
        categoryId: child,
        amountMinor: -1250n,
        label: null,
        reportingClass: "business_tax",
        approved: true,
      }),
    ]);

    const unchanged = await snapshot(id);
    const withoutLabel = await approveCategory(db, {
      transactionId: id,
      version: unchanged.version,
      categoryId: labeled,
      label: "   ",
    });
    expect(withoutLabel).toEqual({ ok: false, reason: "label-required" });
    expect(await snapshot(id)).toEqual(unchanged);

    const tooLong = await approveCategory(db, {
      transactionId: id,
      version: unchanged.version,
      categoryId: labeled,
      label: "a".repeat(201),
    });
    expect(tooLong).toEqual({ ok: false, reason: "label-too-long" });
    expect(await snapshot(id)).toEqual(unchanged);

    const toLabeled = await approveCategory(db, {
      transactionId: id,
      version: unchanged.version,
      categoryId: labeled,
      label: "  etykieta 2  ",
    });
    expect(toLabeled).toEqual({ ok: true });
    expect(await partsOf(id)).toEqual([
      expect.objectContaining({
        id: before.id,
        categoryId: labeled,
        label: "etykieta 2",
        reportingClass: "business_tax",
        approved: true,
      }),
    ]);
    expect(await stateOf(id)).toBe("approved");
  });

  it("sets the amount of one part that does not match the transaction to the full amount", async () => {
    const account = await insertAccount();
    const category = await insertCategory();
    const id = await insertTransaction(account, -1250n, [
      { categoryId: category, amountMinor: -1000n, approved: false },
    ]);

    const result = await approveCategory(db, {
      transactionId: id,
      version: await versionOf(id),
      categoryId: category,
      label: null,
    });

    expect(result).toEqual({ ok: true });
    expect(await partsOf(id)).toEqual([
      expect.objectContaining({ amountMinor: -1250n, approved: true }),
    ]);
    expect(await stateOf(id)).toBe("approved");
  });

  it("refuses a root category with subcategories and an unknown category", async () => {
    const account = await insertAccount();
    const root = await insertCategory();
    await insertCategory({ parentId: root, name: "Podkategoria 1" });
    const id = await insertTransaction(account, -1250n);
    const before = await snapshot(id);

    expect(
      await approveCategory(db, {
        transactionId: id,
        version: before.version,
        categoryId: root,
        label: null,
      }),
    ).toEqual({ ok: false, reason: "category-not-selectable" });
    expect(
      await approveCategory(db, {
        transactionId: id,
        version: before.version,
        categoryId: missingCategory,
        label: null,
      }),
    ).toEqual({ ok: false, reason: "category-not-found" });
    expect(await snapshot(id)).toEqual(before);
  });

  it("refuses a stale version without a change, and a write makes the old version stale", async () => {
    const account = await insertAccount();
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -1250n);
    const before = await snapshot(id);

    for (const version of [String(BigInt(before.version) - 1n), "", "abc", ` ${before.version}`]) {
      expect(
        await approveCategory(db, { transactionId: id, version, categoryId: first, label: null }),
      ).toEqual({ ok: false, reason: "stale" });
    }
    expect(await snapshot(id)).toEqual(before);

    expect(
      await approveCategory(db, {
        transactionId: id,
        version: before.version,
        categoryId: first,
        label: null,
      }),
    ).toEqual({ ok: true });
    const afterFirst = await snapshot(id);

    expect(
      await approveCategory(db, {
        transactionId: id,
        version: before.version,
        categoryId: second,
        label: null,
      }),
    ).toEqual({ ok: false, reason: "stale" });
    expect(
      await approveParts(db, { transactionId: id, version: before.version }),
    ).toEqual({ ok: false, reason: "stale" });
    expect(await snapshot(id)).toEqual(afterFirst);
  });

  it("lets only one of two concurrent writes from the same version through", async () => {
    const account = await insertAccount();
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -1250n);
    const version = await versionOf(id);

    const concurrentPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
    try {
      const concurrentDb = drizzle({ client: concurrentPool });
      const results = await Promise.all([
        approveCategory(concurrentDb, { transactionId: id, version, categoryId: first, label: null }),
        approveCategory(concurrentDb, { transactionId: id, version, categoryId: second, label: null }),
      ]);
      expect(results).toContainEqual({ ok: true });
      expect(results).toContainEqual({ ok: false, reason: "stale" });
    } finally {
      await concurrentPool.end();
    }
    expect(await partsOf(id)).toHaveLength(1);
  });

  it("refuses to change the category of two parts", async () => {
    const account = await insertAccount();
    const category = await insertCategory();
    const id = await insertTransaction(account, 4000n, [
      { categoryId: category, amountMinor: 3000n, approved: false },
      { categoryId: category, amountMinor: 1000n, approved: false },
    ]);
    const before = await snapshot(id);

    expect(
      await approveCategory(db, {
        transactionId: id,
        version: before.version,
        categoryId: category,
        label: null,
      }),
    ).toEqual({ ok: false, reason: "split-not-editable" });
    expect(await snapshot(id)).toEqual(before);
  });

  it("puts a part in a root with subcategories into a subcategory", async () => {
    const account = await insertAccount();
    const root = await insertCategory();
    const child = await insertCategory({ parentId: root, name: "Podkategoria 1" });
    const id = await insertTransaction(account, -1250n, [
      { categoryId: root, amountMinor: -1250n, approved: false },
    ]);

    expect(
      await approveCategory(db, {
        transactionId: id,
        version: await versionOf(id),
        categoryId: child,
        label: null,
      }),
    ).toEqual({ ok: true });
    expect(await partsOf(id)).toEqual([
      expect.objectContaining({ categoryId: child, approved: true }),
    ]);
    expect(await stateOf(id)).toBe("approved");
  });

  it("moves updated_at of the transaction and of the part on", async () => {
    const account = await insertAccount();
    const category = await insertCategory();
    const id = await insertTransaction(account, -1250n, [
      { categoryId: category, amountMinor: -1250n, approved: false },
    ]);
    const before = await snapshot(id);

    expect(
      await approveCategory(db, {
        transactionId: id,
        version: before.version,
        categoryId: category,
        label: null,
      }),
    ).toEqual({ ok: true });
    const after = await snapshot(id);

    expect(BigInt(after.version)).toBeGreaterThan(BigInt(before.version));
    expect(BigInt(after.parts[0].updatedAt)).toBeGreaterThan(BigInt(before.parts[0].updatedAt));
  });

  it("refuses an unknown transaction", async () => {
    const category = await insertCategory();
    expect(
      await approveCategory(db, {
        transactionId: missingTransaction,
        version: "0",
        categoryId: category,
        label: null,
      }),
    ).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("approveParts", () => {
  it("approves one unapproved part, and the month totals count it", async () => {
    const account = await insertAccount();
    const category = await insertCategory();
    const id = await insertTransaction(account, -1250n, [
      { categoryId: category, amountMinor: -1250n, approved: false },
    ]);
    expect(await stateOf(id)).toBe("needs_review");
    expect(await marchTotals()).toEqual({ expense: 0n, approvedCount: 0 });
    const before = await snapshot(id);

    expect(await approveParts(db, { transactionId: id, version: before.version })).toEqual({
      ok: true,
    });

    const after = await snapshot(id);
    expect(after.parts).toEqual([
      { ...before.parts[0], approved: true, updatedAt: expect.any(String) },
    ]);
    expect(await stateOf(id)).toBe("approved");
    expect(await marchTotals()).toEqual({ expense: 1250n, approvedCount: 1 });
    expect(BigInt(after.version)).toBeGreaterThan(BigInt(before.version));
    expect(BigInt(after.parts[0].updatedAt)).toBeGreaterThan(BigInt(before.parts[0].updatedAt));
  });

  it("approves two parts that sum exactly to the amount", async () => {
    const account = await insertAccount();
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -4000n, [
      { categoryId: first, amountMinor: -3000n, approved: true },
      { categoryId: second, amountMinor: -1000n, approved: false },
    ]);

    expect(await approveParts(db, { transactionId: id, version: await versionOf(id) })).toEqual({
      ok: true,
    });
    expect((await partsOf(id)).map((part) => part.approved)).toEqual([true, true]);
    expect(await stateOf(id)).toBe("approved");
    expect(await marchTotals()).toEqual({ expense: 4000n, approvedCount: 1 });
  });

  it.each([
    { name: "do not sum to the amount", amountMinor: -4000n, amounts: [-3000n, -999n] },
    { name: "go the other way", amountMinor: -1000n, amounts: [-2000n, 1000n] },
  ])("refuses two parts that $name", async ({ amountMinor, amounts }) => {
    const account = await insertAccount();
    const category = await insertCategory();
    const id = await insertTransaction(
      account,
      amountMinor,
      amounts.map((amount) => ({ categoryId: category, amountMinor: amount, approved: false })),
    );
    const before = await snapshot(id);

    expect(await approveParts(db, { transactionId: id, version: before.version })).toEqual({
      ok: false,
      reason: "not-approvable",
    });
    expect(await snapshot(id)).toEqual(before);
  });

  it("refuses an approved transaction and one without parts", async () => {
    const account = await insertAccount();
    const category = await insertCategory();
    const approved = await insertTransaction(account, -1250n, [
      { categoryId: category, amountMinor: -1250n, approved: true },
    ]);
    const unclassified = await insertTransaction(account, -500n);

    for (const id of [approved, unclassified]) {
      const before = await snapshot(id);
      expect(await approveParts(db, { transactionId: id, version: before.version })).toEqual({
        ok: false,
        reason: "not-approvable",
      });
      expect(await snapshot(id)).toEqual(before);
    }
  });

  it("refuses a part in a root with subcategories without a change", async () => {
    const account = await insertAccount();
    const root = await insertCategory();
    await insertCategory({ parentId: root, name: "Podkategoria 1" });
    const id = await insertTransaction(account, -1250n, [
      { categoryId: root, amountMinor: -1250n, approved: false },
    ]);
    const before = await snapshot(id);

    expect(await approveParts(db, { transactionId: id, version: before.version })).toEqual({
      ok: false,
      reason: "category-not-selectable",
    });
    expect(await snapshot(id)).toEqual(before);
    expect(await stateOf(id)).toBe("needs_review");
  });

  it("refuses a part in a labeled category without a label", async () => {
    const account = await insertAccount();
    const labeled = await insertCategory({ type: "labeled" });
    const id = await insertTransaction(account, -1250n, [
      { categoryId: labeled, amountMinor: -1250n, label: null, approved: false },
    ]);
    const before = await snapshot(id);

    expect(await approveParts(db, { transactionId: id, version: before.version })).toEqual({
      ok: false,
      reason: "label-required",
    });
    expect(await snapshot(id)).toEqual(before);
  });

  it("refuses a label of the old version longer than a label may be", async () => {
    const account = await insertAccount();
    const labeled = await insertCategory({ type: "labeled" });
    const id = await insertTransaction(account, -1250n, [
      { categoryId: labeled, amountMinor: -1250n, label: "x".repeat(201), approved: false },
    ]);
    const before = await snapshot(id);

    expect(await approveParts(db, { transactionId: id, version: before.version })).toEqual({
      ok: false,
      reason: "label-too-long",
    });
    expect(await snapshot(id)).toEqual(before);
  });

  it("refuses an unknown transaction", async () => {
    expect(await approveParts(db, { transactionId: missingTransaction, version: "0" })).toEqual({
      ok: false,
      reason: "not-found",
    });
  });
});
