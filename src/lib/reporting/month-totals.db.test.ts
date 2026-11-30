import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  accounts,
  categories,
  possibleDuplicates,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";
import { type Month, monthLastDay } from "@/lib/reporting/month";
import {
  countTransactionsWithPossibleDuplicate,
  emptyMonthTotals,
  listReportingCurrencies,
  type MonthTotals,
  monthTotals,
  type ReportingView,
} from "@/lib/reporting/month-totals";
import { listTransactions } from "@/lib/transactions/queries";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

/** Makes category names and positions unique within a test. */
let categoryCount = 0;

beforeEach(async () => {
  await truncateTables(pool);
  categoryCount = 0;
});

afterAll(async () => {
  await pool.end();
});

type Account = typeof accounts.$inferInsert;
type Category = typeof categories.$inferSelect;
type NewTransaction = Omit<typeof transactions.$inferInsert, "accountId" | "amountMinor">;
type NewPart = Omit<typeof transactionParts.$inferInsert, "transactionId">;

async function insertAccount(values: Partial<Account> = {}): Promise<AccountId> {
  const [row] = await db
    .insert(accounts)
    .values({ name: "bank 1", type: "bank", currency: "PLN", reportingScope: "personal", ...values })
    .returning({ id: accounts.id });
  return row.id;
}

/** A category with a unique name and position, under `parentId` when given. */
async function insertCategory(kind: Category["kind"], parentId?: CategoryId): Promise<CategoryId> {
  categoryCount += 1;
  const [row] = await db
    .insert(categories)
    .values({ name: `Kategoria ${categoryCount}`, kind, parentId, position: categoryCount })
    .returning({ id: categories.id });
  return row.id;
}

/** An approved part in `categoryId`. */
function part(
  categoryId: CategoryId,
  amountMinor: bigint,
  values: Partial<NewPart> = {},
): NewPart {
  return { categoryId, amountMinor, approved: true, ...values };
}

/** Inserts one transaction, booked on 2026-03-15 unless given, with its parts. */
async function insertTransaction(
  accountId: AccountId,
  amountMinor: bigint,
  parts: NewPart[] = [],
  values: Partial<NewTransaction> = {},
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, amountMinor, bookingDate: "2026-03-15", ...values })
    .returning({ id: transactions.id });
  for (const partValues of parts) {
    await db.insert(transactionParts).values({ transactionId: row.id, ...partValues });
  }
  return row.id;
}

/** An approved transaction of one part for the whole amount. */
async function insertApproved(
  accountId: AccountId,
  categoryId: CategoryId,
  amountMinor: bigint,
  values: Partial<NewTransaction> = {},
  partValues: Partial<NewPart> = {},
): Promise<TransactionId> {
  return insertTransaction(accountId, amountMinor, [part(categoryId, amountMinor, partValues)], values);
}

async function insertPair(first: TransactionId, second: TransactionId): Promise<void> {
  await db
    .insert(possibleDuplicates)
    .values({ firstTransactionId: first, secondTransactionId: second, dayDifference: 1 });
}

/** The only row of the selection; fails when there is none or more. */
async function totalsOf(
  view: ReportingView = "personal",
  month = "2026-03",
  currency = "PLN",
): Promise<MonthTotals> {
  const rows = await monthTotals(db, { month, currency, view });
  expect(rows).toHaveLength(1);
  return rows[0];
}

/** Expected totals: the empty totals of the selection with the given fields. */
function expected(
  fields: Partial<MonthTotals>,
  view: ReportingView = "personal",
  month = "2026-03",
  currency = "PLN",
): MonthTotals {
  return { ...emptyMonthTotals(view, month, currency), ...fields };
}

describe("monthTotals", () => {
  it("adds only approved transactions and only counts the others", async () => {
    const account = await insertAccount();
    const expense = await insertCategory("expense");
    await insertApproved(account, expense, -1000n);
    // One of two parts not approved.
    await insertTransaction(account, -500n, [
      part(expense, -300n),
      part(expense, -200n, { approved: false }),
    ]);
    // Approved part that does not cover the amount.
    await insertTransaction(account, -400n, [part(expense, -399n)]);
    // No parts.
    await insertTransaction(account, 700n);

    expect(await totalsOf()).toEqual(
      expected({
        expense: 1000n,
        expenseWithoutBusinessTax: 1000n,
        expenseWithoutBusinessTaxAndSavings: 1000n,
        net: -1000n,
        pendingAmountMinor: -500n - 400n + 700n,
        transactionCount: 4,
        approvedCount: 1,
        needsReviewCount: 2,
        unclassifiedCount: 1,
        approvedBps: 2500,
      }),
    );
  });

  it("lowers expense by a refund, below zero when the refunds outweigh", async () => {
    const account = await insertAccount();
    const expense = await insertCategory("expense");
    await insertApproved(account, expense, -1000n);
    await insertApproved(account, expense, 300n);
    await insertApproved(account, expense, 250n, { bookingDate: "2026-04-10" });

    expect(await totalsOf()).toMatchObject({ expense: 700n, net: -700n, approvedCount: 2 });
    expect(await totalsOf("personal", "2026-04")).toEqual(
      expected(
        {
          expense: -250n,
          expenseWithoutBusinessTax: -250n,
          expenseWithoutBusinessTaxAndSavings: -250n,
          net: 250n,
          transactionCount: 1,
          approvedCount: 1,
        },
        "personal",
        "2026-04",
      ),
    );
  });

  it("adds no amount for a transfer but counts the transaction", async () => {
    const account = await insertAccount();
    const transfer = await insertCategory("transfer");
    const expense = await insertCategory("expense");
    await insertApproved(account, transfer, -2000n);
    await insertApproved(account, transfer, 1500n, {}, { reportingClass: "business_tax" });
    await insertApproved(account, expense, -100n);

    expect(await totalsOf()).toEqual(
      expected({
        expense: 100n,
        expenseWithoutBusinessTax: 100n,
        expenseWithoutBusinessTaxAndSavings: 100n,
        net: -100n,
        transactionCount: 3,
        approvedCount: 3,
      }),
    );
  });

  it("puts a mixed part into income or expense by its sign, with its class in the subsets", async () => {
    const account = await insertAccount();
    const mixed = await insertCategory("mixed");
    await insertApproved(account, mixed, 800n);
    await insertApproved(account, mixed, -300n, {}, { reportingClass: "business_tax" });
    await insertApproved(account, mixed, -200n, {}, { reportingClass: "savings_investment" });
    await insertApproved(account, mixed, 0n);

    expect(await totalsOf()).toEqual(
      expected({
        income: 800n,
        expense: 500n,
        businessTax: 300n,
        savingsInvestment: 200n,
        expenseWithoutBusinessTax: 200n,
        expenseWithoutBusinessTaxAndSavings: 0n,
        net: 300n,
        transactionCount: 4,
        approvedCount: 4,
      }),
    );
  });

  it("takes business tax and savings out of expense, and keeps business expense in it", async () => {
    const account = await insertAccount();
    const expense = await insertCategory("expense");
    await insertApproved(account, expense, -1000n, {}, { reportingClass: "business_tax" });
    await insertApproved(account, expense, -600n, {}, { reportingClass: "savings_investment" });
    await insertApproved(account, expense, -400n, {}, { reportingClass: "business_expense" });
    // One transaction split into a standard and a business tax part.
    await insertTransaction(account, -350n, [
      part(expense, -250n),
      part(expense, -100n, { reportingClass: "business_tax" }),
    ]);

    expect(await totalsOf()).toEqual(
      expected({
        expense: 2350n,
        businessTax: 1100n,
        savingsInvestment: 600n,
        expenseWithoutBusinessTax: 1250n,
        expenseWithoutBusinessTaxAndSavings: 650n,
        net: -2350n,
        transactionCount: 4,
        approvedCount: 4,
      }),
    );
  });

  it("ignores the class of a part counted as income", async () => {
    const account = await insertAccount();
    const income = await insertCategory("income");
    const mixed = await insertCategory("mixed");
    await insertApproved(account, income, 5000n, {}, { reportingClass: "business_tax" });
    await insertApproved(account, mixed, 2000n, {}, { reportingClass: "savings_investment" });

    expect(await totalsOf()).toEqual(
      expected({ income: 7000n, net: 7000n, transactionCount: 2, approvedCount: 2 }),
    );
  });

  it("goes by the kind of the part's own category, not of its root", async () => {
    const account = await insertAccount();
    const incomeRoot = await insertCategory("income");
    const expenseChild = await insertCategory("expense", incomeRoot);
    const expenseRoot = await insertCategory("expense");
    const incomeChild = await insertCategory("income", expenseRoot);
    await insertApproved(account, expenseChild, -900n);
    await insertApproved(account, incomeChild, 400n);

    expect(await totalsOf()).toEqual(
      expected({
        income: 400n,
        expense: 900n,
        expenseWithoutBusinessTax: 900n,
        expenseWithoutBusinessTaxAndSavings: 900n,
        net: -500n,
        transactionCount: 2,
        approvedCount: 2,
      }),
    );
  });

  it("places a transaction by its scope override, and leaves excluded ones out of every view", async () => {
    const personal = await insertAccount({ name: "bank 1", reportingScope: "personal" });
    const business = await insertAccount({ name: "bank 2", reportingScope: "business" });
    const excluded = await insertAccount({ name: "bank 3", reportingScope: "excluded" });
    const expense = await insertCategory("expense");
    await insertApproved(personal, expense, -100n);
    await insertApproved(personal, expense, -200n, { reportingScopeOverride: "business" });
    await insertApproved(business, expense, -400n, { reportingScopeOverride: "personal" });
    await insertApproved(business, expense, -800n);
    await insertApproved(excluded, expense, -1600n);
    await insertApproved(personal, expense, -3200n, { reportingScopeOverride: "excluded" });
    await insertApproved(excluded, expense, -6400n, { reportingScopeOverride: "personal" });

    const rows = await monthTotals(db, { month: "2026-03", currency: "PLN" });
    expect(rows.map((row) => [row.view, row.expense, row.transactionCount])).toEqual([
      ["all", 7900n, 5],
      ["personal", 6900n, 3],
      ["business", 1000n, 2],
    ]);
  });

  it("keeps currencies apart", async () => {
    const pln = await insertAccount({ name: "bank 1", currency: "PLN" });
    const eur = await insertAccount({ name: "bank 2", currency: "EUR" });
    const expense = await insertCategory("expense");
    await insertApproved(pln, expense, -100n);
    await insertApproved(eur, expense, -250n);
    await insertTransaction(eur, -50n);

    const rows = await monthTotals(db, { month: "2026-03", view: "personal" });
    expect(rows.map((row) => [row.currency, row.expense, row.transactionCount])).toEqual([
      ["EUR", 250n, 2],
      ["PLN", 100n, 1],
    ]);
  });

  it("places a transaction by its booking date, whatever its operation date", async () => {
    const account = await insertAccount();
    const expense = await insertCategory("expense");
    await insertApproved(account, expense, -100n, {
      bookingDate: "2026-03-31",
      operationDate: "2026-04-02",
    });
    await insertApproved(account, expense, -200n, {
      bookingDate: "2026-04-01",
      operationDate: "2026-03-30",
    });
    await insertApproved(account, expense, -400n, { bookingDate: "2026-02-28" });
    await insertApproved(account, expense, -800n, { bookingDate: "2026-03-01" });

    expect(await totalsOf("personal", "2026-03")).toMatchObject({
      expense: 900n,
      transactionCount: 2,
    });
    expect(await totalsOf("personal", "2026-04")).toMatchObject({
      expense: 200n,
      transactionCount: 1,
    });
    expect(await totalsOf("personal", "2026-02")).toMatchObject({
      expense: 400n,
      transactionCount: 1,
    });
  });

  it("rounds the approved share down", async () => {
    const account = await insertAccount();
    const expense = await insertCategory("expense");
    await insertApproved(account, expense, -100n);
    await insertApproved(account, expense, -100n);
    await insertTransaction(account, -100n);

    expect(await totalsOf()).toMatchObject({
      transactionCount: 3,
      approvedCount: 2,
      unclassifiedCount: 1,
      approvedBps: 6666,
    });
  });

  it("gives no row for a selection without transactions", async () => {
    const account = await insertAccount();
    const expense = await insertCategory("expense");
    await insertApproved(account, expense, -100n);

    expect(await monthTotals(db, { month: "2026-04", currency: "PLN", view: "personal" })).toEqual(
      [],
    );
    expect(await monthTotals(db, { month: "2026-03", currency: "EUR", view: "personal" })).toEqual(
      [],
    );
    expect(await monthTotals(db, { month: "2026-03", currency: "PLN", view: "business" })).toEqual(
      [],
    );
    expect(emptyMonthTotals("business", "2026-03", "EUR")).toEqual({
      view: "business",
      month: "2026-03",
      currency: "EUR",
      income: 0n,
      expense: 0n,
      businessTax: 0n,
      savingsInvestment: 0n,
      expenseWithoutBusinessTax: 0n,
      expenseWithoutBusinessTaxAndSavings: 0n,
      net: 0n,
      pendingAmountMinor: 0n,
      transactionCount: 0,
      approvedCount: 0,
      needsReviewCount: 0,
      unclassifiedCount: 0,
      approvedBps: 10_000,
    });
  });

  it("sums exactly beyond the safe integer range and beyond a single bigint", async () => {
    const account = await insertAccount();
    const income = await insertCategory("income");
    const expense = await insertCategory("expense");
    // 2^53 + 1 cannot be held by a number; two times 6e18 + 1 overflow a bigint column.
    await insertApproved(account, income, 6_000_000_000_000_000_001n);
    await insertApproved(account, income, 6_000_000_000_000_000_001n);
    await insertApproved(account, expense, -9_007_199_254_740_993n);
    await insertTransaction(account, -9_007_199_254_740_993n);
    await insertTransaction(account, -9_007_199_254_740_995n);

    expect(await totalsOf()).toMatchObject({
      income: 12_000_000_000_000_000_002n,
      expense: 9_007_199_254_740_993n,
      net: 11_990_992_800_745_259_009n,
      pendingAmountMinor: -18_014_398_509_481_988n,
    });
  });

  it("orders rows by view, then month, then currency", async () => {
    const personalPln = await insertAccount({ name: "bank 1", currency: "PLN" });
    const personalEur = await insertAccount({ name: "bank 2", currency: "EUR" });
    const businessPln = await insertAccount({
      name: "bank 3",
      currency: "PLN",
      reportingScope: "business",
    });
    const businessEur = await insertAccount({
      name: "bank 4",
      currency: "EUR",
      reportingScope: "business",
    });
    await insertTransaction(personalPln, -1n, [], { bookingDate: "2026-04-02" });
    await insertTransaction(businessEur, -1n, [], { bookingDate: "2026-03-05" });
    await insertTransaction(personalEur, -1n, [], { bookingDate: "2026-03-20" });
    await insertTransaction(businessPln, -1n, [], { bookingDate: "2026-03-07" });
    await insertTransaction(personalPln, -1n, [], { bookingDate: "2025-12-31" });

    const rows = await monthTotals(db);
    expect(rows.map((row) => [row.view, row.month, row.currency])).toEqual([
      ["all", "2025-12", "PLN"],
      ["all", "2026-03", "EUR"],
      ["all", "2026-03", "PLN"],
      ["all", "2026-04", "PLN"],
      ["personal", "2025-12", "PLN"],
      ["personal", "2026-03", "EUR"],
      ["personal", "2026-04", "PLN"],
      ["business", "2026-03", "EUR"],
      ["business", "2026-03", "PLN"],
    ]);
    expect(rows.find((row) => row.view === "all" && row.month === "2026-03" && row.currency === "EUR"))
      .toMatchObject({ transactionCount: 2, unclassifiedCount: 2, approvedBps: 0 });
  });
});

describe("countTransactionsWithPossibleDuplicate", () => {
  /** The count, checked against the total of the list filtered the same way. */
  async function count(
    month: Month,
    view: ReportingView = "personal",
    currency = "PLN",
  ): Promise<number> {
    const counted = await countTransactionsWithPossibleDuplicate(db, { month, currency, view });
    const { total } = await listTransactions(
      db,
      { from: `${month}-01`, to: monthLastDay(month), currency, scope: view, duplicates: true },
      1,
    );
    expect(counted, `${month} ${view} ${currency}`).toBe(total);
    return counted;
  }

  it("counts both transactions of a pair within the month", async () => {
    const account = await insertAccount();
    await insertPair(
      await insertTransaction(account, -500n, [], { bookingDate: "2026-03-02" }),
      await insertTransaction(account, -500n, [], { bookingDate: "2026-03-03" }),
    );
    // Not in a pair.
    await insertTransaction(account, -500n, [], { bookingDate: "2026-03-04" });

    expect(await count("2026-03")).toBe(2);
    expect(await count("2026-03", "all")).toBe(2);
  });

  it("counts a pair across a month boundary once in each month", async () => {
    const account = await insertAccount();
    const first = await insertTransaction(account, -500n, [], { bookingDate: "2026-03-31" });
    const second = await insertTransaction(account, -500n, [], { bookingDate: "2026-04-01" });
    await insertPair(first, second);

    expect(await count("2026-03")).toBe(1);
    expect(await count("2026-04")).toBe(1);
    expect(await count("2026-03", "all")).toBe(1);
    expect(await count("2026-05")).toBe(0);
    expect(await count("2026-03", "business")).toBe(0);
    expect(await count("2026-03", "personal", "EUR")).toBe(0);
  });

  it("counts a transaction in two pairs once", async () => {
    const account = await insertAccount();
    const shared = await insertTransaction(account, -500n);
    const before = await insertTransaction(account, -500n, [], { bookingDate: "2026-02-27" });
    const after = await insertTransaction(account, -500n, [], { bookingDate: "2026-04-02" });
    await insertPair(shared, before);
    await insertPair(after, shared);

    expect(await count("2026-03")).toBe(1);
    expect(await count("2026-02")).toBe(1);
    expect(await count("2026-04")).toBe(1);
  });

  it("places each transaction in its own view and currency, as the list does", async () => {
    const personal = await insertAccount({ name: "bank 1", reportingScope: "personal" });
    const business = await insertAccount({ name: "bank 2", reportingScope: "business" });
    const excluded = await insertAccount({ name: "bank 3", reportingScope: "excluded" });
    const personalEur = await insertAccount({ name: "bank 4", currency: "EUR" });
    // Across views: the second one moved to business by its override.
    await insertPair(
      await insertTransaction(personal, -700n),
      await insertTransaction(personal, -700n, [], { reportingScopeOverride: "business" }),
    );
    // Both in personal.
    await insertPair(
      await insertTransaction(personal, -300n),
      await insertTransaction(personal, -300n),
    );
    // Both excluded, by account and by override.
    await insertPair(
      await insertTransaction(excluded, -900n),
      await insertTransaction(business, -900n, [], { reportingScopeOverride: "excluded" }),
    );
    // Across currencies.
    await insertPair(
      await insertTransaction(personal, -400n),
      await insertTransaction(personalEur, -400n),
    );

    expect(await count("2026-03", "personal")).toBe(4);
    expect(await count("2026-03", "business")).toBe(1);
    expect(await count("2026-03", "all")).toBe(5);
    expect(await count("2026-03", "personal", "EUR")).toBe(1);
    expect(await count("2026-03", "business", "EUR")).toBe(0);
  });
});

describe("listReportingCurrencies", () => {
  it("lists the currency of every account once, alphabetically, excluded accounts too", async () => {
    expect(await listReportingCurrencies(db)).toEqual([]);

    await insertAccount({ name: "bank 1", currency: "PLN" });
    await insertAccount({ name: "bank 2", currency: "USD", reportingScope: "excluded" });
    await insertAccount({ name: "bank 3", currency: "EUR", reportingScope: "business" });
    await insertAccount({ name: "bank 4", currency: "PLN", reportingScope: "business" });

    expect(await listReportingCurrencies(db)).toEqual(["EUR", "PLN", "USD"]);
  });
});
