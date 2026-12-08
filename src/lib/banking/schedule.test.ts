import { describe, expect, it } from "vitest";

import { nextSyncSlot, SYNC_SLOTS } from "@/lib/banking/schedule";

/** The next slot after the moment `iso`, as an ISO moment in UTC. */
function next(iso: string): string {
  return nextSyncSlot(new Date(iso)).toISOString();
}

describe("SYNC_SLOTS", () => {
  it("are 8:00, 15:30 and 23:00 in Poland", () => {
    expect(SYNC_SLOTS).toEqual(["08:00", "15:30", "23:00"]);
  });
});

describe("nextSyncSlot", () => {
  // 2026-01-10 is an ordinary winter day: Poland is at UTC+1.
  it("gives the next fixed hour of an ordinary day, strictly after now", () => {
    // 7:59 → 8:00.
    expect(next("2026-01-10T06:59:00Z")).toBe("2026-01-10T07:00:00.000Z");
    // 8:00 → 15:30.
    expect(next("2026-01-10T07:00:00Z")).toBe("2026-01-10T14:30:00.000Z");
    // 15:30 → 23:00.
    expect(next("2026-01-10T14:30:00Z")).toBe("2026-01-10T22:00:00.000Z");
    // 23:00 → 8:00 of the next day.
    expect(next("2026-01-10T22:00:00Z")).toBe("2026-01-11T07:00:00.000Z");
    // Just after midnight → 8:00 of the same day.
    expect(next("2026-01-10T23:00:00Z")).toBe("2026-01-11T07:00:00.000Z");
  });

  it("gives the hours of a summer day, at UTC+2", () => {
    expect(next("2026-07-10T05:59:00Z")).toBe("2026-07-10T06:00:00.000Z");
    expect(next("2026-07-10T06:00:00Z")).toBe("2026-07-10T13:30:00.000Z");
    expect(next("2026-07-10T14:00:00Z")).toBe("2026-07-10T21:00:00.000Z");
    expect(next("2026-07-10T21:00:00Z")).toBe("2026-07-11T06:00:00.000Z");
  });

  it("follows the day the clocks go forward (2026-03-29, 2:00 → 3:00)", () => {
    // 23:00 of the day before, still UTC+1 → 8:00, already UTC+2.
    expect(next("2026-03-28T22:00:00Z")).toBe("2026-03-29T06:00:00.000Z");
    // 2:30 in winter time, the hour skipped → 8:00 in summer time.
    expect(next("2026-03-29T01:30:00Z")).toBe("2026-03-29T06:00:00.000Z");
    // 8:00 → 15:30 → 23:00, all at UTC+2.
    expect(next("2026-03-29T06:00:00Z")).toBe("2026-03-29T13:30:00.000Z");
    expect(next("2026-03-29T13:30:00Z")).toBe("2026-03-29T21:00:00.000Z");
    // 23:00 → 8:00 of the next day.
    expect(next("2026-03-29T21:00:00Z")).toBe("2026-03-30T06:00:00.000Z");
  });

  it("follows the day the clocks go back (2026-10-25, 3:00 → 2:00)", () => {
    // 23:00 of the day before, still UTC+2 → 8:00, already UTC+1.
    expect(next("2026-10-24T21:00:00Z")).toBe("2026-10-25T07:00:00.000Z");
    // 2:30 in summer time, then 2:30 again in winter time → 8:00.
    expect(next("2026-10-25T00:30:00Z")).toBe("2026-10-25T07:00:00.000Z");
    expect(next("2026-10-25T01:30:00Z")).toBe("2026-10-25T07:00:00.000Z");
    // 8:00 → 15:30 → 23:00, all at UTC+1.
    expect(next("2026-10-25T07:00:00Z")).toBe("2026-10-25T14:30:00.000Z");
    expect(next("2026-10-25T14:30:00Z")).toBe("2026-10-25T22:00:00.000Z");
    expect(next("2026-10-25T22:00:00Z")).toBe("2026-10-26T07:00:00.000Z");
  });

  it("counts the boundary to the second and the millisecond", () => {
    // 7:59:59 and 7:59:59.999 → 8:00 of the same day.
    expect(next("2026-01-10T06:59:59Z")).toBe("2026-01-10T07:00:00.000Z");
    expect(next("2026-01-10T06:59:59.999Z")).toBe("2026-01-10T07:00:00.000Z");
    // 8:00:00 exactly is not after 8:00; 8:00:00.001 and 8:00:01 neither give it.
    expect(next("2026-01-10T07:00:00.000Z")).toBe("2026-01-10T14:30:00.000Z");
    expect(next("2026-01-10T07:00:00.001Z")).toBe("2026-01-10T14:30:00.000Z");
    expect(next("2026-01-10T07:00:01Z")).toBe("2026-01-10T14:30:00.000Z");
    // 22:59:59 → 23:00; 23:00:00 → 8:00 of the next day.
    expect(next("2026-01-10T21:59:59Z")).toBe("2026-01-10T22:00:00.000Z");
    expect(next("2026-01-10T22:00:00Z")).toBe("2026-01-11T07:00:00.000Z");
  });

  it("crosses the end of a month and of a year", () => {
    expect(next("2026-01-31T22:30:00Z")).toBe("2026-02-01T07:00:00.000Z");
    expect(next("2026-12-31T22:00:00Z")).toBe("2027-01-01T07:00:00.000Z");
  });
});
