import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accounts, historyEntries, historyEntrySubjects } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount } from "@/lib/db/test-rows";
import { type NewHistoryEntry, parseHistoryDetails } from "@/lib/history/entries";
import { insertFixtureHistoryEntry } from "@/lib/history/fixture-insert";
import { type HistorySubject, HistorySubjectSchema, historyKinds } from "@/lib/history/kinds";
import { appendHistoryEntries, appendHistoryEntry } from "@/lib/history/write";
import {
  type AccountId,
  AccountIdSchema,
  CategoryIdSchema,
  HistoryBatchIdSchema,
  type HistoryEntryId,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Made-up IDs: the entry has no foreign key, so no rows are needed.
const CATEGORY_ID = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");
const TRANSACTION_ID = TransactionIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000d1");
const BATCH_ID = HistoryBatchIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000e1");
const ACCOUNT_ID = AccountIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000a1");

// Made-up subjects: no kind derives subjects yet, and they have no foreign key.
const SUBJECTS: HistorySubject[] = [
  { kind: "account", id: ACCOUNT_ID },
  { kind: "category", id: CATEGORY_ID },
];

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

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await pool.end();
});

/** The subjects stored for the entry `id`, accounts first. */
async function storedSubjects(id: HistoryEntryId): Promise<HistorySubject[]> {
  const rows = await db
    .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
    .from(historyEntrySubjects)
    .where(eq(historyEntrySubjects.entryId, id))
    .orderBy(historyEntrySubjects.subjectKind, historyEntrySubjects.subjectId);
  return rows.map((row) => HistorySubjectSchema.parse(row));
}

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

  it("rolls back the change it records when the details do not match", async () => {
    const invalid = {
      ...ASSIGNED,
      details: { before: [], after: [{ ...ASSIGNED.details.after[0], amountMinor: "12,50" }] },
    } as unknown as NewHistoryEntry;
    const subjects = vi.spyOn(historyKinds.classification_assigned, "subjects");

    await expect(
      db.transaction(async (tx) => {
        await insertAccount(tx, { name: "konto 1" });
        await appendHistoryEntry(tx, invalid);
      }),
    ).rejects.toThrow(/"classification_assigned"/);

    expect(subjects).not.toHaveBeenCalled();
    expect(await db.select().from(accounts)).toEqual([]);
    expect(await db.select().from(historyEntries)).toEqual([]);
    expect(await db.select().from(historyEntrySubjects)).toEqual([]);
  });

  it("writes no subjects for the kinds that derive none", async () => {
    await db.transaction(async (tx) => {
      await appendHistoryEntry(tx, ASSIGNED);
      await appendHistoryEntry(tx, MIGRATED);
    });

    expect(await db.select().from(historyEntries)).toHaveLength(2);
    expect(await db.select().from(historyEntrySubjects)).toEqual([]);
  });

  it("writes the subjects the registry derives from the details, with the entry", async () => {
    // No kind derives several subjects yet, so the registry entry of one is replaced for this test.
    const subjects = vi
      .spyOn(historyKinds.legacy_data_migrated, "subjects")
      .mockReturnValue(SUBJECTS);

    await db.transaction((tx) => appendHistoryEntry(tx, { ...MIGRATED, batchId: BATCH_ID }));

    expect(subjects).toHaveBeenCalledWith(MIGRATED.details);
    const [entry] = await db.select().from(historyEntries);
    expect(entry.batchId).toBe(BATCH_ID);
    expect(await storedSubjects(entry.id)).toEqual(SUBJECTS);
  });

  it("writes a record named twice by the details once, and keeps the change", async () => {
    vi.spyOn(historyKinds.legacy_data_migrated, "subjects").mockReturnValue([
      ...SUBJECTS,
      ...SUBJECTS,
    ]);

    await db.transaction(async (tx) => {
      await insertAccount(tx, { name: "konto 1" });
      await appendHistoryEntry(tx, MIGRATED);
    });

    const [entry] = await db.select().from(historyEntries);
    expect(await storedSubjects(entry.id)).toEqual(SUBJECTS);
    expect(await db.select().from(accounts)).toHaveLength(1);
  });

  it("writes no subjects when the database transaction is rolled back", async () => {
    vi.spyOn(historyKinds.legacy_data_migrated, "subjects").mockReturnValue(SUBJECTS);

    await expect(
      db.transaction(async (tx) => {
        await appendHistoryEntry(tx, MIGRATED);
        throw new Error("the change failed");
      }),
    ).rejects.toThrow("the change failed");

    expect(await db.select().from(historyEntries)).toEqual([]);
    expect(await db.select().from(historyEntrySubjects)).toEqual([]);
  });

  it("takes only the handle of a database transaction", () => {
    // Never called: the check is the type error.
    const outsideTransaction = () =>
      // @ts-expect-error The database handle is not a transaction.
      appendHistoryEntry(db, ASSIGNED);
    expect(outsideTransaction).toBeTypeOf("function");
  });
});

/** A made-up UUIDv7 that ends in the number `n`, for IDs that need no row. */
function madeUpId(n: number): string {
  return `019a1b2c-3d4e-7f00-8a00-${n.toString(16).padStart(12, "0")}`;
}

const MANY = 1000;

/** Entry `n` of many: a move of transaction `n` from account `2n` to account `2n + 1`. */
function moveEntry(n: number): Extract<NewHistoryEntry, { kind: "transaction_account_changed" }> {
  return {
    kind: "transaction_account_changed",
    source: "manual",
    transactionId: TransactionIdSchema.parse(madeUpId(n)),
    batchId: BATCH_ID,
    details: {
      fromAccountId: AccountIdSchema.parse(madeUpId(2 * n)),
      toAccountId: AccountIdSchema.parse(madeUpId(2 * n + 1)),
    },
  };
}

describe("appendHistoryEntries", () => {
  it("appends 1 000 entries of one batch with their subjects in one transaction", async () => {
    const entries = Array.from({ length: MANY }, (_, n) => moveEntry(n));

    await db.transaction((tx) => appendHistoryEntries(tx, entries));

    const rows = await db.select().from(historyEntries).orderBy(historyEntries.id);
    expect(rows).toHaveLength(MANY);
    expect(new Set(rows.map((row) => row.batchId))).toEqual(new Set([BATCH_ID]));
    // In the order given, since the database gives UUIDv7 IDs in the order of the insert.
    expect(rows.map((row) => row.transactionId)).toEqual(
      entries.map((entry) => entry.transactionId),
    );

    const subjects = await db.select().from(historyEntrySubjects);
    expect(subjects).toHaveLength(2 * MANY);
    const byEntry = new Map<HistoryEntryId, AccountId[]>();
    for (const subject of subjects) {
      expect(subject.subjectKind).toBe("account");
      byEntry.set(subject.entryId, [
        ...(byEntry.get(subject.entryId) ?? []),
        AccountIdSchema.parse(subject.subjectId),
      ]);
    }
    const index = new Map<TransactionId | null, number>(
      entries.map((entry, n) => [entry.transactionId, n]),
    );
    for (const row of rows) {
      const entry = entries[index.get(row.transactionId)!];
      expect(parseHistoryDetails(row.kind, row.details)).toEqual(entry.details);
      expect([...(byEntry.get(row.id) ?? [])].sort()).toEqual([
        entry.details.fromAccountId,
        entry.details.toAccountId,
      ]);
    }
  });

  it("appends nothing for no entries", async () => {
    await db.transaction((tx) => appendHistoryEntries(tx, []));
    expect(await db.select().from(historyEntries)).toEqual([]);
  });

  it("rolls back every entry and the change for a bad detail in one of them", async () => {
    const entries: NewHistoryEntry[] = Array.from({ length: MANY }, (_, n) => moveEntry(n));
    entries[MANY / 2] = {
      ...moveEntry(MANY / 2),
      details: { fromAccountId: "konto 1" },
    } as unknown as NewHistoryEntry;

    await expect(
      db.transaction(async (tx) => {
        await insertAccount(tx, { name: "konto 1" });
        await appendHistoryEntries(tx, entries);
      }),
    ).rejects.toThrow(/"transaction_account_changed"/);

    expect(await db.select().from(accounts)).toEqual([]);
    expect(await db.select().from(historyEntries)).toEqual([]);
    expect(await db.select().from(historyEntrySubjects)).toEqual([]);
  });

  it("rolls back entries of several inserts with the change", async () => {
    // One past a batch: two inserts of entries, both rolled back.
    const entries = Array.from({ length: MANY + 1 }, (_, n) => moveEntry(n));

    await expect(
      db.transaction(async (tx) => {
        await appendHistoryEntries(tx, entries);
        throw new Error("the change failed");
      }),
    ).rejects.toThrow("the change failed");

    expect(await db.select().from(historyEntries)).toEqual([]);
    expect(await db.select().from(historyEntrySubjects)).toEqual([]);
  });

  it("takes only the handle of a database transaction", () => {
    // Never called: the check is the type error.
    const outsideTransaction = () =>
      // @ts-expect-error The database handle is not a transaction.
      appendHistoryEntries(db, [ASSIGNED]);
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
    await insertFixtureHistoryEntry(db, { entry: MIGRATED, subjects: SUBJECTS });

    await truncateTables(pool);

    expect(await db.select().from(historyEntries)).toEqual([]);
    expect(await db.select().from(historyEntrySubjects)).toEqual([]);
  });
});

describe("history entry subjects", () => {
  it("cannot be changed or deleted", async () => {
    const id = await insertFixtureHistoryEntry(db, { entry: MIGRATED, subjects: SUBJECTS });
    const before = await db.select().from(historyEntrySubjects);

    expect(
      await databaseError(
        db
          .update(historyEntrySubjects)
          .set({ subjectKind: "category" })
          .where(eq(historyEntrySubjects.entryId, id)),
      ),
    ).toBe("history_entry_subjects is append-only");
    expect(
      await databaseError(
        db.delete(historyEntrySubjects).where(eq(historyEntrySubjects.entryId, id)),
      ),
    ).toBe("history_entry_subjects is append-only");
    expect(await databaseError(db.delete(historyEntrySubjects))).toBe(
      "history_entry_subjects is append-only",
    );

    expect(await db.select().from(historyEntrySubjects)).toEqual(before);
  });
});

describe("insertFixtureHistoryEntry", () => {
  it("inserts the entry with its batch, time and the subjects given", async () => {
    const recordedAt = new Date("2026-01-15T10:30:00Z");

    const id = await db.transaction((tx) =>
      insertFixtureHistoryEntry(tx, {
        entry: { ...ASSIGNED, batchId: BATCH_ID },
        recordedAt,
        subjects: SUBJECTS,
      }),
    );

    const [entry] = await db.select().from(historyEntries);
    expect(entry.id).toBe(id);
    expect(entry.id).toMatch(UUID_V7);
    expect(entry.batchId).toBe(BATCH_ID);
    expect(entry.transactionId).toBe(TRANSACTION_ID);
    expect(entry.recordedAt).toEqual(recordedAt);
    expect(parseHistoryDetails(entry.kind, entry.details)).toEqual(ASSIGNED.details);
    expect(await storedSubjects(id)).toEqual(SUBJECTS);
  });

  it("takes the time of the database and no subjects when none are given", async () => {
    const id = await insertFixtureHistoryEntry(db, { entry: MIGRATED, subjects: [] });

    const [entry] = await db.select().from(historyEntries);
    expect(entry.id).toBe(id);
    expect(entry.recordedAt).toBeInstanceOf(Date);
    expect(await db.select().from(historyEntrySubjects)).toEqual([]);
  });

  it("refuses details that do not match the schema of the kind", async () => {
    const invalid = { ...MIGRATED, details: { accounts: -1 } } as unknown as NewHistoryEntry;

    await expect(
      insertFixtureHistoryEntry(db, { entry: invalid, subjects: SUBJECTS }),
    ).rejects.toThrow(/"legacy_data_migrated"/);
    expect(await db.select().from(historyEntries)).toEqual([]);
    expect(await db.select().from(historyEntrySubjects)).toEqual([]);
  });
});
