import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { accounts, categories, transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";
import { type ClassifiedPart, classificationState } from "@/lib/transactions/classification-state";
import { CLASSIFICATION_STATE_CASES } from "@/lib/transactions/classification-state-cases";
import { classificationStates } from "@/lib/transactions/classification-state-sql";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

async function insertAccount(): Promise<AccountId> {
  const [row] = await db
    .insert(accounts)
    .values({ name: "bank 1", type: "bank", currency: "PLN", reportingScope: "personal" })
    .returning({ id: accounts.id });
  return row.id;
}

async function insertCategory(): Promise<CategoryId> {
  const [row] = await db
    .insert(categories)
    .values({ name: "Kategoria A", kind: "expense", position: 0 })
    .returning({ id: categories.id });
  return row.id;
}

/** Inserts one transaction with the given parts, all in one category. */
async function insertTransaction(
  accountId: AccountId,
  categoryId: CategoryId,
  amountMinor: bigint,
  parts: readonly ClassifiedPart[],
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate: "2026-03-01", amountMinor })
    .returning({ id: transactions.id });
  for (const part of parts) {
    await db.insert(transactionParts).values({ transactionId: row.id, categoryId, ...part });
  }
  return row.id;
}

describe("classificationStates", () => {
  it.each(CLASSIFICATION_STATE_CASES)(
    "agrees with classificationState: $name",
    async ({ amountMinor, parts, expected }) => {
      const account = await insertAccount();
      const category = await insertCategory();
      const id = await insertTransaction(account, category, amountMinor, parts);

      const rows = await db
        .select({ state: classificationStates.state })
        .from(classificationStates)
        .where(eq(classificationStates.transactionId, id));

      expect(rows).toEqual([{ state: expected }]);
      expect(rows[0].state).toBe(classificationState(amountMinor, parts));
    },
  );

  it("gives exactly one row per transaction, with several parts and with none", async () => {
    const account = await insertAccount();
    const category = await insertCategory();
    const several = await insertTransaction(account, category, -3000n, [
      { amountMinor: -1000n, approved: true },
      { amountMinor: -1000n, approved: true },
      { amountMinor: -1000n, approved: true },
    ]);
    const none = await insertTransaction(account, category, -500n, []);
    const one = await insertTransaction(account, category, 700n, [
      { amountMinor: 700n, approved: false },
    ]);

    const rows = await db
      .select({
        transactionId: classificationStates.transactionId,
        state: classificationStates.state,
      })
      .from(classificationStates);

    expect(rows).toHaveLength(3);
    expect(rows).toEqual(
      expect.arrayContaining([
        { transactionId: several, state: "approved" },
        { transactionId: none, state: "unclassified" },
        { transactionId: one, state: "needs_review" },
      ]),
    );
  });

  it("joins into a query on transactions", async () => {
    const account = await insertAccount();
    const category = await insertCategory();
    const id = await insertTransaction(account, category, -1250n, [
      { amountMinor: -1250n, approved: true },
    ]);

    const rows = await db
      .select({ id: transactions.id, state: classificationStates.state })
      .from(transactions)
      .innerJoin(classificationStates, eq(classificationStates.transactionId, transactions.id));

    expect(rows).toEqual([{ id, state: "approved" }]);
  });
});
