import { describe, expect, it } from "vitest";

import { dayInWarsaw } from "@/lib/dates/day";

describe("dayInWarsaw", () => {
  it("gives the day in Europe/Warsaw as YYYY-MM-DD", () => {
    expect(dayInWarsaw(new Date("2026-03-10T12:00:00Z"))).toBe("2026-03-10");
  });

  it("moves a late UTC evening to the next day, in winter and in summer time", () => {
    expect(dayInWarsaw(new Date("2026-01-31T23:30:00Z"))).toBe("2026-02-01");
    expect(dayInWarsaw(new Date("2026-07-05T22:30:00Z"))).toBe("2026-07-06");
  });

  it("keeps the day before midnight in Warsaw", () => {
    expect(dayInWarsaw(new Date("2026-01-31T22:59:59Z"))).toBe("2026-01-31");
    expect(dayInWarsaw(new Date("2026-07-05T21:59:59Z"))).toBe("2026-07-05");
  });

  it("crosses the end of a year in Warsaw", () => {
    expect(dayInWarsaw(new Date("2025-12-31T23:00:00Z"))).toBe("2026-01-01");
  });
});
