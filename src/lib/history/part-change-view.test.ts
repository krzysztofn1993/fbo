import { describe, expect, it } from "vitest";

import type { PartSnapshot } from "@/lib/history/entries";
import { onePartChangeView } from "@/lib/history/part-change-view";
import { CategoryIdSchema } from "@/lib/ids";

const CATEGORY_A = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");
const CATEGORY_B = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c2");

const part = (more: Partial<PartSnapshot> = {}): PartSnapshot => ({
  categoryId: CATEGORY_A,
  amountMinor: -1250n,
  label: null,
  reportingClass: "standard",
  approved: true,
  ...more,
});

describe("onePartChangeView", () => {
  it("shows the change without amounts when they are the same, currency known or not", () => {
    for (const currencyKnown of [true, false]) {
      expect(
        onePartChangeView(part(), part({ categoryId: CATEGORY_B }), currencyKnown),
      ).toEqual({ showBefore: true, amounts: "same" });
    }
  });

  it("shows changed amounts when the currency is known", () => {
    expect(onePartChangeView(part(), part({ amountMinor: -1000n }), true)).toEqual({
      showBefore: true,
      amounts: "shown",
    });
  });

  it("notes a changed amount without the currency and drops a same-reading part before", () => {
    expect(onePartChangeView(part(), part({ amountMinor: -1000n }), false)).toEqual({
      showBefore: false,
      amounts: "noted",
    });
  });

  it("keeps the part before when anything but the amount differs", () => {
    const changes: Partial<PartSnapshot>[] = [
      { categoryId: CATEGORY_B },
      { label: "etykieta 1" },
      { reportingClass: "business_tax" },
    ];
    for (const change of changes) {
      expect(onePartChangeView(part(), part({ amountMinor: -1000n, ...change }), false)).toEqual({
        showBefore: true,
        amounts: "noted",
      });
    }
  });

  it("keeps a suggestion before, which reads differently with its mark", () => {
    expect(
      onePartChangeView(part({ approved: false }), part({ amountMinor: -1000n }), false),
    ).toEqual({ showBefore: true, amounts: "noted" });
  });
});
