import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { readMonthBudget } from "@/lib/budget/month-budget";
import { categoryHistory } from "@/lib/budget/suggestion-history";
import { suggestionLineKey } from "@/lib/budget/suggestions";
import { transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId } from "@/lib/ids";

// The history of the suggestions on made-up data: the execution of every line
// (a category, and in a labeled category each label, its parts without one
// under "Bez etykiety") in the 12 full months before the month of a budget,
// counted as the budget counts the execution of its lines.

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

type NewPart = Omit<typeof transactionParts.$inferInsert, "transactionId">;

/** An approved part in `categoryId`. */
function part(categoryId: CategoryId, amountMinor: bigint, values: Partial<NewPart> = {}): NewPart {
  return { categoryId, amountMinor, approved: true, ...values };
}

/** One transaction for the sum of its parts, booked on `bookingDate`. */
async function insertTransaction(
  accountId: AccountId,
  bookingDate: string,
  parts: NewPart[],
): Promise<void> {
  const amountMinor = parts.reduce((sum, { amountMinor }) => sum + amountMinor, 0n);
  const [row] = await db
    .insert(transactions)
    .values({ accountId, amountMinor, bookingDate, origin: "manual" })
    .returning({ id: transactions.id });
  for (const values of parts) {
    await db.insert(transactionParts).values({ transactionId: row.id, ...values });
  }
}

/** Twelve amounts: those of `entries` at their places in `history.months`, 0 elsewhere. */
function monthly(entries: Record<number, bigint>): bigint[] {
  return Array.from({ length: 12 }, (_, index) => entries[index] ?? 0n);
}

describe("categoryHistory", () => {
  it("gives the execution of each line in each of the 12 months before the month", async () => {
    const personal = await insertAccount(db, { name: "bank 1", reportingScope: "personal" });
    const business = await insertAccount(db, { name: "bank 2", reportingScope: "business" });
    const euro = await insertAccount(db, { name: "bank 4", currency: "EUR" });

    const income = await insertRootCategory(db, { name: "Kategoria 1", kind: "income" });
    const home = await insertRootCategory(db, { name: "Kategoria 2", kind: "expense" });
    const homeFood = await insertSubcategory(db, home, { name: "Kategoria 2a", kind: "expense" });
    const car = await insertRootCategory(db, {
      name: "Kategoria 3",
      kind: "expense",
      type: "labeled",
    });
    const transfer = await insertRootCategory(db, { name: "Kategoria 4", kind: "transfer" });

    // The first month of the history of March 2026 is March 2025, the last February 2026.
    await insertTransaction(personal, "2025-03-01", [part(homeFood, -1_000n)]);
    await insertTransaction(business, "2025-03-31", [part(homeFood, -500n)]);
    await insertTransaction(personal, "2026-02-28", [part(income, 9_000n)]);
    // A refund lowers the expense of its month.
    await insertTransaction(personal, "2026-01-10", [part(homeFood, -300n)]);
    await insertTransaction(personal, "2026-01-12", [part(homeFood, 100n)]);
    // Each label of a labeled category has its own history, the parts
    // without a label under "Bez etykiety".
    await insertTransaction(personal, "2025-12-05", [
      part(car, -200n, { label: "Paliwo" }),
      part(car, -50n, { label: "Serwis" }),
    ]);
    await insertTransaction(personal, "2025-12-06", [part(car, -25n)]);
    // None of these counts: before the history, in the month itself, a
    // transfer, a part not approved, another currency.
    await insertTransaction(personal, "2025-02-28", [part(homeFood, -7n)]);
    await insertTransaction(personal, "2026-03-01", [part(homeFood, -7n)]);
    await insertTransaction(personal, "2026-01-15", [part(transfer, -7n)]);
    await insertTransaction(personal, "2026-01-15", [part(homeFood, -7n, { approved: false })]);
    await insertTransaction(euro, "2026-01-15", [part(homeFood, -7n)]);

    const history = await categoryHistory(db, { currency: "PLN", month: "2026-03" });

    expect(history.months).toEqual([
      "2025-03",
      "2025-04",
      "2025-05",
      "2025-06",
      "2025-07",
      "2025-08",
      "2025-09",
      "2025-10",
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
    ]);
    expect(new Map(history.byLine)).toEqual(
      new Map([
        [suggestionLineKey(homeFood, null), monthly({ 0: 1_500n, 10: 200n })],
        [suggestionLineKey(car, "paliwo"), monthly({ 9: 200n })],
        [suggestionLineKey(car, "serwis"), monthly({ 9: 50n })],
        [suggestionLineKey(car, "bez etykiety"), monthly({ 9: 25n })],
        [suggestionLineKey(income, null), monthly({ 11: 9_000n })],
      ]),
    );
  });

  it("has nothing for a currency or a time without execution", async () => {
    const personal = await insertAccount(db);
    const home = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    await insertTransaction(personal, "2026-01-10", [part(home, -300n)]);

    expect((await categoryHistory(db, { currency: "EUR", month: "2026-03" })).byLine.size).toBe(0);
    expect((await categoryHistory(db, { currency: "PLN", month: "2026-01" })).byLine.size).toBe(0);
    expect((await categoryHistory(db, { currency: "PLN", month: "2027-02" })).byLine.size).toBe(0);
  });

  it("agrees with the execution the budget of each month shows in each line", async () => {
    const personal = await insertAccount(db, { reportingScope: "personal" });
    const business = await insertAccount(db, { name: "bank 2", reportingScope: "business" });
    const income = await insertRootCategory(db, { name: "Kategoria 1", kind: "income" });
    const home = await insertRootCategory(db, { name: "Kategoria 2", kind: "expense" });
    const homeFood = await insertSubcategory(db, home, { name: "Kategoria 2a", kind: "expense" });
    const car = await insertRootCategory(db, {
      name: "Kategoria 3",
      kind: "expense",
      type: "labeled",
    });

    await insertTransaction(personal, "2026-01-03", [part(income, 5_000n)]);
    await insertTransaction(business, "2026-01-04", [part(homeFood, -1_234n)]);
    await insertTransaction(personal, "2026-01-05", [part(homeFood, 34n)]);
    await insertTransaction(personal, "2026-01-06", [
      part(car, -300n, { label: "paliwo" }),
      part(car, -200n, { label: " Paliwo " }),
      part(car, -60n),
    ]);
    await insertTransaction(personal, "2025-11-30", [part(car, -999n, { label: "Serwis" })]);

    const history = await categoryHistory(db, { currency: "PLN", month: "2026-02" });
    for (const month of ["2026-01", "2025-11"] as const) {
      const budget = await readMonthBudget(db, { month, currency: "PLN", today: "2026-02-01" });
      const executed = new Map(
        budget.lines
          .filter((line) => line.executed !== 0n)
          .map((line) => [suggestionLineKey(line.categoryId, line.labelKey), line.executed] as const),
      );
      const position = history.months.indexOf(month);
      const fromHistory = new Map(
        [...history.byLine]
          .map(([key, amounts]) => [key, amounts[position]] as const)
          .filter(([, amount]) => amount !== 0n),
      );
      expect(fromHistory).toEqual(executed);
    }
    // "paliwo" and " Paliwo " are one label.
    expect(history.byLine.get(suggestionLineKey(car, "paliwo"))?.at(-1)).toBe(500n);
    expect(history.byLine.get(suggestionLineKey(car, "bez etykiety"))?.at(-1)).toBe(60n);
    expect(history.byLine.get(suggestionLineKey(car, "serwis"))?.at(-3)).toBe(999n);
    expect(history.byLine.get(suggestionLineKey(homeFood, null))?.at(-1)).toBe(1_200n);
  });
});
