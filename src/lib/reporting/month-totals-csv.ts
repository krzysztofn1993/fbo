// The month totals as CSV, one line per view, month and currency, in the
// columns of the comparison report of the old version, so the two can be
// compared with `diff`.
//
// Amounts are whole numbers in minor units, without separators. Loaded by a
// plain `node` script, so it imports only relative `.ts` paths and uses
// erasable TypeScript only.

import type { MonthTotals } from "./month-totals.ts";

const HEADER = [
  "scope",
  "month",
  "currency",
  "income",
  "expense",
  "business_tax",
  "savings_investment",
  "expense_wo_btax",
  "expense_wo_btax_sav",
  "net",
  "approved",
  "total",
  "completeness_bps",
  "not_appr",
  "not_appr_amount",
];

function line(row: MonthTotals): string {
  return [
    row.view,
    row.month,
    row.currency,
    row.income,
    row.expense,
    row.businessTax,
    row.savingsInvestment,
    row.expenseWithoutBusinessTax,
    row.expenseWithoutBusinessTaxAndSavings,
    row.net,
    row.approvedCount,
    row.transactionCount,
    row.approvedBps,
    row.transactionCount - row.approvedCount,
    row.pendingAmountMinor,
  ]
    .map(String)
    .join(",");
}

/** The header and one line per row in the given order, each ending with `\n`. */
export function formatMonthTotalsCsv(rows: readonly MonthTotals[]): string {
  return [HEADER.join(","), ...rows.map(line)].map((text) => `${text}\n`).join("");
}
