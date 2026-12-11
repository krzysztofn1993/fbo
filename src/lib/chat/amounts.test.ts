// The amount rules of the chat: how the model reads an amount, which `_minor`
// columns cannot be read as amounts, and the totals of a range of months.

import { describe, expect, it } from "vitest";

import {
  modelAmountText,
  modelResultColumns,
  modelResultRows,
  totalsRangeSums,
  unconvertibleAmountColumns,
} from "@/lib/chat/amounts";
import type { ChatTotalsRow } from "@/lib/chat/events";

describe("modelAmountText", () => {
  it("writes an amount in the main unit with plain spaces", () => {
    expect(modelAmountText(123456n, "PLN")).toBe("1 234,56 zł");
    expect(modelAmountText(-123456n, "PLN")).toBe("-1 234,56 zł");
    expect(modelAmountText(5n, "PLN")).toBe("0,05 zł");
    expect(modelAmountText(4200n, "EUR")).toBe("42,00 €");
    expect(modelAmountText(1234567n, "JPY")).toBe("1 234 567 JPY");
    expect(modelAmountText(123456789n, "PLN")).not.toMatch(/[  ]/);
  });
});

describe("modelResultRows", () => {
  it("converts the amount cells and keeps every other cell", () => {
    const columns = ["currency", "expense_minor", "month", "count", "label"];
    expect(
      modelResultRows(columns, [
        ["PLN", "123456", "2026-03", 3, null],
        ["JPY", 1500, "2026-03", 1, "a"],
        ["EUR", null, "2026-04", 0, "b"],
      ]),
    ).toEqual([
      ["PLN", "1 234,56 zł", "2026-03", 3, null],
      ["JPY", "1 500 JPY", "2026-03", 1, "a"],
      ["EUR", null, "2026-04", 0, "b"],
    ]);
  });
});

describe("modelResultColumns", () => {
  it("drops _minor from the amount columns the model reads in the main unit", () => {
    expect(modelResultColumns(["currency", "expense_minor", "month", "income_minor"])).toEqual([
      "currency",
      "expense",
      "month",
      "income",
    ]);
  });

  it("keeps _minor when the result has a column of the bare name already", () => {
    expect(modelResultColumns(["expense", "expense_minor", "currency"])).toEqual([
      "expense",
      "expense_minor",
      "currency",
    ]);
    expect(modelResultColumns(["_minor", "currency"])).toEqual(["_minor", "currency"]);
  });
});

describe("unconvertibleAmountColumns", () => {
  it("accepts amounts with a currency, negative values and null cells", () => {
    expect(
      unconvertibleAmountColumns(
        ["currency", "expense_minor", "income_minor"],
        [
          ["PLN", "-500", null],
          ["EUR", 100, "0"],
          [null, null, null],
        ],
      ),
    ).toEqual([]);
  });

  it("names a _minor column without a currency in the row", () => {
    expect(unconvertibleAmountColumns(["expense_minor"], [["123"]])).toEqual(["expense_minor"]);
    expect(
      unconvertibleAmountColumns(
        ["currency", "expense_minor", "income_minor"],
        [
          ["PLN", "1", "2"],
          [null, "3", null],
        ],
      ),
    ).toEqual(["expense_minor"]);
  });

  it("names a _minor column with a value that is not a whole number, once", () => {
    expect(
      unconvertibleAmountColumns(
        ["currency", "avg_minor", "expense_minor"],
        [
          ["PLN", "12.5", "1"],
          ["PLN", "7.25", "2"],
        ],
      ),
    ).toEqual(["avg_minor"]);
  });

  it("ignores columns that do not end in _minor", () => {
    expect(unconvertibleAmountColumns(["share"], [["12.5"]])).toEqual([]);
  });
});

function totals(
  view: ChatTotalsRow["view"],
  month: string,
  currency: string,
  amount: string,
  count: number,
): ChatTotalsRow {
  return {
    view,
    month,
    currency,
    income: amount,
    incomeRefunds: "0",
    expense: amount,
    businessTax: "0",
    savingsInvestment: "0",
    expenseWithoutBusinessTax: amount,
    expenseWithoutBusinessTaxAndSavings: amount,
    net: amount,
    pendingAmountMinor: "0",
    transactionCount: count,
    approvedCount: count,
    needsReviewCount: 0,
    unclassifiedCount: 0,
    approvedBps: 10000,
  };
}

describe("totalsRangeSums", () => {
  it("gives nothing for one month", () => {
    expect(totalsRangeSums([totals("all", "2026-03", "PLN", "100", 1)])).toEqual([]);
    expect(totalsRangeSums([])).toEqual([]);
  });

  it("sums three months of one view and currency as bigint digit text", () => {
    expect(
      totalsRangeSums([
        totals("all", "2026-01", "PLN", "9007199254740993", 1),
        totals("all", "2026-02", "PLN", "200", 2),
        totals("all", "2026-03", "PLN", "300", 3),
      ]),
    ).toEqual([
      {
        view: "all",
        currency: "PLN",
        fromMonth: "2026-01",
        toMonth: "2026-03",
        income: "9007199254741493",
        incomeRefunds: "0",
        expense: "9007199254741493",
        businessTax: "0",
        savingsInvestment: "0",
        expenseWithoutBusinessTax: "9007199254741493",
        expenseWithoutBusinessTaxAndSavings: "9007199254741493",
        net: "9007199254741493",
        pendingAmountMinor: "0",
        transactionCount: 6,
        approvedCount: 6,
        needsReviewCount: 0,
        unclassifiedCount: 0,
      },
    ]);
  });

  it("sums each view and currency apart and leaves out a pair with one month", () => {
    const sums = totalsRangeSums([
      totals("all", "2026-01", "EUR", "10", 1),
      totals("all", "2026-01", "PLN", "100", 1),
      totals("business", "2026-01", "PLN", "-5", 1),
      totals("all", "2026-02", "PLN", "-150", 1),
      totals("business", "2026-03", "PLN", "7", 2),
    ]);
    expect(sums).toMatchObject([
      { view: "all", currency: "PLN", fromMonth: "2026-01", toMonth: "2026-02", expense: "-50" },
      { view: "business", currency: "PLN", fromMonth: "2026-01", toMonth: "2026-03", expense: "2" },
    ]);
    expect(sums.map((sum) => sum.transactionCount)).toEqual([2, 3]);
    expect(sums[0]).not.toHaveProperty("approvedBps");
  });
});
