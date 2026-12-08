import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { UNLABELED_PART_LABEL } from "@/lib/catalog/labels";
import { transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";
import {
  type CategoryMonthTotal,
  type CategoryTotalsFilter,
  categoryMonthTotals,
  type MatrixSide,
} from "@/lib/reporting/category-totals";
import type { Month } from "@/lib/reporting/month";
import { monthTotals, REPORTING_VIEWS } from "@/lib/reporting/month-totals";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

type NewTransaction = Omit<typeof transactions.$inferInsert, "accountId" | "amountMinor">;
type NewPart = Omit<typeof transactionParts.$inferInsert, "transactionId">;

/** An approved part in `categoryId`. */
function part(
  categoryId: CategoryId,
  amountMinor: bigint,
  values: Partial<NewPart> = {},
): NewPart {
  return { categoryId, amountMinor, approved: true, ...values };
}

/**
 * Inserts one transaction for the sum of its parts, booked on 2026-03-15
 * unless given; approved when every part is.
 */
async function insertTransaction(
  accountId: AccountId,
  parts: NewPart[],
  values: Partial<NewTransaction> = {},
): Promise<TransactionId> {
  const amountMinor = parts.reduce((sum, { amountMinor }) => sum + amountMinor, 0n);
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
  for (const partValues of parts) {
    await db.insert(transactionParts).values({ transactionId: row.id, ...partValues });
  }
  return row.id;
}

const filter: CategoryTotalsFilter = {
  fromMonth: "2026-01",
  toMonth: "2026-03",
  currency: "PLN",
  view: "personal",
};

/** The totals of `filter` with `changes`. */
async function totals(changes: Partial<CategoryTotalsFilter> = {}): Promise<CategoryMonthTotal[]> {
  return categoryMonthTotals(db, { ...filter, ...changes });
}

/** The sum of the totals of one side and month. */
function columnSum(rows: readonly CategoryMonthTotal[], side: MatrixSide, month: Month): bigint {
  return rows
    .filter((row) => row.side === side && row.month === month)
    .reduce((sum, row) => sum + row.amountMinor, 0n);
}

describe("categoryMonthTotals", () => {
  it("adds up, in each view and month, to the income and expense of the month totals", async () => {
    const personal = await insertAccount(db, { name: "bank 1", reportingScope: "personal" });
    const business = await insertAccount(db, { name: "bank 2", reportingScope: "business" });
    const excluded = await insertAccount(db, { name: "bank 3", reportingScope: "excluded" });
    const euro = await insertAccount(db, { name: "bank 4", currency: "EUR" });

    const salary = await insertRootCategory(db, { name: "Kategoria 1", kind: "income" });
    const home = await insertRootCategory(db, { name: "Kategoria 2", kind: "expense" });
    const homeFood = await insertSubcategory(db, home, { name: "Kategoria 2a", kind: "expense" });
    // A subcategory of another kind than its root.
    const homeIncome = await insertSubcategory(db, home, { name: "Kategoria 2b", kind: "income" });
    const car = await insertRootCategory(db, {
      name: "Kategoria 3",
      kind: "expense",
      type: "labeled",
    });
    const transfer = await insertRootCategory(db, { name: "Kategoria 4", kind: "transfer" });

    for (const [index, month] of (["2026-01", "2026-02", "2026-03"] as const).entries()) {
      const bookingDate = `${month}-1${index}`;
      const step = BigInt(index + 1);
      await insertTransaction(personal, [part(salary, 10_000n * step)], { bookingDate });
      await insertTransaction(
        personal,
        [
          part(home, -100n * step),
          part(homeFood, -250n * step),
          part(homeIncome, 40n),
          part(car, -60n, { label: "Paliwo" }),
          part(transfer, -1000n),
        ],
        { bookingDate },
      );
      // A refund in an expense category, which lowers expense.
      await insertTransaction(personal, [part(homeFood, 500n)], { bookingDate });
      await insertTransaction(business, [part(car, -700n * step, { label: "Serwis" })], {
        bookingDate,
      });
      await insertTransaction(business, [part(salary, 3000n)], {
        bookingDate,
        reportingScopeOverride: "personal",
      });
      await insertTransaction(excluded, [part(home, -9000n)], { bookingDate });
      await insertTransaction(personal, [part(homeFood, -8000n)], {
        bookingDate,
        reportingScopeOverride: "excluded",
      });
      await insertTransaction(euro, [part(homeFood, -77n)], { bookingDate });
      // Not approved: one part not approved.
      await insertTransaction(personal, [part(home, -5n), part(home, -6n, { approved: false })], {
        bookingDate,
      });
    }

    for (const view of REPORTING_VIEWS) {
      const rows = await totals({ view });
      const months = await monthTotals(db, {
        fromMonth: filter.fromMonth,
        toMonth: filter.toMonth,
        currency: "PLN",
        view,
      });
      expect(months).toHaveLength(3);
      for (const month of months) {
        expect(columnSum(rows, "expense", month.month), `${view} ${month.month} expense`).toBe(
          month.expense,
        );
        expect(columnSum(rows, "income", month.month), `${view} ${month.month} income`).toBe(
          month.income,
        );
      }
    }

    // The income subcategory of an expense root counts as income under that root.
    const march = await totals({ fromMonth: "2026-03" });
    expect(march.filter((row) => row.categoryId === homeIncome)).toEqual([
      {
        side: "income",
        month: "2026-03",
        rootId: home,
        categoryId: homeIncome,
        labelKey: null,
        label: null,
        amountMinor: 40n,
      },
    ]);
    // The refund lowers the cell: 750 of expense less 500.
    expect(march.find((row) => row.categoryId === homeFood)?.amountMinor).toBe(250n);
    // Transfers, excluded and unapproved transactions add nothing.
    expect(march.some((row) => row.categoryId === transfer)).toBe(false);
    expect(march.find((row) => row.categoryId === home)?.amountMinor).toBe(300n);
  });

  it("gives a cell below zero when refunds outweigh the expense", async () => {
    const account = await insertAccount(db);
    const expense = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    await insertTransaction(account, [part(expense, -100n)]);
    await insertTransaction(account, [part(expense, 300n)]);

    expect(await totals()).toEqual([
      {
        side: "expense",
        month: "2026-03",
        rootId: expense,
        categoryId: expense,
        labelKey: null,
        label: null,
        amountMinor: -200n,
      },
    ]);
  });

  it("groups labels that differ in case as one, under one spelling in every month", async () => {
    const account = await insertAccount(db);
    const labeled = await insertRootCategory(db, {
      name: "Kategoria 1",
      kind: "expense",
      type: "labeled",
    });
    // A database before the spellings were unified: three spellings of one label.
    await insertTransaction(account, [part(labeled, -1n, { label: "etykieta ś" })], {
      bookingDate: "2026-01-05",
    });
    await insertTransaction(account, [part(labeled, -2n, { label: "Etykieta Ś" })], {
      bookingDate: "2026-02-05",
    });
    await insertTransaction(account, [part(labeled, -4n, { label: " ETYKIETA Ś" })], {
      bookingDate: "2026-02-06",
    });
    await insertTransaction(account, [part(labeled, -8n, { label: "Serwis" })]);

    const rows = await totals();
    const spellings = await db
      .select({ label: transactionParts.label })
      .from(transactionParts)
      .orderBy(transactionParts.label);
    // The lowest spelling as the database orders text, the same in every month.
    const lowest = spellings.map((row) => row.label).find((label) => label !== "Serwis");
    expect(
      rows.map(({ month, labelKey, label, amountMinor }) => [month, labelKey, label, amountMinor]),
    ).toEqual([
      ["2026-01", "etykieta ś", lowest, 1n],
      ["2026-02", "etykieta ś", lowest, 6n],
      ["2026-03", "serwis", "Serwis", 8n],
    ]);
  });

  it("counts a part without a label in a labeled category under the unlabeled label", async () => {
    const account = await insertAccount(db);
    const labeled = await insertRootCategory(db, {
      name: "Kategoria 1",
      kind: "expense",
      type: "labeled",
    });
    const standard = await insertRootCategory(db, { name: "Kategoria 2", kind: "expense" });
    await insertTransaction(account, [part(labeled, -1n)]);
    await insertTransaction(account, [part(labeled, -2n, { label: "  " })]);
    await insertTransaction(account, [part(labeled, -4n, { label: UNLABELED_PART_LABEL })]);
    // A label in a standard category is no label of the matrix.
    await insertTransaction(account, [part(standard, -8n, { label: "Etykieta" })]);

    const rows = await totals();
    expect(
      rows.map(({ categoryId, labelKey, label, amountMinor }) => [
        categoryId,
        labelKey,
        label,
        amountMinor,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [labeled, "bez etykiety", UNLABELED_PART_LABEL, 7n],
        [standard, null, null, 8n],
      ]),
    );
    expect(rows).toHaveLength(2);
  });

  it("keeps to the range of months and to the currency", async () => {
    const account = await insertAccount(db);
    const euro = await insertAccount(db, { name: "bank 2", currency: "EUR" });
    const income = await insertRootCategory(db, { name: "Kategoria 1", kind: "income" });
    await insertTransaction(account, [part(income, 1n)], { bookingDate: "2025-12-31" });
    await insertTransaction(account, [part(income, 2n)], { bookingDate: "2026-01-01" });
    await insertTransaction(account, [part(income, 4n)], { bookingDate: "2026-03-31" });
    await insertTransaction(account, [part(income, 8n)], { bookingDate: "2026-04-01" });
    await insertTransaction(euro, [part(income, 16n)], { bookingDate: "2026-02-01" });

    expect((await totals()).map((row) => [row.month, row.amountMinor])).toEqual([
      ["2026-01", 2n],
      ["2026-03", 4n],
    ]);
    expect((await totals({ currency: "EUR" })).map((row) => [row.month, row.amountMinor])).toEqual(
      [["2026-02", 16n]],
    );
  });

  it("gives no row for a view without counted parts", async () => {
    const account = await insertAccount(db);
    const expense = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    await insertTransaction(account, [part(expense, -100n)]);

    expect(await totals({ view: "business" })).toEqual([]);
  });
});
