import { describe, expect, it } from "vitest";

import { isRulePriority } from "@/lib/rules/priority";

describe("isRulePriority", () => {
  it("takes whole numbers from 0 to 10000", () => {
    expect([0, 100, 10000].map(isRulePriority)).toEqual([true, true, true]);
  });

  it("refuses numbers out of range and fractions", () => {
    expect([-1, 10001, 1.5, Number.NaN].map(isRulePriority)).toEqual([false, false, false, false]);
  });
});
