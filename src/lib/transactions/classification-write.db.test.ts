import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  accounts,
  categories,
  historyEntries,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { parseHistoryDetails } from "@/lib/history/entries";
import {
  type AccountId,
  type CategoryId,
  CategoryIdSchema,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";
import { monthTotals } from "@/lib/reporting/month-totals";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import {
  approveCategory,
  approveParts,
  withdrawApproval,
} from "@/lib/transactions/classification-write";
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

/** Every history entry in the order it was written, with its details read back. */
async function historyOf() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    batchId: row.batchId,
    details: parseHistoryDetails(row.kind, row.details),
  }));
}

/** Everything a write may change, to show that a refused one changed nothing. */
async function snapshot(id: TransactionId) {
  return { version: await versionOf(id), parts: await partsOf(id), history: await historyOf() };
}

/** A part as a history entry records it. */
function recorded(
  categoryId: CategoryId,
  amountMinor: bigint,
  values: {
    label?: string | null;
    reportingClass?: "standard" | "business_tax" | "savings_investment";
    approved?: boolean;
  } = {},
) {
  return {
    categoryId,
    amountMinor,
    label: values.label ?? null,
    reportingClass: values.reportingClass ?? "standard",
    approved: values.approved ?? true,
  };
}

/** The one manual entry of a decision about transaction `id`. */
function manualEntry(
  id: TransactionId,
  kind:
    | "classification_assigned"
    | "classification_changed"
    | "classification_approved"
    | "approval_withdrawn",
  before: ReturnType<typeof recorded>[],
  after: ReturnType<typeof recorded>[],
) {
  return { kind, source: "manual", transactionId: id, batchId: null, details: { before, after } };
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

    expect(result).toEqual({ ok: true, changed: true });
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
    expect(await historyOf()).toEqual([
      manualEntry(id, "classification_assigned", [], [recorded(category, -1250n)]),
    ]);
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
    expect(toStandard).toEqual({ ok: true, changed: true });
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
    expect(toLabeled).toEqual({ ok: true, changed: true });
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

    const labelOnly = await approveCategory(db, {
      transactionId: id,
      version: await versionOf(id),
      categoryId: labeled,
      label: "etykieta 3",
    });
    expect(labelOnly).toEqual({ ok: true, changed: true });

    // One entry per write that changed something, none for the refused ones.
    const taxed = { reportingClass: "business_tax" } as const;
    expect(await historyOf()).toEqual([
      manualEntry(
        id,
        "classification_changed",
        [recorded(labeled, -1250n, { label: "etykieta 1", ...taxed })],
        [recorded(child, -1250n, taxed)],
      ),
      manualEntry(
        id,
        "classification_changed",
        [recorded(child, -1250n, taxed)],
        [recorded(labeled, -1250n, { label: "etykieta 2", ...taxed })],
      ),
      manualEntry(
        id,
        "classification_changed",
        [recorded(labeled, -1250n, { label: "etykieta 2", ...taxed })],
        [recorded(labeled, -1250n, { label: "etykieta 3", ...taxed })],
      ),
    ]);
  });

  it("changes nothing when an approved transaction gets the category and label it has", async () => {
    const account = await insertAccount();
    const labeled = await insertCategory({ type: "labeled" });
    const standard = await insertCategory();
    const withLabel = await insertTransaction(account, -1250n, [
      {
        categoryId: labeled,
        amountMinor: -1250n,
        label: "etykieta 1",
        reportingClass: "business_tax",
        approved: true,
      },
    ]);
    const withoutLabel = await insertTransaction(account, 800n, [
      { categoryId: standard, amountMinor: 800n, approved: true },
    ]);

    for (const [id, categoryId, label] of [
      [withLabel, labeled, "etykieta 1"],
      [withLabel, labeled, "  etykieta 1  "],
      // A standard category drops whatever label comes with it.
      [withoutLabel, standard, "etykieta 1"],
    ] as const) {
      const before = await snapshot(id);
      expect(
        await approveCategory(db, { transactionId: id, version: before.version, categoryId, label }),
      ).toEqual({ ok: true, changed: false });
      expect(await snapshot(id)).toEqual(before);
    }
    expect(await historyOf()).toEqual([]);
  });

  it("records a different category for a part that needs review as a change", async () => {
    const account = await insertAccount();
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -1250n, [
      { categoryId: first, amountMinor: -1250n, approved: false },
    ]);

    expect(
      await approveCategory(db, {
        transactionId: id,
        version: await versionOf(id),
        categoryId: second,
        label: null,
      }),
    ).toEqual({ ok: true, changed: true });
    expect(await historyOf()).toEqual([
      manualEntry(
        id,
        "classification_changed",
        [recorded(first, -1250n, { approved: false })],
        [recorded(second, -1250n)],
      ),
    ]);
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

    expect(result).toEqual({ ok: true, changed: true });
    expect(await partsOf(id)).toEqual([
      expect.objectContaining({ amountMinor: -1250n, approved: true }),
    ]);
    expect(await stateOf(id)).toBe("approved");
    expect(await historyOf()).toEqual([
      manualEntry(
        id,
        "classification_changed",
        [recorded(category, -1000n, { approved: false })],
        [recorded(category, -1250n)],
      ),
    ]);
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
    ).toEqual({ ok: true, changed: true });
    const afterFirst = await snapshot(id);
    expect(afterFirst.history).toHaveLength(1);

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
      expect(results).toContainEqual({ ok: true, changed: true });
      expect(results).toContainEqual({ ok: false, reason: "stale" });
    } finally {
      await concurrentPool.end();
    }
    expect(await partsOf(id)).toHaveLength(1);
    expect(await historyOf()).toEqual([
      expect.objectContaining({ kind: "classification_assigned", transactionId: id }),
    ]);
  });

  it("writes neither the parts nor the version when the history entry cannot be inserted", async () => {
    const account = await insertAccount();
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -1250n, [
      { categoryId: first, amountMinor: -1250n, approved: false },
    ]);
    const before = await snapshot(id);

    await pool.query(`
      CREATE FUNCTION fail_history_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'injected history failure';
      END
      $$`);
    await pool.query(`
      CREATE TRIGGER fail_history_insert BEFORE INSERT ON history_entries
      FOR EACH STATEMENT EXECUTE FUNCTION fail_history_insert()`);
    try {
      await expect(
        approveCategory(db, {
          transactionId: id,
          version: before.version,
          categoryId: second,
          label: null,
        }),
      ).rejects.toThrow();
      expect(await snapshot(id)).toEqual(before);

      await expect(approveParts(db, { transactionId: id, version: before.version })).rejects.toThrow();
      expect(await snapshot(id)).toEqual(before);
    } finally {
      await pool.query("DROP TRIGGER fail_history_insert ON history_entries");
      await pool.query("DROP FUNCTION fail_history_insert()");
    }
    expect(await stateOf(id)).toBe("needs_review");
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
    ).toEqual({ ok: true, changed: true });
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
    ).toEqual({ ok: true, changed: true });
    const after = await snapshot(id);

    expect(BigInt(after.version)).toBeGreaterThan(BigInt(before.version));
    expect(BigInt(after.parts[0].updatedAt)).toBeGreaterThan(BigInt(before.parts[0].updatedAt));
    // The same category and label as the suggestion: an approval, not a change.
    expect(after.history).toEqual([
      manualEntry(
        id,
        "classification_approved",
        [recorded(category, -1250n, { approved: false })],
        [recorded(category, -1250n)],
      ),
    ]);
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
    expect(await historyOf()).toEqual([]);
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
      changed: true,
    });

    const after = await snapshot(id);
    expect(after.parts).toEqual([
      { ...before.parts[0], approved: true, updatedAt: expect.any(String) },
    ]);
    expect(await stateOf(id)).toBe("approved");
    expect(await marchTotals()).toEqual({ expense: 1250n, approvedCount: 1 });
    expect(BigInt(after.version)).toBeGreaterThan(BigInt(before.version));
    expect(BigInt(after.parts[0].updatedAt)).toBeGreaterThan(BigInt(before.parts[0].updatedAt));
    expect(after.history).toEqual([
      manualEntry(
        id,
        "classification_approved",
        [recorded(category, -1250n, { approved: false })],
        [recorded(category, -1250n)],
      ),
    ]);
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
      changed: true,
    });
    expect((await partsOf(id)).map((part) => part.approved)).toEqual([true, true]);
    expect(await stateOf(id)).toBe("approved");
    expect(await marchTotals()).toEqual({ expense: 4000n, approvedCount: 1 });
    expect(await historyOf()).toEqual([
      manualEntry(
        id,
        "classification_approved",
        [recorded(first, -3000n), recorded(second, -1000n, { approved: false })],
        [recorded(first, -3000n), recorded(second, -1000n)],
      ),
    ]);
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
    expect(await historyOf()).toEqual([]);
  });
});

describe("withdrawApproval", () => {
  it("takes the approval from one part and keeps everything else", async () => {
    const account = await insertAccount();
    const labeled = await insertCategory({ type: "labeled" });
    const id = await insertTransaction(account, -1250n, [
      {
        categoryId: labeled,
        amountMinor: -1250n,
        label: "etykieta 1",
        reportingClass: "business_tax",
        approved: true,
      },
    ]);
    expect(await stateOf(id)).toBe("approved");
    const before = await snapshot(id);

    expect(await withdrawApproval(db, { transactionId: id, version: before.version })).toEqual({
      ok: true,
    });

    const after = await snapshot(id);
    expect(after.parts).toEqual([
      { ...before.parts[0], approved: false, updatedAt: expect.any(String) },
    ]);
    expect(BigInt(after.parts[0].updatedAt)).toBeGreaterThan(BigInt(before.parts[0].updatedAt));
    expect(BigInt(after.version)).toBeGreaterThan(BigInt(before.version));
    expect(await stateOf(id)).toBe("needs_review");
    const taxed = { label: "etykieta 1", reportingClass: "business_tax" } as const;
    expect(after.history).toEqual([
      manualEntry(
        id,
        "approval_withdrawn",
        [recorded(labeled, -1250n, taxed)],
        [recorded(labeled, -1250n, { ...taxed, approved: false })],
      ),
    ]);
  });

  it("takes the approval from every part of a split and records them in order", async () => {
    const account = await insertAccount();
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -4000n, [
      { categoryId: first, amountMinor: -3000n, approved: true },
      {
        categoryId: second,
        amountMinor: -1000n,
        reportingClass: "savings_investment",
        approved: true,
      },
    ]);
    const before = await snapshot(id);

    expect(await withdrawApproval(db, { transactionId: id, version: before.version })).toEqual({
      ok: true,
    });

    const after = await snapshot(id);
    expect(after.parts).toEqual(
      before.parts.map((part) => ({ ...part, approved: false, updatedAt: expect.any(String) })),
    );
    expect(await stateOf(id)).toBe("needs_review");
    const saved = { reportingClass: "savings_investment" } as const;
    expect(after.history).toEqual([
      manualEntry(
        id,
        "approval_withdrawn",
        [recorded(first, -3000n), recorded(second, -1000n, saved)],
        [
          recorded(first, -3000n, { approved: false }),
          recorded(second, -1000n, { ...saved, approved: false }),
        ],
      ),
    ]);

    // The amounts are stored as text, so no precision is lost in JSON.
    const [stored] = await db.select({ details: historyEntries.details }).from(historyEntries);
    const firstStored = {
      categoryId: first,
      amountMinor: "-3000",
      label: null,
      reportingClass: "standard",
    };
    const secondStored = { categoryId: second, amountMinor: "-1000", label: null, ...saved };
    expect(stored.details).toEqual({
      before: [
        { ...firstStored, approved: true },
        { ...secondStored, approved: true },
      ],
      after: [
        { ...firstStored, approved: false },
        { ...secondStored, approved: false },
      ],
    });
  });

  it("refuses a stale version, and a withdrawal makes the old version stale", async () => {
    const account = await insertAccount();
    const category = await insertCategory();
    const id = await insertTransaction(account, -1250n, [
      { categoryId: category, amountMinor: -1250n, approved: true },
    ]);
    const before = await snapshot(id);

    for (const version of [String(BigInt(before.version) - 1n), "", "abc", ` ${before.version}`]) {
      expect(await withdrawApproval(db, { transactionId: id, version })).toEqual({
        ok: false,
        reason: "stale",
      });
    }
    expect(await snapshot(id)).toEqual(before);

    expect(await withdrawApproval(db, { transactionId: id, version: before.version })).toEqual({
      ok: true,
    });
    const afterFirst = await snapshot(id);
    expect(await withdrawApproval(db, { transactionId: id, version: before.version })).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(await snapshot(id)).toEqual(afterFirst);
    expect(afterFirst.history).toEqual([
      expect.objectContaining({ kind: "approval_withdrawn", transactionId: id }),
    ]);
  });

  it("refuses an unknown transaction", async () => {
    expect(
      await withdrawApproval(db, { transactionId: missingTransaction, version: "0" }),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(await historyOf()).toEqual([]);
  });

  it("refuses a transaction that is not approved without a change", async () => {
    const account = await insertAccount();
    const category = await insertCategory();
    const toReview = await insertTransaction(account, -1250n, [
      { categoryId: category, amountMinor: -1250n, approved: false },
    ]);
    // Approved parts that do not sum to the amount leave the transaction to review.
    const brokenSplit = await insertTransaction(account, -1250n, [
      { categoryId: category, amountMinor: -1000n, approved: true },
    ]);
    const unclassified = await insertTransaction(account, -500n);

    for (const id of [toReview, brokenSplit, unclassified]) {
      const before = await snapshot(id);
      expect(await withdrawApproval(db, { transactionId: id, version: before.version })).toEqual({
        ok: false,
        reason: "not-approved",
      });
      expect(await snapshot(id)).toEqual(before);
    }
    expect(await historyOf()).toEqual([]);
  });

  it("refuses a transaction whose parts could not be approved again unchanged", async () => {
    const account = await insertAccount();
    const root = await insertCategory();
    await insertCategory({ parentId: root, name: "Podkategoria 1" });
    const labeled = await insertCategory({ type: "labeled" });
    const inRoot = await insertTransaction(account, -1250n, [
      { categoryId: root, amountMinor: -1250n, approved: true },
    ]);
    const withoutLabel = await insertTransaction(account, -1250n, [
      { categoryId: labeled, amountMinor: -1250n, label: null, approved: true },
    ]);

    for (const id of [inRoot, withoutLabel]) {
      const before = await snapshot(id);
      expect(await withdrawApproval(db, { transactionId: id, version: before.version })).toEqual({
        ok: false,
        reason: "not-reapprovable",
      });
      expect(await snapshot(id)).toEqual(before);
      expect(await stateOf(id)).toBe("approved");
    }
    expect(await historyOf()).toEqual([]);
  });

  it("writes neither the parts nor the version when the history entry cannot be inserted", async () => {
    const account = await insertAccount();
    const category = await insertCategory();
    const id = await insertTransaction(account, -1250n, [
      { categoryId: category, amountMinor: -1250n, approved: true },
    ]);
    const before = await snapshot(id);

    await pool.query(`
      CREATE FUNCTION fail_history_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'injected history failure';
      END
      $$`);
    await pool.query(`
      CREATE TRIGGER fail_history_insert BEFORE INSERT ON history_entries
      FOR EACH STATEMENT EXECUTE FUNCTION fail_history_insert()`);
    try {
      await expect(
        withdrawApproval(db, { transactionId: id, version: before.version }),
      ).rejects.toThrow();
      expect(await snapshot(id)).toEqual(before);
    } finally {
      await pool.query("DROP TRIGGER fail_history_insert ON history_entries");
      await pool.query("DROP FUNCTION fail_history_insert()");
    }
    expect(await stateOf(id)).toBe("approved");
  });

  it("lets one approval bring the parts back as they were", async () => {
    const account = await insertAccount();
    const first = await insertCategory();
    const labeled = await insertCategory({ type: "labeled" });
    const id = await insertTransaction(account, -4000n, [
      { categoryId: first, amountMinor: -3000n, approved: true },
      { categoryId: labeled, amountMinor: -1000n, label: "etykieta 1", approved: true },
    ]);
    const before = await snapshot(id);

    expect(await withdrawApproval(db, { transactionId: id, version: before.version })).toEqual({
      ok: true,
    });
    const withdrawn = await snapshot(id);
    expect(await approveParts(db, { transactionId: id, version: withdrawn.version })).toEqual({
      ok: true,
      changed: true,
    });

    const after = await snapshot(id);
    expect(after.parts).toEqual(
      before.parts.map((part) => ({ ...part, updatedAt: expect.any(String) })),
    );
    expect(await stateOf(id)).toBe("approved");
    const approved = [recorded(first, -3000n), recorded(labeled, -1000n, { label: "etykieta 1" })];
    const suggested = approved.map((part) => ({ ...part, approved: false }));
    expect(after.history).toEqual([
      manualEntry(id, "approval_withdrawn", approved, suggested),
      manualEntry(id, "classification_approved", suggested, approved),
    ]);
  });

  it("takes the transaction out of the month totals, and one approval puts it back", async () => {
    const account = await insertAccount();
    const standard = await insertCategory();
    const tax = await insertCategory();
    const savings = await insertCategory();
    await insertTransaction(account, -500n, [
      { categoryId: standard, amountMinor: -500n, approved: true },
    ]);
    const id = await insertTransaction(account, -6000n, [
      { categoryId: standard, amountMinor: -3000n, approved: true },
      { categoryId: tax, amountMinor: -2000n, reportingClass: "business_tax", approved: true },
      {
        categoryId: savings,
        amountMinor: -1000n,
        reportingClass: "savings_investment",
        approved: true,
      },
    ]);
    const march = async () => {
      const [row] = await monthTotals(db, { month: "2026-03", currency: "PLN", view: "personal" });
      return row;
    };

    const counted = await march();
    expect(counted).toMatchObject({
      expense: 6500n,
      businessTax: 2000n,
      savingsInvestment: 1000n,
      pendingAmountMinor: 0n,
      approvedCount: 2,
      needsReviewCount: 0,
    });

    const version = await versionOf(id);
    expect(await withdrawApproval(db, { transactionId: id, version })).toEqual({ ok: true });
    expect(await march()).toMatchObject({
      expense: 500n,
      businessTax: 0n,
      savingsInvestment: 0n,
      pendingAmountMinor: -6000n,
      approvedCount: 1,
      needsReviewCount: 1,
    });

    expect(await approveParts(db, { transactionId: id, version: await versionOf(id) })).toEqual({
      ok: true,
      changed: true,
    });
    expect(await march()).toEqual(counted);
  });
});
