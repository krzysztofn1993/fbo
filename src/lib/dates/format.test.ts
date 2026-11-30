import { describe, expect, it } from "vitest";

import { formatDate } from "@/lib/dates/format";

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
