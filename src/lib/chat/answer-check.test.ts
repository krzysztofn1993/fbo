// The check of the numbers in an answer: the amounts it writes against the
// amounts of its results, on made-up evidence in PLN and EUR.

import { describe, expect, it } from "vitest";

import { answerAmountMismatches } from "@/lib/chat/answer-check";
import type { ChatEvidence, ChatQueryEvidence } from "@/lib/chat/conversation";
import type { ChatTotalsRow } from "@/lib/chat/events";

function query(columns: string[], rows: (string | number | null)[][]): ChatQueryEvidence {
  return { kind: "query", sql: "SELECT 1", columns, rows, rowCount: rows.length, truncated: false };
}

function totalsRow(month: string, currency: string, expense: string): ChatTotalsRow {
  return {
    view: "all",
    month,
    currency,
    income: "0",
    incomeRefunds: "0",
    expense,
    businessTax: "0",
    savingsInvestment: "0",
    expenseWithoutBusinessTax: expense,
    expenseWithoutBusinessTaxAndSavings: expense,
    net: `-${expense}`,
    pendingAmountMinor: "0",
    transactionCount: 2,
    approvedCount: 2,
    needsReviewCount: 0,
    unclassifiedCount: 0,
    approvedBps: 10000,
  };
}

/** Made-up results: two categories in PLN and one amount in EUR. */
const evidence: ChatEvidence[] = [
  query(
    ["category_path", "currency", "expense_minor"],
    [
      ["Kategoria A", "PLN", "266656"],
      ["Kategoria B", "PLN", "-50000"],
      ["Kategoria C", "EUR", 4200],
    ],
  ),
];

describe("answerAmountMismatches", () => {
  it("gives nothing for an answer without evidence and without amounts", () => {
    expect(answerAmountMismatches("Nie mam danych o tym miesiącu.", [])).toEqual([]);
  });

  it("passes an exact copy of a result, however it is written", () => {
    const answers = [
      "Wydatki: 2 666,56 zł.",
      // A no-break space between the groups and before the currency.
      "Wydatki: 2 666,56 zł.",
      // A dot as the decimal separator.
      "Wydatki: 2666.56 zł.",
      // The code before the number.
      "Wydatki: PLN 2 666,56.",
      // No decimal places when they are zero, and the sign of a transaction.
      "Kategoria B: -500 zł, Kategoria C: 42 EUR.",
    ];
    for (const answer of answers) {
      expect(answerAmountMismatches(answer, evidence)).toEqual([]);
    }
  });

  it("reads zł, PLN, €, EUR, euro and złotych", () => {
    const answer =
      "Razem 2 666,56 zł, czyli 2 666,56 PLN, oraz 500 złotych; w euro 42,00 €, 42 EUR i 42 euro.";
    expect(answerAmountMismatches(answer, evidence)).toEqual([]);
    expect(answerAmountMismatches("Wydatki: 7 złotych i 8 euro.", evidence)).toEqual([
      { text: "7 złotych", amountMinor: 700n, currency: "PLN" },
      { text: "8 euro", amountMinor: 800n, currency: "EUR" },
    ]);
  });

  it("flags an amount 100 or 10 times a result", () => {
    expect(answerAmountMismatches("Wydatki: 266 656,00 zł i 420,00 €.", evidence)).toEqual([
      { text: "266 656,00 zł", amountMinor: 26665600n, currency: "PLN" },
      { text: "420,00 €", amountMinor: 42000n, currency: "EUR" },
    ]);
  });

  it("passes the difference of two results and flags their sum", () => {
    // 2 666,56 − 500,00 = 2 166,56; 2 666,56 + 500,00 = 3 166,56.
    expect(answerAmountMismatches("Różnica to 2 166,56 zł.", evidence)).toEqual([]);
    expect(answerAmountMismatches("Razem 3 166,56 zł.", evidence)).toEqual([
      { text: "3 166,56 zł", amountMinor: 316656n, currency: "PLN" },
    ]);
  });

  it("passes the total of a range of months", () => {
    const totals: ChatEvidence[] = [
      { kind: "totals", rows: [totalsRow("2026-02", "PLN", "10000"), totalsRow("2026-03", "PLN", "2550")] },
    ];
    expect(answerAmountMismatches("W lutym i marcu razem 125,50 zł.", totals)).toEqual([]);
    expect(answerAmountMismatches("Luty: 100,00 zł, marzec: 25,50 zł.", totals)).toEqual([]);
  });

  it("ignores counts, years, percentages and dates", () => {
    expect(
      answerAmountMismatches(
        "W marcu 2026 były 3 transakcje na 42 zł, 15% wydatków, ostatnia 05.03.2026.",
        [query(["currency", "amount_minor"], [["PLN", "4200"]])],
      ),
    ).toEqual([]);
    expect(answerAmountMismatches("W marcu 2026 były 3 transakcje na 43 zł.", evidence)).toEqual([
      { text: "43 zł", amountMinor: 4300n, currency: "PLN" },
    ]);
  });

  it("reads dots between the thousands when a decimal comma follows", () => {
    expect(answerAmountMismatches("Wydatki: 2.666,56 zł.", evidence)).toEqual([]);
    expect(answerAmountMismatches("Wydatki: 266.656,00 zł.", evidence)).toEqual([
      { text: "266.656,00 zł", amountMinor: 26665600n, currency: "PLN" },
    ]);
  });

  it("reads a thin space between the thousands", () => {
    expect(answerAmountMismatches("Wydatki: 2\u2009666,56\u2009zł.", evidence)).toEqual([]);
    expect(answerAmountMismatches("Wydatki: 266\u2009656,00 zł.", evidence)).toEqual([
      { text: "266\u2009656,00 zł", amountMinor: 26665600n, currency: "PLN" },
    ]);
  });

  it("reads no count or year written after a currency name", () => {
    expect(answerAmountMismatches("W PLN 12 transakcji, w EUR 3 transakcje.", evidence)).toEqual([]);
    expect(answerAmountMismatches("Wydatki w euro 2026 roku: 42,00 €.", evidence)).toEqual([]);
  });

  it("passes the amounts the model read before in the conversation", () => {
    const known = [{ text: "1 000 zł", amountMinor: 100000n, currency: "PLN" }];
    const answer = "Tak, 2 666,56 zł to więcej niż 1 000 zł, o 1 666,56 zł.";
    expect(answerAmountMismatches(answer, evidence, known)).toEqual([]);
    expect(answerAmountMismatches(answer, evidence)).toEqual([
      { text: "1 000 zł", amountMinor: 100000n, currency: "PLN" },
      { text: "1 666,56 zł", amountMinor: 166656n, currency: "PLN" },
    ]);
  });

  it("flags an amount in a currency with no evidence", () => {
    expect(answerAmountMismatches("Na koncie było 42,00 USD.", evidence)).toEqual([
      { text: "42,00 USD", amountMinor: 4200n, currency: "USD" },
    ]);
  });

  describe("a digit that ends a name, glued to the amount after it", () => {
    const categories: ChatEvidence[] = [
      query(
        ["category_path", "currency", "expense_minor"],
        [
          ["Kategoria B / Podkategoria 1", "PLN", "98400"],
          ["Kategoria B / Podkategoria 2", "PLN", "44800"],
          ["Kategoria A", "PLN", "266656"],
          ["Kategoria C", "EUR", "4200"],
        ],
      ),
    ];

    it("passes the amount read without its leading group", () => {
      expect(
        answerAmountMismatches(
          "Kategoria B / Podkategoria 1 984,00 zł, Kategoria B / Podkategoria 2 448,00 zł.",
          categories,
        ),
      ).toEqual([]);
    });

    it("never reads a rest that starts with a zero", () => {
      const small: ChatEvidence[] = [query(["currency", "expense_minor"], [["PLN", "8400"]])];
      expect(answerAmountMismatches("Podkategoria 1 084,00 zł", small)).toEqual([
        { text: "1 084,00 zł", amountMinor: 108400n, currency: "PLN" },
      ]);
    });

    it("still flags zł for an amount of EUR", () => {
      expect(answerAmountMismatches("Kategoria C: 42,00 zł.", categories)).toEqual([
        { text: "42,00 zł", amountMinor: 4200n, currency: "PLN" },
      ]);
    });

    it("still flags an amount 100 times a result", () => {
      expect(answerAmountMismatches("Kategoria A: 266 656,00 zł.", categories)).toEqual([
        { text: "266 656,00 zł", amountMinor: 26665600n, currency: "PLN" },
      ]);
    });

    it("passes a glued digit before an amount of several groups", () => {
      const large: ChatEvidence[] = [query(["currency", "expense_minor"], [["PLN", "12345600"]])];
      expect(answerAmountMismatches("Podkategoria 1 123 456,00 zł", large)).toEqual([]);
    });

    it("drops no group of a number written after its marker", () => {
      expect(answerAmountMismatches("Kategoria B: PLN 7 984,00.", categories)).toEqual([
        { text: "PLN 7 984,00", amountMinor: 798400n, currency: "PLN" },
      ]);
    });

    it("drops one group only", () => {
      const small: ChatEvidence[] = [
        query(["currency", "expense_minor"], [["PLN", "67890"], ["PLN", "50000"]]),
      ];
      expect(answerAmountMismatches("Razem 12 345 678,90 zł i 1 000 500,00 zł.", small)).toEqual([
        { text: "12 345 678,90 zł", amountMinor: 1234567890n, currency: "PLN" },
        { text: "1 000 500,00 zł", amountMinor: 100050000n, currency: "PLN" },
      ]);
    });

    it("needs the rest to be an amount of the results, not a difference of two", () => {
      const rows: ChatEvidence[] = [
        query(
          ["currency", "expense_minor"],
          [["PLN", "246656"], ["PLN", "100000"], ["PLN", "165600"]],
        ),
      ];
      // 656,00 zł is 1 656,00 − 1 000,00, but 246 656,00 zł is 100 times 2 466,56 zł.
      expect(answerAmountMismatches("Wydatki: 246 656,00 zł.", rows)).toEqual([
        { text: "246 656,00 zł", amountMinor: 24665600n, currency: "PLN" },
      ]);
    });
  });

  it("allows nothing from a query that failed", () => {
    const failed: ChatEvidence[] = [
      { ...query(["currency", "expense_minor"], [["PLN", "4200"]]), error: "made-up error" },
    ];
    expect(answerAmountMismatches("Wydatki: 42,00 zł.", failed)).toEqual([
      { text: "42,00 zł", amountMinor: 4200n, currency: "PLN" },
    ]);
  });
});
