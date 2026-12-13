import { describe, expect, it } from "vitest";

import { CategoryIdSchema } from "@/lib/ids";
import { ruleProblem } from "@/lib/rules/rule-problem";

const ROOT = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");

describe("ruleProblem", () => {
  it("finds nothing wrong with a fitting target", () => {
    expect(
      ruleProblem({ label: null }, { parentId: ROOT, hasChildren: false, type: "standard" }),
    ).toBeNull();
    expect(
      ruleProblem({ label: "Etykieta 1" }, { parentId: null, hasChildren: false, type: "labeled" }),
    ).toBeNull();
  });

  it("marks a root that has subcategories since", () => {
    expect(
      ruleProblem({ label: null }, { parentId: null, hasChildren: true, type: "standard" }),
    ).toBe("category-not-selectable");
  });

  it("marks a rule without a label in a category whose labels were turned on", () => {
    expect(
      ruleProblem({ label: null }, { parentId: null, hasChildren: false, type: "labeled" }),
    ).toBe("label-missing");
  });

  it("marks a rule with a label in a category whose labels were turned off", () => {
    expect(
      ruleProblem({ label: "Etykieta 1" }, { parentId: null, hasChildren: false, type: "standard" }),
    ).toBe("label-not-allowed");
  });
});
