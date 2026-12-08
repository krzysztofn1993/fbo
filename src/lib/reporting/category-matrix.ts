// The category matrix of the annual report, for one side (expense or income):
// a row for each root category with anything on that side in the year, with
// its cells for the months and its total, and below it the rows it unfolds
// into — its subcategories, or the labels of a labeled category.
//
// The rules:
// - Roots and subcategories go in the order of the tree (`position`); a root
//   comes when it has a total on this side, even one of zero.
// - A root with subcategories unfolds into those with a total, then into a row
//   of the parts booked on the root itself, when there are any.
// - A labeled root unfolds into a row for each label, in Polish alphabetical
//   order whatever the case, with the label of the parts without one
//   (`UNLABELED_PART_LABEL`) last.
// - A root without either does not unfold.
// - A month without parts is 0; a cell may be below zero (a refund in an
//   expense category).
// - A column total is the sum of the root rows of that month, and the rows a
//   root unfolds into add up to it.
//
// Pure: built from the totals of `categoryMonthTotals` and the category tree,
// read in the same request. A total of a category the tree does not have (one
// deleted between the two reads) is left out. Imports only packages and
// relative `.ts` paths.

import type { RootCategoryNode } from "../catalog/queries.ts";
import { labelKey, UNLABELED_PART_LABEL } from "../catalog/labels.ts";
import type { CategoryId } from "../ids.ts";
import type { CategoryMonthTotal, MatrixSide } from "./category-totals.ts";
import type { Month } from "./month.ts";

/** The amounts of a row: one cell per month of the matrix, and their sum. */
export type MatrixAmounts = {
  /** In the order of `CategoryMatrix.months`, in minor units. */
  cells: bigint[];
  total: bigint;
};

/** A row a root category unfolds into. */
export type CategoryMatrixChildRow = MatrixAmounts &
  (
    | { kind: "subcategory"; categoryId: CategoryId; name: string }
    /** The parts booked on the root itself, which has subcategories. */
    | { kind: "direct"; categoryId: CategoryId }
    /** One label of a labeled root: `categoryId` is the root. */
    | { kind: "label"; categoryId: CategoryId; labelKey: string; label: string }
  );

export type CategoryMatrixRow = MatrixAmounts & {
  categoryId: CategoryId;
  name: string;
  /** Empty when the root does not unfold. */
  children: CategoryMatrixChildRow[];
};

export type CategoryMatrix = {
  side: MatrixSide;
  /** The months of the columns, from January. */
  months: Month[];
  rows: CategoryMatrixRow[];
  /** The sums of the root rows, one per month. */
  columnTotals: bigint[];
  grandTotal: bigint;
};

export type CategoryMatrixInput = {
  side: MatrixSide;
  months: readonly Month[];
  totals: readonly CategoryMonthTotal[];
  tree: readonly RootCategoryNode[];
};

const UNLABELED_KEY = labelKey(UNLABELED_PART_LABEL);

/** Cells of zero for the months, filled from the totals. */
function amountsOf(totals: readonly CategoryMonthTotal[], months: readonly Month[]): MatrixAmounts {
  const cells = months.map(() => 0n);
  for (const total of totals) {
    const index = months.indexOf(total.month);
    if (index !== -1) {
      cells[index] += total.amountMinor;
    }
  }
  return { cells, total: cells.reduce((sum, cell) => sum + cell, 0n) };
}

/** The labels as rows: alphabetical in Polish, ignoring case, the unlabeled label last. */
function labelRows(
  categoryId: CategoryId,
  totals: readonly CategoryMonthTotal[],
  months: readonly Month[],
): CategoryMatrixChildRow[] {
  const groups = new Map<string, { label: string; totals: CategoryMonthTotal[] }>();
  for (const total of totals) {
    if (total.labelKey === null) {
      continue;
    }
    const group = groups.get(total.labelKey);
    if (group === undefined) {
      groups.set(total.labelKey, { label: total.label ?? total.labelKey, totals: [total] });
    } else {
      group.totals.push(total);
    }
  }
  return [...groups]
    .sort(
      ([keyA, a], [keyB, b]) =>
        Number(keyA === UNLABELED_KEY) - Number(keyB === UNLABELED_KEY) ||
        a.label.localeCompare(b.label, "pl", { sensitivity: "base" }) ||
        (keyA < keyB ? -1 : keyA > keyB ? 1 : 0),
    )
    .map(([key, group]) => ({
      kind: "label",
      categoryId,
      labelKey: key,
      label: group.label,
      ...amountsOf(group.totals, months),
    }));
}

/** The rows a root unfolds into: subcategories and its own parts, or its labels. */
function childRows(
  root: RootCategoryNode,
  totals: readonly CategoryMonthTotal[],
  months: readonly Month[],
): CategoryMatrixChildRow[] {
  const rows: CategoryMatrixChildRow[] = [];
  for (const child of root.children) {
    const own = totals.filter((total) => total.categoryId === child.id);
    if (own.length > 0) {
      rows.push({
        kind: "subcategory",
        categoryId: child.id,
        name: child.name,
        ...amountsOf(own, months),
      });
    }
  }
  const onRoot = totals.filter((total) => total.categoryId === root.id);
  rows.push(...labelRows(root.id, onRoot, months));
  const direct = onRoot.filter((total) => total.labelKey === null);
  if (direct.length > 0 && root.children.length > 0) {
    rows.push({ kind: "direct", categoryId: root.id, ...amountsOf(direct, months) });
  }
  return rows;
}

/** The matrix of one side from the totals of the year and the category tree. */
export function buildCategoryMatrix({
  side,
  months,
  totals,
  tree,
}: CategoryMatrixInput): CategoryMatrix {
  const rows: CategoryMatrixRow[] = [];
  for (const root of tree) {
    const known = new Set<CategoryId>([root.id, ...root.children.map((child) => child.id)]);
    const own = totals.filter(
      (total) =>
        total.side === side &&
        total.rootId === root.id &&
        known.has(total.categoryId) &&
        months.includes(total.month),
    );
    if (own.length === 0) {
      continue;
    }
    rows.push({
      categoryId: root.id,
      name: root.name,
      ...amountsOf(own, months),
      children: childRows(root, own, months),
    });
  }
  const columnTotals = months.map((_, index) =>
    rows.reduce((sum, row) => sum + row.cells[index], 0n),
  );
  return {
    side,
    months: [...months],
    rows,
    columnTotals,
    grandTotal: columnTotals.reduce((sum, cell) => sum + cell, 0n),
  };
}
