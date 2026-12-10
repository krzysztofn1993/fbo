import { describe, expect, it } from "vitest";

import {
  addDays,
  dueDatesBetween,
  dueDatesInMonth,
  type FixedPlanSchedule,
  isDueDate,
} from "@/lib/fixed-plan/recurrence";

function schedule(values: Partial<FixedPlanSchedule>): FixedPlanSchedule {
  return { frequency: "monthly", interval: 1, startDate: "2026-01-31", endDate: null, ...values };
}

describe("dueDatesBetween", () => {
  it("gives a monthly day moved to the end of a shorter month, always counted from the start", () => {
    expect(dueDatesBetween(schedule({}), "2026-01-01", "2026-05-31")).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
      "2026-05-31",
    ]);
    expect(
      dueDatesBetween(schedule({ startDate: "2028-01-31" }), "2028-02-01", "2028-02-29"),
    ).toEqual(["2028-02-29"]);
  });

  it("gives 28 February for 29 February in a year without it", () => {
    const yearly = schedule({ frequency: "yearly", startDate: "2024-02-29" });
    expect(dueDatesBetween(yearly, "2024-01-01", "2028-12-31")).toEqual([
      "2024-02-29",
      "2025-02-28",
      "2026-02-28",
      "2027-02-28",
      "2028-02-29",
    ]);
  });

  it("counts an interval of three months from the start", () => {
    const quarterly = schedule({ interval: 3, startDate: "2026-01-15" });
    expect(dueDatesBetween(quarterly, "2026-02-01", "2026-12-31")).toEqual([
      "2026-04-15",
      "2026-07-15",
      "2026-10-15",
    ]);
    expect(dueDatesInMonth(quarterly, "2026-05")).toEqual([]);
    expect(dueDatesInMonth(quarterly, "2026-07")).toEqual(["2026-07-15"]);
  });

  it("steps weekly across the end of a month", () => {
    const weekly = schedule({ frequency: "weekly", startDate: "2026-01-20" });
    expect(dueDatesInMonth(weekly, "2026-02")).toEqual([
      "2026-02-03",
      "2026-02-10",
      "2026-02-17",
      "2026-02-24",
    ]);
    expect(dueDatesBetween(weekly, "2026-01-26", "2026-02-04")).toEqual(["2026-01-27", "2026-02-03"]);
    const fortnightly = schedule({ frequency: "weekly", interval: 2, startDate: "2026-01-20" });
    expect(dueDatesInMonth(fortnightly, "2026-02")).toEqual(["2026-02-03", "2026-02-17"]);
  });

  it("stops after the end date, which it includes", () => {
    const ending = schedule({ startDate: "2026-01-10", endDate: "2026-03-10" });
    expect(dueDatesBetween(ending, "2026-01-01", "2026-12-31")).toEqual([
      "2026-01-10",
      "2026-02-10",
      "2026-03-10",
    ]);
    const midMonth = schedule({ startDate: "2026-01-20", endDate: "2026-03-15" });
    expect(dueDatesInMonth(midMonth, "2026-03")).toEqual([]);
  });

  it("gives a single item its start date only", () => {
    const once = schedule({ frequency: "once", startDate: "2026-04-02" });
    expect(dueDatesBetween(once, "2026-01-01", "2030-12-31")).toEqual(["2026-04-02"]);
    expect(dueDatesInMonth(once, "2026-05")).toEqual([]);
  });

  it("gives nothing before the start", () => {
    expect(dueDatesBetween(schedule({ startDate: "2026-06-30" }), "2026-01-01", "2026-05-31")).toEqual(
      [],
    );
  });
});

describe("isDueDate", () => {
  it("tells a due date from any other day", () => {
    const monthly = schedule({});
    expect(isDueDate(monthly, "2026-02-28")).toBe(true);
    expect(isDueDate(monthly, "2026-03-28")).toBe(false);
    expect(isDueDate(monthly, "2025-12-31")).toBe(false);
    expect(isDueDate(schedule({ endDate: "2026-02-28" }), "2026-03-31")).toBe(false);
  });
});

describe("addDays", () => {
  it("moves a date across months and years", () => {
    expect(addDays("2026-12-25", 14)).toBe("2027-01-08");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });
});
