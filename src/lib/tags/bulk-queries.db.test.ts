import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { transactions, transactionTags } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertTag } from "@/lib/db/test-rows";
import { type AccountId, type TransactionId, TransactionIdSchema } from "@/lib/ids";
import { readSelectionTagCounts } from "@/lib/tags/bulk-queries";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

const missing = TransactionIdSchema.parse("0190a000-0000-7000-8000-0000000000d1");

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

async function insertTransaction(accountId: AccountId, description: string): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate: "2026-03-15", amountMinor: -100n, description, origin: "manual" })
    .returning({ id: transactions.id });
  return row.id;
}

/** "wyjazd A" on both "nocleg" transactions and on "zakupy", "remont" on the first, "lato" on none. */
async function setUp() {
  const account = await insertAccount(db);
  const first = await insertTransaction(account, "nocleg 1");
  const second = await insertTransaction(account, "nocleg 2");
  const other = await insertTransaction(account, "zakupy");
  const untagged = await insertTransaction(account, "obiad");
  const trip = await insertTag(db, "wyjazd A", "tag_1");
  const repair = await insertTag(db, "remont", "tag_2");
  await insertTag(db, "lato", "tag_3");
  await db.insert(transactionTags).values([
    { transactionId: first, tagId: trip },
    { transactionId: first, tagId: repair },
    { transactionId: second, tagId: trip },
    { transactionId: other, tagId: trip },
  ]);
  return { first, second, other, untagged, trip, repair };
}

describe("readSelectionTagCounts", () => {
  it("counts the chosen transactions and those of them with each tag", async () => {
    const { first, untagged, trip, repair } = await setUp();
    expect(await readSelectionTagCounts(db, { ids: [first, untagged] })).toEqual({
      total: 2,
      byTag: new Map([
        [trip, 1],
        [repair, 1],
      ]),
    });
    expect(await readSelectionTagCounts(db, { ids: [untagged] })).toEqual({
      total: 1,
      byTag: new Map(),
    });
  });

  it("counts every transaction of the filters", async () => {
    const { trip, repair } = await setUp();
    expect(await readSelectionTagCounts(db, { filters: { q: "nocleg" } })).toEqual({
      total: 2,
      byTag: new Map([
        [trip, 2],
        [repair, 1],
      ]),
    });
    // By a tag: the transactions count once, with their other tags too.
    expect(await readSelectionTagCounts(db, { filters: { tags: [repair, trip] } })).toEqual({
      total: 3,
      byTag: new Map([
        [trip, 3],
        [repair, 1],
      ]),
    });
  });

  it("leaves out an ID no transaction has, and counts nothing for no transaction", async () => {
    const { second, trip } = await setUp();
    expect(await readSelectionTagCounts(db, { ids: [second, missing] })).toEqual({
      total: 1,
      byTag: new Map([[trip, 1]]),
    });
    for (const selection of [{ ids: [] }, { ids: [missing] }, { filters: { q: "nic takiego" } }]) {
      expect(await readSelectionTagCounts(db, selection)).toEqual({ total: 0, byTag: new Map() });
    }
  });
});
