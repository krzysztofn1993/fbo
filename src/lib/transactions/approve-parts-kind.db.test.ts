// `approveParts` takes the kind of its history entry from the parts before and
// after it (`classificationEntryKind`), as `approveCategory` does, and writes
// nothing when they are the same. No transaction reaches that today: the rule
// of the approval (`approveAsIsProblem`) lets only a transaction that needs
// review through. So this file lets the rule pass an approved transaction,
// with a mock of its module, which is why it is apart from
// `classification-write.db.test.ts`.

import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  accounts,
  categories,
  historyEntries,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { approveParts } from "@/lib/transactions/classification-write";

// The real rule, except that it lets an approved transaction through.
vi.mock("@/lib/transactions/classification-approval", async (importOriginal) => {
  type Rule = typeof import("@/lib/transactions/classification-approval");
  const actual = await importOriginal<Rule>();
  return { ...actual, approveAsIsProblem: () => null };
});

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

async function versionOf(id: (typeof transactions.$inferSelect)["id"]): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

describe("approveParts", () => {
  it("writes nothing and appends no entry when the parts are approved already", async () => {
    const [account] = await db
      .insert(accounts)
      .values({ name: "bank 1", type: "bank", currency: "PLN", reportingScope: "personal" })
      .returning({ id: accounts.id });
    const [category] = await db
      .insert(categories)
      .values({ name: "Kategoria 1", kind: "expense", position: 1 })
      .returning({ id: categories.id });
    const [transaction] = await db
      .insert(transactions)
      .values({ accountId: account.id, amountMinor: -1250n, bookingDate: "2026-03-15" })
      .returning({ id: transactions.id });
    await db.insert(transactionParts).values({
      transactionId: transaction.id,
      categoryId: category.id,
      amountMinor: -1250n,
      approved: true,
    });
    const version = await versionOf(transaction.id);

    expect(await approveParts(db, { transactionId: transaction.id, version })).toEqual({
      ok: true,
      changed: false,
    });
    expect(await versionOf(transaction.id)).toBe(version);
    expect(await db.select().from(historyEntries)).toEqual([]);
  });
});
