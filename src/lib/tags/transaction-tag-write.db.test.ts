import { asc, count, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  historyEntries,
  historyEntrySubjects,
  tags,
  transactions,
  transactionTags,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertTag } from "@/lib/db/test-rows";
import {
  type AccountId,
  type TagId,
  TagIdSchema,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";
import { TAG_CHANGE_LIMIT } from "@/lib/tags/bulk-tags";
import { TAG_COLORS } from "@/lib/tags/colors";
import { ensureTagInTx, renameTag } from "@/lib/tags/tag-write";
import {
  addTransactionTag,
  changeTagsOfTransactions,
  type ChangeTagsInput,
  moveTransactionTags,
  removeTransactionTag,
} from "@/lib/tags/transaction-tag-write";
import { transactionVersion } from "@/lib/transactions/approval-sql";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 4 });
const db = drizzle({ client: pool });

const missingTag = TagIdSchema.parse("0190a000-0000-7000-8000-0000000000f1");
const missingTransaction = TransactionIdSchema.parse("0190a000-0000-7000-8000-0000000000d1");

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

/** Waits until exactly `waiting` sessions wait for a lock. */
async function waiting(waiting: number): Promise<void> {
  await expect.poll(lockWaits, { timeout: 5000, interval: 20 }).toBe(waiting);
}

async function insertTransaction(
  accountId: AccountId,
  description = "zakupy",
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId,
      bookingDate: "2026-03-15",
      amountMinor: -100n,
      description,
      origin: "manual",
    })
    .returning({ id: transactions.id });
  return row.id;
}

async function link(transactionId: TransactionId, ...tagIds: TagId[]) {
  await db.insert(transactionTags).values(tagIds.map((tagId) => ({ transactionId, tagId })));
}

/** The names of the tags of the transaction, by name. */
async function tagNamesOf(id: TransactionId): Promise<string[]> {
  const rows = await db
    .select({ name: tags.name })
    .from(transactionTags)
    .innerJoin(tags, eq(tags.id, transactionTags.tagId))
    .where(eq(transactionTags.transactionId, id))
    .orderBy(asc(tags.nameKey));
  return rows.map((row) => row.name);
}

/** Every history entry in the order it was written, with its subjects. */
async function historyOf() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  const subjects = await db.select().from(historyEntrySubjects);
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    batchId: row.batchId,
    details: row.details,
    subjects: subjects
      .filter((subject) => subject.entryId === row.id)
      .map(({ subjectKind, subjectId }) => ({ kind: subjectKind, id: subjectId })),
  }));
}

/** The entry about the tags of one transaction, as `historyOf` gives it. */
function changedEntry(
  transactionId: TransactionId,
  { added = [], removed = [] }: { added?: TagId[]; removed?: TagId[] },
  batchId: unknown = null,
) {
  return {
    kind: "transaction_tags_changed",
    source: "manual",
    transactionId,
    batchId,
    details: { added, removed },
    subjects: [...added, ...removed].map((id) => ({ kind: "tag", id })),
  };
}

/** Every transaction with its version. */
async function versions() {
  return db
    .select({ id: transactions.id, version: transactionVersion })
    .from(transactions)
    .orderBy(asc(transactions.id));
}

/** What a refused write must leave as it was. */
async function everything() {
  return {
    versions: await versions(),
    tags: await db.select().from(tags).orderBy(asc(tags.id)),
    links: await db
      .select()
      .from(transactionTags)
      .orderBy(asc(transactionTags.transactionId), asc(transactionTags.tagId)),
    history: await historyOf(),
  };
}

describe("addTransactionTag", () => {
  it("puts a tag on by its ID, with an entry, and leaves the version alone", async () => {
    const transactionId = await insertTransaction(await insertAccount(db));
    const sail = await insertTag(db, "żagle", "tag_1");
    const boat = await insertTag(db, "łódka", "tag_2");
    await link(transactionId, sail);
    const before = await versions();

    expect(await addTransactionTag(db, { transactionId, tag: { id: boat } })).toEqual({
      ok: true,
      changed: true,
      tags: [
        { id: boat, name: "łódka", color: "tag_2" },
        { id: sail, name: "żagle", color: "tag_1" },
      ],
    });
    expect(await tagNamesOf(transactionId)).toEqual(["łódka", "żagle"]);
    expect(await versions()).toEqual(before);
    expect(await historyOf()).toEqual([changedEntry(transactionId, { added: [boat] })]);
  });

  it("makes the tag of a new name, with an entry of its own", async () => {
    const transactionId = await insertTransaction(await insertAccount(db));
    const before = await versions();
    const result = await addTransactionTag(db, { transactionId, tag: { name: "  wyjazd   A " } });
    expect(result).toEqual({
      ok: true,
      changed: true,
      tags: [{ id: expect.any(String), name: "wyjazd A", color: "tag_1" }],
    });
    const [tag] = await db.select().from(tags);
    expect(await versions()).toEqual(before);
    expect(await historyOf()).toEqual([
      {
        kind: "tag_created",
        source: "manual",
        transactionId: null,
        batchId: null,
        details: { tagId: tag.id, color: "tag_1" },
        subjects: [{ kind: "tag", id: tag.id }],
      },
      changedEntry(transactionId, { added: [tag.id] }),
    ]);
  });

  it("takes the tag a name stands for, regardless of case and diacritics", async () => {
    const transactionId = await insertTransaction(await insertAccount(db));
    const tag = await insertTag(db, "Wyjazd Ł");
    expect(
      await addTransactionTag(db, { transactionId, tag: { name: "wyjazd l" } }),
    ).toMatchObject({ ok: true, changed: true, tags: [{ id: tag, name: "Wyjazd Ł" }] });
    expect((await historyOf()).map((entry) => entry.kind)).toEqual(["transaction_tags_changed"]);
  });

  it("writes nothing for a tag that is there", async () => {
    const transactionId = await insertTransaction(await insertAccount(db));
    const tag = await insertTag(db, "wyjazd A");
    await link(transactionId, tag);
    const before = await everything();
    for (const given of [{ id: tag }, { name: "WYJAZD A" }]) {
      expect(await addTransactionTag(db, { transactionId, tag: given })).toEqual({
        ok: true,
        changed: false,
        tags: [{ id: tag, name: "wyjazd A", color: "tag_1" }],
      });
    }
    expect(await everything()).toEqual(before);
  });

  it("refuses a missing transaction or tag and a text that is no name, writing nothing", async () => {
    const transactionId = await insertTransaction(await insertAccount(db));
    const before = await everything();
    const refused = async (
      id: TransactionId,
      tag: { id: TagId } | { name: string },
    ): Promise<string | null> => {
      const result = await addTransactionTag(db, { transactionId: id, tag });
      return result.ok ? null : result.reason;
    };
    // No tag is made for a transaction that is not there.
    expect(await refused(missingTransaction, { name: "wyjazd A" })).toBe("transaction-not-found");
    expect(await refused(transactionId, { id: missingTag })).toBe("tag-not-found");
    expect(await refused(transactionId, { name: " " })).toBe("name-required");
    expect(await refused(transactionId, { name: "x".repeat(61) })).toBe("name-too-long");
    expect(await everything()).toEqual(before);
  });

  it("makes one tag when two transactions get the same new name at once", async () => {
    const account = await insertAccount(db);
    const first = await insertTransaction(account);
    const second = await insertTransaction(account);
    const results = await Promise.all([
      addTransactionTag(db, { transactionId: first, tag: { name: "wyjazd A" } }),
      addTransactionTag(db, { transactionId: second, tag: { name: "Wyjazd A" } }),
    ]);
    expect(results).toMatchObject([
      { ok: true, changed: true },
      { ok: true, changed: true },
    ]);
    expect(await db.select().from(tags)).toHaveLength(1);
    expect((await historyOf()).map((entry) => entry.kind).sort()).toEqual([
      "tag_created",
      "transaction_tags_changed",
      "transaction_tags_changed",
    ]);
  });
});

describe("removeTransactionTag", () => {
  it("takes the tag off, with an entry, leaving the tag and the version", async () => {
    const transactionId = await insertTransaction(await insertAccount(db));
    const taken = await insertTag(db, "wyjazd A");
    const kept = await insertTag(db, "remont", "tag_2");
    await link(transactionId, taken, kept);
    const before = await versions();

    expect(await removeTransactionTag(db, { transactionId, tagId: taken })).toEqual({
      ok: true,
      changed: true,
      tags: [{ id: kept, name: "remont", color: "tag_2" }],
    });
    expect(await tagNamesOf(transactionId)).toEqual(["remont"]);
    expect(await db.select().from(tags)).toHaveLength(2);
    expect(await versions()).toEqual(before);
    expect(await historyOf()).toEqual([changedEntry(transactionId, { removed: [taken] })]);
  });

  it("writes nothing for a tag the transaction does not have, and refuses what is missing", async () => {
    const transactionId = await insertTransaction(await insertAccount(db));
    const tagId = await insertTag(db, "wyjazd A");
    const before = await everything();
    expect(await removeTransactionTag(db, { transactionId, tagId })).toEqual({
      ok: true,
      changed: false,
      tags: [],
    });
    expect(await removeTransactionTag(db, { transactionId, tagId: missingTag })).toEqual({
      ok: false,
      reason: "tag-not-found",
    });
    expect(
      await removeTransactionTag(db, { transactionId: missingTransaction, tagId }),
    ).toEqual({ ok: false, reason: "transaction-not-found" });
    expect(await everything()).toEqual(before);
  });
});

describe("changeTagsOfTransactions", () => {
  /** Three transactions and two tags; the first has both, the second the first one. */
  async function setUp() {
    const account = await insertAccount(db);
    const ids = [
      await insertTransaction(account, "wyjazd 1"),
      await insertTransaction(account, "wyjazd 2"),
      await insertTransaction(account, "zakupy"),
    ];
    const trip = await insertTag(db, "wyjazd A", "tag_1");
    const repair = await insertTag(db, "remont", "tag_2");
    await link(ids[0], trip, repair);
    await link(ids[1], trip);
    return { account, ids, trip, repair };
  }

  function change(input: Partial<ChangeTagsInput> & Pick<ChangeTagsInput, "selection">) {
    return changeTagsOfTransactions(db, {
      change: "add",
      tagIds: [],
      newNames: [],
      expectedCount: 0,
      ...input,
    });
  }

  it("puts the tags on, with one entry per changed transaction listing only what it got, in one batch", async () => {
    const { ids, trip, repair } = await setUp();
    const before = await versions();
    expect(
      await change({ selection: { ids }, tagIds: [repair, trip], expectedCount: 3 }),
    ).toEqual({ ok: true, changed: 2, unchanged: 1 });

    for (const id of ids) {
      expect(await tagNamesOf(id)).toEqual(["remont", "wyjazd A"]);
    }
    expect(await versions()).toEqual(before);
    const history = await historyOf();
    const { batchId } = history[0];
    expect(batchId).toEqual(expect.any(String));
    expect(history).toEqual([
      changedEntry(ids[1], { added: [repair] }, batchId),
      changedEntry(ids[2], { added: [trip, repair] }, batchId),
    ]);
  });

  it("takes the tags off, and gives a single changed transaction no batch", async () => {
    const { ids, trip, repair } = await setUp();
    const before = await versions();
    expect(
      await change({
        selection: { ids },
        change: "remove",
        tagIds: [repair],
        expectedCount: 3,
      }),
    ).toEqual({ ok: true, changed: 1, unchanged: 2 });
    expect(await tagNamesOf(ids[0])).toEqual(["wyjazd A"]);
    expect(await historyOf()).toEqual([changedEntry(ids[0], { removed: [repair] })]);

    expect(
      await change({ selection: { ids }, change: "remove", tagIds: [trip], expectedCount: 3 }),
    ).toEqual({ ok: true, changed: 2, unchanged: 1 });
    expect(await db.select().from(transactionTags)).toEqual([]);
    expect(await db.select().from(tags)).toHaveLength(2);
    expect(new Set((await historyOf()).slice(1).map((entry) => entry.batchId)).size).toBe(1);
    expect(await versions()).toEqual(before);
  });

  it("takes every transaction of the filters", async () => {
    const { ids, repair } = await setUp();
    expect(
      await change({
        selection: { filters: { q: "wyjazd" } },
        tagIds: [repair],
        expectedCount: 2,
      }),
    ).toEqual({ ok: true, changed: 1, unchanged: 1 });
    expect(await tagNamesOf(ids[1])).toEqual(["remont", "wyjazd A"]);
    expect(await tagNamesOf(ids[2])).toEqual([]);
  });

  it("makes the new names once, outside the batch, and takes the tag a name stands for", async () => {
    const { ids, trip } = await setUp();
    expect(
      await change({
        selection: { ids: [ids[1], ids[2]] },
        newNames: ["lato", " LATO ", "WYJAZD A"],
        expectedCount: 2,
      }),
    ).toEqual({ ok: true, changed: 2, unchanged: 0 });
    expect(await tagNamesOf(ids[1])).toEqual(["lato", "wyjazd A"]);
    expect(await tagNamesOf(ids[2])).toEqual(["lato", "wyjazd A"]);
    const [made] = await db.select().from(tags).where(eq(tags.nameKey, "lato"));
    expect(made.color).toBe("tag_3");
    const history = await historyOf();
    const { batchId } = history[1];
    expect(batchId).toEqual(expect.any(String));
    expect(history.slice(1)).toEqual([
      changedEntry(ids[1], { added: [made.id] }, batchId),
      changedEntry(ids[2], { added: [trip, made.id] }, batchId),
    ]);
    expect(history[0]).toMatchObject({ kind: "tag_created", batchId: null });
  });

  it("writes nothing when no transaction changes", async () => {
    const { ids, trip, repair } = await setUp();
    const before = await everything();
    expect(
      await change({ selection: { ids: [ids[0]] }, tagIds: [trip, repair], expectedCount: 1 }),
    ).toEqual({ ok: true, changed: 0, unchanged: 1 });
    expect(
      await change({
        selection: { ids: [ids[2]] },
        change: "remove",
        tagIds: [trip],
        expectedCount: 1,
      }),
    ).toEqual({ ok: true, changed: 0, unchanged: 1 });
    expect(await everything()).toEqual(before);
  });

  it("refuses with a reason and writes nothing", async () => {
    const { ids, trip } = await setUp();
    const before = await everything();
    const refused = async (
      input: Partial<ChangeTagsInput> & Pick<ChangeTagsInput, "selection">,
    ): Promise<string | null> => {
      const result = await change(input);
      return result.ok ? null : result.reason;
    };
    const all = { selection: { ids }, expectedCount: 3 };
    expect(await refused({ selection: { ids: [] }, tagIds: [trip] })).toBe("nothing-selected");
    expect(
      await refused({ selection: { filters: { q: "brak takiej" } }, tagIds: [trip] }),
    ).toBe("nothing-selected");
    expect(await refused(all)).toBe("no-tags");
    // A name is only for tags put on.
    expect(await refused({ ...all, change: "remove", newNames: ["lato"] })).toBe("no-tags");
    expect(await refused({ ...all, newNames: ["lato", " "] })).toBe("name-required");
    expect(await refused({ ...all, newNames: ["x".repeat(61)] })).toBe("name-too-long");
    // The new name is not made either.
    expect(await refused({ ...all, tagIds: [trip, missingTag], newNames: ["lato"] })).toBe(
      "tag-not-found",
    );
    expect(await refused({ ...all, tagIds: [trip], expectedCount: 2 })).toBe("count-changed");
    expect(
      await refused({
        selection: { ids: [...ids, missingTransaction] },
        tagIds: [trip],
        expectedCount: 4,
      }),
    ).toBe("count-changed");
    expect(
      await refused({
        selection: { filters: { q: "wyjazd" } },
        tagIds: [trip],
        newNames: ["lato"],
        expectedCount: 3,
      }),
    ).toBe("count-changed");
    expect(await everything()).toEqual(before);
  });

  it("takes twenty tags at once and refuses twenty-one", async () => {
    const { ids, trip } = await setUp();
    const newNames = Array.from({ length: TAG_CHANGE_LIMIT }, (_, index) => `tag ${index}`);
    const before = await everything();
    expect(
      await change({ selection: { ids }, tagIds: [trip], newNames, expectedCount: 3 }),
    ).toEqual({ ok: false, reason: "too-many-tags" });
    expect(await everything()).toEqual(before);

    // The same tag twice counts once.
    expect(
      await change({
        selection: { ids },
        tagIds: [trip, trip],
        newNames: newNames.slice(1),
        expectedCount: 3,
      }),
    ).toEqual({ ok: true, changed: 3, unchanged: 0 });
    expect(await tagNamesOf(ids[2])).toHaveLength(TAG_CHANGE_LIMIT);
  });

  it("does not lock itself out with a rename of a chosen tag", async () => {
    const { ids, trip } = await setUp();
    let changed: ReturnType<typeof change> | undefined;
    let renamed: ReturnType<typeof renameTag> | undefined;
    await db.transaction(async (tx) => {
      // Both wait for the catalogue of tags, and neither holds the tag before it.
      await ensureTagInTx(tx, "lato");
      changed = change({
        selection: { ids: [ids[2]] },
        tagIds: [trip],
        newNames: ["zima"],
        expectedCount: 1,
      });
      await waiting(1);
      renamed = renameTag(db, { id: trip, name: "wyjazd B" });
      await waiting(2);
    });
    expect(await changed).toEqual({ ok: true, changed: 1, unchanged: 0 });
    expect(await renamed).toMatchObject({ ok: true, changed: true });
    expect(await tagNamesOf(ids[2])).toEqual(["wyjazd B", "zima"]);
  });

  it("puts 20 tags on 3 500 transactions, 70 000 links, in one change", async () => {
    const account = await insertAccount(db);
    const tagIds: TagId[] = [];
    for (let index = 0; index < TAG_CHANGE_LIMIT; index += 1) {
      tagIds.push(await insertTag(db, `tag ${index}`, TAG_COLORS[index % TAG_COLORS.length]));
    }
    await db.execute(sql`INSERT INTO transactions (account_id, booking_date, amount_minor, origin)
      SELECT ${account}::uuid, '2026-03-15', -100, 'manual' FROM generate_series(1, 3500)`);

    expect(
      await change({ selection: { filters: {} }, tagIds, expectedCount: 3500 }),
    ).toEqual({ ok: true, changed: 3500, unchanged: 0 });

    const [links] = await db.select({ count: count() }).from(transactionTags);
    expect(links.count).toBe(70_000);
    const [history] = await db
      .select({
        count: count(),
        batches: sql<number>`count(DISTINCT ${historyEntries.batchId})::int`,
        tags: sql<number>`min(jsonb_array_length(${historyEntries.details} -> 'added'))`,
      })
      .from(historyEntries);
    expect(history).toEqual({ count: 3500, batches: 1, tags: 20 });
    const [subjects] = await db.select({ count: count() }).from(historyEntrySubjects);
    expect(subjects.count).toBe(70_000);
  }, 120_000);
});

describe("moveTransactionTags", () => {
  it("moves every tag to the other transaction and gives them, without an entry", async () => {
    const account = await insertAccount(db);
    const fromId = await insertTransaction(account);
    const toId = await insertTransaction(account);
    const first = await insertTag(db, "wyjazd A");
    const second = await insertTag(db, "remont", "tag_2");
    await link(fromId, second, first);
    const before = await versions();

    expect(await db.transaction((tx) => moveTransactionTags(tx, { fromId, toId }))).toEqual([
      first,
      second,
    ]);
    expect(await tagNamesOf(fromId)).toEqual([]);
    expect(await tagNamesOf(toId)).toEqual(["remont", "wyjazd A"]);
    expect(await db.transaction((tx) => moveTransactionTags(tx, { fromId, toId }))).toEqual([]);
    expect(await versions()).toEqual(before);
    expect(await historyOf()).toEqual([]);
  });
});
