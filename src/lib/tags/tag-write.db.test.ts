import { asc, eq } from "drizzle-orm";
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
import { type AccountId, type TagId, TagIdSchema, type TransactionId } from "@/lib/ids";
import { TAG_COLORS } from "@/lib/tags/colors";
import { deleteTag, ensureTagInTx, recolorTag, renameTag } from "@/lib/tags/tag-write";
import { addTransactionTag } from "@/lib/tags/transaction-tag-write";
import { transactionVersion } from "@/lib/transactions/approval-sql";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 4 });
const db = drizzle({ client: pool });

const missingTag = TagIdSchema.parse("0190a000-0000-7000-8000-0000000000f1");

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

/** Makes the tag `name`, or gives the one that has it, in a transaction of its own. */
function ensure(name: string) {
  return db.transaction((tx) => ensureTagInTx(tx, name));
}

async function tagRows() {
  return db
    .select({ id: tags.id, name: tags.name, nameKey: tags.nameKey, color: tags.color })
    .from(tags)
    .orderBy(asc(tags.id));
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

/** An entry about the tag `id` alone, as `historyOf` gives it. */
function tagEntry(kind: string, id: TagId, details: Record<string, unknown>) {
  return {
    kind,
    source: "manual",
    transactionId: null,
    batchId: null,
    details: { tagId: id, ...details },
    subjects: [{ kind: "tag", id }],
  };
}

async function insertTransaction(accountId: AccountId): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate: "2026-03-15", amountMinor: -100n, origin: "manual" })
    .returning({ id: transactions.id });
  return row.id;
}

/** What a refused write must leave as it was. */
async function everything() {
  return {
    tags: await db.select().from(tags).orderBy(asc(tags.id)),
    links: await db.select().from(transactionTags),
    history: await historyOf(),
  };
}

describe("ensureTagInTx", () => {
  it("makes a tag with the first free colour and its entry", async () => {
    await insertTag(db, "remont", "tag_1");
    const tag = await ensure("Wyjazd Ł");
    expect(tag).toEqual({ id: expect.any(String), name: "Wyjazd Ł", color: "tag_2" });
    expect((await tagRows()).at(-1)).toEqual({ ...tag, nameKey: "wyjazd l" });
    expect(await historyOf()).toEqual([tagEntry("tag_created", tag.id, { color: "tag_2" })]);
  });

  it("gives the tag whose name differs only in case and diacritics, writing nothing", async () => {
    const id = await insertTag(db, "Wyjazd Ł", "tag_5");
    const before = await everything();
    expect(await ensure("wyjazd l")).toEqual({ id, name: "Wyjazd Ł", color: "tag_5" });
    expect(await everything()).toEqual(before);
  });

  it("gives the least used colour once all are taken", async () => {
    for (const [index, color] of TAG_COLORS.entries()) {
      await insertTag(db, `tag ${index}`, color);
    }
    expect((await ensure("siedemnasty")).color).toBe("tag_1");
    expect((await ensure("osiemnasty")).color).toBe("tag_2");
  });

  it("makes one tag of one name asked for twice at once", async () => {
    let second: ReturnType<typeof ensure> | undefined;
    const first = await db.transaction(async (tx) => {
      const tag = await ensureTagInTx(tx, "Wyjazd A");
      second = ensure("wyjazd a");
      await oneWaiting();
      return tag;
    });
    expect(await second).toEqual(first);
    expect(await tagRows()).toHaveLength(1);
    expect(await historyOf()).toHaveLength(1);
  });

  it("gives two names made at once two colours", async () => {
    let second: ReturnType<typeof ensure> | undefined;
    const first = await db.transaction(async (tx) => {
      const tag = await ensureTagInTx(tx, "wyjazd A");
      second = ensure("wyjazd B");
      await oneWaiting();
      return tag;
    });
    expect(first.color).toBe("tag_1");
    expect((await second)?.color).toBe("tag_2");
  });

  it("makes the tag again when its deletion was committed while it waited", async () => {
    const id = await insertTag(db, "wyjazd A");
    let ensured: ReturnType<typeof ensure> | undefined;
    await db.transaction(async (tx) => {
      await tx.delete(tags).where(eq(tags.id, id));
      ensured = ensure("wyjazd A");
      await oneWaiting();
    });
    const tag = await ensured;
    expect(tag?.id).not.toBe(id);
    expect(await tagRows()).toEqual([{ ...tag, nameKey: "wyjazd a" }]);
  });
});

describe("renameTag", () => {
  it("gives the tag the normalised name and its key, with an entry that keeps no name", async () => {
    const id = await insertTag(db, "wyjazd");
    expect(await renameTag(db, { id, name: "  Wyjazd   Ł " })).toEqual({
      ok: true,
      changed: true,
      tag: { id, name: "Wyjazd Ł", color: "tag_1" },
    });
    expect(await tagRows()).toEqual([
      { id, name: "Wyjazd Ł", nameKey: "wyjazd l", color: "tag_1" },
    ]);
    expect(await historyOf()).toEqual([tagEntry("tag_renamed", id, {})]);
  });

  it("changes only the case or the diacritics of its own name", async () => {
    const id = await insertTag(db, "wyjazd l");
    expect(await renameTag(db, { id, name: "Wyjazd Ł" })).toMatchObject({ ok: true, changed: true });
    expect((await tagRows())[0].name).toBe("Wyjazd Ł");
    expect(await historyOf()).toHaveLength(1);
  });

  it("writes nothing for the name it has", async () => {
    const id = await insertTag(db, "wyjazd A");
    const before = await everything();
    expect(await renameTag(db, { id, name: " wyjazd  A " })).toEqual({
      ok: true,
      changed: false,
      tag: { id, name: "wyjazd A", color: "tag_1" },
    });
    expect(await everything()).toEqual(before);
  });

  it("refuses the name of another tag, no name, a long name and a missing tag, writing nothing", async () => {
    const id = await insertTag(db, "wyjazd A");
    await insertTag(db, "Łódź", "tag_2");
    const before = await everything();
    const refused = async (tag: TagId, name: string) => {
      const result = await renameTag(db, { id: tag, name });
      return result.ok ? null : result.reason;
    };
    expect(await refused(id, "lodz")).toBe("name-taken");
    expect(await refused(id, "  ")).toBe("name-required");
    expect(await refused(id, "x".repeat(61))).toBe("name-too-long");
    expect(await refused(missingTag, "remont")).toBe("not-found");
    expect(await everything()).toEqual(before);
  });

  it("refuses a name another write took while it waited", async () => {
    const id = await insertTag(db, "wyjazd A");
    let renamed: ReturnType<typeof renameTag> | undefined;
    await db.transaction(async (tx) => {
      await ensureTagInTx(tx, "remont");
      renamed = renameTag(db, { id, name: "Remont" });
      await oneWaiting();
    });
    expect(await renamed).toEqual({ ok: false, reason: "name-taken" });
  });
});

describe("recolorTag", () => {
  it("gives the tag a free colour, with both colours in its entry", async () => {
    const id = await insertTag(db, "wyjazd A", "tag_1");
    expect(await recolorTag(db, { id, color: "tag_12" })).toEqual({
      ok: true,
      changed: true,
      tag: { id, name: "wyjazd A", color: "tag_12" },
    });
    expect((await tagRows())[0].color).toBe("tag_12");
    expect(await historyOf()).toEqual([
      tagEntry("tag_recolored", id, { before: "tag_1", after: "tag_12" }),
    ]);
  });

  it("writes nothing for the colour it has, also when another tag shares it", async () => {
    const id = await insertTag(db, "wyjazd A", "tag_1");
    await insertTag(db, "wyjazd B", "tag_1");
    const before = await everything();
    expect(await recolorTag(db, { id, color: "tag_1" })).toMatchObject({ ok: true, changed: false });
    expect(await everything()).toEqual(before);
  });

  it("refuses the colour of another tag while one is free, and a missing tag, writing nothing", async () => {
    const id = await insertTag(db, "tag 0", TAG_COLORS[0]);
    // Every colour but the last is taken.
    for (const color of TAG_COLORS.slice(1, -1)) {
      await insertTag(db, color, color);
    }
    const before = await everything();
    expect(await recolorTag(db, { id, color: "tag_2" })).toEqual({
      ok: false,
      reason: "color-taken",
    });
    expect(await recolorTag(db, { id: missingTag, color: "tag_16" })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await everything()).toEqual(before);
  });

  it("gives any colour once none is free", async () => {
    const id = await insertTag(db, "tag 0", TAG_COLORS[0]);
    for (const color of TAG_COLORS.slice(1)) {
      await insertTag(db, color, color);
    }
    expect(await recolorTag(db, { id, color: "tag_2" })).toMatchObject({
      ok: true,
      changed: true,
      tag: { color: "tag_2" },
    });
  });
});

describe("deleteTag", () => {
  /** A tag on two transactions. */
  async function setUp() {
    const account = await insertAccount(db);
    const ids = [await insertTransaction(account), await insertTransaction(account)];
    const id = await insertTag(db, "wyjazd A");
    const other = await insertTag(db, "remont", "tag_2");
    await db.insert(transactionTags).values([
      ...ids.map((transactionId) => ({ transactionId, tagId: id })),
      { transactionId: ids[0], tagId: other },
    ]);
    return { ids, id, other };
  }

  it("takes the tag off its transactions, with one entry that keeps its name and their number", async () => {
    const { ids, id, other } = await setUp();
    const versions = () =>
      db
        .select({ id: transactions.id, version: transactionVersion })
        .from(transactions)
        .orderBy(asc(transactions.id));
    const before = await versions();

    expect(await deleteTag(db, { id, expectedCount: 2 })).toEqual({
      ok: true,
      removedName: "wyjazd A",
      transactions: 2,
    });

    expect((await tagRows()).map((tag) => tag.id)).toEqual([other]);
    expect(
      await db
        .select({ transactionId: transactionTags.transactionId, tagId: transactionTags.tagId })
        .from(transactionTags),
    ).toEqual([{ transactionId: ids[0], tagId: other }]);
    expect(await versions()).toEqual(before);
    expect(await historyOf()).toEqual([
      tagEntry("tag_deleted", id, { removedName: "wyjazd A", transactions: 2 }),
    ]);
  });

  it("deletes a tag of no transaction", async () => {
    const id = await insertTag(db, "wyjazd A");
    expect(await deleteTag(db, { id, expectedCount: 0 })).toMatchObject({
      ok: true,
      transactions: 0,
    });
    expect(await tagRows()).toEqual([]);
  });

  it("refuses another number of transactions and a missing tag, writing nothing", async () => {
    const { id } = await setUp();
    const before = await everything();
    for (const expectedCount of [1, 3]) {
      expect(await deleteTag(db, { id, expectedCount })).toEqual({
        ok: false,
        reason: "count-changed",
      });
    }
    expect(await deleteTag(db, { id: missingTag, expectedCount: 0 })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await everything()).toEqual(before);
  });

  it("counts a transaction that got the tag while it waited", async () => {
    const id = await insertTag(db, "wyjazd A");
    const transactionId = await insertTransaction(await insertAccount(db));
    let deleted: ReturnType<typeof deleteTag> | undefined;
    await db.transaction(async (tx) => {
      // As a write that puts the tag on: its lock first, then the link.
      await tx.select().from(tags).where(eq(tags.id, id)).for("key share");
      deleted = deleteTag(db, { id, expectedCount: 0 });
      await oneWaiting();
      await tx.insert(transactionTags).values({ transactionId, tagId: id });
    });
    expect(await deleted).toEqual({ ok: false, reason: "count-changed" });
    expect(await tagRows()).toHaveLength(1);
  });

  it("holds back a write that puts the tag on, which then finds none", async () => {
    const id = await insertTag(db, "wyjazd A");
    const transactionId = await insertTransaction(await insertAccount(db));
    let added: ReturnType<typeof addTransactionTag> | undefined;
    await db.transaction(async (tx) => {
      await tx.delete(tags).where(eq(tags.id, id));
      added = addTransactionTag(db, { transactionId, tag: { id } });
      await oneWaiting();
    });
    expect(await added).toEqual({ ok: false, reason: "tag-not-found" });
    expect(await historyOf()).toEqual([]);
  });
});
