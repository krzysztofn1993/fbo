import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import {
  insertAccount,
  insertRootCategory,
  insertSubcategory,
  refundsCategoryId,
} from "@/lib/db/test-rows";
import type { AccountId, CategoryId } from "@/lib/ids";
import type { Month } from "@/lib/reporting/month";
import type { ReportingView } from "@/lib/reporting/month-totals";
import { listTransactions } from "@/lib/transactions/queries";
import { countRefundCandidates } from "@/lib/transactions/refund-candidates";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

type NewTransaction = Omit<typeof transactions.$inferInsert, "accountId" | "amountMinor">;
type NewPart = { categoryId: CategoryId; amountMinor: bigint; approved?: boolean; label?: string };

/** Inserts one transaction, booked on 2026-03-15 unless given, with its parts. */
async function insertTransaction(
  accountId: AccountId,
  amountMinor: bigint,
  parts: NewPart[],
  values: Partial<NewTransaction> = {},
): Promise<void> {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId,
      amountMinor,
      bookingDate: "2026-03-15",
      origin: "legacy_migration",
      ...values,
    })
    .returning({ id: transactions.id });
  for (const part of parts) {
    await db
      .insert(transactionParts)
      .values({ transactionId: row.id, approved: true, ...part });
  }
}

/** The last day of each month the tests count to, worked out by hand. */
const LAST_DAYS: Record<Month, string> = {
  "2025-12": "2025-12-31",
  "2026-01": "2026-01-31",
  "2026-02": "2026-02-28",
  "2026-03": "2026-03-31",
  "2026-04": "2026-04-30",
  "2026-12": "2026-12-31",
  "2027-01": "2027-01-31",
};

/**
 * The count of the selection, checked against the total of the list with the
 * filter "income-in-expense" over the same dates, currency and view.
 */
async function count(
  fromMonth: Month,
  toMonth: Month,
  view: ReportingView = "all",
  currency = "PLN",
): Promise<number> {
  const counted = await countRefundCandidates(db, { fromMonth, toMonth, currency, view });
  const { total } = await listTransactions(
    db,
    {
      from: `${fromMonth}-01`,
      to: LAST_DAYS[toMonth],
      currency,
      scope: view,
      attention: "income-in-expense",
    },
    1,
  );
  expect(counted, `${fromMonth}…${toMonth} ${view} ${currency}`).toBe(total);
  return counted;
}

describe("countRefundCandidates", () => {
  it("counts as the list does: a positive part in an expense category", async () => {
    const personal = await insertAccount(db, { name: "bank 1" });
    const business = await insertAccount(db, { name: "bank 2", reportingScope: "business" });
    const euro = await insertAccount(db, { name: "bank 3", currency: "EUR" });
    const expense = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    const expenseChild = await insertSubcategory(db, expense, {
      name: "Podkategoria 1",
      kind: "expense",
    });
    const income = await insertRootCategory(db, { name: "Kategoria 2", kind: "income" });
    const refunds = await refundsCategoryId(db);

    // Counted: approved or not, on a root or a subcategory, alone or in a split.
    await insertTransaction(personal, 300n, [{ categoryId: expense, amountMinor: 300n }]);
    await insertTransaction(personal, 200n, [
      { categoryId: expenseChild, amountMinor: 200n, approved: false },
    ]);
    await insertTransaction(personal, -100n, [
      { categoryId: expense, amountMinor: -400n },
      { categoryId: expenseChild, amountMinor: 300n },
    ]);
    await insertTransaction(business, 500n, [{ categoryId: expense, amountMinor: 500n }]);
    // Another month, currency or view.
    await insertTransaction(personal, 150n, [{ categoryId: expense, amountMinor: 150n }], {
      bookingDate: "2026-04-01",
    });
    await insertTransaction(euro, 150n, [{ categoryId: expense, amountMinor: 150n }]);
    await insertTransaction(personal, 150n, [{ categoryId: expense, amountMinor: 150n }], {
      reportingScopeOverride: "excluded",
    });
    // Not counted: an expense, income, a refund in the refunds category, no parts.
    await insertTransaction(personal, -700n, [{ categoryId: expense, amountMinor: -700n }]);
    await insertTransaction(personal, 900n, [{ categoryId: income, amountMinor: 900n }]);
    await insertTransaction(personal, 250n, [
      { categoryId: refunds, amountMinor: 250n, label: "Zwrot 1" },
    ]);
    await insertTransaction(personal, 600n, []);

    // The month.
    expect(await count("2026-03", "2026-03")).toBe(4);
    expect(await count("2026-03", "2026-03", "personal")).toBe(3);
    expect(await count("2026-03", "2026-03", "business")).toBe(1);
    expect(await count("2026-03", "2026-03", "all", "EUR")).toBe(1);
    expect(await count("2026-04", "2026-04")).toBe(1);
    expect(await count("2026-02", "2026-02")).toBe(0);
    // The year.
    expect(await count("2026-01", "2026-12")).toBe(5);
    expect(await count("2026-01", "2026-12", "personal")).toBe(4);
    expect(await count("2025-12", "2025-12")).toBe(0);
  });

  it("takes the first and the last day of the months, booking dates only", async () => {
    const account = await insertAccount(db);
    const expense = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    const refund = [{ categoryId: expense, amountMinor: 100n }];
    await insertTransaction(account, 100n, refund, { bookingDate: "2025-12-31" });
    await insertTransaction(account, 100n, refund, { bookingDate: "2026-01-01" });
    await insertTransaction(account, 100n, refund, {
      bookingDate: "2026-02-28",
      operationDate: "2026-03-01",
    });
    await insertTransaction(account, 100n, refund, { bookingDate: "2026-12-31" });
    await insertTransaction(account, 100n, refund, { bookingDate: "2027-01-01" });

    expect(await count("2026-01", "2026-01")).toBe(1);
    expect(await count("2026-02", "2026-02")).toBe(1);
    expect(await count("2026-03", "2026-03")).toBe(0);
    expect(await count("2026-12", "2026-12")).toBe(1);
    expect(await count("2026-01", "2026-12")).toBe(3);
    expect(await count("2025-12", "2027-01")).toBe(5);
  });
});
