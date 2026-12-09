import { describe, expect, it } from "vitest";

import { budgetSections } from "@/lib/budget/budget-groups";
import type { BudgetLine } from "@/lib/budget/month-budget";
import type { CategoryTreeRoot } from "@/lib/catalog/queries";
import {
  BudgetItemIdSchema,
  type CategoryId,
  CategoryIdSchema,
  FixedPlanItemIdSchema,
} from "@/lib/ids";

// The lines of a month in the sections and groups of the budget page, on a
// made-up tree: the order of the tree, the sums of groups and sections, an
// overrun, execution outside the plan and the items to fix.

const id = (n: number): CategoryId =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000003${String(n).padStart(2, "0")}`);

// Positions differ from the order of the IDs, so only the tree gives the order.
const tree: CategoryTreeRoot[] = [
  {
    id: id(9),
    name: "Kategoria B",
    kind: "expense",
    type: "standard",
    builtinRole: null,
    children: [
      { id: id(8), name: "Podkategoria 2", kind: "expense", type: "standard" },
      { id: id(7), name: "Podkategoria 1", kind: "expense", type: "standard" },
    ],
  },
  {
    id: id(5),
    name: "Kategoria A",
    kind: "expense",
    type: "labeled",
    builtinRole: null,
    children: [],
  },
  {
    id: id(4),
    name: "Kategoria C",
    kind: "income",
    type: "standard",
    builtinRole: null,
    children: [
      { id: id(3), name: "Podkategoria 3", kind: "income", type: "standard" },
      { id: id(2), name: "Przelewy", kind: "transfer", type: "standard" },
    ],
  },
];

let itemNumber = 0;

function line(
  categoryId: CategoryId,
  rootCategoryId: CategoryId,
  categoryKind: BudgetLine["categoryKind"],
  {
    planned,
    executed,
    label = null,
    problem = null,
    fixed = [],
  }: {
    planned: bigint | null;
    executed: bigint;
    label?: string | null;
    problem?: BudgetLine["itemProblem"];
    /** Occurrences of fixed items: their amount, and whether they are skipped. */
    fixed?: { amountMinor: bigint; skipped?: boolean }[];
  },
): BudgetLine {
  itemNumber += 1;
  return {
    categoryId,
    rootCategoryId,
    categoryKind,
    labelKey: label?.toLocaleLowerCase("pl") ?? null,
    label,
    item:
      planned === null
        ? null
        : {
            id: BudgetItemIdSchema.parse(
              `01900000-0000-7000-8000-0000000004${String(itemNumber).padStart(2, "0")}`,
            ),
            label,
            plannedAmountMinor: planned,
            reportingClass: "standard",
            planningMethod: "manual",
            lookbackMonths: null,
            note: null,
          },
    itemProblem: problem,
    plannedManual: planned ?? 0n,
    plannedFixed: fixed.reduce(
      (sum, occurrence) => (occurrence.skipped === true ? sum : sum + occurrence.amountMinor),
      0n,
    ),
    fixedOccurrences: fixed.map((occurrence, index) => ({
      itemId: FixedPlanItemIdSchema.parse(
        `01900000-0000-7000-8000-0000000005${String(index).padStart(2, "0")}`,
      ),
      name: `Pozycja ${index + 1}`,
      dueDate: "2026-03-10",
      amountMinor: occurrence.amountMinor,
      status: occurrence.skipped === true ? "skipped" : "expected",
    })),
    executed,
  };
}

describe("budgetSections", () => {
  it("groups the lines by root in the order of the tree, with the sums", () => {
    const sections = budgetSections(
      [
        line(id(3), id(4), "income", { planned: 800000n, executed: 900000n }),
        line(id(5), id(5), "expense", { planned: 100000n, executed: 123456n, label: "Żurek" }),
        line(id(5), id(5), "expense", { planned: 15000n, executed: 0n, label: "Etykieta 2" }),
        line(id(7), id(9), "expense", { planned: 120000n, executed: 98400n }),
        line(id(8), id(9), "expense", { planned: null, executed: 44800n }),
      ],
      tree,
    );

    expect(sections.hasPlan).toBe(true);
    expect(sections.toFix).toEqual([]);
    expect(sections.expense.groups.map((group) => group.rootName)).toEqual([
      "Kategoria B",
      "Kategoria A",
    ]);
    const [groupB, groupA] = sections.expense.groups;
    expect(groupB.rows.map((row) => row.categoryName)).toEqual([
      "Podkategoria 2",
      "Podkategoria 1",
    ]);
    expect(groupB.rows.map((row) => row.outsidePlan)).toEqual([true, false]);
    expect(groupB).toMatchObject({ planned: 120000n, executed: 143200n, left: -23200n });
    // Polish order: "Ż" after "E".
    expect(groupA.rows.map((row) => row.line.label)).toEqual(["Etykieta 2", "Żurek"]);
    expect(groupA.rows.map((row) => [row.left, row.overrun])).toEqual([
      [15000n, false],
      [-23456n, true],
    ]);
    expect(sections.expense).toMatchObject({
      planned: 235000n,
      executed: 266656n,
      left: -31656n,
    });
    // Income beyond its plan is no overrun.
    expect(sections.income.groups).toHaveLength(1);
    expect(sections.income.groups[0].rows[0]).toMatchObject({ left: -100000n, overrun: false });
    expect(sections.income).toMatchObject({ planned: 800000n, executed: 900000n });
  });

  it("adds the fixed plan to the plan by hand, in the rows and apart in the sums", () => {
    const sections = budgetSections(
      [
        // By hand and fixed in one line, beyond its plan.
        line(id(7), id(9), "expense", {
          planned: 10000n,
          executed: 40000n,
          fixed: [{ amountMinor: 20000n }, { amountMinor: 5000n, skipped: true }],
        }),
        // Fixed alone: a line of the plan, not outside it.
        line(id(8), id(9), "expense", { planned: null, executed: 0n, fixed: [{ amountMinor: 3000n }] }),
      ],
      tree,
    );

    expect(sections).toMatchObject({ hasManualPlan: true, hasFixedPlan: true, hasPlan: true });
    const [fixedOnly, both] = sections.expense.groups[0].rows;
    expect(fixedOnly).toMatchObject({ outsidePlan: false, planned: 3000n, left: 3000n });
    expect(both).toMatchObject({ planned: 30000n, left: -10000n, overrun: true });
    expect(sections.expense).toMatchObject({
      planned: 33000n,
      plannedManual: 10000n,
      plannedFixed: 23000n,
      left: -7000n,
    });
  });

  it("a month with only skipped occurrences has a plan, but nothing by hand", () => {
    const sections = budgetSections(
      [
        line(id(7), id(9), "expense", {
          planned: null,
          executed: 0n,
          fixed: [{ amountMinor: 5000n, skipped: true }],
        }),
      ],
      tree,
    );
    expect(sections).toMatchObject({ hasManualPlan: false, hasFixedPlan: true, hasPlan: true });
    expect(sections.expense.groups[0].rows[0]).toMatchObject({ outsidePlan: false, planned: 0n });
  });

  it("an expense outside the plan is no overrun", () => {
    const sections = budgetSections(
      [line(id(8), id(9), "expense", { planned: null, executed: 5000n })],
      tree,
    );
    expect(sections.hasPlan).toBe(false);
    expect(sections.expense.groups[0].rows[0]).toMatchObject({
      outsidePlan: true,
      overrun: false,
      left: -5000n,
    });
  });

  it("keeps the items to fix out of the sections and their sums", () => {
    const sections = budgetSections(
      [
        line(id(2), id(4), "transfer", {
          planned: 20000n,
          executed: 0n,
          problem: "category-not-plannable",
        }),
        line(id(5), id(5), "expense", { planned: 10000n, executed: 0n, problem: "label-required" }),
        line(id(3), id(4), "income", { planned: 500n, executed: 0n }),
      ],
      tree,
    );

    expect(sections.hasPlan).toBe(true);
    expect(sections.toFix.map((row) => [row.categoryPath, row.problem])).toEqual([
      ["Kategoria A", "label-required"],
      ["Kategoria C / Przelewy", "category-not-plannable"],
    ]);
    expect(sections.expense.groups).toEqual([]);
    expect(sections.expense.planned).toBe(0n);
    expect(sections.income.planned).toBe(500n);
  });

  it("puts a category missing from the tree after the known ones of its root", () => {
    const sections = budgetSections(
      [
        line(id(30), id(9), "expense", { planned: 100n, executed: 0n }),
        line(id(7), id(9), "expense", { planned: 200n, executed: 0n }),
        line(id(31), id(32), "expense", { planned: 300n, executed: 0n }),
      ],
      tree,
    );
    expect(sections.expense.groups.map((group) => group.rootName)).toEqual(["Kategoria B", null]);
    expect(sections.expense.groups[0].rows.map((row) => row.categoryName)).toEqual([
      "Podkategoria 1",
      null,
    ]);
  });
});
