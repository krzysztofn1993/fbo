import { eq } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { mergeAccounts } from "@/lib/catalog/account-merge-write";
import { updateAccount } from "@/lib/catalog/account-write";
import { mergeCategories } from "@/lib/catalog/category-merge-write";
import { deleteCategory, updateCategory } from "@/lib/catalog/category-write";
import { previewAccountMerge, previewCategoryMerge } from "@/lib/catalog/merge-queries";
import { listCategoryTree } from "@/lib/catalog/queries";
import {
  accounts,
  categories,
  historyEntries,
  historyEntrySubjects,
  persons,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import {
  insertAccount,
  insertPerson,
  insertRootCategory,
  insertSubcategory,
  insertTag,
  refundsCategoryId,
  type TestCategoryFields,
} from "@/lib/db/test-rows";
import type { NewHistoryEntry } from "@/lib/history/entries";
import type { HistoryFilters } from "@/lib/history/filters";
import { insertFixtureHistoryEntry } from "@/lib/history/fixture-insert";
import type { HistorySubject } from "@/lib/history/kinds";
import {
  getHistoryBatch,
  getHistorySubject,
  getHistoryTransaction,
  HISTORY_PAGE_SIZE,
  historyCategoryPaths,
  listHistoryEntries,
  listMergeRedirects,
  NO_MERGE_REDIRECTS,
  readHistorySubjects,
} from "@/lib/history/queries";
import { appendHistoryEntry, historyEntryValues } from "@/lib/history/write";
import {
  type AccountId,
  AccountIdSchema,
  type CategoryId,
  CategoryIdSchema,
  type HistoryBatchId,
  HistoryBatchIdSchema,
  type HistoryEntryId,
  HistoryEntryIdSchema,
  PersonIdSchema,
  TagIdSchema,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";
import { deleteTag, renameTag } from "@/lib/tags/tag-write";

// One connection, so the UUIDv7 IDs of rows inserted one after another grow
// in insertion order.
const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

// A session far from Poland, so a period that followed the time zone of the
// session instead of Poland's would miss the boundaries below.
const farZonePool = new pg.Pool({
  connectionString: testDatabaseUrl(),
  max: 1,
  options: "-c TimeZone=Pacific/Auckland",
});
const farZoneDb = drizzle({ client: farZonePool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await Promise.all([pool.end(), farZonePool.end()]);
});

// Made-up IDs: an entry has no foreign key, so its category need not exist.
const CATEGORY_A = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");
const CATEGORY_B = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c2");
const MISSING_TRANSACTION = TransactionIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000d9");
const MISSING_ACCOUNT = AccountIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000a9");
const MISSING_CATEGORY = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c9");
const MISSING_PERSON = PersonIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000e9");


async function insertTransaction(
  accountId: AccountId,
  values: Partial<typeof transactions.$inferInsert> = {},
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId,
      bookingDate: "2026-03-01",
      amountMinor: -1250n,
      origin: "legacy_migration",
      ...values,
    })
    .returning({ id: transactions.id });
  return row.id;
}

/**
 * Inserts a category through the shared helper: a root after the roots there
 * are (a fresh database starts with the built-in refunds), a subcategory at
 * `position` or after its siblings.
 */
function insertCategory(
  values: TestCategoryFields & { parentId?: CategoryId | null },
): Promise<CategoryId> {
  const { parentId, ...fields } = values;
  return parentId === undefined || parentId === null
    ? insertRootCategory(db, fields)
    : insertSubcategory(db, parentId, fields);
}

/** An entry assigning category A to the transaction. */
function assigned(transactionId: TransactionId | null, amountMinor = -1250n): NewHistoryEntry {
  return {
    kind: "classification_assigned",
    source: "manual",
    transactionId,
    details: {
      before: [],
      after: [
        {
          categoryId: CATEGORY_A,
          amountMinor,
          label: null,
          reportingClass: "standard",
          approved: true,
        },
      ],
    },
  };
}

/** An entry changing category A to B on the transaction. */
function changed(transactionId: TransactionId | null): NewHistoryEntry {
  return {
    kind: "classification_changed",
    source: "manual",
    transactionId,
    details: {
      before: [
        {
          categoryId: CATEGORY_A,
          amountMinor: -1250n,
          label: null,
          reportingClass: "standard",
          approved: true,
        },
      ],
      after: [
        {
          categoryId: CATEGORY_B,
          amountMinor: -1250n,
          label: "etykieta 1",
          reportingClass: "business_tax",
          approved: true,
        },
      ],
    },
  };
}

const MIGRATED: NewHistoryEntry = {
  kind: "legacy_data_migrated",
  source: "migration",
  transactionId: null,
  details: { accounts: 2, categories: 5, transactions: 40 },
};

/**
 * Inserts an entry recorded at `recordedAt` (an ISO instant), checked and
 * serialized as `appendHistoryEntry` does; only tests give the time.
 */
async function insertEntry(entry: NewHistoryEntry, recordedAt: string): Promise<HistoryEntryId> {
  const [row] = await db
    .insert(historyEntries)
    .values({ ...historyEntryValues(entry), recordedAt: new Date(recordedAt) })
    .returning({ id: historyEntries.id });
  return row.id;
}

/** A new batch ID, a UUIDv7 from the database as the app would get it. */
async function newBatchId(): Promise<HistoryBatchId> {
  const { rows } = await pool.query<{ id: string }>("select uuidv7() as id");
  return HistoryBatchIdSchema.parse(rows[0].id);
}

/**
 * Inserts an entry recorded at `recordedAt` with the given subjects and
 * batch, through the fixture helper.
 */
async function insertWith(
  entry: NewHistoryEntry,
  recordedAt: string,
  {
    subjects = [],
    batchId = null,
  }: { subjects?: HistorySubject[]; batchId?: HistoryBatchId | null },
): Promise<HistoryEntryId> {
  return insertFixtureHistoryEntry(db, {
    entry: { ...entry, batchId },
    recordedAt: new Date(recordedAt),
    subjects,
  });
}

/** The IDs of the first page with the filters, in list order. */
async function listedIds(
  filters: HistoryFilters,
  handle: NodePgDatabase = db,
): Promise<HistoryEntryId[]> {
  const { items } = await listHistoryEntries(handle, filters, 1);
  return items.map((item) => item.id);
}

describe("listHistoryEntries", () => {
  it("orders by the time recorded, latest first, and by ID within the same moment", async () => {
    const older = await insertEntry(MIGRATED, "2026-03-01T10:00:00Z");
    const firstOfMoment = await insertEntry(assigned(null), "2026-03-05T10:00:00Z");
    const newer = await insertEntry(assigned(null), "2026-03-09T10:00:00Z");
    const secondOfMoment = await insertEntry(changed(null), "2026-03-05T10:00:00Z");
    expect(secondOfMoment > firstOfMoment).toBe(true);

    const list = await listHistoryEntries(db, {}, 1);
    expect(list.items.map((item) => item.id)).toEqual([
      newer,
      secondOfMoment,
      firstOfMoment,
      older,
    ]);
    expect(list).toMatchObject({ total: 4, page: 1, pageCount: 1 });
  });

  it("returns the entry with its details and its transaction with the account", async () => {
    const account = await insertAccount(db, { name: "konto 1", currency: "EUR" });
    const transaction = await insertTransaction(account, {
      bookingDate: "2026-04-02",
      amountMinor: -1250n,
      description: "opis 1",
    });
    const entry = changed(transaction);
    const id = await insertEntry(entry, "2026-04-03T08:15:00Z");

    const { items } = await listHistoryEntries(db, {}, 1);
    expect(items).toEqual([
      {
        id,
        recordedAt: new Date("2026-04-03T08:15:00Z"),
        kind: "classification_changed",
        source: "manual",
        details: entry.details,
        transactionId: transaction,
        transaction: {
          id: transaction,
          bookingDate: "2026-04-02",
          amountMinor: -1250n,
          accountName: "konto 1",
          currency: "EUR",
        },
        batch: null,
        subjects: [],
      },
    ]);
  });

  it("reads amounts in the details back as bigint, beyond 2^53 too", async () => {
    const large = -(2n ** 53n + 1n);
    await insertEntry(assigned(null, large), "2026-04-03T08:15:00Z");

    const [item] = (await listHistoryEntries(db, {}, 1)).items;
    expect(item.kind).toBe("classification_assigned");
    if (item.kind === "classification_assigned") {
      expect(item.details.after[0].amountMinor).toBe(large);
    }
  });

  it("gives the migration entry without a transaction", async () => {
    const id = await insertEntry(MIGRATED, "2026-01-10T12:00:00Z");

    expect((await listHistoryEntries(db, {}, 1)).items).toEqual([
      {
        id,
        recordedAt: new Date("2026-01-10T12:00:00Z"),
        kind: "legacy_data_migrated",
        source: "migration",
        details: { accounts: 2, categories: 5, transactions: 40 },
        transactionId: null,
        transaction: null,
        batch: null,
        subjects: [],
      },
    ]);
  });

  it("keeps the entries of a deleted transaction, with its ID but without its data", async () => {
    const account = await insertAccount(db);
    const transaction = await insertTransaction(account);
    await insertEntry(assigned(transaction), "2026-04-03T08:15:00Z");
    await insertEntry(changed(MISSING_TRANSACTION), "2026-04-03T08:16:00Z");
    await db.delete(transactions).where(eq(transactions.id, transaction));

    const { items } = await listHistoryEntries(db, {}, 1);
    expect(items.map((item) => [item.transactionId, item.transaction])).toEqual([
      [MISSING_TRANSACTION, null],
      [transaction, null],
    ]);
    expect(await listedIds({ transactionId: transaction })).toHaveLength(1);
  });

  it("lists an entry it cannot read as unreadable and reads the others", async () => {
    const before = await insertEntry(assigned(null), "2026-04-03T08:15:00Z");
    // As a newer version would write it: a field this version does not know.
    // Inserted directly, since appendHistoryEntry checks the schema.
    const [unreadable] = await db
      .insert(historyEntries)
      .values({
        kind: "classification_changed",
        source: "manual",
        transactionId: MISSING_TRANSACTION,
        details: { before: [], after: [], note: "opis 1" },
        recordedAt: new Date("2026-04-03T08:16:00Z"),
      })
      .returning({ id: historyEntries.id });
    const after = await insertEntry(MIGRATED, "2026-04-03T08:17:00Z");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const { items, total } = await listHistoryEntries(db, {}, 1);
      expect(total).toBe(3);
      expect(items.map((item) => [item.id, item.kind])).toEqual([
        [after, "legacy_data_migrated"],
        [unreadable.id, null],
        [before, "classification_assigned"],
      ]);
      expect(items[1]).toEqual({
        id: unreadable.id,
        recordedAt: new Date("2026-04-03T08:16:00Z"),
        kind: null,
        transactionId: MISSING_TRANSACTION,
        transaction: null,
        batch: null,
        subjects: [],
      });
      // The problem is logged with the entry's ID and the path, never the value.
      expect(logged).toHaveBeenCalledOnce();
      const [message] = logged.mock.calls[0];
      expect(message).toContain(unreadable.id);
      expect(message).toContain("unrecognized_keys");
      expect(message).not.toContain("opis 1");
    } finally {
      logged.mockRestore();
    }
  });

  it("fits exactly one page size on one page", async () => {
    for (let i = 0; i < HISTORY_PAGE_SIZE; i += 1) {
      await insertEntry(MIGRATED, "2026-03-01T10:00:00Z");
    }

    const list = await listHistoryEntries(db, {}, 1);
    expect(list.items).toHaveLength(HISTORY_PAGE_SIZE);
    expect(list).toMatchObject({ total: HISTORY_PAGE_SIZE, page: 1, pageCount: 1 });
  });

  it("pages the entries and gives the nearest page for a page outside the range", async () => {
    const ids: HistoryEntryId[] = [];
    for (let i = 0; i <= HISTORY_PAGE_SIZE; i += 1) {
      ids.push(await insertEntry(MIGRATED, "2026-03-01T10:00:00Z"));
    }
    const latestFirst = [...ids].reverse();

    const first = await listHistoryEntries(db, {}, 1);
    expect(first.items.map((item) => item.id)).toEqual(latestFirst.slice(0, HISTORY_PAGE_SIZE));
    expect(first).toMatchObject({ total: HISTORY_PAGE_SIZE + 1, page: 1, pageCount: 2 });

    const second = await listHistoryEntries(db, {}, 2);
    expect(second.items.map((item) => item.id)).toEqual([ids[0]]);
    expect(second).toMatchObject({ page: 2, pageCount: 2 });

    expect(await listHistoryEntries(db, {}, 0)).toMatchObject({ page: 1, pageCount: 2 });
    expect(await listHistoryEntries(db, {}, -3)).toMatchObject({ page: 1 });
    expect(await listHistoryEntries(db, {}, 1.5)).toMatchObject({ page: 1 });
    const beyond = await listHistoryEntries(db, {}, 99);
    expect(beyond).toMatchObject({ page: 2, pageCount: 2 });
    expect(beyond.items.map((item) => item.id)).toEqual([ids[0]]);
  });

  it("counts and pages only the matching entries, clamping the page", async () => {
    for (let i = 0; i <= HISTORY_PAGE_SIZE; i += 1) {
      await insertEntry(MIGRATED, "2026-03-01T10:00:00Z");
    }
    const match = await insertEntry(assigned(null), "2026-03-01T10:00:00Z");

    const filtered = await listHistoryEntries(db, { kind: "classification_assigned" }, 2);
    expect(filtered).toMatchObject({ total: 1, page: 1, pageCount: 1 });
    expect(filtered.items.map((item) => item.id)).toEqual([match]);
  });

  it("reads the page from history_entries_recorded_at_id_idx instead of sorting", async () => {
    // The statements listHistoryEntries sends, caught by a logger, so the plan
    // is the one of its real page query.
    const sent: { query: string; params: unknown[] }[] = [];
    const logged = drizzle({
      client: pool,
      logger: { logQuery: (query, params) => sent.push({ query, params }) },
    });
    await listHistoryEntries(logged, {}, 1);
    const pageQuery = sent.find(({ query }) => /order by/i.test(query));
    expect(pageQuery).toBeDefined();

    // Without sequential scans and sorts, so the plan shows whether the index
    // can give the order at all, whatever the size of the table.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL enable_seqscan = off");
      await client.query("SET LOCAL enable_sort = off");
      const { rows } = await client.query<{ "QUERY PLAN": string }>(
        `EXPLAIN ${pageQuery!.query}`,
        pageQuery!.params,
      );
      const plan = rows.map((row) => row["QUERY PLAN"]).join("\n");
      expect(plan).toContain("history_entries_recorded_at_id_idx");
      expect(plan).not.toMatch(/\bSort\b/);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("shows one empty page when there are no entries", async () => {
    expect(await listHistoryEntries(db, {}, 3)).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageCount: 1,
    });
  });
});

describe("listHistoryEntries filters", () => {
  it("narrows to the entries of one transaction", async () => {
    const account = await insertAccount(db);
    const mine = await insertTransaction(account);
    const other = await insertTransaction(account);
    const first = await insertEntry(assigned(mine), "2026-03-01T10:00:00Z");
    await insertEntry(assigned(other), "2026-03-01T11:00:00Z");
    const second = await insertEntry(changed(mine), "2026-03-02T10:00:00Z");
    await insertEntry(MIGRATED, "2026-03-03T10:00:00Z");

    expect(await listedIds({ transactionId: mine })).toEqual([second, first]);
  });

  it("gives an empty list for a transaction without entries", async () => {
    const account = await insertAccount(db);
    const quiet = await insertTransaction(account);
    const other = await insertTransaction(account);
    await insertEntry(assigned(other), "2026-03-01T10:00:00Z");

    expect(await listHistoryEntries(db, { transactionId: quiet }, 1)).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageCount: 1,
    });
  });

  it("narrows to one kind", async () => {
    await insertEntry(assigned(null), "2026-03-01T10:00:00Z");
    const changedOne = await insertEntry(changed(null), "2026-03-02T10:00:00Z");
    const migration = await insertEntry(MIGRATED, "2026-03-03T10:00:00Z");

    expect(await listedIds({ kind: "classification_changed" })).toEqual([changedOne]);
    expect(await listedIds({ kind: "legacy_data_migrated" })).toEqual([migration]);
    expect(await listedIds({ kind: "classification_approved" })).toEqual([]);
  });

  it("narrows to the entries from a day on, and up to a day", async () => {
    const march = await insertEntry(assigned(null), "2026-03-10T10:00:00Z");
    const april = await insertEntry(assigned(null), "2026-04-10T10:00:00Z");
    const may = await insertEntry(assigned(null), "2026-05-10T10:00:00Z");

    expect(await listedIds({ from: "2026-04-10" })).toEqual([may, april]);
    expect(await listedIds({ to: "2026-04-10" })).toEqual([april, march]);
    expect(await listedIds({ from: "2026-04-01", to: "2026-04-30" })).toEqual([april]);
  });

  it("gives an empty list for a period whose start is after its end", async () => {
    await insertEntry(assigned(null), "2026-04-10T10:00:00Z");

    expect(await listedIds({ from: "2026-04-11", to: "2026-04-09" })).toEqual([]);
    expect(await listedIds({ from: "2026-04-10", to: "2026-04-10" })).toHaveLength(1);
  });

  it("combines all the filters", async () => {
    const account = await insertAccount(db);
    const mine = await insertTransaction(account);
    const other = await insertTransaction(account);
    const match = await insertEntry(changed(mine), "2026-04-10T10:00:00Z");
    await insertEntry(assigned(mine), "2026-04-10T09:00:00Z");
    await insertEntry(changed(mine), "2026-05-10T10:00:00Z");
    await insertEntry(changed(other), "2026-04-10T10:00:00Z");

    expect(
      await listedIds({
        transactionId: mine,
        kind: "classification_changed",
        from: "2026-04-01",
        to: "2026-04-30",
      }),
    ).toEqual([match]);
  });

  // Each case: a period of days in Poland, and instants just inside and just
  // outside its two ends (23:30 Polish time on the last day is in, 00:30 on the
  // next day is not), in winter, in summer and across both clock changes.
  const periods = [
    {
      name: "in winter time (UTC+1)",
      from: "2026-01-15",
      to: "2026-01-31",
      inside: ["2026-01-14T23:30:00Z", "2026-01-31T22:30:00Z"],
      outside: ["2026-01-14T22:30:00Z", "2026-01-31T23:30:00Z"],
    },
    {
      name: "in summer time (UTC+2)",
      from: "2026-07-01",
      to: "2026-07-15",
      inside: ["2026-06-30T22:30:00Z", "2026-07-15T21:30:00Z"],
      outside: ["2026-06-30T21:30:00Z", "2026-07-15T22:30:00Z"],
    },
    {
      name: "on the day the clocks go forward (23 hours)",
      from: "2026-03-29",
      to: "2026-03-29",
      inside: ["2026-03-28T23:30:00Z", "2026-03-29T21:30:00Z"],
      outside: ["2026-03-28T22:30:00Z", "2026-03-29T22:30:00Z"],
    },
    {
      name: "on the day the clocks go back (25 hours)",
      from: "2026-10-25",
      to: "2026-10-25",
      inside: ["2026-10-24T22:30:00Z", "2026-10-25T22:30:00Z"],
      outside: ["2026-10-24T21:30:00Z", "2026-10-25T23:30:00Z"],
    },
  ];

  for (const period of periods) {
    it(`takes the period in days in Poland ${period.name}, in any session time zone`, async () => {
      const inside: HistoryEntryId[] = [];
      for (const instant of period.inside) {
        inside.push(await insertEntry(assigned(null), instant));
      }
      for (const instant of period.outside) {
        await insertEntry(assigned(null), instant);
      }
      const expected = [...inside].reverse();

      const filters = { from: period.from, to: period.to };
      expect(await listedIds(filters)).toEqual(expected);
      expect(await listedIds(filters, farZoneDb)).toEqual(expected);
    });
  }
});

describe("listHistoryEntries subjects and batches", () => {
  it("gives every entry its subjects, an account with its current name", async () => {
    const account = await insertAccount(db, { name: "konto 1" });
    const id = await insertWith(MIGRATED, "2026-04-03T08:15:00Z", {
      subjects: [
        { kind: "category", id: CATEGORY_A },
        { kind: "account", id: account },
        { kind: "account", id: MISSING_ACCOUNT },
      ],
    });
    const plain = await insertEntry(assigned(null), "2026-04-03T08:16:00Z");

    const { items } = await listHistoryEntries(db, {}, 1);
    expect(items.map((item) => item.id)).toEqual([plain, id]);
    expect(items[0].subjects).toEqual([]);
    // Accounts before categories, by the order of history_subject_kind; a
    // missing account is named null, and a category has no name at all.
    expect(items[1].subjects).toHaveLength(3);
    expect(items[1].subjects).toEqual(
      expect.arrayContaining([
        { kind: "account", id: account, name: "konto 1" },
        { kind: "account", id: MISSING_ACCOUNT, name: null },
        { kind: "category", id: CATEGORY_A },
      ]),
    );
    expect(items[1].subjects.map((subject) => subject.kind)).toEqual([
      "account",
      "account",
      "category",
    ]);
    const category = items[1].subjects.find((subject) => subject.kind === "category");
    expect(category).not.toHaveProperty("name");
  });

  it("names an account by its current name, and null once it is deleted", async () => {
    const account = await insertAccount(db, { name: "konto 1" });
    await insertWith(MIGRATED, "2026-04-03T08:15:00Z", {
      subjects: [{ kind: "account", id: account }],
    });

    await db.update(accounts).set({ name: "konto 2" }).where(eq(accounts.id, account));
    expect((await listHistoryEntries(db, {}, 1)).items[0].subjects).toEqual([
      { kind: "account", id: account, name: "konto 2" },
    ]);

    await db.delete(accounts).where(eq(accounts.id, account));
    expect((await listHistoryEntries(db, {}, 1)).items[0].subjects).toEqual([
      { kind: "account", id: account, name: null },
    ]);
  });

  it("names a person by its current name, and null once it is deleted", async () => {
    const person = await insertPerson(db, "osoba A");
    const account = await insertAccount(db, { name: "konto 1" });
    await insertWith(MIGRATED, "2026-04-03T08:15:00Z", {
      subjects: [
        { kind: "account", id: account },
        { kind: "person", id: person },
      ],
    });

    await db.update(persons).set({ name: "osoba B" }).where(eq(persons.id, person));
    expect((await listHistoryEntries(db, {}, 1)).items[0].subjects).toEqual([
      { kind: "account", id: account, name: "konto 1" },
      { kind: "person", id: person, name: "osoba B" },
    ]);

    await db.delete(persons).where(eq(persons.id, person));
    expect((await listHistoryEntries(db, {}, 1)).items[0].subjects).toEqual([
      { kind: "account", id: account, name: "konto 1" },
      { kind: "person", id: person, name: null },
    ]);
  });

  it("gives the batch of an entry with the size of the whole batch", async () => {
    const batch = await newBatchId();
    const other = await newBatchId();
    const first = await insertWith(assigned(null), "2026-04-03T08:15:00Z", { batchId: batch });
    await insertWith(MIGRATED, "2026-04-03T08:15:00Z", { batchId: batch });
    const third = await insertWith(assigned(null), "2026-04-03T08:15:00Z", { batchId: batch });
    const alone = await insertWith(assigned(null), "2026-04-03T08:16:00Z", { batchId: other });
    const none = await insertEntry(assigned(null), "2026-04-03T08:17:00Z");

    const { items } = await listHistoryEntries(db, { kind: "classification_assigned" }, 1);
    expect(items.map((item) => [item.id, item.batch])).toEqual([
      [none, null],
      [alone, { id: other, size: 1 }],
      [third, { id: batch, size: 3 }],
      [first, { id: batch, size: 3 }],
    ]);
  });

  it("gives an unreadable entry its subjects and batch", async () => {
    const account = await insertAccount(db, { name: "konto 1" });
    const batch = await newBatchId();
    // As a newer version would write it: a field this version does not know.
    const [unreadable] = await db
      .insert(historyEntries)
      .values({
        kind: "classification_changed",
        source: "manual",
        transactionId: null,
        batchId: batch,
        details: { before: [], after: [], note: "opis 1" },
        recordedAt: new Date("2026-04-03T08:16:00Z"),
      })
      .returning({ id: historyEntries.id });
    await db.insert(historyEntrySubjects).values([
      { entryId: unreadable.id, subjectKind: "account", subjectId: account },
      { entryId: unreadable.id, subjectKind: "category", subjectId: CATEGORY_B },
    ]);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const { items } = await listHistoryEntries(db, { batchId: batch }, 1);
      expect(items).toEqual([
        {
          id: unreadable.id,
          recordedAt: new Date("2026-04-03T08:16:00Z"),
          kind: null,
          transactionId: null,
          transaction: null,
          batch: { id: batch, size: 1 },
          subjects: [
            { kind: "account", id: account, name: "konto 1" },
            { kind: "category", id: CATEGORY_B },
          ],
        },
      ]);
      expect(logged).toHaveBeenCalledOnce();
      expect(await listedIds({ subject: { kind: "category", id: CATEGORY_B } })).toEqual([
        unreadable.id,
      ]);
    } finally {
      logged.mockRestore();
    }
  });

  it("lists the migration entry and an entry of a gone transaction with subjects", async () => {
    const migration = await insertWith(MIGRATED, "2026-04-03T08:15:00Z", {
      subjects: [{ kind: "account", id: MISSING_ACCOUNT }],
    });
    const gone = await insertWith(changed(MISSING_TRANSACTION), "2026-04-03T08:16:00Z", {
      subjects: [{ kind: "category", id: CATEGORY_A }],
    });

    const { items } = await listHistoryEntries(db, {}, 1);
    expect(
      items.map((item) => [item.id, item.transactionId, item.transaction, item.subjects]),
    ).toEqual([
      [gone, MISSING_TRANSACTION, null, [{ kind: "category", id: CATEGORY_A }]],
      [migration, null, null, [{ kind: "account", id: MISSING_ACCOUNT, name: null }]],
    ]);
  });
});

describe("listHistoryEntries filters of S-10", () => {
  it("narrows to the kinds of an area, and to nothing for an area without kinds", async () => {
    const assignedOne = await insertEntry(assigned(null), "2026-03-01T10:00:00Z");
    const migration = await insertEntry(MIGRATED, "2026-03-02T10:00:00Z");
    const changedOne = await insertEntry(changed(MISSING_TRANSACTION), "2026-03-03T10:00:00Z");

    expect(await listedIds({ area: "classification" })).toEqual([changedOne, assignedOne]);
    expect(await listedIds({ area: "migration" })).toEqual([migration]);
    expect(await listHistoryEntries(db, { area: "chat" }, 1)).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageCount: 1,
    });
  });

  it("narrows to one source", async () => {
    const manual = await insertEntry(assigned(null), "2026-03-01T10:00:00Z");
    const migration = await insertEntry(MIGRATED, "2026-03-02T10:00:00Z");

    expect(await listedIds({ source: "manual" })).toEqual([manual]);
    expect(await listedIds({ source: "migration" })).toEqual([migration]);
  });

  it("narrows to one batch and counts only its entries", async () => {
    const batch = await newBatchId();
    const first = await insertWith(assigned(null), "2026-03-01T10:00:00Z", { batchId: batch });
    await insertWith(assigned(null), "2026-03-01T10:00:00Z", { batchId: await newBatchId() });
    await insertEntry(assigned(null), "2026-03-01T10:00:00Z");
    const second = await insertWith(changed(null), "2026-03-02T10:00:00Z", { batchId: batch });

    const list = await listHistoryEntries(db, { batchId: batch }, 1);
    expect(list.items.map((item) => item.id)).toEqual([second, first]);
    expect(list.total).toBe(2);
    expect(await listedIds({ batchId: await newBatchId() })).toEqual([]);
  });

  it("narrows to the entries about one subject, by its kind and ID", async () => {
    const account = await insertAccount(db);
    // The same UUID as an account and as a category must not match each other.
    const sameAsAccount = CategoryIdSchema.parse(account);
    const both = await insertWith(MIGRATED, "2026-03-01T10:00:00Z", {
      subjects: [
        { kind: "account", id: account },
        { kind: "category", id: CATEGORY_A },
      ],
    });
    const accountOnly = await insertWith(assigned(null), "2026-03-02T10:00:00Z", {
      subjects: [{ kind: "account", id: account }],
    });
    const categoryLikeAccount = await insertWith(assigned(null), "2026-03-03T10:00:00Z", {
      subjects: [{ kind: "category", id: sameAsAccount }],
    });
    await insertEntry(assigned(null), "2026-03-04T10:00:00Z");

    const list = await listHistoryEntries(db, { subject: { kind: "account", id: account } }, 1);
    expect(list.items.map((item) => item.id)).toEqual([accountOnly, both]);
    expect(list.total).toBe(2);
    expect(await listedIds({ subject: { kind: "category", id: CATEGORY_A } })).toEqual([both]);
    expect(await listedIds({ subject: { kind: "category", id: sameAsAccount } })).toEqual([
      categoryLikeAccount,
    ]);
    expect(await listedIds({ subject: { kind: "account", id: MISSING_ACCOUNT } })).toEqual([]);
  });

  it("combines the new filters with the others", async () => {
    const batch = await newBatchId();
    const subject: HistorySubject = { kind: "category", id: CATEGORY_A };
    const match = await insertWith(changed(null), "2026-04-10T10:00:00Z", {
      batchId: batch,
      subjects: [subject],
    });
    await insertWith(changed(null), "2026-04-10T10:00:00Z", { batchId: batch });
    await insertWith(changed(null), "2026-05-10T10:00:00Z", {
      batchId: batch,
      subjects: [subject],
    });
    await insertWith(MIGRATED, "2026-04-10T10:00:00Z", { batchId: batch, subjects: [subject] });

    expect(
      await listedIds({
        area: "classification",
        source: "manual",
        batchId: batch,
        subject,
        from: "2026-04-01",
        to: "2026-04-30",
      }),
    ).toEqual([match]);
  });
});

describe("readHistorySubjects", () => {
  const ENTRY = HistoryEntryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000e1");
  const OTHER_ENTRY = HistoryEntryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000e2");

  it("groups the subjects by entry, in the order of the rows", () => {
    const subjects = readHistorySubjects([
      { entryId: ENTRY, subjectKind: "account", subjectId: MISSING_ACCOUNT },
      { entryId: OTHER_ENTRY, subjectKind: "category", subjectId: CATEGORY_B },
      { entryId: ENTRY, subjectKind: "category", subjectId: CATEGORY_A },
    ]);
    expect(Object.fromEntries(subjects)).toEqual({
      [ENTRY]: [
        { kind: "account", id: MISSING_ACCOUNT },
        { kind: "category", id: CATEGORY_A },
      ],
      [OTHER_ENTRY]: [{ kind: "category", id: CATEGORY_B }],
    });
  });

  it("leaves out a subject of a kind this version does not know, and logs its entry", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const unknownId = "019a1b2c-3d4e-7f00-8a00-0000000000f1";
    try {
      const subjects = readHistorySubjects([
        // As a newer version would write it, read back after a rollback.
        { entryId: ENTRY, subjectKind: "merchant", subjectId: unknownId },
        { entryId: ENTRY, subjectKind: "category", subjectId: CATEGORY_A },
        { entryId: OTHER_ENTRY, subjectKind: "merchant", subjectId: unknownId },
      ]);
      expect(Object.fromEntries(subjects)).toEqual({
        [ENTRY]: [{ kind: "category", id: CATEGORY_A }],
      });
      expect(logged).toHaveBeenCalledTimes(2);
      const [message] = logged.mock.calls[0];
      expect(message).toContain(ENTRY);
      expect(message).not.toContain(unknownId);
      expect(message).not.toContain("merchant");
      expect(logged.mock.calls[1][0]).toContain(OTHER_ENTRY);
    } finally {
      logged.mockRestore();
    }
  });
});

describe("getHistorySubject", () => {
  it("gives an account with its current name, and a category, also without entries", async () => {
    const account = await insertAccount(db, { name: "konto 1" });
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });

    expect(await getHistorySubject(db, { kind: "account", id: account })).toEqual({
      kind: "account",
      status: "found",
      name: "konto 1",
    });
    expect(await getHistorySubject(db, { kind: "category", id: category })).toEqual({
      kind: "category",
      status: "found",
    });
  });

  it("names a record that is gone but has entries deleted", async () => {
    await insertWith(MIGRATED, "2026-04-03T08:15:00Z", {
      subjects: [
        { kind: "account", id: MISSING_ACCOUNT },
        { kind: "category", id: MISSING_CATEGORY },
      ],
    });

    expect(await getHistorySubject(db, { kind: "account", id: MISSING_ACCOUNT })).toEqual({
      kind: "account",
      status: "deleted",
    });
    expect(await getHistorySubject(db, { kind: "category", id: MISSING_CATEGORY })).toEqual({
      kind: "category",
      status: "deleted",
    });
  });

  it("names a record without a row or an entry unknown", async () => {
    // An entry about another record, or about the same ID as another kind,
    // does not make this one known.
    await insertWith(MIGRATED, "2026-04-03T08:15:00Z", {
      subjects: [{ kind: "category", id: CategoryIdSchema.parse(MISSING_ACCOUNT) }],
    });

    expect(await getHistorySubject(db, { kind: "account", id: MISSING_ACCOUNT })).toEqual({
      kind: "account",
      status: "unknown",
    });
    expect(await getHistorySubject(db, { kind: "category", id: MISSING_CATEGORY })).toEqual({
      kind: "category",
      status: "unknown",
    });
  });
});

describe("getHistorySubject of a person", () => {
  it("gives a person with its current name, deleted once gone with entries, else unknown", async () => {
    const person = await insertPerson(db, "osoba A");
    expect(await getHistorySubject(db, { kind: "person", id: person })).toEqual({
      kind: "person",
      status: "found",
      name: "osoba A",
    });

    await insertWith(MIGRATED, "2026-04-03T08:15:00Z", {
      subjects: [{ kind: "person", id: person }],
    });
    await db.delete(persons).where(eq(persons.id, person));
    expect(await getHistorySubject(db, { kind: "person", id: person })).toEqual({
      kind: "person",
      status: "deleted",
    });

    expect(await getHistorySubject(db, { kind: "person", id: MISSING_PERSON })).toEqual({
      kind: "person",
      status: "unknown",
    });
  });
});

describe("the history of a tag", () => {
  const MISSING_TAG = TagIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000f9");

  it("names a tag by its current name, and once deleted by the name its deletion kept", async () => {
    const transaction = await insertTransaction(await insertAccount(db));
    const deleted = await insertTag(db, "wyjazd");
    const kept = await insertTag(db, "remont", "tag_2");
    await db.transaction((tx) =>
      appendHistoryEntry(tx, {
        kind: "transaction_tags_changed",
        source: "manual",
        transactionId: transaction,
        details: { added: [deleted, kept], removed: [] },
      }),
    );
    expect((await listHistoryEntries(db, {}, 1)).items[0].subjects).toEqual([
      { kind: "tag", id: deleted, name: "wyjazd" },
      { kind: "tag", id: kept, name: "remont" },
    ]);

    expect(await renameTag(db, { id: deleted, name: "wyjazd A" })).toMatchObject({ ok: true });
    expect(await getHistorySubject(db, { kind: "tag", id: deleted })).toEqual({
      kind: "tag",
      status: "found",
      name: "wyjazd A",
    });

    expect(await deleteTag(db, { id: deleted, expectedCount: 0 })).toMatchObject({ ok: true });
    const { items } = await listHistoryEntries(db, { subject: { kind: "tag", id: deleted } }, 1);
    // Also in the entries written before its deletion.
    expect(items.map((item) => [item.kind, item.subjects])).toEqual([
      ["tag_deleted", [{ kind: "tag", id: deleted, name: null, removedName: "wyjazd A" }]],
      ["tag_renamed", [{ kind: "tag", id: deleted, name: null, removedName: "wyjazd A" }]],
      [
        "transaction_tags_changed",
        [
          { kind: "tag", id: deleted, name: null, removedName: "wyjazd A" },
          { kind: "tag", id: kept, name: "remont" },
        ],
      ],
    ]);
    expect(await getHistorySubject(db, { kind: "tag", id: deleted })).toEqual({
      kind: "tag",
      status: "deleted",
      removedName: "wyjazd A",
    });
  });

  it("gives a tag without entries as found, and one that never was as unknown", async () => {
    const tag = await insertTag(db, "remont");
    expect(await getHistorySubject(db, { kind: "tag", id: tag })).toEqual({
      kind: "tag",
      status: "found",
      name: "remont",
    });
    expect(await getHistorySubject(db, { kind: "tag", id: MISSING_TAG })).toEqual({
      kind: "tag",
      status: "unknown",
    });
  });
});

describe("the history after a merge of accounts", () => {
  /** Merges `sourceId` into `targetId` as the merge page does, after its preview. */
  async function merge(sourceId: AccountId, targetId: AccountId): Promise<void> {
    const preview = await previewAccountMerge(db, sourceId, targetId);
    if (!preview.ok) {
      throw new Error(`The preview refused: ${preview.reason}`);
    }
    const result = await mergeAccounts(db, { sourceId, targetId, expected: preview.counts });
    expect(result.ok).toBe(true);
  }

  /** Renames the account, which leaves an entry about it. */
  async function rename(id: AccountId, name: string): Promise<void> {
    const [row] = await db.select().from(accounts).where(eq(accounts.id, id));
    expect(await updateAccount(db, { ...row, name })).toEqual({ ok: true, changed: true });
  }

  /** The subjects of the entry `id` on the first page with the filters. */
  async function subjectsOf(id: HistoryEntryId, filters: HistoryFilters = {}) {
    const { items } = await listHistoryEntries(db, filters, 1);
    return items.find((item) => item.id === id)?.subjects;
  }

  async function latestEntryId(): Promise<HistoryEntryId> {
    const { items } = await listHistoryEntries(db, {}, 1);
    return items[0].id;
  }

  it("leads every merged account to the last account of its chain", async () => {
    const a = await insertAccount(db, { name: "bank 1" });
    const b = await insertAccount(db, { name: "bank 2" });
    const c = await insertAccount(db, { name: "bank 3" });
    const d = await insertAccount(db, { name: "bank 4" });
    expect((await listMergeRedirects(db)).accounts).toEqual(new Map());

    await merge(a, b);
    expect((await listMergeRedirects(db)).accounts).toEqual(new Map([[a, b]]));
    await merge(b, c);
    await merge(d, c);
    expect((await listMergeRedirects(db)).accounts).toEqual(
      new Map([
        [a, c],
        [b, c],
        [d, c],
      ]),
    );
  });

  it("names an account merged away by the account it went into, also after two merges", async () => {
    const a = await insertAccount(db, { name: "bank 1" });
    const b = await insertAccount(db, { name: "bank 2" });
    const c = await insertAccount(db, { name: "bank 3" });
    await rename(a, "bank 1a");
    const aboutA = await latestEntryId();

    await merge(a, b);
    const mergeAB = await latestEntryId();
    expect(await subjectsOf(aboutA)).toEqual([
      { kind: "account", id: b, name: "bank 2", mergedIds: [a] },
    ]);
    // The merge itself shows the account it went into once.
    expect(await subjectsOf(mergeAB)).toEqual([
      { kind: "account", id: b, name: "bank 2", mergedIds: [a] },
    ]);

    await merge(b, c);
    const mergeBC = await latestEntryId();
    expect(await subjectsOf(aboutA)).toEqual([
      { kind: "account", id: c, name: "bank 3", mergedIds: [a] },
    ]);
    expect(await subjectsOf(mergeAB)).toEqual([
      { kind: "account", id: c, name: "bank 3", mergedIds: [a, b] },
    ]);
    expect(await subjectsOf(mergeBC)).toEqual([
      { kind: "account", id: c, name: "bank 3", mergedIds: [b] },
    ]);
  });

  it("keeps an account deleted without a merge as gone", async () => {
    const a = await insertAccount(db, { name: "bank 1" });
    const b = await insertAccount(db, { name: "bank 2" });
    const gone = await insertWith(MIGRATED, "2026-04-03T08:15:00Z", {
      subjects: [{ kind: "account", id: MISSING_ACCOUNT }],
    });
    await merge(a, b);

    expect(await subjectsOf(gone)).toEqual([
      { kind: "account", id: MISSING_ACCOUNT, name: null },
    ]);
    expect(await getHistorySubject(db, { kind: "account", id: MISSING_ACCOUNT })).toEqual({
      kind: "account",
      status: "deleted",
    });
  });

  it("narrows the history of an account to its entries and those of the accounts merged into it", async () => {
    const a = await insertAccount(db, { name: "bank 1" });
    const b = await insertAccount(db, { name: "bank 2" });
    const c = await insertAccount(db, { name: "bank 3" });
    const other = await insertAccount(db, { name: "bank 4" });
    await rename(a, "bank 1a");
    const aboutA = await latestEntryId();
    await rename(b, "bank 2a");
    const aboutB = await latestEntryId();
    await rename(other, "bank 4a");

    await merge(a, b);
    const mergeAB = await latestEntryId();
    const ofB = [mergeAB, aboutB, aboutA];
    expect(await listedIds({ subject: { kind: "account", id: b } })).toEqual(ofB);
    // The old address of the merged account: the same list, and the card of the target.
    expect(await listedIds({ subject: { kind: "account", id: a } })).toEqual(ofB);
    expect(
      (await listHistoryEntries(db, { subject: { kind: "account", id: a } }, 1)).total,
    ).toBe(3);
    expect(await getHistorySubject(db, { kind: "account", id: a })).toEqual({
      kind: "account",
      status: "found",
      name: "bank 2a",
    });

    await merge(b, c);
    const mergeBC = await latestEntryId();
    const ofC = [mergeBC, ...ofB];
    for (const id of [a, b, c]) {
      expect(await listedIds({ subject: { kind: "account", id } }), id).toEqual(ofC);
      expect(await getHistorySubject(db, { kind: "account", id }), id).toEqual({
        kind: "account",
        status: "found",
        name: "bank 3",
      });
    }
  });
});

describe("the history after a merge of categories", () => {
  /** Merges `sourceId` into `targetId` as the merge page does, after its preview. */
  async function merge(sourceId: CategoryId, targetId: CategoryId): Promise<void> {
    const preview = await previewCategoryMerge(db, sourceId, targetId);
    if (!preview.ok) {
      throw new Error(`The preview refused: ${preview.reason}`);
    }
    const result = await mergeCategories(db, {
      sourceId,
      targetId,
      expected: preview.counts,
    });
    expect(result.ok).toBe(true);
  }

  /** Renames the category, which leaves an entry about it. */
  async function rename(id: CategoryId, name: string): Promise<void> {
    const [row] = await db.select().from(categories).where(eq(categories.id, id));
    expect(
      await updateCategory(db, {
        id,
        name,
        kind: row.kind,
        labeled: row.type === "labeled",
      }),
    ).toEqual({ ok: true, changed: true });
  }

  /** The subjects of the entry `id` on the first page with the filters. */
  async function subjectsOf(id: HistoryEntryId, filters: HistoryFilters = {}) {
    const { items } = await listHistoryEntries(db, filters, 1);
    return items.find((item) => item.id === id)?.subjects;
  }

  async function latestEntryId(): Promise<HistoryEntryId> {
    const { items } = await listHistoryEntries(db, {}, 1);
    return items[0].id;
  }

  /** The names the history gives the categories now. */
  async function paths(): Promise<ReadonlyMap<CategoryId, string>> {
    return historyCategoryPaths(await listCategoryTree(db), await listMergeRedirects(db));
  }

  it("names a category merged away by the path of the category it went into, also after two merges", async () => {
    const root = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const a = await insertCategory({
      parentId: root,
      name: "Podkategoria 1",
      kind: "expense",
    });
    const b = await insertCategory({
      parentId: root,
      name: "Podkategoria 2",
      kind: "expense",
    });
    const c = await insertCategory({ name: "Kategoria C", kind: "expense" });
    // A decision about a transaction in the category, which only its details name.
    const classification = await insertEntry(
      {
        kind: "classification_assigned",
        source: "manual",
        transactionId: null,
        details: {
          before: [],
          after: [
            {
              categoryId: a,
              amountMinor: -1250n,
              label: null,
              reportingClass: "standard",
              approved: true,
            },
          ],
        },
      },
      "2026-04-03T08:15:00Z",
    );
    expect((await listMergeRedirects(db)).categories).toEqual(new Map());

    await merge(a, b);
    expect((await listMergeRedirects(db)).categories).toEqual(new Map([[a, b]]));
    expect((await paths()).get(a)).toBe("Kategoria A / Podkategoria 2");

    await merge(b, c);
    expect((await listMergeRedirects(db)).categories).toEqual(
      new Map([
        [a, c],
        [b, c],
      ]),
    );
    const now = await paths();
    expect(now.get(a)).toBe("Kategoria C");
    expect(now.get(b)).toBe("Kategoria C");
    // The entry itself never changes: its details still name the category merged away.
    const { items } = await listHistoryEntries(db, {}, 1);
    const entry = items.find((item) => item.id === classification);
    expect(entry?.kind === "classification_assigned" && entry.details.after[0].categoryId).toBe(a);
  });

  it("keeps a category deleted without a merge as gone", async () => {
    const a = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const b = await insertCategory({ name: "Kategoria B", kind: "expense" });
    const gone = await insertCategory({ name: "Kategoria D", kind: "expense" });
    await merge(a, b);
    expect(await deleteCategory(db, { id: gone })).toEqual({ ok: true });
    const deleted = await latestEntryId();

    expect((await paths()).has(gone)).toBe(false);
    expect(await subjectsOf(deleted)).toEqual([{ kind: "category", id: gone }]);
    expect(await getHistorySubject(db, { kind: "category", id: gone })).toEqual({
      kind: "category",
      status: "deleted",
    });
  });

  it("narrows the history of a category to its entries and those of the categories merged into it", async () => {
    const a = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const b = await insertCategory({ name: "Kategoria B", kind: "expense" });
    const c = await insertCategory({ name: "Kategoria C", kind: "expense" });
    const other = await insertCategory({
      name: "Kategoria D",
      kind: "expense",
    });
    await rename(a, "Kategoria A1");
    const aboutA = await latestEntryId();
    await rename(b, "Kategoria B1");
    const aboutB = await latestEntryId();
    await rename(other, "Kategoria D1");

    await merge(a, b);
    const mergeAB = await latestEntryId();
    // The merge itself shows the category it went into once.
    expect(await subjectsOf(mergeAB)).toEqual([{ kind: "category", id: b, mergedIds: [a] }]);
    expect(await subjectsOf(aboutA)).toEqual([{ kind: "category", id: b, mergedIds: [a] }]);
    const ofB = [mergeAB, aboutB, aboutA];
    expect(await listedIds({ subject: { kind: "category", id: b } })).toEqual(ofB);
    // The old address of the merged category: the same list, and the card of the target.
    expect(await listedIds({ subject: { kind: "category", id: a } })).toEqual(ofB);
    expect(await getHistorySubject(db, { kind: "category", id: a })).toEqual({
      kind: "category",
      status: "found",
    });

    await merge(b, c);
    const mergeBC = await latestEntryId();
    const ofC = [mergeBC, ...ofB];
    for (const id of [a, b, c]) {
      expect(await listedIds({ subject: { kind: "category", id } }), id).toEqual(ofC);
      expect(await getHistorySubject(db, { kind: "category", id }), id).toEqual({
        kind: "category",
        status: "found",
      });
    }
    expect(await subjectsOf(mergeAB)).toEqual([{ kind: "category", id: c, mergedIds: [a, b] }]);
    // The card names the record by the path of the target.
    expect((await paths()).get(a)).toBe("Kategoria C");
  });
});

describe("getHistoryBatch", () => {
  it("gives the number of entries of a batch", async () => {
    const batch = await newBatchId();
    await insertWith(assigned(null), "2026-04-03T08:15:00Z", { batchId: batch });
    await insertWith(changed(null), "2026-04-03T08:15:00Z", { batchId: batch });
    await insertWith(assigned(null), "2026-04-03T08:15:00Z", { batchId: await newBatchId() });

    expect(await getHistoryBatch(db, batch)).toEqual({ status: "found", size: 2 });
  });

  it("names a batch without entries unknown", async () => {
    await insertWith(assigned(null), "2026-04-03T08:15:00Z", { batchId: await newBatchId() });

    expect(await getHistoryBatch(db, await newBatchId())).toEqual({ status: "unknown" });
  });
});

describe("getHistoryTransaction", () => {
  it("gives the transaction with its account, also without entries", async () => {
    const account = await insertAccount(db, { name: "konto 1", currency: "EUR" });
    const id = await insertTransaction(account, {
      bookingDate: "2026-04-02",
      amountMinor: 4200n,
      description: "opis 1",
    });

    expect(await getHistoryTransaction(db, id)).toEqual({
      status: "found",
      transaction: {
        id,
        bookingDate: "2026-04-02",
        amountMinor: 4200n,
        accountName: "konto 1",
        currency: "EUR",
      },
    });
  });

  it("names a transaction that is gone but has entries deleted", async () => {
    const account = await insertAccount(db);
    const transaction = await insertTransaction(account);
    await insertEntry(assigned(transaction), "2026-04-03T08:15:00Z");
    await db.delete(transactions).where(eq(transactions.id, transaction));

    expect(await getHistoryTransaction(db, transaction)).toEqual({ status: "deleted" });
  });

  it("names a transaction without a row or an entry unknown", async () => {
    // An entry about another transaction does not make this one known.
    await insertEntry(assigned(null), "2026-04-03T08:15:00Z");

    expect(await getHistoryTransaction(db, MISSING_TRANSACTION)).toEqual({ status: "unknown" });
  });
});

describe("historyCategoryPaths", () => {
  it("names every root and every subcategory of the tree by its current path", async () => {
    const rootWithChildren = await insertCategory({
      name: "Kategoria A",
      kind: "expense",
    });
    const child1 = await insertCategory({
      parentId: rootWithChildren,
      name: "Podkategoria 1",
      kind: "expense",
      position: 0,
    });
    const child2 = await insertCategory({
      parentId: rootWithChildren,
      name: "Podkategoria 2",
      kind: "expense",
      position: 1,
    });
    const rootAlone = await insertCategory({
      name: "Kategoria B",
      kind: "expense",
      type: "labeled",
    });
    const refunds = await refundsCategoryId(db);

    const paths = historyCategoryPaths(await listCategoryTree(db), NO_MERGE_REDIRECTS);
    expect(Object.fromEntries(paths)).toEqual({
      [refunds]: "Zwroty",
      [rootWithChildren]: "Kategoria A",
      [child1]: "Kategoria A / Podkategoria 1",
      [child2]: "Kategoria A / Podkategoria 2",
      [rootAlone]: "Kategoria B",
    });
    expect(paths.get(CATEGORY_A)).toBeUndefined();

    await db
      .update(categories)
      .set({ name: "Kategoria C" })
      .where(eq(categories.id, rootWithChildren));
    expect(historyCategoryPaths(await listCategoryTree(db), NO_MERGE_REDIRECTS).get(child1)).toBe(
      "Kategoria C / Podkategoria 1",
    );
  });

  it("gives no names for an empty tree", () => {
    expect(historyCategoryPaths([], NO_MERGE_REDIRECTS).size).toBe(0);
  });
});
