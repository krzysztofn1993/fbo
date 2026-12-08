import { describe, expect, it } from "vitest";

import {
  formatDate,
  formatDateTime,
  formatMonthGenitiveName,
  formatMonthName,
  formatMonthOnlyName,
} from "@/lib/dates/format";

describe("formatDate", () => {
  it("writes an ISO date in the Polish order with dots", () => {
    expect(formatDate("2026-11-20")).toBe("20.11.2026");
  });

  it("keeps the leading zeros of the day and the month", () => {
    expect(formatDate("2026-03-05")).toBe("05.03.2026");
  });

  it("keeps the year as written, without time zone effects at either end of a year", () => {
    expect(formatDate("2026-01-01")).toBe("01.01.2026");
    expect(formatDate("2025-12-31")).toBe("31.12.2025");
    expect(formatDate("0999-02-28")).toBe("28.02.0999");
  });

  it.each(["", "2026-3-5", "05.03.2026", "2026-03-05T00:00:00Z", "20260305", " 2026-03-05"])(
    "refuses %j, which is not a YYYY-MM-DD date",
    (value) => {
      expect(() => formatDate(value)).toThrow(/expected an ISO date/);
    },
  );
});

describe("formatDateTime", () => {
  it("shows a winter moment in Polish time, one hour ahead of UTC", () => {
    expect(formatDateTime(new Date("2026-01-15T11:05:00Z"))).toBe("15.01.2026 12:05");
  });

  it("shows a summer moment in Polish time, two hours ahead of UTC", () => {
    expect(formatDateTime(new Date("2026-07-15T11:05:00Z"))).toBe("15.07.2026 13:05");
  });

  it("moves a late evening in UTC to the next day in Poland", () => {
    expect(formatDateTime(new Date("2026-07-05T22:30:00Z"))).toBe("06.07.2026 00:30");
  });

  it("writes midnight as 00:00, also on the first day of a year", () => {
    expect(formatDateTime(new Date("2026-01-31T23:00:00Z"))).toBe("01.02.2026 00:00");
    expect(formatDateTime(new Date("2025-12-31T23:00:00Z"))).toBe("01.01.2026 00:00");
  });

  it("skips the hour lost when the clocks go forward", () => {
    // On 2026-03-29 the clocks go from 02:00 CET to 03:00 CEST, at 01:00 UTC.
    expect(formatDateTime(new Date("2026-03-29T00:59:00Z"))).toBe("29.03.2026 01:59");
    expect(formatDateTime(new Date("2026-03-29T01:00:00Z"))).toBe("29.03.2026 03:00");
  });

  it("shows the hour repeated when the clocks go back twice", () => {
    // On 2026-10-25 the clocks go from 03:00 CEST back to 02:00 CET, at 01:00 UTC.
    expect(formatDateTime(new Date("2026-10-25T00:30:00Z"))).toBe("25.10.2026 02:30");
    expect(formatDateTime(new Date("2026-10-25T01:30:00Z"))).toBe("25.10.2026 02:30");
  });

  it("refuses an invalid date", () => {
    expect(() => formatDateTime(new Date("not a date"))).toThrow(/valid date/);
  });
});

describe("formatMonthName", () => {
  it("names a month in Polish with its year", () => {
    expect(formatMonthName("2026-03")).toBe("marzec 2026");
    expect(formatMonthName("2026-04")).toBe("kwiecień 2026");
  });

  it("keeps the month at both ends of a year, whatever the time zone of the server", () => {
    expect(formatMonthName("2026-01")).toBe("styczeń 2026");
    expect(formatMonthName("2025-12")).toBe("grudzień 2025");
  });

  it.each(["", "2026-3", "2026-13", "2026-00", "2026-03-01", "03.2026", " 2026-03"])(
    "refuses %j, which is not a YYYY-MM month",
    (value) => {
      expect(() => formatMonthName(value)).toThrow(/expected a month/);
    },
  );
});

describe("formatMonthOnlyName", () => {
  it("names a month in Polish without its year", () => {
    expect(formatMonthOnlyName("2026-01")).toBe("styczeń");
    expect(formatMonthOnlyName("2026-10")).toBe("październik");
    expect(formatMonthOnlyName("2025-12")).toBe("grudzień");
  });

  it.each(["", "2026-13", "2026-03-01"])("refuses %j, which is not a YYYY-MM month", (value) => {
    expect(() => formatMonthOnlyName(value)).toThrow(/expected a month/);
  });
});

describe("formatMonthGenitiveName", () => {
  it("names a month in Polish in the genitive with its year", () => {
    expect(formatMonthGenitiveName("2026-03")).toBe("marca 2026");
    expect(formatMonthGenitiveName("2026-01")).toBe("stycznia 2026");
    expect(formatMonthGenitiveName("2025-12")).toBe("grudnia 2025");
  });

  it.each(["", "2026-13", "2026-03-01"])("refuses %j, which is not a YYYY-MM month", (value) => {
    expect(() => formatMonthGenitiveName(value)).toThrow(/expected a month/);
  });
});
