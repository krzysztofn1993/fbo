import { describe, expect, it } from "vitest";

import { type AnnualAmounts, buildAnnualReport, divideRounded } from "@/lib/reporting/annual";
import type { Month } from "@/lib/reporting/month";
import { emptyMonthTotals, type MonthTotals } from "@/lib/reporting/month-totals";

/** Made-up totals of one month in PLN for all views: income, expense and counts. */
function row(month: Month, fields: Partial<MonthTotals> = {}): MonthTotals {
  const totals = { ...emptyMonthTotals("all", month, "PLN"), ...fields };
  const expenseWithoutBusinessTax = totals.expense - totals.businessTax;
  return {
    ...totals,
    expenseWithoutBusinessTax,
    expenseWithoutBusinessTaxAndSavings: expenseWithoutBusinessTax - totals.savingsInvestment,
    net: totals.income - totals.expense,
  };
}

function amounts(fields: Partial<AnnualAmounts>): AnnualAmounts {
  return {
    income: 0n,
    incomeRefunds: 0n,
    expense: 0n,
    businessTax: 0n,
    savingsInvestment: 0n,
    expenseWithoutBusinessTax: 0n,
    expenseWithoutBusinessTaxAndSavings: 0n,
    net: 0n,
    incomeAfterBusinessTax: 0n,
    ...fields,
  };
}

function report(year: string, now: Month, rows: MonthTotals[]) {
  return buildAnnualReport({ year, currency: "PLN", view: "all", rows, now });
}

describe("divideRounded", () => {
  it("rounds as the old version did", () => {
    expect(divideRounded(1_000_000n, 12n)).toBe(83_333n);
    expect(divideRounded(200_000n, 12n)).toBe(16_667n);
    expect(divideRounded(201n, 2n)).toBe(101n);
  });

  it("rounds a negative half away from zero, as the positive one", () => {
    expect(divideRounded(-201n, 2n)).toBe(-101n);
    expect(divideRounded(-199n, 2n)).toBe(-100n);
    expect(divideRounded(-1_000_000n, 12n)).toBe(-83_333n);
    expect(divideRounded(-200_000n, 12n)).toBe(-16_667n);
  });

  it("divides exactly where it can, zero too", () => {
    expect(divideRounded(36n, 12n)).toBe(3n);
    expect(divideRounded(0n, 7n)).toBe(0n);
  });

  it("stays exact beyond the safe integer range", () => {
    expect(divideRounded(12_000_000_000_000_000_006n, 12n)).toBe(1_000_000_000_000_000_001n);
  });

  it("refuses a divisor that is not positive", () => {
    expect(() => divideRounded(1n, 0n)).toThrow(RangeError);
    expect(() => divideRounded(1n, -2n)).toThrow(RangeError);
  });
});

describe("buildAnnualReport", () => {
  it("gives twelve months of a past year, a month without a row as zeros", () => {
    const result = report("2025", "2026-12", [
      row("2025-02", { income: 1_000_000n, transactionCount: 2, approvedCount: 2 }),
      row("2025-11", {
        income: 200_000n,
        incomeRefunds: 30_000n,
        expense: 50_000n,
        businessTax: 10_000n,
        savingsInvestment: 5_000n,
        transactionCount: 4,
        approvedCount: 3,
        needsReviewCount: 1,
        approvedBps: 7500,
      }),
    ]);

    expect(result.yearKind).toBe("past");
    expect(result.months.map((month) => month.month)).toEqual([
      "2025-01",
      "2025-02",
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
    ]);
    expect(result.months.every((month) => !month.future)).toBe(true);
    expect(result.months[0].amounts).toEqual(amounts({}));
    expect(result.months[0].completeness).toEqual({
      transactionCount: 0,
      approvedCount: 0,
      needsReviewCount: 0,
      unclassifiedCount: 0,
      approvedBps: 10_000,
    });
    expect(result.months[10].amounts).toEqual(
      amounts({
        income: 200_000n,
        incomeRefunds: 30_000n,
        expense: 50_000n,
        businessTax: 10_000n,
        savingsInvestment: 5_000n,
        expenseWithoutBusinessTax: 40_000n,
        expenseWithoutBusinessTaxAndSavings: 35_000n,
        net: 150_000n,
        incomeAfterBusinessTax: 190_000n,
      }),
    );

    expect(result.totals).toEqual(
      amounts({
        income: 1_200_000n,
        incomeRefunds: 30_000n,
        expense: 50_000n,
        businessTax: 10_000n,
        savingsInvestment: 5_000n,
        expenseWithoutBusinessTax: 40_000n,
        expenseWithoutBusinessTaxAndSavings: 35_000n,
        net: 1_150_000n,
        incomeAfterBusinessTax: 1_190_000n,
      }),
    );
    expect(result.monthsInAverage).toBe(12);
    // 1 200 000 / 12, 30 000 / 12, 50 000 / 12 = 4166.67, 10 000 / 12 = 833.33, …
    expect(result.averages).toEqual(
      amounts({
        income: 100_000n,
        incomeRefunds: 2_500n,
        expense: 4_167n,
        businessTax: 833n,
        savingsInvestment: 417n,
        expenseWithoutBusinessTax: 3_333n,
        expenseWithoutBusinessTaxAndSavings: 2_917n,
        net: 95_833n,
        incomeAfterBusinessTax: 99_167n,
      }),
    );
    expect(result.completeness).toEqual({
      transactionCount: 6,
      approvedCount: 5,
      needsReviewCount: 1,
      unclassifiedCount: 0,
      approvedBps: 8333,
    });
  });

  it("rounds the averages of a past year as the old version did", () => {
    const result = report("2025", "2026-01", [
      row("2025-01", { income: 1_000_000n, expense: 200_000n }),
    ]);
    expect(result.averages).toMatchObject({ income: 83_333n, expense: 16_667n, net: 66_667n });
  });

  it("averages a negative result half away from zero", () => {
    const result = report("2026", "2026-02", [
      row("2026-01", { expense: 101n }),
      row("2026-02", { expense: 100n }),
    ]);
    expect(result.totals.net).toBe(-201n);
    expect(result.averages?.net).toBe(-101n);
    expect(result.averages?.expense).toBe(101n);
  });

  it("leaves the months after the current one out of the current year", () => {
    const result = report("2026", "2026-03", [
      row("2026-01", { income: 300n, transactionCount: 1, approvedCount: 1 }),
      row("2026-03", {
        income: 600n,
        transactionCount: 2,
        approvedCount: 1,
        unclassifiedCount: 1,
        approvedBps: 5000,
      }),
      // Booked ahead, in a month still to come.
      row("2026-05", { income: 900n, transactionCount: 1, approvedCount: 1 }),
    ]);

    expect(result.yearKind).toBe("current");
    expect(result.months.map((month) => month.future)).toEqual([
      false,
      false,
      false,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(result.months[4]).toMatchObject({ month: "2026-05", future: true, amounts: null });
    expect(result.months[2].amounts).toMatchObject({ income: 600n });
    expect(result.totals.income).toBe(900n);
    expect(result.monthsInAverage).toBe(3);
    expect(result.averages?.income).toBe(300n);
    expect(result.completeness).toEqual({
      transactionCount: 3,
      approvedCount: 2,
      needsReviewCount: 0,
      unclassifiedCount: 1,
      approvedBps: 6666,
    });
  });

  it("has no average and no counted month in a future year", () => {
    const result = report("2027", "2026-12", [
      row("2027-01", { income: 500n, transactionCount: 1 }),
    ]);

    expect(result.yearKind).toBe("future");
    expect(result.months.every((month) => month.future && month.amounts === null)).toBe(true);
    expect(result.totals).toEqual(amounts({}));
    expect(result.averages).toBeNull();
    expect(result.monthsInAverage).toBe(0);
    expect(result.completeness.transactionCount).toBe(0);
  });

  it("gives a year without transactions zeros, and complete", () => {
    const result = report("2024", "2026-12", []);

    expect(result.totals).toEqual(amounts({}));
    expect(result.averages).toEqual(amounts({}));
    expect(result.completeness).toEqual({
      transactionCount: 0,
      approvedCount: 0,
      needsReviewCount: 0,
      unclassifiedCount: 0,
      approvedBps: 10_000,
    });
  });

  it("takes only the rows of its year, currency and view", () => {
    const result = report("2026", "2026-12", [
      row("2025-12", { income: 1n }),
      { ...row("2026-04", { income: 2n }), currency: "EUR" },
      { ...row("2026-04", { income: 4n }), view: "personal" },
      row("2026-04", { income: 8n }),
      row("2027-01", { income: 16n }),
    ]);

    expect(result.totals.income).toBe(8n);
    expect(result).toMatchObject({ year: "2026", currency: "PLN", view: "all" });
  });
});
