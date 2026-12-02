import { describe, expect, it } from "vitest";

import { type CategoryId, CategoryIdSchema } from "@/lib/ids";
import {
  type ApprovalPart,
  approvalActions,
  approveAsIsProblem,
  isSelectableCategory,
  LABEL_MAX_LENGTH,
  normalizeLabel,
} from "@/lib/transactions/classification-approval";

const rootId: CategoryId = CategoryIdSchema.parse("0190a000-0000-7000-8000-000000000001");

/** A part in a selectable, standard category. */
function part(amountMinor: bigint, approved = false, categorySelectable = true): ApprovalPart {
  return { amountMinor, approved, categorySelectable, categoryType: "standard", label: null };
}

/** A part waiting for review in a labeled category, with this label. */
function labeledPart(amountMinor: bigint, label: string | null): ApprovalPart {
  return { ...part(amountMinor), categoryType: "labeled", label };
}

describe("isSelectableCategory", () => {
  it("accepts a subcategory", () => {
    expect(isSelectableCategory({ parentId: rootId, hasChildren: false })).toBe(true);
  });

  it("accepts a root category without subcategories, a labeled one included", () => {
    expect(isSelectableCategory({ parentId: null, hasChildren: false })).toBe(true);
  });

  it("refuses a root category with subcategories", () => {
    expect(isSelectableCategory({ parentId: null, hasChildren: true })).toBe(false);
  });
});

describe("normalizeLabel", () => {
  it("drops any label in a standard category", () => {
    expect(normalizeLabel("standard", "etykieta 1")).toEqual({ ok: true, label: null });
    expect(normalizeLabel("standard", null)).toEqual({ ok: true, label: null });
  });

  it("trims the label in a labeled category", () => {
    expect(normalizeLabel("labeled", "  etykieta 1 \n")).toEqual({ ok: true, label: "etykieta 1" });
  });

  it.each([null, undefined, "", "   \t"])("requires a label in a labeled category: %j", (label) => {
    expect(normalizeLabel("labeled", label)).toEqual({ ok: false, reason: "label-required" });
  });

  it("accepts a label of the maximum length after trimming", () => {
    const label = "a".repeat(LABEL_MAX_LENGTH);
    expect(LABEL_MAX_LENGTH).toBe(200);
    expect(normalizeLabel("labeled", ` ${label} `)).toEqual({ ok: true, label });
  });

  it("refuses a label one character too long", () => {
    expect(normalizeLabel("labeled", "a".repeat(LABEL_MAX_LENGTH + 1))).toEqual({
      ok: false,
      reason: "label-too-long",
    });
  });
});

describe("approvalActions", () => {
  it("offers only the choice of a category without parts", () => {
    expect(approvalActions(-1250n, [])).toEqual({ assignCategory: true, approveAsIs: false });
  });

  it("offers both actions for one unapproved part that matches the amount", () => {
    expect(approvalActions(-1250n, [part(-1250n)])).toEqual({
      assignCategory: true,
      approveAsIs: true,
    });
  });

  it("offers only a change of category for one approved part", () => {
    expect(approvalActions(-1250n, [part(-1250n, true)])).toEqual({
      assignCategory: true,
      approveAsIs: false,
    });
  });

  it("offers only the choice of a category for one part that does not match the amount", () => {
    expect(approvalActions(-1250n, [part(-1000n)])).toEqual({
      assignCategory: true,
      approveAsIs: false,
    });
  });

  it("offers only the choice of a category for one part in a root with subcategories", () => {
    expect(approvalActions(-1250n, [part(-1250n, false, false)])).toEqual({
      assignCategory: true,
      approveAsIs: false,
    });
  });

  it("offers only approval for two parts that sum to the amount", () => {
    expect(approvalActions(4000n, [part(3000n, true), part(1000n)])).toEqual({
      assignCategory: false,
      approveAsIs: true,
    });
  });

  it("offers nothing for two parts that do not sum to the amount", () => {
    expect(approvalActions(4000n, [part(3000n), part(999n)])).toEqual({
      assignCategory: false,
      approveAsIs: false,
    });
  });

  it("offers nothing for two parts where one goes the other way", () => {
    expect(approvalActions(-1000n, [part(-2000n), part(1000n)])).toEqual({
      assignCategory: false,
      approveAsIs: false,
    });
  });

  it("offers nothing for two approved parts that sum to the amount", () => {
    expect(approvalActions(4000n, [part(3000n, true), part(1000n, true)])).toEqual({
      assignCategory: false,
      approveAsIs: false,
    });
  });

  it("offers only the choice of a category for one part whose label cannot be approved", () => {
    const tooLong = "x".repeat(LABEL_MAX_LENGTH + 1);
    expect(approvalActions(-1250n, [labeledPart(-1250n, tooLong)])).toEqual({
      assignCategory: true,
      approveAsIs: false,
    });
    expect(approvalActions(-1250n, [labeledPart(-1250n, "etykieta 1")])).toEqual({
      assignCategory: true,
      approveAsIs: true,
    });
  });

  it("offers nothing for two parts when the label of one cannot be approved", () => {
    expect(
      approvalActions(4000n, [part(3000n), labeledPart(1000n, "x".repeat(LABEL_MAX_LENGTH + 1))]),
    ).toEqual({ assignCategory: false, approveAsIs: false });
  });

  it("offers nothing for two parts when one is in a root with subcategories", () => {
    expect(approvalActions(4000n, [part(3000n), part(1000n, false, false)])).toEqual({
      assignCategory: false,
      approveAsIs: false,
    });
  });

  it("offers approval for one part of a zero amount", () => {
    expect(approvalActions(0n, [part(0n)])).toEqual({ assignCategory: true, approveAsIs: true });
  });

  it("keeps amounts beyond the safe integer range exact", () => {
    const large = 2n ** 62n;
    expect(approvalActions(large, [part(large - 1n), part(1n)]).approveAsIs).toBe(true);
    expect(approvalActions(large + 1n, [part(large - 1n), part(1n)]).approveAsIs).toBe(false);
  });
});

describe("approveAsIsProblem", () => {
  it("is null when the parts can be approved as they are", () => {
    expect(approveAsIsProblem(-1250n, [part(-1250n)])).toBeNull();
  });

  it("names the category when only a category stands in the way", () => {
    expect(approveAsIsProblem(-1250n, [part(-1250n, false, false)])).toBe(
      "category-not-selectable",
    );
  });

  it("names the label problem when a label as it is stands in the way", () => {
    expect(approveAsIsProblem(-1250n, [labeledPart(-1250n, "x".repeat(LABEL_MAX_LENGTH + 1))])).toBe(
      "label-too-long",
    );
    expect(approveAsIsProblem(4000n, [part(3000n), labeledPart(1000n, "  ")])).toBe(
      "label-required",
    );
    // A label at the limit, and a standard category whatever its label.
    expect(approveAsIsProblem(-1250n, [labeledPart(-1250n, "x".repeat(LABEL_MAX_LENGTH))])).toBeNull();
    expect(approveAsIsProblem(-1250n, [{ ...part(-1250n), label: "x".repeat(500) }])).toBeNull();
  });

  it("names the category before the label", () => {
    expect(
      approveAsIsProblem(-1250n, [{ ...labeledPart(-1250n, null), categorySelectable: false }]),
    ).toBe("category-not-selectable");
  });

  it("is not-approvable without parts, when approved, or for a broken split", () => {
    expect(approveAsIsProblem(-1250n, [])).toBe("not-approvable");
    expect(approveAsIsProblem(-1250n, [part(-1250n, true)])).toBe("not-approvable");
    expect(approveAsIsProblem(-1250n, [part(-1000n, false, false)])).toBe("not-approvable");
    expect(approveAsIsProblem(-1000n, [part(-2000n), part(1000n)])).toBe("not-approvable");
  });
});
