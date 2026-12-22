import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { transactions, transactionTags } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertTag } from "@/lib/db/test-rows";
import { type AccountId, TagIdSchema, type TransactionId } from "@/lib/ids";
import { getTag, listTags, readTransactionTags } from "@/lib/tags/queries";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

async function insertTransaction(accountId: AccountId): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate: "2026-03-15", amountMinor: -100n, origin: "manual" })
    .returning({ id: transactions.id });
  return row.id;
}

/** Two tagged transactions and one without tags: "łódka" on both, "Żaglówka" on the first. */
async function setUp() {
  const account = await insertAccount(db);
  const first = await insertTransaction(account);
  const second = await insertTransaction(account);
  const untagged = await insertTransaction(account);
  const sail = await insertTag(db, "Żaglówka", "tag_1");
  const boat = await insertTag(db, "łódka", "tag_2");
  const summer = await insertTag(db, "lato", "tag_3");
  await db.insert(transactionTags).values([
    { transactionId: first, tagId: sail },
    { transactionId: first, tagId: boat },
    { transactionId: second, tagId: boat },
  ]);
  return { first, second, untagged, sail, boat, summer };
}

describe("listTags and getTag", () => {
  it("give the tags with the number of their transactions, in Polish order", async () => {
    const { sail, boat, summer } = await setUp();
    const all = [
      { id: summer, name: "lato", color: "tag_3", transactionCount: 0 },
      { id: boat, name: "łódka", color: "tag_2", transactionCount: 2 },
      { id: sail, name: "Żaglówka", color: "tag_1", transactionCount: 1 },
    ];
    expect(await listTags(db)).toEqual(all);
    for (const tag of all) {
      expect(await getTag(db, tag.id)).toEqual(tag);
    }
  });

  it("give nothing where there is no tag", async () => {
    expect(await listTags(db)).toEqual([]);
    expect(
      await getTag(db, TagIdSchema.parse("0190a000-0000-7000-8000-0000000000f1")),
    ).toBeNull();
  });
});

describe("readTransactionTags", () => {
  it("gives the tags of each transaction asked for, in Polish order", async () => {
    const { first, second, untagged, sail, boat } = await setUp();
    const lodka = { id: boat, name: "łódka", color: "tag_2" };
    expect(await readTransactionTags(db, [first, second, untagged])).toEqual(
      new Map([
        [first, [lodka, { id: sail, name: "Żaglówka", color: "tag_1" }]],
        [second, [lodka]],
      ]),
    );
    expect(await readTransactionTags(db, [second])).toEqual(new Map([[second, [lodka]]]));
    expect(await readTransactionTags(db, [])).toEqual(new Map());
  });
});
