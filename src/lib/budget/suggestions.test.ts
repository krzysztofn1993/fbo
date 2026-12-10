import { describe, expect, it } from "vitest";

import {
  categorySuggestion,
  divideRounded,
  manualSuggestion,
  suggestAmount,
} from "@/lib/budget/suggestions";

// The suggestions of the editor of the plan on made-up amounts in minor units.

describe("divideRounded", () => {
  it("rounds a half away from zero", () => {
    expect(divideRounded(3n, 2n)).toBe(2n);
    expect(divideRounded(-3n, 2n)).toBe(-2n);
    expect(divideRounded(5n, 2n)).toBe(3n);
    expect(divideRounded(-5n, 2n)).toBe(-3n);
  });

  it("rounds below a half toward zero and above it away from zero", () => {
    expect(divideRounded(10n, 3n)).toBe(3n);
    expect(divideRounded(-10n, 3n)).toBe(-3n);
    expect(divideRounded(11n, 3n)).toBe(4n);
    expect(divideRounded(-11n, 3n)).toBe(-4n);
  });

  it("keeps an exact quotient and zero", () => {
    expect(divideRounded(12n, 4n)).toBe(3n);
    expect(divideRounded(0n, 7n)).toBe(0n);
  });

  it("refuses a divisor that is not above zero", () => {
    expect(() => divideRounded(1n, 0n)).toThrow(RangeError);
  });
});

describe("suggestAmount", () => {
  it("counts months without execution as 0", () => {
    expect(suggestAmount([0n, 0n, 900n], "average")).toBe(300n);
    expect(suggestAmount([0n, 0n, 900n], "median")).toBe(0n);
    expect(suggestAmount([0n, 0n, 0n], "average")).toBe(0n);
  });

  it("rounds an average half away from zero, above and below zero", () => {
    // 55 350 / 12 = 4 612,5
    expect(suggestAmount([...Array.from({ length: 10 }, () => 0n), 38050n, 17300n], "average")).toBe(
      4613n,
    );
    expect(suggestAmount([1n, 2n], "average")).toBe(2n);
    expect(suggestAmount([-1n, -2n], "average")).toBe(-2n);
    expect(suggestAmount([-1n, 0n, 0n, 0n], "average")).toBe(0n);
  });

  it("takes the middle month of an odd number", () => {
    expect(suggestAmount([500n, 100n, 300n], "median")).toBe(300n);
    expect(suggestAmount([700n], "median")).toBe(700n);
  });

  it("averages the two middle months of an even number, a half away from zero", () => {
    expect(suggestAmount([400n, 100n, 300n, 200n], "median")).toBe(250n);
    expect(suggestAmount([0n, 1n, 2n, 9n], "median")).toBe(2n);
    expect(suggestAmount([0n, -1n, -2n, -9n], "median")).toBe(-2n);
  });

  it("orders amounts below zero for a median", () => {
    expect(suggestAmount([-500n, 100n, -50n], "median")).toBe(-50n);
  });

  it("suggests 0 without months", () => {
    expect(suggestAmount([], "average")).toBe(0n);
    expect(suggestAmount([], "median")).toBe(0n);
  });
});

describe("manualSuggestion", () => {
  it("subtracts what the fixed items plan in the month", () => {
    expect(manualSuggestion(200000n, 150000n)).toBe(50000n);
    expect(manualSuggestion(200000n, 0n)).toBe(200000n);
  });

  it("never goes below zero", () => {
    expect(manualSuggestion(100000n, 150000n)).toBe(0n);
    // An expense history below zero: refunds above the spending.
    expect(manualSuggestion(-3000n, 0n)).toBe(0n);
  });
});

describe("categorySuggestion", () => {
  const monthly = [100n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 600n, 300n, 900n];

  it("takes the last months of the history", () => {
    expect(
      categorySuggestion({ monthly, historyMonths: 12, months: 3, method: "average", fixed: 0n }),
    ).toEqual({ history: 600n, fixed: 0n, amount: 600n });
    expect(
      categorySuggestion({ monthly, historyMonths: 12, months: 6, method: "median", fixed: 0n }),
    ).toEqual({ history: 150n, fixed: 0n, amount: 150n });
    // 1 900 / 12 = 158,33
    expect(
      categorySuggestion({ monthly, historyMonths: 12, months: 12, method: "average", fixed: 0n }),
    ).toEqual({ history: 158n, fixed: 0n, amount: 158n });
  });

  it("subtracts the fixed items and keeps both numbers", () => {
    expect(
      categorySuggestion({ monthly, historyMonths: 12, months: 3, method: "median", fixed: 250n }),
    ).toEqual({ history: 600n, fixed: 250n, amount: 350n });
    expect(
      categorySuggestion({ monthly, historyMonths: 12, months: 3, method: "median", fixed: 800n }),
    ).toEqual({ history: 600n, fixed: 800n, amount: 0n });
  });

  it("counts a category without execution as zeros", () => {
    expect(
      categorySuggestion({
        monthly: undefined,
        historyMonths: 12,
        months: 12,
        method: "average",
        fixed: 0n,
      }),
    ).toEqual({ history: 0n, fixed: 0n, amount: 0n });
  });
});
