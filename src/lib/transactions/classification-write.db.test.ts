import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  categories,
  historyEntries,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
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
import { newHistoryBatchId } from "@/lib/history/write";
import {
  approveCategory,
  approveCategoryInTx,
  approveParts,
  saveSplit,
  type SplitPartInput,
  withdrawApproval,
} from "@/lib/transactions/classification-write";
import type { ReportingClass } from "@/lib/transactions/filters";
import { getTransaction } from "@/lib/transactions/queries";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

/** Makes category names unique within a test. */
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


/**
 * An expense category with a unique name, after its siblings, under
 * `parentId` when given.
 */
function insertCategory(
  values: Partial<Omit<Category, "id" | "position">> = {},
): Promise<CategoryId> {
  categoryCount += 1;
  const { parentId, ...rest } = values;
  const fields = { name: `Kategoria ${categoryCount}`, kind: "expense" as const, ...rest };
  return parentId === undefined || parentId === null
    ? insertRootCategory(db, fields)
    : insertSubcategory(db, parentId, fields);
}

/** Inserts one transaction booked on 2026-03-15 with its parts. */
async function insertTransaction(
  accountId: AccountId,
  amountMinor: bigint,
  parts: NewPart[] = [],
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, amountMinor, bookingDate: "2026-03-15", origin: "legacy_migration" })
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
    reportingClass?: ReportingClass;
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
    | "approval_withdrawn"
    | "split_saved",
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
    const account = await insertAccount(db);
    const category = await insertCategory();
    const id = await insertTransaction(account, -1250n);
    expect(await stateOf(id)).toBe("unclassified");
    expect(await marchTotals()).toEqual({ expense: 0n, approvedCount: 0 });

    const result = await approveCategory(db, {
      transactionId: id,
      version: await versionOf(id),
      categoryId: category,
      label: null,
      reportingClass: "standard",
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

  it("changes the category of an approved part in place with the class the form sends", async () => {
    const account = await insertAccount(db);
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
      reportingClass: "business_tax",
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
      reportingClass: "business_tax",
    });
    expect(withoutLabel).toEqual({ ok: false, reason: "label-required" });
    expect(await snapshot(id)).toEqual(unchanged);

    const tooLong = await approveCategory(db, {
      transactionId: id,
      version: unchanged.version,
      categoryId: labeled,
      label: "a".repeat(201),
      reportingClass: "business_tax",
    });
    expect(tooLong).toEqual({ ok: false, reason: "label-too-long" });
    expect(await snapshot(id)).toEqual(unchanged);

    const toLabeled = await approveCategory(db, {
      transactionId: id,
      version: unchanged.version,
      categoryId: labeled,
      label: "  etykieta 2  ",
      reportingClass: "business_tax",
    });
    expect(toLabeled).toEqual({ ok: true, changed: true });
    // Trimmed, with a capital first letter: a label new to the category.
    expect(await partsOf(id)).toEqual([
      expect.objectContaining({
        id: before.id,
        categoryId: labeled,
        label: "Etykieta 2",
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
      reportingClass: "business_tax",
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
        [recorded(labeled, -1250n, { label: "Etykieta 2", ...taxed })],
      ),
      manualEntry(
        id,
        "classification_changed",
        [recorded(labeled, -1250n, { label: "Etykieta 2", ...taxed })],
        [recorded(labeled, -1250n, { label: "Etykieta 3", ...taxed })],
      ),
    ]);
  });

  it("changes nothing when an approved transaction gets the category and label it has", async () => {
    const account = await insertAccount(db);
    const labeled = await insertCategory({ type: "labeled" });
    const standard = await insertCategory();
    const withLabel = await insertTransaction(account, -1250n, [
      {
        categoryId: labeled,
        amountMinor: -1250n,
        label: "Etykieta 1",
        reportingClass: "business_tax",
        approved: true,
      },
    ]);
    const withoutLabel = await insertTransaction(account, 800n, [
      { categoryId: standard, amountMinor: 800n, approved: true },
    ]);

    // Another case of the label is the label of the category, so no change.
    for (const [id, categoryId, label, reportingClass] of [
      [withLabel, labeled, "Etykieta 1", "business_tax"],
      [withLabel, labeled, "  etykieta 1  ", "business_tax"],
      [withLabel, labeled, "ETYKIETA 1", "business_tax"],
      // A standard category drops whatever label comes with it.
      [withoutLabel, standard, "etykieta 1", "standard"],
    ] as const) {
      const before = await snapshot(id);
      expect(
        await approveCategory(db, {
          transactionId: id,
          version: before.version,
          categoryId,
          label,
          reportingClass,
        }),
      ).toEqual({ ok: true, changed: false });
      expect(await snapshot(id)).toEqual(before);
    }
    expect(await historyOf()).toEqual([]);
  });

  it("records a different category for a part that needs review as a change", async () => {
    const account = await insertAccount(db);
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
        reportingClass: "standard",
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
    const account = await insertAccount(db);
    const category = await insertCategory();
    const id = await insertTransaction(account, -1250n, [
      { categoryId: category, amountMinor: -1000n, approved: false },
    ]);

    const result = await approveCategory(db, {
      transactionId: id,
      version: await versionOf(id),
      categoryId: category,
      label: null,
      reportingClass: "standard",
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
    const account = await insertAccount(db);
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
        reportingClass: "standard",
      }),
    ).toEqual({ ok: false, reason: "category-not-selectable" });
    expect(
      await approveCategory(db, {
        transactionId: id,
        version: before.version,
        categoryId: missingCategory,
        label: null,
        reportingClass: "standard",
      }),
    ).toEqual({ ok: false, reason: "category-not-found" });
    expect(await snapshot(id)).toEqual(before);
  });

  it("refuses a stale version without a change, and a write makes the old version stale", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -1250n);
    const before = await snapshot(id);

    for (const version of [String(BigInt(before.version) - 1n), "", "abc", ` ${before.version}`]) {
      expect(
        await approveCategory(db, {
          transactionId: id,
          version,
          categoryId: first,
          label: null,
          reportingClass: "standard",
        }),
      ).toEqual({ ok: false, reason: "stale" });
    }
    expect(await snapshot(id)).toEqual(before);

    expect(
      await approveCategory(db, {
        transactionId: id,
        version: before.version,
        categoryId: first,
        label: null,
        reportingClass: "standard",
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
        reportingClass: "standard",
      }),
    ).toEqual({ ok: false, reason: "stale" });
    expect(
      await approveParts(db, { transactionId: id, version: before.version }),
    ).toEqual({ ok: false, reason: "stale" });
    expect(await snapshot(id)).toEqual(afterFirst);
  });

  it("lets only one of two concurrent writes from the same version through", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -1250n);
    const version = await versionOf(id);

    const concurrentPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
    try {
      const concurrentDb = drizzle({ client: concurrentPool });
      const concurrent = {
        transactionId: id,
        version,
        label: null,
        reportingClass: "standard",
      } as const;
      const results = await Promise.all([
        approveCategory(concurrentDb, { ...concurrent, categoryId: first }),
        approveCategory(concurrentDb, { ...concurrent, categoryId: second }),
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
    const account = await insertAccount(db);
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
          reportingClass: "standard",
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
    const account = await insertAccount(db);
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
        reportingClass: "standard",
      }),
    ).toEqual({ ok: false, reason: "split-not-editable" });
    expect(await snapshot(id)).toEqual(before);
  });

  it("puts a part in a root with subcategories into a subcategory", async () => {
    const account = await insertAccount(db);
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
        reportingClass: "standard",
      }),
    ).toEqual({ ok: true, changed: true });
    expect(await partsOf(id)).toEqual([
      expect.objectContaining({ categoryId: child, approved: true }),
    ]);
    expect(await stateOf(id)).toBe("approved");
  });

  it("moves updated_at of the transaction and of the part on", async () => {
    const account = await insertAccount(db);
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
        reportingClass: "standard",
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
        reportingClass: "standard",
      }),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(await historyOf()).toEqual([]);
  });
});

describe("approveCategory with a reporting class", () => {
  it("writes the class on a new part, and changes it on the existing part in place", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory();
    const id = await insertTransaction(account, -1250n);

    expect(
      await approveCategory(db, {
        transactionId: id,
        version: await versionOf(id),
        categoryId: category,
        label: null,
        reportingClass: "savings_investment",
      }),
    ).toEqual({ ok: true, changed: true });
    const [created] = await partsOf(id);
    expect(created).toMatchObject({ reportingClass: "savings_investment", approved: true });

    // The class alone is a change of the classification.
    expect(
      await approveCategory(db, {
        transactionId: id,
        version: await versionOf(id),
        categoryId: category,
        label: null,
        reportingClass: "business_tax",
      }),
    ).toEqual({ ok: true, changed: true });
    expect(await partsOf(id)).toEqual([
      expect.objectContaining({
        id: created.id,
        categoryId: category,
        amountMinor: -1250n,
        reportingClass: "business_tax",
        approved: true,
      }),
    ]);

    const saved = { reportingClass: "savings_investment" } as const;
    const taxed = { reportingClass: "business_tax" } as const;
    expect(await historyOf()).toEqual([
      manualEntry(id, "classification_assigned", [], [recorded(category, -1250n, saved)]),
      manualEntry(
        id,
        "classification_changed",
        [recorded(category, -1250n, saved)],
        [recorded(category, -1250n, taxed)],
      ),
    ]);
    const [row] = await monthTotals(db, { month: "2026-03", currency: "PLN", view: "personal" });
    expect(row).toMatchObject({ expense: 1250n, businessTax: 1250n, savingsInvestment: 0n });
  });
});

describe("approveParts", () => {
  it("approves one unapproved part, and the month totals count it", async () => {
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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
    const account = await insertAccount(db);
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

  it("lets only one of a withdrawal and an approval sent at once through", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -1250n, [
      { categoryId: first, amountMinor: -1250n, approved: true },
    ]);
    const version = await versionOf(id);

    // Two connections, so both writes start before either commits.
    const concurrentPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
    const concurrentDb = drizzle({ client: concurrentPool });
    const results = await Promise.all([
      withdrawApproval(concurrentDb, { transactionId: id, version }),
      approveCategory(concurrentDb, {
        transactionId: id,
        version,
        categoryId: second,
        label: null,
        reportingClass: "standard",
      }),
    ]).finally(() => concurrentPool.end());

    const [withdrawal, approval] = results;
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, reason: "stale" }]);
    // The parts and the one history entry are those of the write that went through.
    const history = await historyOf();
    expect(history).toHaveLength(1);
    if (withdrawal.ok) {
      expect(await partsOf(id)).toEqual([
        expect.objectContaining({ categoryId: first, approved: false }),
      ]);
      expect(await stateOf(id)).toBe("needs_review");
      expect(history[0]).toMatchObject({ kind: "approval_withdrawn", transactionId: id });
    } else {
      expect(approval).toEqual({ ok: true, changed: true });
      expect(await partsOf(id)).toEqual([
        expect.objectContaining({ categoryId: second, approved: true }),
      ]);
      expect(await stateOf(id)).toBe("approved");
      expect(history[0]).toMatchObject({ kind: "classification_changed", transactionId: id });
    }
  });

  it("takes the transaction out of the month totals, and one approval puts it back", async () => {
    const account = await insertAccount(db);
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

/** A part of a split as the editor sends it: a standard class unless given. */
function splitPart(
  categoryId: CategoryId | null,
  amount: string,
  values: { label?: string | null; reportingClass?: ReportingClass } = {},
): SplitPartInput {
  return {
    categoryId,
    amount,
    label: values.label ?? null,
    reportingClass: values.reportingClass ?? "standard",
  };
}

/** Saves `parts` as the split of transaction `id` from its current version. */
async function saveParts(id: TransactionId, parts: SplitPartInput[]) {
  return saveSplit(db, { transactionId: id, version: await versionOf(id), parts });
}

/** What the details show of the parts, in their order. */
async function detailParts(id: TransactionId) {
  const details = await getTransaction(db, id);
  return details?.parts.map((part) => ({
    categoryId: part.categoryId,
    amountMinor: part.amountMinor,
    label: part.label,
    reportingClass: part.reportingClass,
    approved: part.approved,
  }));
}

describe("saveSplit", () => {
  it("splits an unclassified expense into three approved parts in the order given", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory();
    const second = await insertCategory();
    const third = await insertCategory();
    const id = await insertTransaction(account, -10000n);
    const before = await snapshot(id);

    // One insert: the three parts get their IDs within the same statement.
    const result = await saveSplit(db, {
      transactionId: id,
      version: before.version,
      parts: [splitPart(third, "50"), splitPart(first, "20,5"), splitPart(second, "29,50")],
    });

    expect(result).toEqual({ ok: true, outcome: "saved" });
    const after = [
      recorded(third, -5000n),
      recorded(first, -2050n),
      recorded(second, -2950n),
    ];
    expect(await detailParts(id)).toEqual(after);
    expect((await partsOf(id)).map((part) => part.categoryId)).toEqual([third, first, second]);
    expect(await stateOf(id)).toBe("approved");
    const saved = await snapshot(id);
    expect(BigInt(saved.version)).toBeGreaterThan(BigInt(before.version));
    expect(saved.history).toEqual([manualEntry(id, "split_saved", [], after)]);
  });

  it("splits a part that needs review into two and records the part it replaced", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -10000n, [
      { categoryId: first, amountMinor: -10000n, approved: false },
    ]);

    expect(await saveParts(id, [splitPart(second, "30"), splitPart(first, "70")])).toEqual({
      ok: true,
      outcome: "saved",
    });

    const after = [recorded(second, -3000n), recorded(first, -7000n)];
    expect(await detailParts(id)).toEqual(after);
    expect(await stateOf(id)).toBe("approved");
    expect(await historyOf()).toEqual([
      manualEntry(id, "split_saved", [recorded(first, -10000n, { approved: false })], after),
    ]);
  });

  it("changes a split into another one and then into one part, each with new parts", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory();
    const second = await insertCategory();
    const third = await insertCategory();
    const id = await insertTransaction(account, -10000n, [
      { categoryId: first, amountMinor: -7000n, approved: true },
      { categoryId: second, amountMinor: -3000n, approved: true },
    ]);
    const oldIds = (await partsOf(id)).map((part) => part.id);

    expect(await saveParts(id, [splitPart(second, "40"), splitPart(third, "60")])).toEqual({
      ok: true,
      outcome: "saved",
    });
    const regrouped = await partsOf(id);
    expect(regrouped.map((part) => part.id)).not.toContain(oldIds[0]);
    expect(regrouped.map((part) => part.id)).not.toContain(oldIds[1]);
    expect(await detailParts(id)).toEqual([recorded(second, -4000n), recorded(third, -6000n)]);

    expect(await saveParts(id, [splitPart(first, "100,00")])).toEqual({
      ok: true,
      outcome: "saved",
    });
    expect(await detailParts(id)).toEqual([recorded(first, -10000n)]);
    expect(await stateOf(id)).toBe("approved");

    expect(await historyOf()).toEqual([
      manualEntry(
        id,
        "split_saved",
        [recorded(first, -7000n), recorded(second, -3000n)],
        [recorded(second, -4000n), recorded(third, -6000n)],
      ),
      manualEntry(
        id,
        "split_saved",
        [recorded(second, -4000n), recorded(third, -6000n)],
        [recorded(first, -10000n)],
      ),
    ]);
  });

  it("splits an inflow in a labeled category, the amounts positive and the labels trimmed", async () => {
    const account = await insertAccount(db);
    const refunds = await insertCategory({ type: "labeled", kind: "income" });
    const id = await insertTransaction(account, 10000n);

    expect(
      await saveParts(id, [
        splitPart(refunds, "60", { label: "  etykieta 1 " }),
        splitPart(refunds, "40", { label: "etykieta 2" }),
      ]),
    ).toEqual({ ok: true, outcome: "saved" });

    const after = [
      recorded(refunds, 6000n, { label: "Etykieta 1" }),
      recorded(refunds, 4000n, { label: "Etykieta 2" }),
    ];
    expect(await detailParts(id)).toEqual(after);
    expect(await stateOf(id)).toBe("approved");
    expect(await historyOf()).toEqual([manualEntry(id, "split_saved", [], after)]);
    const [row] = await monthTotals(db, { month: "2026-03", currency: "PLN", view: "personal" });
    expect(row).toMatchObject({ income: 10000n, expense: 0n, approvedCount: 1 });
  });

  it("refuses a split that breaks a rule and changes nothing", async () => {
    const account = await insertAccount(db);
    const standard = await insertCategory();
    const other = await insertCategory();
    const income = await insertCategory({ kind: "income" });
    const transfer = await insertCategory({ kind: "transfer" });
    const labeled = await insertCategory({ type: "labeled" });
    const root = await insertCategory();
    await insertCategory({ parentId: root, name: "Podkategoria 1" });
    const id = await insertTransaction(account, -10000n, [
      { categoryId: standard, amountMinor: -10000n, approved: false },
    ]);
    const before = await snapshot(id);

    const cases: [SplitPartInput[], unknown][] = [
      [
        [splitPart(standard, "70"), splitPart(missingCategory, "30")],
        [{ part: 1, field: "categoryId", reason: "category-not-selectable" }],
      ],
      [
        [splitPart(root, "70"), splitPart(other, "30")],
        [{ part: 0, field: "categoryId", reason: "category-not-selectable" }],
      ],
      [
        [splitPart(null, "70"), splitPart(other, "30")],
        [{ part: 0, field: "categoryId", reason: "category-missing" }],
      ],
      [[splitPart(standard, "70"), splitPart(other, "29,99")], [{ reason: "total-mismatch" }]],
      [
        [splitPart(standard, "100"), splitPart(other, "0,00")],
        [{ part: 1, field: "amount", reason: "amount-zero" }],
      ],
      [[splitPart(standard, "70"), splitPart(income, "30")], [{ reason: "kinds-mixed" }]],
      [[splitPart(standard, "70"), splitPart(transfer, "30")], [{ reason: "kinds-mixed" }]],
      [
        [splitPart(standard, "70"), splitPart(labeled, "30", { label: "  " })],
        [{ part: 1, field: "label", reason: "label-required" }],
      ],
      [
        [splitPart(standard, "70,505"), splitPart(other, "30")],
        [{ part: 0, field: "amount", reason: "amount-too-precise" }],
      ],
      [[], [{ reason: "no-parts" }]],
    ];
    for (const [parts, problems] of cases) {
      expect(await saveSplit(db, { transactionId: id, version: before.version, parts })).toEqual({
        ok: false,
        reason: "invalid-split",
        problems,
        currency: "PLN",
      });
      expect(await snapshot(id)).toEqual(before);
    }

    const valid = [splitPart(standard, "70"), splitPart(other, "30")];
    for (const version of [String(BigInt(before.version) - 1n), "", "abc"]) {
      expect(await saveSplit(db, { transactionId: id, version, parts: valid })).toEqual({
        ok: false,
        reason: "stale",
      });
    }
    expect(
      await saveSplit(db, { transactionId: missingTransaction, version: "0", parts: valid }),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(await snapshot(id)).toEqual(before);
    expect(await stateOf(id)).toBe("needs_review");
  });

  it("refuses a stale version after a save, and a stale version comes before the rule", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -10000n);
    const old = await versionOf(id);

    expect(await saveParts(id, [splitPart(first, "70"), splitPart(second, "30")])).toEqual({
      ok: true,
      outcome: "saved",
    });
    const saved = await snapshot(id);
    for (const parts of [[splitPart(first, "100")], [splitPart(first, "1")]]) {
      expect(await saveSplit(db, { transactionId: id, version: old, parts })).toEqual({
        ok: false,
        reason: "stale",
      });
    }
    expect(await snapshot(id)).toEqual(saved);
  });

  it("writes nothing for the same approved parts in another order", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory();
    const labeled = await insertCategory({ type: "labeled" });
    const id = await insertTransaction(account, -10000n, [
      { categoryId: first, amountMinor: -7000n, approved: true },
      {
        categoryId: labeled,
        amountMinor: -3000n,
        label: "Etykieta 1",
        reportingClass: "business_tax",
        approved: true,
      },
    ]);
    const before = await snapshot(id);

    expect(
      await saveParts(id, [
        splitPart(labeled, "30,00", { label: " etykieta 1 ", reportingClass: "business_tax" }),
        splitPart(first, "70"),
      ]),
    ).toEqual({ ok: true, outcome: "unchanged" });
    expect(await snapshot(id)).toEqual(before);
    expect(before.history).toEqual([]);
  });

  it("writes another layout of the same classification without a history entry", async () => {
    const account = await insertAccount(db);
    const labeled = await insertCategory({ type: "labeled" });
    const same = { label: "Etykieta 1", reportingClass: "business_tax" } as const;
    const id = await insertTransaction(account, -10000n, [
      { categoryId: labeled, amountMinor: -10000n, approved: true, ...same },
    ]);
    const start = await snapshot(id);

    // X 100 → X 70 + X 30: more parts, the same classification.
    expect(
      await saveParts(id, [splitPart(labeled, "70", same), splitPart(labeled, "30", same)]),
    ).toEqual({ ok: true, outcome: "parts-regrouped" });
    const regrouped = await snapshot(id);
    expect(await detailParts(id)).toEqual([
      recorded(labeled, -7000n, same),
      recorded(labeled, -3000n, same),
    ]);
    expect(BigInt(regrouped.version)).toBeGreaterThan(BigInt(start.version));
    expect(regrouped.history).toEqual([]);
    expect(await stateOf(id)).toBe("approved");

    // X 70 + X 30 → X 100: fewer parts.
    expect(await saveParts(id, [splitPart(labeled, "100", same)])).toEqual({
      ok: true,
      outcome: "parts-merged",
    });
    const merged = await snapshot(id);
    expect(await detailParts(id)).toEqual([recorded(labeled, -10000n, same)]);
    expect(BigInt(merged.version)).toBeGreaterThan(BigInt(regrouped.version));
    expect(merged.history).toEqual([]);

    // X 100 → X 60 + X 40, then X 50 + X 50: another layout with as many parts.
    await saveParts(id, [splitPart(labeled, "60", same), splitPart(labeled, "40", same)]);
    expect(
      await saveParts(id, [splitPart(labeled, "50", same), splitPart(labeled, "50", same)]),
    ).toEqual({ ok: true, outcome: "parts-regrouped" });
    expect(await historyOf()).toEqual([]);
  });

  it("records the same layout on a transaction that needs review as a saved split", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory();
    const id = await insertTransaction(account, -10000n, [
      { categoryId: category, amountMinor: -10000n, approved: false },
    ]);

    expect(await saveParts(id, [splitPart(category, "70"), splitPart(category, "30")])).toEqual({
      ok: true,
      outcome: "saved",
    });
    const after = [recorded(category, -7000n), recorded(category, -3000n)];
    expect(await detailParts(id)).toEqual(after);
    expect(await historyOf()).toEqual([
      manualEntry(id, "split_saved", [recorded(category, -10000n, { approved: false })], after),
    ]);
  });

  it("records one part saved in place of one part with the kind of the comparison", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory();
    const second = await insertCategory();
    const unclassified = await insertTransaction(account, -10000n);
    const toReview = await insertTransaction(account, -10000n, [
      { categoryId: first, amountMinor: -10000n, approved: false },
    ]);
    const approved = await insertTransaction(account, -10000n, [
      { categoryId: first, amountMinor: -10000n, approved: true },
    ]);

    for (const id of [unclassified, toReview]) {
      expect(await saveParts(id, [splitPart(first, "100")])).toEqual({ ok: true, outcome: "saved" });
    }
    expect(
      await saveParts(approved, [splitPart(second, "100", { reportingClass: "business_tax" })]),
    ).toEqual({ ok: true, outcome: "saved" });

    expect(await historyOf()).toEqual([
      manualEntry(unclassified, "classification_assigned", [], [recorded(first, -10000n)]),
      manualEntry(
        toReview,
        "classification_approved",
        [recorded(first, -10000n, { approved: false })],
        [recorded(first, -10000n)],
      ),
      manualEntry(
        approved,
        "classification_changed",
        [recorded(first, -10000n)],
        [recorded(second, -10000n, { reportingClass: "business_tax" })],
      ),
    ]);
  });

  it("leaves parts that the month totals count by their category and class", async () => {
    const account = await insertAccount(db);
    const standard = await insertCategory();
    const taxes = await insertCategory({ type: "labeled" });
    const savings = await insertCategory();
    const id = await insertTransaction(account, -10000n);
    expect(await marchTotals()).toEqual({ expense: 0n, approvedCount: 0 });

    expect(
      await saveParts(id, [
        splitPart(standard, "60"),
        splitPart(taxes, "25", { label: "etykieta 1", reportingClass: "business_tax" }),
        splitPart(savings, "15", { reportingClass: "savings_investment" }),
      ]),
    ).toEqual({ ok: true, outcome: "saved" });

    const [row] = await monthTotals(db, { month: "2026-03", currency: "PLN", view: "personal" });
    expect(row).toMatchObject({
      expense: 10000n,
      businessTax: 2500n,
      savingsInvestment: 1500n,
      expenseWithoutBusinessTax: 7500n,
      pendingAmountMinor: 0n,
      approvedCount: 1,
      needsReviewCount: 0,
    });
  });

  it("lets only one of two concurrent saves from the same version through", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -10000n);
    const version = await versionOf(id);

    const concurrentPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
    try {
      const concurrentDb = drizzle({ client: concurrentPool });
      const results = await Promise.all([
        saveSplit(concurrentDb, {
          transactionId: id,
          version,
          parts: [splitPart(first, "70"), splitPart(second, "30")],
        }),
        saveSplit(concurrentDb, {
          transactionId: id,
          version,
          parts: [splitPart(second, "50"), splitPart(first, "50")],
        }),
      ]);
      expect(results).toContainEqual({ ok: true, outcome: "saved" });
      expect(results).toContainEqual({ ok: false, reason: "stale" });
    } finally {
      await concurrentPool.end();
    }
    expect(await partsOf(id)).toHaveLength(2);
    expect(await historyOf()).toEqual([
      expect.objectContaining({ kind: "split_saved", transactionId: id }),
    ]);
  });

  it("writes neither the parts nor the version when the history entry cannot be inserted", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory();
    const second = await insertCategory();
    const id = await insertTransaction(account, -10000n, [
      { categoryId: first, amountMinor: -10000n, approved: false },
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
        saveSplit(db, {
          transactionId: id,
          version: before.version,
          parts: [splitPart(first, "70"), splitPart(second, "30")],
        }),
      ).rejects.toThrow();
      expect(await snapshot(id)).toEqual(before);
    } finally {
      await pool.query("DROP TRIGGER fail_history_insert ON history_entries");
      await pool.query("DROP FUNCTION fail_history_insert()");
    }
  });
});

describe("the spelling of a label in its category", () => {
  it("gives the part the spelling the category uses, whatever the case typed", async () => {
    const account = await insertAccount(db);
    const labeled = await insertCategory({ type: "labeled" });
    await insertTransaction(account, -500n, [
      { categoryId: labeled, amountMinor: -500n, label: "ETYKIETA 1", approved: true },
    ]);
    const id = await insertTransaction(account, -1250n);

    expect(
      await approveCategory(db, {
        transactionId: id,
        version: await versionOf(id),
        categoryId: labeled,
        label: " etykieta 1 ",
        reportingClass: "standard",
      }),
    ).toEqual({ ok: true, changed: true });
    expect((await partsOf(id)).map((part) => part.label)).toEqual(["ETYKIETA 1"]);
    expect(await historyOf()).toEqual([
      manualEntry(id, "classification_assigned", [], [
        recorded(labeled, -1250n, { label: "ETYKIETA 1" }),
      ]),
    ]);
  });

  it("writes a label new to the category with a capital first letter, the rest as typed", async () => {
    const account = await insertAccount(db);
    const labeled = await insertCategory({ type: "labeled" });
    const other = await insertCategory({ type: "labeled" });
    // The same label in another category does not count.
    await insertTransaction(account, -500n, [
      { categoryId: other, amountMinor: -500n, label: "ETYKIETA 1", approved: true },
    ]);
    const id = await insertTransaction(account, -1250n);

    await approveCategory(db, {
      transactionId: id,
      version: await versionOf(id),
      categoryId: labeled,
      label: "etykieta 1 payPal",
      reportingClass: "standard",
    });
    expect((await partsOf(id)).map((part) => part.label)).toEqual(["Etykieta 1 payPal"]);
  });

  it("writes one spelling for the parts of a split that spell one label in two ways", async () => {
    const account = await insertAccount(db);
    const labeled = await insertCategory({ type: "labeled" });
    const id = await insertTransaction(account, -10000n);

    expect(
      await saveParts(id, [
        splitPart(labeled, "50", { label: "etykieta 1" }),
        splitPart(labeled, "30", { label: "ETYKIETA 1" }),
        splitPart(labeled, "20", { label: "Etykieta 2" }),
      ]),
    ).toEqual({ ok: true, outcome: "saved" });
    // A part each: "Etykieta 1" and "ETYKIETA 1" tie, and upper case goes first.
    expect((await detailParts(id))?.map((part) => part.label)).toEqual([
      "ETYKIETA 1",
      "ETYKIETA 1",
      "Etykieta 2",
    ]);
  });

  it("takes the spelling of the category over the spellings of a split", async () => {
    const account = await insertAccount(db);
    const labeled = await insertCategory({ type: "labeled" });
    await insertTransaction(account, -500n, [
      { categoryId: labeled, amountMinor: -500n, label: "Etykieta 1", approved: false },
    ]);
    const id = await insertTransaction(account, -10000n);

    await saveParts(id, [
      splitPart(labeled, "50", { label: "ETYKIETA 1" }),
      splitPart(labeled, "50", { label: "ETYKIETA 1" }),
    ]);
    expect((await detailParts(id))?.map((part) => part.label)).toEqual([
      "Etykieta 1",
      "Etykieta 1",
    ]);
  });
});

describe("approveCategoryInTx", () => {
  it("records the source and batch of the decision, in the transaction of the caller", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory();
    const first = await insertTransaction(account, -1250n);
    const second = await insertTransaction(account, -300n);
    const versions = { first: await versionOf(first), second: await versionOf(second) };

    const batchId = await db.transaction(async (tx) => {
      const batch = await newHistoryBatchId(tx);
      for (const [id, version] of [
        [first, versions.first],
        [second, versions.second],
      ] as const) {
        expect(
          await approveCategoryInTx(
            tx,
            { transactionId: id, version, categoryId: category, label: null, reportingClass: "standard" },
            { source: "chat", batchId: batch },
          ),
        ).toEqual({ ok: true, changed: true });
      }
      return batch;
    });

    expect(await historyOf()).toEqual([
      {
        ...manualEntry(first, "classification_assigned", [], [recorded(category, -1250n)]),
        source: "chat",
        batchId,
      },
      {
        ...manualEntry(second, "classification_assigned", [], [recorded(category, -300n)]),
        source: "chat",
        batchId,
      },
    ]);
  });

  it("returns a refusal and leaves the caller to roll back what it wrote", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory();
    const first = await insertTransaction(account, -1250n);
    const second = await insertTransaction(account, -300n);
    const before = { first: await snapshot(first), second: await snapshot(second) };
    const version = before.first.version;

    await expect(
      db.transaction(async (tx) => {
        expect(
          await approveCategoryInTx(
            tx,
            {
              transactionId: first,
              version,
              categoryId: category,
              label: null,
              reportingClass: "standard",
            },
            { source: "chat", batchId: null },
          ),
        ).toEqual({ ok: true, changed: true });
        const refused = await approveCategoryInTx(
          tx,
          {
            transactionId: second,
            version: "0",
            categoryId: category,
            label: null,
            reportingClass: "standard",
          },
          { source: "chat", batchId: null },
        );
        expect(refused).toEqual({ ok: false, reason: "stale" });
        throw new Error("rolled back");
      }),
    ).rejects.toThrow("rolled back");

    expect({ first: await snapshot(first), second: await snapshot(second) }).toEqual(before);
  });
});
