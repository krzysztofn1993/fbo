import { describe, expect, it } from "vitest";

import { nextSyncSlot } from "@/lib/banking/schedule";

describe("nextSyncSlot", () => {
  it("gives the next fixed hour in Poland, strictly after now", () => {
    // Winter: UTC+1.
    expect(nextSyncSlot(new Date("2026-01-10T06:59:00Z")).toISOString()).toBe(
      "2026-01-10T07:00:00.000Z",
    );
    expect(nextSyncSlot(new Date("2026-01-10T07:00:00Z")).toISOString()).toBe(
      "2026-01-10T14:30:00.000Z",
    );
    expect(nextSyncSlot(new Date("2026-01-10T22:00:00Z")).toISOString()).toBe(
      "2026-01-11T07:00:00.000Z",
    );
    // Summer: UTC+2.
    expect(nextSyncSlot(new Date("2026-07-10T14:00:00Z")).toISOString()).toBe(
      "2026-07-10T21:00:00.000Z",
    );
  });

  it("follows the change of time", () => {
    // 2026-03-29: the clocks go forward at 2:00.
    expect(nextSyncSlot(new Date("2026-03-28T22:30:00Z")).toISOString()).toBe(
      "2026-03-29T06:00:00.000Z",
    );
    // 2026-10-25: the clocks go back at 3:00.
    expect(nextSyncSlot(new Date("2026-10-24T21:30:00Z")).toISOString()).toBe(
      "2026-10-25T07:00:00.000Z",
    );
  });
});
