import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { historyEntries } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { type NewHistoryEntry, parseHistoryDetails } from "@/lib/history/entries";
import { appendHistoryEntry } from "@/lib/history/write";
import { CategoryIdSchema, HistoryBatchIdSchema, TransactionIdSchema } from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Made-up IDs: the entry has no foreign key, so no rows are needed.
const CATEGORY_ID = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");
const TRANSACTION_ID = TransactionIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000d1");
const BATCH_ID = HistoryBatchIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000e1");

// Beyond Number.MAX_SAFE_INTEGER, so a JSON number would lose the last digit.
const LARGE_AMOUNT = -(2n ** 53n + 1n);

const ASSIGNED = {
  kind: "classification_assigned",
  source: "manual",
  transactionId: TRANSACTION_ID,
  details: {
    before: [],
    after: [
      {
        categoryId: CATEGORY_ID,
        amountMinor: LARGE_AMOUNT,
        label: "etykieta 1",
        reportingClass: "standard",
        approved: true,
      },
    ],
  },
} satisfies NewHistoryEntry;

const MIGRATED = {
  kind: "legacy_data_migrated",
  source: "migration",
  transactionId: null,
  details: { accounts: 2, categories: 5, transactions: 40 },
} satisfies NewHistoryEntry;

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** Awaits a statement that must fail and returns the message of the PostgreSQL error. */
async function databaseError(statement: PromiseLike<unknown>): Promise<string> {
  try {
    await statement;
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    if (cause instanceof pg.DatabaseError) {
      return cause.message;
    }
    throw error;
  }
  throw new Error("expected the statement to be rejected");
}

describe("appendHistoryEntry", () => {
  it("appends the entry with a UUIDv7 ID and the time of the database transaction", async () => {
    const startedAt = await db.transaction(async (tx) => {
      await appendHistoryEntry(tx, ASSIGNED);
      const result = await tx.execute<{ now: string }>(sql`SELECT now()::text AS now`);
      return result.rows[0].now;
    });

    const rows = await db.select().from(historyEntries);
    expect(rows).toHaveLength(1);
    const [entry] = rows;
    expect(entry.id).toMatch(UUID_V7);
    expect(entry.kind).toBe("classification_assigned");
    expect(entry.source).toBe("manual");
    expect(entry.transactionId).toBe(TRANSACTION_ID);
    expect(entry.batchId).toBeNull();
    const [same] = await db
      .select({ same: sql<boolean>`${historyEntries.recordedAt} = ${startedAt}::timestamptz` })
      .from(historyEntries);
    expect(same.same).toBe(true);
    expect(parseHistoryDetails(entry.kind, entry.details)).toEqual(ASSIGNED.details);
  });

  it("stores amounts as text, so they come back exactly", async () => {
    await db.transaction((tx) => appendHistoryEntry(tx, ASSIGNED));

    const [row] = await db
      .select({ amount: sql<string>`${historyEntries.details} -> 'after' -> 0 ->> 'amountMinor'` })
      .from(historyEntries);
    expect(row.amount).toBe(LARGE_AMOUNT.toString());
    const [type] = await db
      .select({
        type: sql<string>`jsonb_typeof(${historyEntries.details} -> 'after' -> 0 -> 'amountMinor')`,
      })
      .from(historyEntries);
    expect(type.type).toBe("string");
  });

  it("appends an entry without a transaction, and one with a batch", async () => {
    await db.transaction(async (tx) => {
      await appendHistoryEntry(tx, MIGRATED);
      await appendHistoryEntry(tx, { ...ASSIGNED, batchId: BATCH_ID });
    });

    const rows = await db.select().from(historyEntries).orderBy(historyEntries.id);
    expect(rows.map((row) => [row.kind, row.source, row.transactionId, row.batchId])).toEqual([
      ["legacy_data_migrated", "migration", null, null],
      ["classification_assigned", "manual", TRANSACTION_ID, BATCH_ID],
    ]);
    expect(parseHistoryDetails("legacy_data_migrated", rows[0].details)).toEqual(MIGRATED.details);
  });

  it("is rolled back with the database transaction", async () => {
    await expect(
      db.transaction(async (tx) => {
        await appendHistoryEntry(tx, ASSIGNED);
        throw new Error("the change failed");
      }),
    ).rejects.toThrow("the change failed");

    expect(await db.select().from(historyEntries)).toEqual([]);
  });

  it("inserts nothing for details that do not match the schema of the kind", async () => {
    const label = "etykieta prywatna 1";
    const invalid = {
      ...ASSIGNED,
      details: { before: [], after: [{ ...ASSIGNED.details.after[0], label, comment: label }] },
    } as unknown as NewHistoryEntry;

    const error = await db
      .transaction((tx) => appendHistoryEntry(tx, invalid))
      .then(
        () => null,
        (rejected: unknown) => rejected,
      );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/"classification_assigned"/);
    expect((error as Error).message).not.toContain(label);
    expect(await db.select().from(historyEntries)).toEqual([]);
  });

  it("takes only the handle of a database transaction", () => {
    // Never called: the check is the type error.
    const outsideTransaction = () =>
      // @ts-expect-error The database handle is not a transaction.
      appendHistoryEntry(db, ASSIGNED);
    expect(outsideTransaction).toBeTypeOf("function");
  });
});

describe("history entries", () => {
  it("cannot be changed or deleted", async () => {
    await db.transaction((tx) => appendHistoryEntry(tx, ASSIGNED));
    const [entry] = await db.select().from(historyEntries);

    expect(
      await databaseError(
        db
          .update(historyEntries)
          .set({ source: "migration" })
          .where(eq(historyEntries.id, entry.id)),
      ),
    ).toBe("history_entries is append-only");
    expect(
      await databaseError(db.delete(historyEntries).where(eq(historyEntries.id, entry.id))),
    ).toBe("history_entries is append-only");
    expect(await databaseError(db.delete(historyEntries))).toBe("history_entries is append-only");

    expect(await db.select().from(historyEntries)).toEqual([entry]);
  });

  it("are emptied by truncateTables", async () => {
    await db.transaction(async (tx) => {
      await appendHistoryEntry(tx, ASSIGNED);
      await appendHistoryEntry(tx, MIGRATED);
    });

    await truncateTables(pool);

    expect(await db.select().from(historyEntries)).toEqual([]);
  });
});
