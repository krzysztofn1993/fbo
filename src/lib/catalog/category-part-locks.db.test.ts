import { asc, eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createCategory, moveCategory, updateCategory } from "@/lib/catalog/category-write";
import { UNLABELED_PART_LABEL } from "@/lib/catalog/labels";
import { categories, transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import type { DbTransaction } from "@/lib/db/transaction";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { approveCategory } from "@/lib/transactions/classification-write";
import { partCategoryLabel } from "@/lib/transactions/part-category";
import { lockTransaction } from "@/lib/transactions/transaction-version-write";

// A write of parts and an edit of the category tree, on two connections: the
// part write locks the category it checks (`FOR KEY SHARE`) and the edit locks
// it `FOR UPDATE`, so whichever comes second waits and then sees what the
// first committed. Without the lock of the part write, a part checked before
// the edit went in after it.

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 4 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** How many sessions of the test database wait for a lock. */
async function lockWaits(): Promise<number> {
  const result = await pool.query<{ waiting: number }>(
    `SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`,
  );
  return result.rows[0].waiting;
}

/** Waits until exactly one session waits for a lock. */
async function oneWaiting(): Promise<void> {
  await expect.poll(lockWaits, { timeout: 5000, interval: 20 }).toBe(1);
}

/** Inserts an expense without parts and gives its ID. */
async function insertTransaction(accountId: AccountId): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId,
      amountMinor: -100n,
      bookingDate: "2026-03-15",
      origin: "legacy_migration",
    })
    .returning({ id: transactions.id });
  return row.id;
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

async function partsOf(id: TransactionId) {
  return db
    .select({ categoryId: transactionParts.categoryId, label: transactionParts.label })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, id));
}

/** Locks the category `id` as an edit of the tree does. */
async function lockForEdit(tx: DbTransaction, id: CategoryId) {
  await tx
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.id, id))
    .for("update");
}

async function setup() {
  const account = await insertAccount(db);
  const root = await insertRootCategory(db, {
    name: "Kategoria A",
    kind: "expense",
    type: "standard",
  });
  const id = await insertTransaction(account);
  return { account, root, id, version: await versionOf(id) };
}

describe("a part and the first subcategory of its root", () => {
  it("refuses the subcategory when the part was checked first", async () => {
    const { root, id, version } = await setup();

    let created: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      expect(await lockTransaction(tx, id, version)).toEqual({ amountMinor: -100n });
      expect(await partCategoryLabel(tx, root, null)).toEqual({ ok: true, label: null });
      created = createCategory(db, {
        parentId: root,
        name: "Podkategoria",
        kind: "expense",
        labeled: false,
      });
      await oneWaiting();
      await tx
        .insert(transactionParts)
        .values({ transactionId: id, categoryId: root, amountMinor: -100n, approved: true });
    });

    expect(await created).toEqual({ ok: false, reason: "parent-has-parts" });
    expect(await db.select().from(categories).where(eq(categories.parentId, root))).toEqual([]);
  });

  it("refuses the part when the subcategory came first", async () => {
    const { root, id, version } = await setup();

    let approved: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await lockForEdit(tx, root);
      await insertSubcategory(tx, root, {
        name: "Podkategoria",
        kind: "expense",
        type: "standard",
      });
      approved = approveCategory(db, {
        transactionId: id,
        version,
        categoryId: root,
        label: null,
        reportingClass: "standard",
      });
      await oneWaiting();
    });

    expect(await approved).toEqual({ ok: false, reason: "category-not-selectable" });
    expect(await partsOf(id)).toEqual([]);
  });

  it("refuses to move a subcategory under a root that got a part meanwhile", async () => {
    const { root, id, version } = await setup();
    const other = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
      type: "standard",
    });
    const child = await insertSubcategory(db, other, {
      name: "Podkategoria",
      kind: "expense",
      type: "standard",
    });

    let moved: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await lockTransaction(tx, id, version);
      expect(await partCategoryLabel(tx, root, null)).toEqual({ ok: true, label: null });
      moved = moveCategory(db, { id: child, newParentId: root });
      await oneWaiting();
      await tx
        .insert(transactionParts)
        .values({ transactionId: id, categoryId: root, amountMinor: -100n, approved: true });
    });

    expect(await moved).toEqual({ ok: false, reason: "parent-has-parts" });
  });
});

describe("a part and the labels of its category", () => {
  it("refuses to turn the labels on while a part without a label goes in, then labels it", async () => {
    const { root, id, version } = await setup();
    const labelsOn = { id: root, name: "Kategoria A", kind: "expense", labeled: true } as const;

    let updated: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await lockTransaction(tx, id, version);
      expect(await partCategoryLabel(tx, root, null)).toEqual({ ok: true, label: null });
      updated = updateCategory(db, labelsOn);
      await oneWaiting();
      await tx
        .insert(transactionParts)
        .values({ transactionId: id, categoryId: root, amountMinor: -100n, approved: true });
    });

    // The part is not on a transaction the edit locked: the edit asks again.
    expect(await updated).toEqual({ ok: false, reason: "stale" });
    expect(await partsOf(id)).toEqual([{ categoryId: root, label: null }]);

    expect(await updateCategory(db, labelsOn)).toEqual({ ok: true, changed: true });
    expect(await partsOf(id)).toEqual([{ categoryId: root, label: UNLABELED_PART_LABEL }]);
  });

  it("refuses a part without a label once the labels came first", async () => {
    const { root, id, version } = await setup();

    let approved: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await lockForEdit(tx, root);
      await tx.update(categories).set({ type: "labeled" }).where(eq(categories.id, root));
      approved = approveCategory(db, {
        transactionId: id,
        version,
        categoryId: root,
        label: null,
        reportingClass: "standard",
      });
      await oneWaiting();
    });

    expect(await approved).toEqual({ ok: false, reason: "label-required" });
    expect(await partsOf(id)).toEqual([]);
  });
});

describe("siblings added while a write waits", () => {
  it("puts a new root after a root another write added meanwhile", async () => {
    const roots = () =>
      db
        .select({ name: categories.name, position: categories.position })
        .from(categories)
        .where(isNull(categories.parentId))
        .orderBy(asc(categories.position));
    const before = await roots();

    let created: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      // As a write that adds a root locks the roots first.
      await tx
        .select({ id: categories.id })
        .from(categories)
        .where(isNull(categories.parentId))
        .orderBy(asc(categories.id))
        .for("update");
      await insertRootCategory(tx, { name: "Kategoria A", kind: "expense", type: "standard" });
      created = createCategory(db, {
        parentId: null,
        name: "Kategoria B",
        kind: "expense",
        labeled: false,
      });
      await oneWaiting();
    });

    expect(await created).toMatchObject({ ok: true });
    expect(await roots()).toEqual([
      ...before,
      { name: "Kategoria A", position: before.length },
      { name: "Kategoria B", position: before.length + 1 },
    ]);
    // The positions stay contiguous from 0.
    const [{ gaps }] = await db
      .select({ gaps: sql<number>`(count(*) - (max(${categories.position}) + 1))::int` })
      .from(categories)
      .where(isNull(categories.parentId));
    expect(gaps).toBe(0);
  });
});
