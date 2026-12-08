import { describe, expect, it } from "vitest";

import {
  addMonths,
  currentMonth,
  currentYear,
  monthBounds,
  monthLastDay,
  MonthSchema,
  monthsOfYear,
  YearSchema,
} from "@/lib/reporting/month";

describe("MonthSchema", () => {
  it("accepts YYYY-MM with a month from 01 to 12", () => {
    for (const value of ["2026-01", "2026-09", "2026-10", "2026-12"]) {
      expect(MonthSchema.parse(value)).toBe(value);
    }
  });

  it("accepts the years from 1900 to 2999", () => {
    for (const value of ["1900-01", "1999-12", "2000-01", "2999-12"]) {
      expect(MonthSchema.parse(value)).toBe(value);
    }
  });

  it("rejects the years outside 1900 to 2999", () => {
    for (const value of ["1899-12", "3000-01", "0000-01", "0000-05", "9999-12"]) {
      expect(MonthSchema.safeParse(value).success).toBe(false);
    }
  });

  it("rejects a month out of range, an unpadded month, text and an empty string", () => {
    for (const value of ["2026-13", "2026-00", "2026-1", "abc", "", "2026-03-01", " 2026-03"]) {
      expect(MonthSchema.safeParse(value).success).toBe(false);
    }
  });
});

describe("currentMonth", () => {
  it("takes the month in Europe/Warsaw, not in UTC", () => {
    // 00:30 on 1 December in Warsaw (UTC+1).
    expect(currentMonth(new Date("2026-11-30T23:30:00Z"))).toBe("2026-12");
    expect(currentMonth(new Date("2026-11-30T22:30:00Z"))).toBe("2026-11");
  });

  it("follows summer time at the end of March", () => {
    // Warsaw is at UTC+2 on 31 March: 23:30 and then 00:30 on 1 April.
    expect(currentMonth(new Date("2026-03-31T21:30:00Z"))).toBe("2026-03");
    expect(currentMonth(new Date("2026-03-31T22:30:00Z"))).toBe("2026-04");
  });

  it("crosses into the new year in Warsaw before UTC does", () => {
    expect(currentMonth(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01");
  });
});

describe("YearSchema", () => {
  it("accepts YYYY from 1900 to 2999", () => {
    for (const value of ["1900", "1999", "2000", "2026", "2999"]) {
      expect(YearSchema.parse(value)).toBe(value);
    }
  });

  it("rejects a year outside 1900 to 2999, a short or long year, a month and text", () => {
    const values = ["1899", "3000", "0000", "9999", "226", "20260", "2026-03", "abc", "", " 2026"];
    for (const value of values) {
      expect(YearSchema.safeParse(value).success).toBe(false);
    }
  });
});

describe("currentYear", () => {
  it("crosses into the new year in Warsaw before UTC does", () => {
    // 00:30 on 1 January 2027 in Warsaw (UTC+1), still 2026 in UTC.
    expect(currentYear(new Date("2026-12-31T23:30:00Z"))).toBe("2027");
    expect(currentYear(new Date("2026-12-31T22:30:00Z"))).toBe("2026");
  });
});

describe("monthsOfYear", () => {
  it("gives the twelve months of the year from January", () => {
    expect(monthsOfYear("2026")).toEqual([
      "2026-01",
      "2026-02",
      "2026-03",
      "2026-04",
      "2026-05",
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
  });

  it("covers the first and the last accepted year", () => {
    expect(monthsOfYear("1900")[0]).toBe("1900-01");
    expect(monthsOfYear("2999")[11]).toBe("2999-12");
  });

  it("rejects anything that is not a year as YYYY", () => {
    for (const value of ["26", "2026-03", "abc", ""]) {
      expect(() => monthsOfYear(value)).toThrow(RangeError);
    }
  });
});

describe("addMonths", () => {
  it("moves within a year", () => {
    expect(addMonths("2026-03", 1)).toBe("2026-04");
    expect(addMonths("2026-03", -2)).toBe("2026-01");
    expect(addMonths("2026-03", 0)).toBe("2026-03");
  });

  it("goes from December to January and back across the year", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2026-11", 14)).toBe("2028-01");
    expect(addMonths("2026-02", -26)).toBe("2023-12");
  });

  it("has a month before the first and after the last accepted month", () => {
    expect(addMonths("1900-01", -1)).toBe("1899-12");
    expect(addMonths("2999-12", 1)).toBe("3000-01");
  });

  it("rejects an invalid month and a fractional step", () => {
    expect(() => addMonths("2026-13", 1)).toThrow();
    expect(() => addMonths("2026-03", 0.5)).toThrow(RangeError);
  });
});

describe("monthBounds", () => {
  it("gives the first day and the first day of the next month", () => {
    expect(monthBounds("2026-02")).toEqual({ from: "2026-02-01", to: "2026-03-01" });
    expect(monthBounds("2026-12")).toEqual({ from: "2026-12-01", to: "2027-01-01" });
  });

  it("gives the bounds of the first and the last accepted month", () => {
    expect(monthBounds("1900-01")).toEqual({ from: "1900-01-01", to: "1900-02-01" });
    expect(monthBounds("2999-12")).toEqual({ from: "2999-12-01", to: "3000-01-01" });
  });

  it("rejects an invalid month", () => {
    expect(() => monthBounds("2026-1")).toThrow();
  });
});

describe("monthLastDay", () => {
  it("gives the last day of a month of 31 and of 30 days", () => {
    expect(monthLastDay("2026-01")).toBe("2026-01-31");
    expect(monthLastDay("2026-04")).toBe("2026-04-30");
    expect(monthLastDay("2026-12")).toBe("2026-12-31");
  });

  it("gives 28 February in a common year and 29 in a leap year", () => {
    expect(monthLastDay("2026-02")).toBe("2026-02-28");
    expect(monthLastDay("2024-02")).toBe("2024-02-29");
    expect(monthLastDay("2000-02")).toBe("2000-02-29");
    expect(monthLastDay("1900-02")).toBe("1900-02-28");
  });

  it("rejects an invalid month", () => {
    expect(() => monthLastDay("2026-13")).toThrow();
  });
});
