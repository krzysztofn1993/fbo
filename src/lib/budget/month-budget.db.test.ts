import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { type BudgetLine, readMonthBudget } from "@/lib/budget/month-budget";
import { budgetVersion } from "@/lib/budget/version-sql";
import { UNLABELED_PART_LABEL } from "@/lib/catalog/labels";
import { budgetItems, budgets, categories, transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import type { AccountId, BudgetId, CategoryId } from "@/lib/ids";
import { changeFixedItem, createFixedItem } from "@/lib/fixed-plan/fixed-item-write";
import { setOccurrence } from "@/lib/fixed-plan/occurrence-write";
import { monthTotals } from "@/lib/reporting/month-totals";

/** When the fixed items of these tests are added: before any of their starts. */
const ADDED_ON = new Date("2024-12-15T12:00:00Z");

// The budget of a month with its execution, on made-up data: the items
// entered by hand and the approved parts of the month in the view `all`,
// joined by category and label key, and the execution in agreement with the
// income and expense of the month totals; and the occurrences of fixed
// items, which add their plan to the line of their category and label.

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

type NewPart = Omit<typeof transactionParts.$inferInsert, "transactionId">;

/** An approved part in `categoryId`. */
function part(categoryId: CategoryId, amountMinor: bigint, values: Partial<NewPart> = {}): NewPart {
  return { categoryId, amountMinor, approved: true, ...values };
}

/** One transaction for the sum of its parts, booked on 2026-03-15 unless given. */
async function insertTransaction(
  accountId: AccountId,
  parts: NewPart[],
  bookingDate = "2026-03-15",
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

async function insertBudget(month: string, currency = "PLN"): Promise<BudgetId> {
  const [row] = await db
    .insert(budgets)
    .values({ month: `${month}-01`, currency })
    .returning({ id: budgets.id });
  return row.id;
}

async function insertItem(
  budgetId: BudgetId,
  categoryId: CategoryId,
  plannedAmountMinor: bigint,
  label: string | null = null,
): Promise<void> {
  await db.insert(budgetItems).values({ budgetId, categoryId, plannedAmountMinor, label });
}

/** What a line says, in a form a test reads at a glance. */
function summary(line: BudgetLine) {
  return {
    categoryId: line.categoryId,
    rootCategoryId: line.rootCategoryId,
    categoryKind: line.categoryKind,
    labelKey: line.labelKey,
    label: line.label,
    hasItem: line.item !== null,
    itemProblem: line.itemProblem,
    plannedManual: line.plannedManual,
    executed: line.executed,
  };
}

describe("readMonthBudget", () => {
  it("joins the items and the execution of the month by category and label key", async () => {
    const personal = await insertAccount(db, { name: "bank 1", reportingScope: "personal" });
    const business = await insertAccount(db, { name: "bank 2", reportingScope: "business" });
    const excluded = await insertAccount(db, { name: "bank 3", reportingScope: "excluded" });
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
    const becomesTransfer = await insertRootCategory(db, { name: "Kategoria 5", kind: "expense" });
    const unplanned = await insertRootCategory(db, { name: "Kategoria 6", kind: "expense" });

    const march = await insertBudget("2026-03");
    await insertItem(march, income, 10_000n);
    // A root with subcategories takes no part, so it is no category to plan.
    await insertItem(march, home, 20n);
    await insertItem(march, homeFood, 1_000n);
    await insertItem(march, car, 50n);
    await insertItem(march, car, 500n, "Paliwo");
    // The same label as the parts "Serwis", in another case and with spaces at its ends.
    await insertItem(march, car, 800n, " serwis ");
    await insertItem(march, becomesTransfer, 70n);
    await db.update(categories).set({ kind: "transfer" }).where(eq(categories.id, becomesTransfer));
    // A budget of another currency and of another month.
    await insertItem(await insertBudget("2026-03", "EUR"), homeFood, 9n);
    await insertItem(await insertBudget("2026-04"), homeFood, 9n);

    await insertTransaction(personal, [part(income, 12_000n)]);
    await insertTransaction(personal, [part(homeFood, -400n)]);
    await insertTransaction(business, [part(homeFood, -300n)]);
    // A positive part in an expense category lowers the expense.
    await insertTransaction(personal, [part(homeFood, 100n)]);
    await insertTransaction(personal, [
      part(car, -200n, { label: "paliwo" }),
      part(car, -100n, { label: "Paliwo" }),
    ]);
    await insertTransaction(business, [part(car, -250n, { label: "Serwis" })]);
    await insertTransaction(personal, [part(car, -40n)]);
    await insertTransaction(personal, [part(unplanned, -90n)]);
    // None of these counts: a transfer, a transaction not approved, an
    // account outside every view, another currency, another month.
    await insertTransaction(personal, [part(transfer, -1_000n)]);
    await insertTransaction(personal, [
      part(homeFood, -5n),
      part(homeFood, -6n, { approved: false }),
    ]);
    await insertTransaction(excluded, [part(homeFood, -9_000n)]);
    await insertTransaction(euro, [part(homeFood, -77n)]);
    await insertTransaction(personal, [part(homeFood, -33n)], "2026-04-02");

    const result = await readMonthBudget(db, { month: "2026-03", currency: "PLN", today: TODAY });

    const [stored] = await db
      .select({ version: budgetVersion })
      .from(budgets)
      .where(eq(budgets.id, march));
    expect(result.budget).toEqual({ id: march, version: stored.version });
    const line = (
      categoryId: CategoryId,
      rootCategoryId: CategoryId,
      values: Partial<ReturnType<typeof summary>>,
    ) => ({
      categoryId,
      rootCategoryId,
      categoryKind: "expense",
      labelKey: null,
      label: null,
      hasItem: true,
      itemProblem: null,
      plannedManual: 0n,
      executed: 0n,
      ...values,
    });
    expect(result.lines.map(summary)).toEqual([
      line(income, income, { categoryKind: "income", plannedManual: 10_000n, executed: 12_000n }),
      line(home, home, { itemProblem: "category-not-plannable", plannedManual: 20n }),
      line(homeFood, home, { plannedManual: 1_000n, executed: 600n }),
      line(car, car, { itemProblem: "label-required", plannedManual: 50n }),
      line(car, car, {
        labelKey: "bez etykiety",
        label: UNLABELED_PART_LABEL,
        hasItem: false,
        executed: 40n,
      }),
      line(car, car, { labelKey: "paliwo", label: "Paliwo", plannedManual: 500n, executed: 300n }),
      line(car, car, {
        labelKey: "serwis",
        label: " serwis ",
        plannedManual: 800n,
        executed: 250n,
      }),
      line(becomesTransfer, becomesTransfer, {
        categoryKind: "transfer",
        itemProblem: "category-not-plannable",
        plannedManual: 70n,
      }),
      line(unplanned, unplanned, { hasItem: false, executed: 90n }),
    ]);
    expect(result.lines.find((row) => row.labelKey === "paliwo")?.item).toEqual({
      id: expect.any(String),
      label: "Paliwo",
      plannedAmountMinor: 500n,
      reportingClass: "standard",
      planningMethod: "manual",
      lookbackMonths: null,
      note: null,
    });

    // The execution agrees with the month totals of the same selection.
    const [totals] = await monthTotals(db, { month: "2026-03", currency: "PLN", view: "all" });
    const sum = (kind: BudgetLine["categoryKind"]) =>
      result.lines
        .filter((row) => row.categoryKind === kind)
        .reduce((total, row) => total + row.executed, 0n);
    expect(sum("income")).toBe(totals.income);
    expect(sum("expense")).toBe(totals.expense);
    expect([totals.income, totals.expense]).toEqual([12_000n, 1_280n]);
  });

  it("gives the execution outside the plan of a month without a budget", async () => {
    const account = await insertAccount(db);
    const category = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    await insertTransaction(account, [part(category, -100n)]);

    expect(await readMonthBudget(db, { month: "2026-03", currency: "PLN", today: TODAY })).toEqual({
      budget: null,
      lines: [
        {
          categoryId: category,
          rootCategoryId: category,
          categoryKind: "expense",
          labelKey: null,
          label: null,
          item: null,
          itemProblem: null,
          plannedManual: 0n,
          plannedFixed: 0n,
          fixedOccurrences: [],
          executed: 100n,
        },
      ],
    });
    expect(await readMonthBudget(db, { month: "2026-02", currency: "PLN", today: TODAY })).toEqual({
      budget: null,
      lines: [],
    });
  });

  it("adds the occurrences of fixed items to the plan of their line", async () => {
    const account = await insertAccount(db);
    const home = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    const rent = await insertSubcategory(db, home, { name: "Kategoria 1a", kind: "expense" });
    const media = await insertSubcategory(db, home, { name: "Kategoria 1b", kind: "expense" });
    const labeled = await insertRootCategory(db, {
      name: "Kategoria 2",
      kind: "expense",
      type: "labeled",
    });
    const salary = await insertRootCategory(db, { name: "Kategoria 3", kind: "income" });
    const becomesTransfer = await insertRootCategory(db, { name: "Kategoria 4", kind: "expense" });

    const create = async (
      name: string,
      categoryId: CategoryId,
      amountMinor: bigint,
      values: { direction?: "income" | "expense"; label?: string; startDate?: string } = {},
    ) => {
      const result = await createFixedItem(
        db,
        {
          name,
          direction: values.direction ?? "expense",
          currency: "PLN",
          schedule: {
            frequency: "monthly",
            interval: 1,
            startDate: values.startDate ?? "2026-01-10",
            endDate: null,
          },
          note: null,
          terms: {
            amountMinor,
            categoryId,
            label: values.label ?? null,
            reportingClass: "standard",
            accountId: null,
          },
        },
        ADDED_ON,
      );
      if (!result.ok) {
        throw new Error("the fixed item was refused");
      }
      return result.itemId;
    };
    await create("Czynsz testowy", rent, 150_000n);
    // Two occurrences in March, one of them skipped.
    const weekly = await createFixedItem(
      db,
      {
        name: "Pozycja tygodniowa",
        direction: "expense",
        currency: "PLN",
        schedule: { frequency: "weekly", interval: 2, startDate: "2026-03-02", endDate: null },
        note: null,
        terms: { amountMinor: 1_000n, categoryId: media, label: null, reportingClass: "standard", accountId: null },
      },
      ADDED_ON,
    );
    if (!weekly.ok) {
      throw new Error("the fixed item was refused");
    }
    await setOccurrence(db, { itemId: weekly.itemId, dueDate: "2026-03-16", change: { skip: true } });
    await create("Subskrypcja", labeled, 4_000n, { label: "subskrypcja" });
    await create("Wypłata testowa", salary, 500_000n, { direction: "income", startDate: "2026-03-28" });
    await create("Pozycja w przelewie", becomesTransfer, 300n);
    await db.update(categories).set({ kind: "transfer" }).where(eq(categories.id, becomesTransfer));

    const march = await insertBudget("2026-03");
    await insertItem(march, rent, 10_000n);
    await insertItem(march, labeled, 1_000n, "Subskrypcja");
    await insertTransaction(account, [part(rent, -120_000n)]);

    const result = await readMonthBudget(db, { month: "2026-03", currency: "PLN", today: TODAY });
    const fixedSummary = (line: BudgetLine) => ({
      ...summary(line),
      plannedFixed: line.plannedFixed,
      occurrences: line.fixedOccurrences.map((occurrence) => [
        occurrence.name,
        occurrence.dueDate,
        occurrence.amountMinor,
        occurrence.status,
      ]),
    });
    expect(result.lines.map(fixedSummary)).toEqual([
      {
        categoryId: rent,
        rootCategoryId: home,
        categoryKind: "expense",
        labelKey: null,
        label: null,
        hasItem: true,
        itemProblem: null,
        plannedManual: 10_000n,
        executed: 120_000n,
        plannedFixed: 150_000n,
        occurrences: [["Czynsz testowy", "2026-03-10", 150_000n, "expected"]],
      },
      {
        categoryId: media,
        rootCategoryId: home,
        categoryKind: "expense",
        labelKey: null,
        label: null,
        hasItem: false,
        itemProblem: null,
        plannedManual: 0n,
        executed: 0n,
        plannedFixed: 2_000n,
        occurrences: [
          // Due more than 14 days before the day: overdue.
          ["Pozycja tygodniowa", "2026-03-02", 1_000n, "overdue"],
          ["Pozycja tygodniowa", "2026-03-16", 1_000n, "skipped"],
          ["Pozycja tygodniowa", "2026-03-30", 1_000n, "expected"],
        ],
      },
      {
        categoryId: labeled,
        rootCategoryId: labeled,
        categoryKind: "expense",
        labelKey: "subskrypcja",
        label: "Subskrypcja",
        hasItem: true,
        itemProblem: null,
        plannedManual: 1_000n,
        executed: 0n,
        plannedFixed: 4_000n,
        occurrences: [["Subskrypcja", "2026-03-10", 4_000n, "expected"]],
      },
      {
        categoryId: salary,
        rootCategoryId: salary,
        categoryKind: "income",
        labelKey: null,
        label: null,
        hasItem: false,
        itemProblem: null,
        plannedManual: 0n,
        executed: 0n,
        plannedFixed: 500_000n,
        occurrences: [["Wypłata testowa", "2026-03-28", 500_000n, "expected"]],
      },
      {
        categoryId: becomesTransfer,
        rootCategoryId: becomesTransfer,
        categoryKind: "transfer",
        labelKey: null,
        label: null,
        hasItem: false,
        itemProblem: "category-not-plannable",
        plannedManual: 0n,
        executed: 0n,
        plannedFixed: 300n,
        occurrences: [["Pozycja w przelewie", "2026-03-10", 300n, "expected"]],
      },
    ].sort((a, b) =>
      a.rootCategoryId === b.rootCategoryId
        ? a.categoryId.localeCompare(b.categoryId)
        : a.rootCategoryId.localeCompare(b.rootCategoryId),
    ));
    // The item of a later start has no occurrence before it.
    const february = await readMonthBudget(db, { month: "2026-02", currency: "PLN", today: TODAY });
    expect(february.lines.map((line) => line.fixedOccurrences.map(({ name }) => name))).toEqual([
      ["Czynsz testowy"],
      ["Subskrypcja"],
      ["Pozycja w przelewie"],
    ]);
    // Nor in another currency.
    expect(
      (await readMonthBudget(db, { month: "2026-03", currency: "EUR", today: TODAY })).lines,
    ).toEqual([]);
  });

  it("keeps the plan of the month before a change of the terms from the current month", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    const created = await createFixedItem(
      db,
      {
        name: "Czynsz testowy",
        direction: "expense",
        currency: "PLN",
        schedule: { frequency: "monthly", interval: 1, startDate: "2026-01-10", endDate: null },
        note: null,
        terms: { amountMinor: 100_000n, categoryId: category, label: null, reportingClass: "standard", accountId: null },
      },
      ADDED_ON,
    );
    if (!created.ok) {
      throw new Error("the fixed item was refused");
    }
    const planOf = async (month: string) =>
      (await readMonthBudget(db, { month, currency: "PLN", today: TODAY })).lines.map(
        (line) => line.plannedFixed,
      );
    expect(await planOf("2026-02")).toEqual([100_000n]);

    // In March 2026 in Poland, from March on.
    const changed = await changeFixedItem(
      db,
      {
        itemId: created.itemId,
        version: created.version,
        fromMonth: "2026-03",
        name: "Czynsz testowy",
        note: null,
        terms: { amountMinor: 120_000n, categoryId: category, label: null, reportingClass: "standard", accountId: null },
      },
      new Date("2026-03-20T10:00:00Z"),
    );
    expect(changed).toMatchObject({ ok: true, changed: true });

    expect(await planOf("2026-02")).toEqual([100_000n]);
    expect(await planOf("2026-03")).toEqual([120_000n]);
    expect(await planOf("2026-04")).toEqual([120_000n]);
  });
});
