// Made-up category matrices of the annual report for the kitchen sink, built
// from the made-up month totals of the report so that each column adds up to
// the expense (income) of its month in the table: a root with subcategories
// and parts on the root itself, a labeled root with its labels and "Bez
// etykiety", roots without anything to unfold, a cell below zero (a refund in
// an expense category) in March, and the built-in refunds with its labels.
// Two roots have names in capitals as the old version spelled them, one a
// long single word and one with "/", which must wrap only between words or
// after the slash.

import { labelKey, UNLABELED_PART_LABEL } from "@/lib/catalog/labels";
import type { RootCategoryNode } from "@/lib/catalog/queries";
import { type CategoryId, CategoryIdSchema } from "@/lib/ids";
import { buildCategoryMatrix, type CategoryMatrix } from "@/lib/reporting/category-matrix";
import type { CategoryMonthTotal, MatrixSide } from "@/lib/reporting/category-totals";
import { type Month, monthsOfYear, type Year } from "@/lib/reporting/month";
import type { MonthTotals } from "@/lib/reporting/month-totals";

const matrixCategoryId = (n: number) =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000003${String(n).padStart(2, "0")}`);

const ids = {
  rootA: matrixCategoryId(1),
  sub1: matrixCategoryId(2),
  sub2: matrixCategoryId(3),
  rootB: matrixCategoryId(4),
  rootC: matrixCategoryId(5),
  rootD: matrixCategoryId(6),
  rootE: matrixCategoryId(7),
  sub3: matrixCategoryId(8),
  refunds: matrixCategoryId(9),
};

const sampleMatrixTree: RootCategoryNode[] = [
  {
    id: ids.rootA,
    name: "MIESZKANIE/OGRÓD",
    kind: "expense",
    type: "standard",
    children: [
      { id: ids.sub1, name: "Podkategoria 1", kind: "expense", type: "standard" },
      { id: ids.sub2, name: "Podkategoria 2", kind: "expense", type: "standard" },
    ],
  },
  { id: ids.rootB, name: "TELEKOMUNIKACJA", kind: "expense", type: "labeled", children: [] },
  { id: ids.rootC, name: "Podatki", kind: "expense", type: "standard", children: [] },
  { id: ids.rootD, name: "Oszczędności", kind: "expense", type: "standard", children: [] },
  {
    id: ids.rootE,
    name: "Kategoria E",
    kind: "income",
    type: "standard",
    children: [{ id: ids.sub3, name: "Podkategoria 3", kind: "income", type: "standard" }],
  },
  { id: ids.refunds, name: "Zwroty", kind: "income", type: "labeled", children: [] },
];

function total(
  side: MatrixSide,
  row: MonthTotals,
  rootId: CategoryId,
  categoryId: CategoryId,
  amountMinor: bigint,
  label: string | null = null,
): CategoryMonthTotal {
  return {
    side,
    month: row.month,
    rootId,
    categoryId,
    labelKey: label === null ? null : labelKey(label),
    label,
    amountMinor,
  };
}

/**
 * The made-up income of the built-in refunds in `month`: none in March, the
 * same in every other month. The month totals of the report take it as their
 * share of refunds, so the refunds row of the income matrix gives it too.
 */
export function sampleRefund(month: Month): bigint {
  return month.endsWith("-03") ? 0n : 15000n;
}

/** The totals of one month, split so that each side adds up to the month totals. */
function monthCategoryTotals(row: MonthTotals): CategoryMonthTotal[] {
  const march = row.month.endsWith("-03");
  const labelTwo = march ? -8000n : 18000n;
  const fixedExpense = 120000n + 5000n + 30000n + labelTwo + 2500n;
  const totals = [
    total("expense", row, ids.rootA, ids.sub1, 120000n),
    total(
      "expense",
      row,
      ids.rootA,
      ids.sub2,
      row.expense - fixedExpense - row.businessTax - row.savingsInvestment,
    ),
    total("expense", row, ids.rootA, ids.rootA, 5000n),
    total("expense", row, ids.rootB, ids.rootB, 30000n, "Etykieta 1"),
    total("expense", row, ids.rootB, ids.rootB, labelTwo, "Etykieta 2"),
    total("expense", row, ids.rootB, ids.rootB, 2500n, UNLABELED_PART_LABEL),
  ];
  if (row.businessTax !== 0n) {
    totals.push(total("expense", row, ids.rootC, ids.rootC, row.businessTax));
  }
  if (row.savingsInvestment !== 0n) {
    totals.push(total("expense", row, ids.rootD, ids.rootD, row.savingsInvestment));
  }
  const refund = sampleRefund(row.month);
  totals.push(total("income", row, ids.rootE, ids.sub3, row.income - refund));
  if (refund !== 0n) {
    totals.push(total("income", row, ids.refunds, ids.refunds, refund, "Etykieta 3"));
  }
  return totals;
}

/** The matrices of expense and income of `year` from its made-up month totals. */
export function sampleMatrices(
  year: Year,
  rows: readonly MonthTotals[],
): Record<MatrixSide, CategoryMatrix> {
  const months = monthsOfYear(year);
  const totals = rows.flatMap(monthCategoryTotals);
  return {
    expense: buildCategoryMatrix({ side: "expense", months, totals, tree: sampleMatrixTree }),
    income: buildCategoryMatrix({ side: "income", months, totals, tree: sampleMatrixTree }),
  };
}
