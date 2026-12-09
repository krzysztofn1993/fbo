import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { monthPlanOverview, type PlanOverviewRoot } from "@/lib/budget/plan-overview";
import { budgetItems, budgets, transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import { createFixedItem } from "@/lib/fixed-plan/fixed-item-write";
import { setOccurrence } from "@/lib/fixed-plan/occurrence-write";
import type { AccountId, BudgetId, CategoryId, FixedPlanItemId } from "@/lib/ids";
import type { ReportingView } from "@/lib/reporting/month-totals";

/** When the fixed items of these tests are added: before any of their starts. */
const ADDED_ON = new Date("2024-12-15T12:00:00Z");

// The plan of a month on the month overview, on made-up data: the whole plan
// next to the execution of the chosen view, a row per side and root category
// with its band, the largest overruns of expense, and the fixed items overdue
// or still expected.

/** The day the states of occurrences are read on, unless a test says otherwise. */
const TODAY = "2026-03-20";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** One approved transaction of one part, booked on 2026-03-15 unless given. */
async function spend(
  accountId: AccountId,
  categoryId: CategoryId,
  amountMinor: bigint,
  bookingDate = "2026-03-15",
): Promise<void> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, amountMinor, bookingDate, origin: "manual" })
    .returning({ id: transactions.id });
  await db
    .insert(transactionParts)
    .values({ transactionId: row.id, categoryId, amountMinor, approved: true });
}

async function insertBudget(month = "2026-03", currency = "PLN"): Promise<BudgetId> {
  const [row] = await db
    .insert(budgets)
    .values({ month: `${month}-01`, currency })
    .returning({ id: budgets.id });
  return row.id;
}

async function plan(
  budgetId: BudgetId,
  categoryId: CategoryId,
  plannedAmountMinor: bigint,
  label: string | null = null,
): Promise<void> {
  await db.insert(budgetItems).values({ budgetId, categoryId, plannedAmountMinor, label });
}

function overview(view: ReportingView = "all", month = "2026-03", today = TODAY) {
  return monthPlanOverview(db, { month, currency: "PLN", view, today });
}

/** A row of the progress, in a form a test reads at a glance. */
function row(
  rootCategoryId: CategoryId,
  name: string,
  kind: PlanOverviewRoot["kind"],
  planned: bigint,
  executed: bigint,
  ratioBps: number | null,
  band: PlanOverviewRoot["band"],
): PlanOverviewRoot {
  return { rootCategoryId, name, kind, planned, executed, ratioBps, band };
}

async function monthlyExpense(
  name: string,
  categoryId: CategoryId,
  amountMinor: bigint,
  startDate: string,
): Promise<FixedPlanItemId> {
  const result = await createFixedItem(
    db,
    {
      name,
      direction: "expense",
      currency: "PLN",
      schedule: { frequency: "monthly", interval: 1, startDate, endDate: null },
      note: null,
      terms: { amountMinor, categoryId, label: null, reportingClass: "standard", accountId: null },
    },
    ADDED_ON,
  );
  if (!result.ok) {
    throw new Error("the fixed item was refused");
  }
  return result.itemId;
}

describe("monthPlanOverview", () => {
  it("puts each root in its band at the edges of 85% and 100%", async () => {
    const account = await insertAccount(db);
    const roots: CategoryId[] = [];
    for (const name of ["Kategoria 1", "Kategoria 2", "Kategoria 3", "Kategoria 4"]) {
      roots.push(await insertRootCategory(db, { name, kind: "expense" }));
    }
    const budget = await insertBudget();
    const executions = [8_499n, 8_500n, 10_000n, 10_001n];
    for (const [index, root] of roots.entries()) {
      await plan(budget, root, 10_000n);
      await spend(account, root, -executions[index]);
    }

    const result = await overview();

    expect(result.roots).toEqual([
      row(roots[0], "Kategoria 1", "expense", 10_000n, 8_499n, 8_499, "within"),
      row(roots[1], "Kategoria 2", "expense", 10_000n, 8_500n, 8_500, "near"),
      row(roots[2], "Kategoria 3", "expense", 10_000n, 10_000n, 10_000, "near"),
      row(roots[3], "Kategoria 4", "expense", 10_000n, 10_001n, 10_001, "over"),
    ]);
    expect(result.topOverruns).toEqual([
      {
        rootCategoryId: roots[3],
        name: "Kategoria 4",
        planned: 10_000n,
        executed: 10_001n,
        overBy: 1n,
        ratioBps: 10_001,
      },
    ]);
    expect(result).toMatchObject({
      hasPlan: true,
      plannedIncome: 0n,
      plannedExpense: 40_000n,
      executedIncome: 0n,
      executedExpense: 37_000n,
      sharedPlanNote: false,
    });
  });

  it("orders the overruns by amount, and leaves a root without a plan out of them", async () => {
    // D7: "Rozrywka" plan 100, spent 200; "Dom" plan 5 000, spent 5 300;
    // "Auto" without a plan, spent 400.
    const account = await insertAccount(db);
    const fun = await insertRootCategory(db, { name: "Rozrywka", kind: "expense" });
    const home = await insertRootCategory(db, { name: "Dom", kind: "expense" });
    const car = await insertRootCategory(db, { name: "Auto", kind: "expense" });
    const budget = await insertBudget();
    await plan(budget, fun, 10_000n);
    await plan(budget, home, 500_000n);
    await spend(account, fun, -20_000n);
    await spend(account, home, -530_000n);
    await spend(account, car, -40_000n);

    const result = await overview();

    expect(result.roots).toEqual([
      row(fun, "Rozrywka", "expense", 10_000n, 20_000n, 20_000, "over"),
      row(home, "Dom", "expense", 500_000n, 530_000n, 10_600, "over"),
      row(car, "Auto", "expense", 0n, 40_000n, null, "unplanned"),
    ]);
    expect(result.topOverruns.map(({ name, overBy }) => [name, overBy])).toEqual([
      ["Dom", 30_000n],
      ["Rozrywka", 10_000n],
    ]);
  });

  it("breaks a tie of amounts by the higher share, then by the name in Polish order", async () => {
    const account = await insertAccount(db);
    const budget = await insertBudget();
    // Each 100,00 beyond its plan; "Mapa" and "Łąka" also at the same share.
    const rows = [
      { name: "Kategoria 1", planned: 100_000n },
      { name: "Mapa", planned: 50_000n },
      { name: "Łąka", planned: 50_000n },
      { name: "Kategoria 2", planned: 20_000n },
    ];
    for (const { name, planned } of rows) {
      const root = await insertRootCategory(db, { name, kind: "expense" });
      await plan(budget, root, planned);
      await spend(account, root, -(planned + 10_000n));
    }

    const result = await overview();

    // "Ł" comes after "L" and before "M" in Polish, after "M" in code points.
    expect(result.topOverruns.map(({ name, ratioBps }) => [name, ratioBps])).toEqual([
      ["Kategoria 2", 15_000],
      ["Łąka", 12_000],
      ["Mapa", 12_000],
    ]);
  });

  it("gives a root with subcategories of both kinds a row per side", async () => {
    // F5: "Dom" plans 5 000,00 of expense and an income "Zwrot kaucji" of
    // 1 000,00: two rows, neither 4 000,00 nor 6 000,00.
    const account = await insertAccount(db);
    const home = await insertRootCategory(db, { name: "Dom", kind: "expense" });
    const rent = await insertSubcategory(db, home, { name: "Czynsz", kind: "expense" });
    const deposit = await insertSubcategory(db, home, { name: "Zwrot kaucji", kind: "income" });
    const budget = await insertBudget();
    await plan(budget, rent, 500_000n);
    await plan(budget, deposit, 100_000n);
    await spend(account, rent, -450_000n);
    // The income beyond its plan is no overrun.
    await spend(account, deposit, 150_000n);

    const result = await overview();

    expect(result.roots).toEqual([
      row(home, "Dom", "income", 100_000n, 150_000n, 15_000, "over"),
      row(home, "Dom", "expense", 500_000n, 450_000n, 9_000, "near"),
    ]);
    expect(result.topOverruns).toEqual([]);
    expect(result).toMatchObject({
      plannedIncome: 100_000n,
      plannedExpense: 500_000n,
      executedIncome: 150_000n,
      executedExpense: 450_000n,
    });
  });

  it("counts the whole plan and the execution of the chosen view only", async () => {
    const personal = await insertAccount(db, { name: "bank 1", reportingScope: "personal" });
    const business = await insertAccount(db, { name: "bank 2", reportingScope: "business" });
    const salary = await insertRootCategory(db, { name: "Kategoria 1", kind: "income" });
    const home = await insertRootCategory(db, { name: "Kategoria 2", kind: "expense" });
    const office = await insertRootCategory(db, { name: "Kategoria 3", kind: "expense" });
    const budget = await insertBudget();
    await plan(budget, salary, 800_000n);
    await plan(budget, home, 200_000n);
    await plan(budget, office, 50_000n);
    await spend(personal, salary, 600_000n);
    await spend(business, salary, 300_000n);
    await spend(personal, home, -150_000n);
    await spend(business, office, -60_000n);

    const personalView = await overview("personal");
    expect(personalView).toMatchObject({
      hasPlan: true,
      plannedIncome: 800_000n,
      plannedExpense: 250_000n,
      executedIncome: 600_000n,
      executedExpense: 150_000n,
      sharedPlanNote: true,
      topOverruns: [],
    });
    expect(personalView.roots).toEqual([
      row(salary, "Kategoria 1", "income", 800_000n, 600_000n, 7_500, "within"),
      row(home, "Kategoria 2", "expense", 200_000n, 150_000n, 7_500, "within"),
      row(office, "Kategoria 3", "expense", 50_000n, 0n, 0, "within"),
    ]);

    const all = await overview("all");
    expect(all).toMatchObject({
      plannedExpense: 250_000n,
      executedIncome: 900_000n,
      executedExpense: 210_000n,
      sharedPlanNote: false,
    });
    expect(all.topOverruns.map(({ name }) => name)).toEqual(["Kategoria 3"]);
    expect((await overview("business")).sharedPlanNote).toBe(true);
  });

  it("counts an overdue occurrence of the month before in the current one", async () => {
    const home = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    const rent = await monthlyExpense("Czynsz testowy", home, 100_000n, "2026-02-05");
    // On 10 March, 5 February is more than 14 days behind; 5 March is not.
    const today = "2026-03-10";

    const march = await overview("all", "2026-03", today);
    expect(march).toMatchObject({
      hasPlan: true,
      plannedExpense: 100_000n,
      overdueFixed: 1,
      expectedFixed: 1,
    });
    expect(march.roots).toEqual([
      row(home, "Kategoria 1", "expense", 100_000n, 0n, 0, "within"),
    ]);
    // Overdue whatever the month shown; April's occurrence is still expected.
    expect(await overview("all", "2026-04", today)).toMatchObject({
      overdueFixed: 1,
      expectedFixed: 1,
    });

    // A skipped occurrence is neither overdue nor expected, nor in the plan.
    const skipped = await setOccurrence(db, {
      itemId: rent,
      dueDate: "2026-02-05",
      change: { skip: true },
    });
    expect(skipped.ok).toBe(true);
    await setOccurrence(db, { itemId: rent, dueDate: "2026-03-05", change: { skip: true } });
    expect(await overview("all", "2026-03", today)).toMatchObject({
      hasPlan: true,
      plannedExpense: 0n,
      roots: [],
      overdueFixed: 0,
      expectedFixed: 0,
    });
  });

  it("says a month without a plan has none, its execution outside the plan", async () => {
    const account = await insertAccount(db);
    const home = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    // A budget of another month, and of another currency, is not this one.
    await plan(await insertBudget("2026-02"), home, 10_000n);
    await plan(await insertBudget("2026-03", "EUR"), home, 10_000n);
    await spend(account, home, -5_000n);

    expect(await overview()).toEqual({
      hasPlan: false,
      plannedIncome: 0n,
      plannedExpense: 0n,
      executedIncome: 0n,
      executedExpense: 5_000n,
      roots: [row(home, "Kategoria 1", "expense", 0n, 5_000n, null, "unplanned")],
      topOverruns: [],
      overdueFixed: 0,
      expectedFixed: 0,
      sharedPlanNote: false,
    });
  });
});
