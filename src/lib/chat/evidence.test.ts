// How the values of a query result are shown under an answer.

import { describe, expect, it } from "vitest";

import { chatCell } from "@/lib/chat/evidence";

const COLUMNS = ["currency", "expense_minor", "booking_date", "name", "count", "approved"];

describe("chatCell", () => {
  it("shows a *_minor column of a row with a currency as an amount", () => {
    expect(chatCell(COLUMNS, ["PLN", "-123456", "2026-03-10", "a", 3, true], 1)).toEqual({
      kind: "amount",
      amountMinor: -123456n,
      currency: "PLN",
    });
    expect(chatCell(COLUMNS, ["EUR", 4200, null, null, null, null], 1)).toEqual({
      kind: "amount",
      amountMinor: 4200n,
      currency: "EUR",
    });
  });

  it("shows a *_minor column as text without a currency in the row or a whole number", () => {
    expect(chatCell(["expense_minor"], ["123"], 0)).toEqual({ kind: "text", text: "123" });
    expect(chatCell(["currency", "expense_minor"], ["zł", "123"], 1)).toEqual({
      kind: "text",
      text: "123",
    });
    expect(chatCell(["currency", "share_minor"], ["PLN", "12.5"], 1)).toEqual({
      kind: "text",
      text: "12.5",
    });
    // An amount column named otherwise is no amount.
    expect(chatCell(["currency", "total"], ["PLN", "123"], 1)).toEqual({
      kind: "text",
      text: "123",
    });
  });

  it("shows an ISO date as a date, and anything else as text", () => {
    const row = ["PLN", "1", "2026-03-10", "2026-03", 3, false];
    expect(chatCell(COLUMNS, row, 2)).toEqual({ kind: "date", value: "2026-03-10" });
    expect(chatCell(COLUMNS, row, 3)).toEqual({ kind: "text", text: "2026-03" });
    expect(chatCell(COLUMNS, row, 4)).toEqual({ kind: "text", text: "3" });
    expect(chatCell(COLUMNS, row, 5)).toEqual({ kind: "text", text: "false" });
    expect(chatCell(COLUMNS, ["PLN", null, null, null, null, null], 1)).toEqual({
      kind: "empty",
    });
  });
});
