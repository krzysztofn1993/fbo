import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import type { PlanItemInput } from "@/lib/budget/plan-rules";
import { saveBudgetPlan } from "@/lib/budget/plan-write";
import { listPlanLabels, mergeLabelSuggestions } from "@/lib/budget/queries";
import { budgetVersion } from "@/lib/budget/version-sql";
import {
  budgetItems,
  budgets,
  categories,
  historyEntries,
  historyEntrySubjects,
  legacyBudgetItems,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import { parseHistoryDetails } from "@/lib/history/entries";
import { type BudgetId, type CategoryId, LegacyBudgetAllocationIdSchema } from "@/lib/ids";

// The save of the plan of a month on made-up categories: a budget created by
// the first save, items changed in place (their trace of the old version
// kept), added and removed by difference, one `budget_saved` entry per save
// that changed something and none for a refusal or a save without a change,
// and a draft read from another version refused as `stale`.

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

const MONTH = "2026-03";

type Catalog = { income: CategoryId; food: CategoryId; labeled: CategoryId; home: CategoryId };

async function insertCatalog(): Promise<Catalog> {
  const income = await insertRootCategory(db, { name: "Kategoria 1", kind: "income" });
  const home = await insertRootCategory(db, { name: "Kategoria 2", kind: "expense" });
  const food = await insertSubcategory(db, home, { name: "Kategoria 2a", kind: "expense" });
  const labeled = await insertRootCategory(db, {
    name: "Kategoria 3",
    kind: "expense",
    type: "labeled",
  });
  return { income, food, labeled, home };
}

function item(categoryId: CategoryId, amountMinor: bigint, values: Partial<PlanItemInput> = {}) {
  return {
    categoryId,
    label: null,
    amountMinor,
    reportingClass: "standard",
    planningMethod: "manual",
    lookbackMonths: null,
    note: null,
    ...values,
  } satisfies PlanItemInput;
}

async function entries() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    batchId: row.batchId,
    details: row.kind === "budget_saved" ? parseHistoryDetails("budget_saved", row.details) : null,
  }));
}

async function storedItems(budgetId: BudgetId) {
  return db
    .select({
      categoryId: budgetItems.categoryId,
      label: budgetItems.label,
      plannedAmountMinor: budgetItems.plannedAmountMinor,
      reportingClass: budgetItems.reportingClass,
      planningMethod: budgetItems.planningMethod,
      lookbackMonths: budgetItems.lookbackMonths,
      note: budgetItems.note,
    })
    .from(budgetItems)
    .where(eq(budgetItems.budgetId, budgetId))
    .orderBy(asc(budgetItems.plannedAmountMinor));
}

async function budgetOf(month: string): Promise<{ id: BudgetId; version: string }> {
  const [row] = await db
    .select({ id: budgets.id, version: budgetVersion })
    .from(budgets)
    .where(eq(budgets.month, `${month}-01`));
  return row;
}

/** A budget of `MONTH` written as the migration leaves it, with one item traced to the old version. */
async function insertMigratedBudget(catalog: Catalog) {
  const [budget] = await db
    .insert(budgets)
    .values({ month: `${MONTH}-01`, currency: "PLN" })
    .returning({ id: budgets.id, version: budgetVersion });
  const [migrated] = await db
    .insert(budgetItems)
    .values({
      budgetId: budget.id,
      categoryId: catalog.food,
      plannedAmountMinor: 50_000n,
      planningMethod: "historical_median",
      lookbackMonths: 12,
      note: "Notatka 1",
    })
    .returning({ id: budgetItems.id });
  await db.insert(budgetItems).values({
    budgetId: budget.id,
    categoryId: catalog.labeled,
    label: "Basen",
    plannedAmountMinor: 10_000n,
  });
  await db.insert(legacyBudgetItems).values({
    legacyId: LegacyBudgetAllocationIdSchema.parse("00000000-0000-4000-8000-000000000001"),
    budgetItemId: migrated.id,
    sourceSheet: "Arkusz 1",
    sourceCell: "B2",
  });
  return { budget, migratedId: migrated.id };
}

describe("saveBudgetPlan", () => {
  it("creates the budget of a month with its first save and records it", async () => {
    const catalog = await insertCatalog();

    const result = await saveBudgetPlan(db, {
      month: MONTH,
      currency: "PLN",
      version: "new",
      items: [
        item(catalog.income, 1_000_000n),
        item(catalog.labeled, 15_000n, {
          label: "basen",
          reportingClass: "business_expense",
          note: " Notatka 2 ",
        }),
      ],
    });

    const budget = await budgetOf(MONTH);
    expect(result).toEqual({ ok: true, changed: true, version: budget.version });
    expect(await storedItems(budget.id)).toEqual([
      {
        categoryId: catalog.labeled,
        label: "Basen",
        plannedAmountMinor: 15_000n,
        reportingClass: "business_expense",
        planningMethod: "manual",
        lookbackMonths: null,
        note: "Notatka 2",
      },
      {
        categoryId: catalog.income,
        label: null,
        plannedAmountMinor: 1_000_000n,
        reportingClass: "standard",
        planningMethod: "manual",
        lookbackMonths: null,
        note: null,
      },
    ]);
    const snapshot = (categoryId: CategoryId, label: string | null, amountMinor: bigint) => ({
      categoryId,
      label,
      amountMinor,
      reportingClass: "standard",
      planningMethod: "manual",
      lookbackMonths: null,
    });
    expect(await entries()).toEqual([
      {
        kind: "budget_saved",
        source: "manual",
        transactionId: null,
        batchId: null,
        details: {
          budgetId: budget.id,
          month: MONTH,
          currency: "PLN",
          created: true,
          added: [
            snapshot(catalog.income, null, 1_000_000n),
            { ...snapshot(catalog.labeled, "Basen", 15_000n), reportingClass: "business_expense" },
          ],
          removed: [],
          changed: [],
        },
      },
    ]);
    const subjects = await db
      .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
      .from(historyEntrySubjects);
    expect(subjects).toEqual(
      expect.arrayContaining([
        { kind: "category", id: catalog.income },
        { kind: "category", id: catalog.labeled },
      ]),
    );
    expect(subjects).toHaveLength(2);
  });

  it("changes a migrated item in place, keeping its trace, and records no note", async () => {
    const catalog = await insertCatalog();
    const { budget, migratedId } = await insertMigratedBudget(catalog);

    const result = await saveBudgetPlan(db, {
      month: MONTH,
      currency: "PLN",
      version: budget.version,
      items: [
        item(catalog.food, 60_000n, { note: "Notatka 3" }),
        item(catalog.labeled, 10_000n, { label: "Basen" }),
      ],
    });

    const after = await budgetOf(MONTH);
    expect(result).toEqual({ ok: true, changed: true, version: after.version });
    expect(BigInt(after.version)).toBeGreaterThan(BigInt(budget.version));
    const [kept] = await db
      .select({ id: budgetItems.id, note: budgetItems.note })
      .from(budgetItems)
      .where(eq(budgetItems.categoryId, catalog.food));
    expect(kept).toEqual({ id: migratedId, note: "Notatka 3" });
    expect(
      await db
        .select({ budgetItemId: legacyBudgetItems.budgetItemId })
        .from(legacyBudgetItems),
    ).toEqual([{ budgetItemId: migratedId }]);

    const [entry] = await entries();
    expect(entry.details).toEqual({
      budgetId: budget.id,
      month: MONTH,
      currency: "PLN",
      created: false,
      added: [],
      removed: [],
      changed: [
        {
          before: {
            categoryId: catalog.food,
            label: null,
            amountMinor: 50_000n,
            reportingClass: "standard",
            planningMethod: "historical_median",
            lookbackMonths: 12,
          },
          after: {
            categoryId: catalog.food,
            label: null,
            amountMinor: 60_000n,
            reportingClass: "standard",
            planningMethod: "manual",
            lookbackMonths: null,
          },
          noteChanged: true,
        },
      ],
    });
    const [stored] = await db.select({ details: historyEntries.details }).from(historyEntries);
    expect(JSON.stringify(stored.details)).not.toContain("Notatka");
  });

  it("removes the items the draft lacks, and an empty draft leaves the budget without items", async () => {
    const catalog = await insertCatalog();
    const { budget } = await insertMigratedBudget(catalog);

    const first = await saveBudgetPlan(db, {
      month: MONTH,
      currency: "PLN",
      version: budget.version,
      items: [item(catalog.labeled, 10_000n, { label: "Basen" })],
    });
    expect(first.ok && first.changed).toBe(true);
    expect(await storedItems(budget.id)).toEqual([
      expect.objectContaining({ categoryId: catalog.labeled, label: "Basen" }),
    ]);
    // The trace of the removed item went with it.
    expect(await db.select().from(legacyBudgetItems)).toEqual([]);

    const second = await saveBudgetPlan(db, {
      month: MONTH,
      currency: "PLN",
      version: first.ok ? first.version : "",
      items: [],
    });
    expect(second.ok && second.changed).toBe(true);
    expect(await storedItems(budget.id)).toEqual([]);
    expect(await budgetOf(MONTH)).toEqual(expect.objectContaining({ id: budget.id }));

    const [removedOne, removedAll] = await entries();
    expect(removedOne.details?.removed).toEqual([
      expect.objectContaining({ categoryId: catalog.food, amountMinor: 50_000n }),
    ]);
    expect(removedAll.details?.removed).toEqual([
      expect.objectContaining({ categoryId: catalog.labeled, label: "Basen", amountMinor: 10_000n }),
    ]);
    expect(await entries()).toHaveLength(2);
  });

  it("writes nothing for a draft that changes nothing", async () => {
    const catalog = await insertCatalog();
    const { budget } = await insertMigratedBudget(catalog);

    const result = await saveBudgetPlan(db, {
      month: MONTH,
      currency: "PLN",
      version: budget.version,
      items: [
        // The same label in another case is the same item, already spelled "Basen".
        item(catalog.labeled, 10_000n, { label: "basen" }),
        item(catalog.food, 50_000n, {
          planningMethod: "historical_median",
          lookbackMonths: 12,
          note: "Notatka 1 ",
        }),
      ],
    });

    expect(result).toEqual({ ok: true, changed: false, version: budget.version });
    expect((await budgetOf(MONTH)).version).toBe(budget.version);
    expect(await entries()).toEqual([]);
  });

  it("creates nothing for an empty draft of a month without a budget", async () => {
    await insertCatalog();
    expect(
      await saveBudgetPlan(db, { month: MONTH, currency: "PLN", version: "new", items: [] }),
    ).toEqual({ ok: true, changed: false, version: "new" });
    expect(await db.select().from(budgets)).toEqual([]);
    expect(await entries()).toEqual([]);
  });

  it("refuses a second save from the same version, without an entry", async () => {
    const catalog = await insertCatalog();
    const { budget } = await insertMigratedBudget(catalog);
    const draft = (amountMinor: bigint) => ({
      month: MONTH,
      currency: "PLN",
      version: budget.version,
      items: [item(catalog.food, amountMinor)],
    });

    expect((await saveBudgetPlan(db, draft(70_000n))).ok).toBe(true);
    expect(await saveBudgetPlan(db, draft(80_000n))).toEqual({ ok: false, reason: "stale" });

    expect(await storedItems(budget.id)).toEqual([
      expect.objectContaining({ categoryId: catalog.food, plannedAmountMinor: 70_000n }),
    ]);
    expect(await entries()).toHaveLength(1);
  });

  it("lets only one of two concurrent first saves of a month create its budget", async () => {
    const catalog = await insertCatalog();
    const otherPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
    try {
      const other = drizzle({ client: otherPool });
      const results = await Promise.all([
        saveBudgetPlan(db, {
          month: MONTH,
          currency: "PLN",
          version: "new",
          items: [item(catalog.food, 1n)],
        }),
        saveBudgetPlan(other, {
          month: MONTH,
          currency: "PLN",
          version: "new",
          items: [item(catalog.food, 2n)],
        }),
      ]);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, reason: "stale" }]);
    } finally {
      await otherPool.end();
    }
    expect(await db.select().from(budgets)).toHaveLength(1);
    expect(await db.select().from(budgetItems)).toHaveLength(1);
    expect(await entries()).toHaveLength(1);
  });

  it("refuses a draft that breaks a rule, writing nothing", async () => {
    const catalog = await insertCatalog();
    const { budget } = await insertMigratedBudget(catalog);

    const result = await saveBudgetPlan(db, {
      month: MONTH,
      currency: "PLN",
      version: budget.version,
      items: [
        item(catalog.food, 1n),
        // A root with subcategories, and a labeled category without a label.
        item(catalog.home, 2n),
        item(catalog.labeled, 3n),
      ],
    });

    expect(result).toEqual({
      ok: false,
      reason: "invalid",
      problems: [
        { index: 1, field: "categoryId", reason: "category-not-plannable" },
        { index: 2, field: "label", reason: "label-required" },
      ],
    });
    expect((await budgetOf(MONTH)).version).toBe(budget.version);
    expect(await storedItems(budget.id)).toHaveLength(2);
    expect(await entries()).toEqual([]);
  });

  it("refuses an item whose category was deleted after the draft was read", async () => {
    const catalog = await insertCatalog();
    const gone = await insertRootCategory(db, { name: "Kategoria 4", kind: "expense" });
    await db.delete(categories).where(eq(categories.id, gone));

    expect(
      await saveBudgetPlan(db, {
        month: MONTH,
        currency: "PLN",
        version: "new",
        items: [item(catalog.income, 1n), item(gone, 2n)],
      }),
    ).toEqual({
      ok: false,
      reason: "invalid",
      problems: [{ index: 1, field: "categoryId", reason: "category-not-plannable" }],
    });
    expect(await db.select().from(budgets)).toEqual([]);
    expect(await entries()).toEqual([]);
  });

  it("gives a label the spelling the parts of its category use", async () => {
    const catalog = await insertCatalog();
    const account = await insertAccount(db, { name: "bank 1" });
    const [row] = await db
      .insert(transactions)
      .values({ accountId: account, amountMinor: -4_300n, bookingDate: "2026-02-10", origin: "manual" })
      .returning({ id: transactions.id });
    await db.insert(transactionParts).values({
      transactionId: row.id,
      categoryId: catalog.labeled,
      amountMinor: -4_300n,
      label: "SubSkrypcja",
      approved: true,
    });

    const result = await saveBudgetPlan(db, {
      month: MONTH,
      currency: "PLN",
      version: "new",
      items: [item(catalog.labeled, 4_300n, { label: "subskrypcja" })],
    });

    expect(result.ok).toBe(true);
    const budget = await budgetOf(MONTH);
    expect(await storedItems(budget.id)).toEqual([
      expect.objectContaining({ label: "SubSkrypcja", plannedAmountMinor: 4_300n }),
    ]);
  });
});

describe("listPlanLabels", () => {
  it("gives the labels of the items of labeled categories, once by key, merged after those of parts", async () => {
    const catalog = await insertCatalog();
    const [budget] = await db
      .insert(budgets)
      .values({ month: `${MONTH}-01`, currency: "PLN" })
      .returning({ id: budgets.id });
    const [other] = await db
      .insert(budgets)
      .values({ month: "2026-04-01", currency: "PLN" })
      .returning({ id: budgets.id });
    await db.insert(budgetItems).values([
      { budgetId: budget.id, categoryId: catalog.labeled, label: "Basen", plannedAmountMinor: 1n },
      { budgetId: budget.id, categoryId: catalog.labeled, label: "Subskrypcja", plannedAmountMinor: 1n },
      { budgetId: other.id, categoryId: catalog.labeled, label: "Subskrypcja", plannedAmountMinor: 1n },
      { budgetId: budget.id, categoryId: catalog.food, plannedAmountMinor: 1n },
    ]);

    const labels = await listPlanLabels(db);
    expect(labels).toEqual(new Map([[catalog.labeled, ["Basen", "Subskrypcja"]]]));
    expect(await listPlanLabels(db, [catalog.food])).toEqual(new Map());
    expect(await listPlanLabels(db, [])).toEqual(new Map());

    expect(
      mergeLabelSuggestions(new Map([[catalog.labeled, ["subskrypcja", "Paliwo"]]]), labels),
    ).toEqual(new Map([[catalog.labeled, ["subskrypcja", "Paliwo", "Basen"]]]));
  });
});
