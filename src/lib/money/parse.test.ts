import { describe, expect, it } from "vitest";

import {
  AMOUNT_INPUT_MAX_LENGTH,
  formatAmountInput,
  formatSignedAmountInput,
  parseAmountInput,
  parseSignedAmountInput,
  SIGNED_AMOUNT_MAX_MINOR,
} from "@/lib/money/parse";

const NBSP = " ";
const NNBSP = " ";

describe("parseAmountInput", () => {
  it.each([
    ["70", 7000n],
    ["70,5", 7050n],
    ["70,50", 7050n],
    ["70.50", 7050n],
    ["0,01", 1n],
    ["0.01", 1n],
    ["0", 0n],
    ["0,00", 0n],
    ["007,10", 710n],
    ["  70,00 \t", 7000n],
  ])("reads %j in PLN as %s", (text, minor) => {
    expect(parseAmountInput(text, "PLN")).toEqual({ ok: true, minor });
  });

  it.each([
    ["1 234,56", "a space"],
    [`1${NBSP}234,56`, "a no-break space"],
    [`1${NNBSP}234,56`, "a narrow no-break space"],
    ["1234,56", "no separator"],
  ])("reads %j with %s between the groups", (text) => {
    expect(parseAmountInput(text, "PLN")).toEqual({ ok: true, minor: 123456n });
  });

  it("reads several groups, also mixed separators", () => {
    expect(parseAmountInput(`1 234${NBSP}567,89`, "PLN")).toEqual({
      ok: true,
      minor: 123456789n,
    });
  });

  it("keeps every digit of an amount beyond Number.MAX_SAFE_INTEGER minor units", () => {
    const text = "90 071 992 547 409 931,07";
    const result = parseAmountInput(text, "PLN");
    expect(result).toEqual({ ok: true, minor: 9007199254740993107n });
    expect(BigInt(Number.MAX_SAFE_INTEGER)).toBeLessThan(9007199254740993107n);
  });

  it("reads a text of the longest length and refuses a longer one before parsing it", () => {
    const longest = `${"1".repeat(AMOUNT_INPUT_MAX_LENGTH - 3)},00`;
    expect(longest).toHaveLength(AMOUNT_INPUT_MAX_LENGTH);
    expect(parseAmountInput(longest, "PLN")).toEqual({
      ok: true,
      minor: BigInt(`${"1".repeat(AMOUNT_INPUT_MAX_LENGTH - 3)}00`),
    });
    expect(parseAmountInput(` ${longest}`, "PLN")).toEqual({
      ok: false,
      reason: "amount-invalid",
    });
    // A million digits, as a form could send them: refused without a bigint.
    expect(parseAmountInput("9".repeat(1_000_000), "PLN")).toEqual({
      ok: false,
      reason: "amount-invalid",
    });
  });

  it.each(["", "   ", `${NBSP}`])("is amount-missing for %j", (text) => {
    expect(parseAmountInput(text, "PLN")).toEqual({ ok: false, reason: "amount-missing" });
  });

  it.each([
    "-5",
    "+5",
    "1e3",
    "1.234,56",
    "1,234.56",
    ",50",
    ".50",
    "70,",
    "70,5,0",
    "12 34",
    "1234 567",
    "1  234",
    "70 zł",
    "abc",
    "0x10",
    "Infinity",
    "٣",
  ])("is amount-invalid for %j", (text) => {
    expect(parseAmountInput(text, "PLN")).toEqual({ ok: false, reason: "amount-invalid" });
  });

  it("is amount-too-precise for more decimal places than the currency has, never rounded", () => {
    expect(parseAmountInput("70,505", "PLN")).toEqual({ ok: false, reason: "amount-too-precise" });
    expect(parseAmountInput("70,500", "PLN")).toEqual({ ok: false, reason: "amount-too-precise" });
    // Read as 1.234 with a decimal dot.
    expect(parseAmountInput("1.234", "PLN")).toEqual({ ok: false, reason: "amount-too-precise" });
  });

  it("refuses any decimal separator in a currency without minor units", () => {
    expect(parseAmountInput("1234", "JPY")).toEqual({ ok: true, minor: 1234n });
    expect(parseAmountInput("1 234", "JPY")).toEqual({ ok: true, minor: 1234n });
    expect(parseAmountInput("1234,0", "JPY")).toEqual({ ok: false, reason: "amount-too-precise" });
    expect(parseAmountInput("1234.5", "JPY")).toEqual({ ok: false, reason: "amount-too-precise" });
  });

  it("takes three decimal places in a currency that has them", () => {
    expect(parseAmountInput("1 234,567", "KWD")).toEqual({ ok: true, minor: 1234567n });
    expect(parseAmountInput("1,5", "KWD")).toEqual({ ok: true, minor: 1500n });
    expect(parseAmountInput("1,5678", "KWD")).toEqual({ ok: false, reason: "amount-too-precise" });
  });
});

describe("formatAmountInput", () => {
  it("writes the size with a decimal comma and every decimal place, without sign or groups", () => {
    expect(formatAmountInput(7000n, "PLN")).toBe("70,00");
    expect(formatAmountInput(-7050n, "PLN")).toBe("70,50");
    expect(formatAmountInput(1n, "PLN")).toBe("0,01");
    expect(formatAmountInput(0n, "PLN")).toBe("0,00");
    expect(formatAmountInput(123456n, "PLN")).toBe("1234,56");
    expect(formatAmountInput(-1234n, "JPY")).toBe("1234");
    expect(formatAmountInput(1234567n, "KWD")).toBe("1234,567");
  });

  it.each([
    [1n, "PLN"],
    [-7050n, "PLN"],
    [123456n, "PLN"],
    [9007199254740993107n, "PLN"],
    [-1234n, "JPY"],
    [0n, "JPY"],
    [1234567n, "KWD"],
    [5n, "KWD"],
  ])("is read back by parseAmountInput to the same size: %s %s", (minor, currency) => {
    const size = minor < 0n ? -minor : minor;
    expect(parseAmountInput(formatAmountInput(minor, currency), currency)).toEqual({
      ok: true,
      minor: size,
    });
  });
});

describe("parseSignedAmountInput", () => {
  it.each([
    ["-1 234,56", -123456n],
    ["\u22125", -500n],
    ["  -70,5 ", -7050n],
    ["1 234,56", 123456n],
    ["0", 0n],
  ])("reads %j in PLN as %s", (text, minor) => {
    expect(parseSignedAmountInput(text, "PLN")).toEqual({ ok: true, minor });
  });

  it("reads -0 as zero", () => {
    expect(parseSignedAmountInput("-0", "PLN")).toEqual({ ok: true, minor: 0n });
    expect(parseSignedAmountInput("\u22120,00", "PLN")).toEqual({ ok: true, minor: 0n });
  });

  it.each(["--5", "5-", "- 5", "-", "+5", "-\u22125", "1-2", "-1e3"])(
    "refuses %j as amount-invalid",
    (text) => {
      expect(parseSignedAmountInput(text, "PLN")).toEqual({ ok: false, reason: "amount-invalid" });
    },
  );

  it("passes on the problems of the amount after the sign", () => {
    expect(parseSignedAmountInput("  ", "PLN")).toEqual({ ok: false, reason: "amount-missing" });
    expect(parseSignedAmountInput("-1,005", "PLN")).toEqual({
      ok: false,
      reason: "amount-too-precise",
    });
  });

  it("takes no decimal places in a currency without them", () => {
    expect(parseSignedAmountInput("-1 234", "JPY")).toEqual({ ok: true, minor: -1234n });
    expect(parseSignedAmountInput("-12,5", "JPY")).toEqual({
      ok: false,
      reason: "amount-too-precise",
    });
  });

  it("reads the largest amount either way and refuses anything past it", () => {
    expect(SIGNED_AMOUNT_MAX_MINOR).toBe(999_999_999_999_999n);
    // 10^15 − 1 in minor units of a currency without decimal places.
    expect(parseSignedAmountInput("999999999999999", "JPY")).toEqual({
      ok: true,
      minor: 999_999_999_999_999n,
    });
    expect(parseSignedAmountInput("-999 999 999 999 999", "JPY")).toEqual({
      ok: true,
      minor: -999_999_999_999_999n,
    });
    expect(parseSignedAmountInput("9 999 999 999 999,99", "PLN")).toEqual({
      ok: true,
      minor: 999_999_999_999_999n,
    });
    expect(parseSignedAmountInput("1000000000000000", "JPY")).toEqual({
      ok: false,
      reason: "amount-out-of-range",
    });
    expect(parseSignedAmountInput("-1000000000000000", "JPY")).toEqual({
      ok: false,
      reason: "amount-out-of-range",
    });
    expect(parseSignedAmountInput("10 000 000 000 000,00", "PLN")).toEqual({
      ok: false,
      reason: "amount-out-of-range",
    });
    // Past the range of a PostgreSQL bigint too.
    expect(parseSignedAmountInput("92 233 720 368 547 758,08", "PLN")).toEqual({
      ok: false,
      reason: "amount-out-of-range",
    });
  });

  it("refuses a text longer than the longest amount before parsing it", () => {
    const longest = `-${"1".repeat(AMOUNT_INPUT_MAX_LENGTH - 4)},00`;
    expect(longest).toHaveLength(AMOUNT_INPUT_MAX_LENGTH);
    expect(parseSignedAmountInput(longest, "PLN")).toEqual({
      ok: false,
      reason: "amount-out-of-range",
    });
    expect(parseSignedAmountInput(` ${longest}`, "PLN")).toEqual({
      ok: false,
      reason: "amount-invalid",
    });
  });
});

describe("formatSignedAmountInput", () => {
  it.each([
    [-123456n, "PLN", "-1234,56"],
    [7050n, "PLN", "70,50"],
    [0n, "PLN", "0,00"],
    [-1234n, "JPY", "-1234"],
  ])("writes %s %s as %j, which parseSignedAmountInput reads back", (minor, currency, text) => {
    expect(formatSignedAmountInput(minor, currency)).toBe(text);
    expect(parseSignedAmountInput(text, currency)).toEqual({ ok: true, minor });
  });
});
