import { describe, expect, it } from "vitest";

import { CategoryIdSchema } from "@/lib/ids";
import { sameTarget, type Target } from "@/lib/rules/target";

const CATEGORY = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");
const OTHER_CATEGORY = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c2");

const TARGET: Target = { categoryId: CATEGORY, label: "Etykieta A", reportingClass: "standard" };

describe("sameTarget", () => {
  it("takes labels that differ in case and spaces at their ends for one label", () => {
    expect(sameTarget(TARGET, { ...TARGET, label: " etykieta a " })).toBe(true);
  });

  it("tells apart another category, another class and another label", () => {
    expect(sameTarget(TARGET, { ...TARGET, categoryId: OTHER_CATEGORY })).toBe(false);
    expect(sameTarget(TARGET, { ...TARGET, reportingClass: "business_expense" })).toBe(false);
    expect(sameTarget(TARGET, { ...TARGET, label: "Etykieta B" })).toBe(false);
  });

  it("tells a label apart from none", () => {
    expect(sameTarget(TARGET, { ...TARGET, label: null })).toBe(false);
    expect(sameTarget({ ...TARGET, label: null }, { ...TARGET, label: null })).toBe(true);
  });
});
