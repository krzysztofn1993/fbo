import { describe, expect, it } from "vitest";

import { formatMonthTotalsCsv } from "@/lib/reporting/month-totals-csv";
import { emptyMonthTotals, type MonthTotals } from "@/lib/reporting/month-totals";

const HEADER =
  "scope,month,currency,income,expense,business_tax,savings_investment,expense_wo_btax," +
  "expense_wo_btax_sav,net,approved,total,completeness_bps,not_appr,not_appr_amount\n";

// Made-up totals; the amounts only need to be distinct.
const businessMarch: MonthTotals = {
  view: "business",
  month: "2026-03",
  currency: "PLN",
  income: 500_00n,
  incomeRefunds: 80_00n,
  expense: 700_00n,
  businessTax: 120_00n,
  savingsInvestment: 30_00n,
  expenseWithoutBusinessTax: 580_00n,
  expenseWithoutBusinessTaxAndSavings: 550_00n,
  net: -200_00n,
  pendingAmountMinor: -45_67n,
  transactionCount: 7,
  approvedCount: 4,
  needsReviewCount: 2,
  unclassifiedCount: 1,
  approvedBps: 5714,
};

// Above 2^53, where a `number` would lose the last digits.
const large = 2n ** 53n + 7n;

const allFebruary: MonthTotals = {
  ...emptyMonthTotals("all", "2026-02", "EUR"),
  income: large,
  incomeRefunds: 9n,
  expense: 1n,
  expenseWithoutBusinessTax: 1n,
  expenseWithoutBusinessTaxAndSavings: 1n,
  net: large - 1n,
  pendingAmountMinor: -large,
  transactionCount: 3,
  approvedCount: 3,
  approvedBps: 10_000,
};

describe("formatMonthTotalsCsv", () => {
  it("prints only the header line for no rows", () => {
    expect(formatMonthTotalsCsv([])).toBe(HEADER);
  });

  it("prints one line per row in the given order, every line ending with a newline", () => {
    expect(formatMonthTotalsCsv([businessMarch, allFebruary])).toBe(
      HEADER +
        "business,2026-03,PLN,50000,70000,12000,3000,58000,55000,-20000,4,7,5714,3,-4567\n" +
        "all,2026-02,EUR,9007199254740999,1,0,0,1,1,9007199254740998,3,3,10000,0,-9007199254740999\n",
    );
  });

  it("keeps the columns of the old report: the refunds share of the income is not one", () => {
    expect(formatMonthTotalsCsv([businessMarch]).split("\n")[0]).toBe(HEADER.trimEnd());
    expect(formatMonthTotalsCsv([{ ...businessMarch, incomeRefunds: 0n }])).toBe(
      formatMonthTotalsCsv([businessMarch]),
    );
  });

  it("prints the totals of a selection without transactions as zeros and complete", () => {
    expect(formatMonthTotalsCsv([emptyMonthTotals("personal", "2026-01", "PLN")])).toBe(
      `${HEADER}personal,2026-01,PLN,0,0,0,0,0,0,0,0,0,10000,0,0\n`,
    );
  });
});
