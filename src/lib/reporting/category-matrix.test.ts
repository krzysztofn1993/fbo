import { describe, expect, it } from "vitest";

import type { RootCategoryNode } from "@/lib/catalog/queries";
import { UNLABELED_PART_LABEL } from "@/lib/catalog/labels";
import { type CategoryId, CategoryIdSchema } from "@/lib/ids";
import { buildCategoryMatrix, type CategoryMatrix } from "@/lib/reporting/category-matrix";
import type { CategoryMonthTotal, MatrixSide } from "@/lib/reporting/category-totals";
import { monthsOfYear } from "@/lib/reporting/month";

const months = monthsOfYear("2026");

function id(n: number): CategoryId {
  return CategoryIdSchema.parse(`0190a000-0000-7000-8000-${String(n).padStart(12, "0")}`);
}

// Made-up categories: a root with subcategories, a labeled root, a root
// without either, and an income root, in the order of the tree.
const home = id(1);
const food = id(11);
const repairs = id(12);
const unused = id(13);
const car = id(2);
const gifts = id(3);
const salary = id(4);
const notInTree = id(9);

const tree: RootCategoryNode[] = [
  {
    id: home,
    name: "Dom",
    kind: "expense",
    type: "standard",
    children: [
      { id: food, name: "Jedzenie", kind: "expense", type: "standard" },
      { id: repairs, name: "Naprawy", kind: "expense", type: "standard" },
      { id: unused, name: "Ogród", kind: "expense", type: "standard" },
    ],
  },
  { id: car, name: "Samochód", kind: "expense", type: "labeled", children: [] },
  { id: gifts, name: "Prezenty", kind: "expense", type: "standard", children: [] },
  { id: salary, name: "Pensja", kind: "income", type: "standard", children: [] },
];

function total(
  month: string,
  rootId: CategoryId,
  categoryId: CategoryId,
  amountMinor: bigint,
  label: string | null = null,
  side: MatrixSide = "expense",
): CategoryMonthTotal {
  return {
    side,
    month,
    rootId,
    categoryId,
    labelKey: label === null ? null : label.trim().toLocaleLowerCase("pl"),
    label,
    amountMinor,
  };
}

/** Twelve cells, zero except the given months (1–12). */
function cells(values: Record<number, bigint>): bigint[] {
  return months.map((_, index) => values[index + 1] ?? 0n);
}

function sum(values: readonly bigint[]): bigint {
  return values.reduce((acc, value) => acc + value, 0n);
}

const totals: CategoryMonthTotal[] = [
  // Listed out of the order of the tree, which the matrix keeps.
  total("2026-02", gifts, gifts, 900n),
  total("2026-01", home, repairs, 300n),
  total("2026-01", home, food, 1000n),
  total("2026-03", home, food, 500n),
  // A refund that outweighs the expense of the month: a cell below zero.
  total("2026-04", home, food, -200n),
  total("2026-01", home, home, 50n),
  total("2026-01", car, car, 70n, "Serwis"),
  total("2026-01", car, car, 40n, UNLABELED_PART_LABEL),
  total("2026-02", car, car, 20n, "Paliwo"),
  total("2026-03", car, car, 10n, "Paliwo"),
  total("2026-02", car, car, 5n, "Autostrada"),
  total("2026-01", salary, salary, 10_000n, null, "income"),
];

function expenseMatrix(extra: CategoryMonthTotal[] = []): CategoryMatrix {
  return buildCategoryMatrix({ side: "expense", months, totals: [...totals, ...extra], tree });
}

describe("buildCategoryMatrix", () => {
  it("lists the roots with a total on its side in the order of the tree", () => {
    expect(expenseMatrix().rows.map((row) => row.name)).toEqual(["Dom", "Samochód", "Prezenty"]);
    const income = buildCategoryMatrix({ side: "income", months, totals, tree });
    expect(income.rows.map((row) => row.name)).toEqual(["Pensja"]);
    expect(income.rows[0].cells).toEqual(cells({ 1: 10_000n }));
  });

  it("unfolds a root into its subcategories with a total, then its own parts", () => {
    const [homeRow] = expenseMatrix().rows;
    expect(homeRow.cells).toEqual(cells({ 1: 1350n, 3: 500n, 4: -200n }));
    expect(homeRow.total).toBe(1650n);
    expect(homeRow.children).toEqual([
      {
        kind: "subcategory",
        categoryId: food,
        name: "Jedzenie",
        cells: cells({ 1: 1000n, 3: 500n, 4: -200n }),
        total: 1300n,
      },
      {
        kind: "subcategory",
        categoryId: repairs,
        name: "Naprawy",
        cells: cells({ 1: 300n }),
        total: 300n,
      },
      { kind: "direct", categoryId: home, cells: cells({ 1: 50n }), total: 50n },
    ]);
  });

  it("has no row of own parts when the root has none", () => {
    const matrix = buildCategoryMatrix({
      side: "expense",
      months,
      totals: totals.filter((row) => row.categoryId !== home),
      tree,
    });
    expect(matrix.rows[0].children.map((row) => row.kind)).toEqual(["subcategory", "subcategory"]);
  });

  it("unfolds a labeled root into its labels, alphabetically, the unlabeled label last", () => {
    const carRow = expenseMatrix().rows[1];
    expect(carRow.children.map((row) => (row.kind === "label" ? row.label : row.kind))).toEqual([
      "Autostrada",
      "Paliwo",
      "Serwis",
      UNLABELED_PART_LABEL,
    ]);
    expect(carRow.children[1]).toEqual({
      kind: "label",
      categoryId: car,
      labelKey: "paliwo",
      label: "Paliwo",
      cells: cells({ 2: 20n, 3: 10n }),
      total: 30n,
    });
  });

  it("orders labels whatever their case and puts the unlabeled one last even before others", () => {
    const matrix = buildCategoryMatrix({
      side: "expense",
      months,
      tree,
      totals: [
        total("2026-01", car, car, 1n, "serwis"),
        total("2026-01", car, car, 2n, UNLABELED_PART_LABEL),
        total("2026-01", car, car, 4n, "Ćwiczenia"),
        total("2026-01", car, car, 8n, "czynsz"),
        total("2026-01", car, car, 16n, "Zakupy"),
      ],
    });
    expect(
      matrix.rows[0].children.map((row) => (row.kind === "label" ? row.label : row.kind)),
    ).toEqual(["czynsz", "Ćwiczenia", "serwis", "Zakupy", UNLABELED_PART_LABEL]);
  });

  it("keeps labels that differ only in case in one row", () => {
    const matrix = buildCategoryMatrix({
      side: "expense",
      months,
      tree,
      totals: [
        { ...total("2026-01", car, car, 1n, "Etykieta Ś"), label: "ETYKIETA Ś" },
        { ...total("2026-02", car, car, 2n, "etykieta ś"), label: "ETYKIETA Ś" },
      ],
    });
    expect(matrix.rows[0].children).toEqual([
      {
        kind: "label",
        categoryId: car,
        labelKey: "etykieta ś",
        label: "ETYKIETA Ś",
        cells: cells({ 1: 1n, 2: 2n }),
        total: 3n,
      },
    ]);
  });

  it("does not unfold a root without subcategories or labels", () => {
    const gifts = expenseMatrix().rows[2];
    expect(gifts.children).toEqual([]);
    expect(gifts.cells).toEqual(cells({ 2: 900n }));
  });

  it("adds up columns from the roots, and the rows of a root to the root", () => {
    const matrix = expenseMatrix();
    expect(matrix.columnTotals).toEqual(cells({ 1: 1460n, 2: 925n, 3: 510n, 4: -200n }));
    expect(matrix.grandTotal).toBe(sum(matrix.columnTotals));
    months.forEach((_, index) => {
      expect(sum(matrix.rows.map((row) => row.cells[index]))).toBe(matrix.columnTotals[index]);
    });
    for (const row of matrix.rows) {
      expect(sum(row.cells)).toBe(row.total);
      if (row.children.length > 0) {
        months.forEach((_, index) => {
          expect(sum(row.children.map((child) => child.cells[index]))).toBe(row.cells[index]);
        });
      }
    }
  });

  it("leaves out a category the tree does not have and the months outside the matrix", () => {
    const matrix = expenseMatrix([
      total("2026-01", notInTree, notInTree, 1n),
      total("2026-01", home, notInTree, 2n),
      total("2025-12", gifts, gifts, 4n),
    ]);
    expect(matrix).toEqual(expenseMatrix());
  });

  it("gives an empty matrix without totals", () => {
    expect(buildCategoryMatrix({ side: "income", months, totals: [], tree })).toEqual({
      side: "income",
      months,
      rows: [],
      columnTotals: cells({}),
      grandTotal: 0n,
    });
  });
});
