import { describe, expect, it } from "vitest";

import { type CategoryId, CategoryIdSchema } from "@/lib/ids";
import {
  type ApprovalPart,
  approvalActions,
  approveAsIsProblem,
  type CategoryKind,
  duplicateParts,
  effectiveKind,
  isSelectableCategory,
  LABEL_MAX_LENGTH,
  type LayoutPart,
  normalizeLabel,
  refundWarning,
  samePartLayout,
  type SplitCategory,
  type SplitPartDraft,
  splitProblems,
  splitRemaining,
  suggestsBusinessTax,
  taxLabelKey,
  withdrawApprovalProblem,
} from "@/lib/transactions/classification-approval";

const rootId: CategoryId = CategoryIdSchema.parse("0190a000-0000-7000-8000-000000000001");

/** A part in a selectable, standard expense category. */
function part(amountMinor: bigint, approved = false, categorySelectable = true): ApprovalPart {
  return {
    amountMinor,
    approved,
    categorySelectable,
    categoryType: "standard",
    categoryKind: "expense",
    label: null,
  };
}

/** A part like `part` in a category of another kind. */
function partOfKind(
  amountMinor: bigint,
  categoryKind: CategoryKind,
  approved = false,
): ApprovalPart {
  return { ...part(amountMinor, approved), categoryKind };
}

/** A part waiting for review in a labeled category, with this label. */
function labeledPart(amountMinor: bigint, label: string | null): ApprovalPart {
  return { ...part(amountMinor), categoryType: "labeled", label };
}

/** An approved part in a labeled category, with this label. */
function approvedLabeledPart(amountMinor: bigint, label: string | null): ApprovalPart {
  return { ...labeledPart(amountMinor, label), approved: true };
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
    expect(approvalActions(-1250n, [])).toEqual({
      assignCategory: true,
      approveAsIs: false,
      withdraw: false,
    });
  });

  it("offers both actions for one unapproved part that matches the amount", () => {
    expect(approvalActions(-1250n, [part(-1250n)])).toEqual({
      assignCategory: true,
      approveAsIs: true,
      withdraw: false,
    });
  });

  it("offers a change of category and the withdrawal for one approved part", () => {
    expect(approvalActions(-1250n, [part(-1250n, true)])).toEqual({
      assignCategory: true,
      approveAsIs: false,
      withdraw: true,
    });
  });

  it("offers only the choice of a category for one part that does not match the amount", () => {
    expect(approvalActions(-1250n, [part(-1000n)])).toEqual({
      assignCategory: true,
      approveAsIs: false,
      withdraw: false,
    });
  });

  it("offers only the choice of a category for one part in a root with subcategories", () => {
    expect(approvalActions(-1250n, [part(-1250n, false, false)])).toEqual({
      assignCategory: true,
      approveAsIs: false,
      withdraw: false,
    });
  });

  it("offers only approval for two parts that sum to the amount", () => {
    expect(approvalActions(4000n, [part(3000n, true), part(1000n)])).toEqual({
      assignCategory: false,
      approveAsIs: true,
      withdraw: false,
    });
  });

  it("offers nothing for two parts that do not sum to the amount", () => {
    expect(approvalActions(4000n, [part(3000n), part(999n)])).toEqual({
      assignCategory: false,
      approveAsIs: false,
      withdraw: false,
    });
  });

  it("offers nothing for two parts where one goes the other way", () => {
    expect(approvalActions(-1000n, [part(-2000n), part(1000n)])).toEqual({
      assignCategory: false,
      approveAsIs: false,
      withdraw: false,
    });
  });

  it("offers only the withdrawal for two approved parts that sum to the amount", () => {
    expect(approvalActions(4000n, [part(3000n, true), part(1000n, true)])).toEqual({
      assignCategory: false,
      approveAsIs: false,
      withdraw: true,
    });
  });

  it("offers only the choice of a category for one part whose label cannot be approved", () => {
    const tooLong = "x".repeat(LABEL_MAX_LENGTH + 1);
    expect(approvalActions(-1250n, [labeledPart(-1250n, tooLong)])).toEqual({
      assignCategory: true,
      approveAsIs: false,
      withdraw: false,
    });
    expect(approvalActions(-1250n, [labeledPart(-1250n, "etykieta 1")])).toEqual({
      assignCategory: true,
      approveAsIs: true,
      withdraw: false,
    });
  });

  it("offers nothing for two parts when the label of one cannot be approved", () => {
    expect(
      approvalActions(4000n, [part(3000n), labeledPart(1000n, "x".repeat(LABEL_MAX_LENGTH + 1))]),
    ).toEqual({ assignCategory: false, approveAsIs: false, withdraw: false });
  });

  it("offers nothing for two parts when one is in a root with subcategories", () => {
    expect(approvalActions(4000n, [part(3000n), part(1000n, false, false)])).toEqual({
      assignCategory: false,
      approveAsIs: false,
      withdraw: false,
    });
  });

  it("offers only the choice of a category for one part of a zero amount", () => {
    // A part of zero is never approved, as the split editor never saves one.
    expect(approvalActions(0n, [part(0n)])).toEqual({
      assignCategory: true,
      approveAsIs: false,
      withdraw: false,
    });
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

  it("is not-approvable for a part of zero, before the category and the label", () => {
    expect(approveAsIsProblem(-1250n, [part(-1250n), part(0n)])).toBe("not-approvable");
    expect(approveAsIsProblem(0n, [part(0n)])).toBe("not-approvable");
    expect(approveAsIsProblem(-1250n, [part(-1250n), part(0n, false, false)])).toBe(
      "not-approvable",
    );
  });

  it("is not-approvable for a split that mixes kinds", () => {
    expect(approveAsIsProblem(-4000n, [part(-3000n), partOfKind(-1000n, "income")])).toBe(
      "not-approvable",
    );
    expect(approveAsIsProblem(-4000n, [part(-3000n), partOfKind(-1000n, "transfer")])).toBe(
      "not-approvable",
    );
    expect(
      approveAsIsProblem(-4000n, [partOfKind(-3000n, "transfer"), partOfKind(-1000n, "transfer")]),
    ).toBe("not-approvable");
    // A mixed category counts as expense on an outflow and as income on an inflow.
    expect(approveAsIsProblem(-4000n, [part(-3000n), partOfKind(-1000n, "mixed")])).toBeNull();
    expect(approveAsIsProblem(4000n, [part(3000n), partOfKind(1000n, "mixed")])).toBe(
      "not-approvable",
    );
    expect(
      approveAsIsProblem(4000n, [partOfKind(3000n, "income"), partOfKind(1000n, "mixed")]),
    ).toBeNull();
  });

  it("approves one part of any kind", () => {
    expect(approveAsIsProblem(-1250n, [partOfKind(-1250n, "transfer")])).toBeNull();
    expect(approveAsIsProblem(-1250n, [partOfKind(-1250n, "income")])).toBeNull();
    expect(approveAsIsProblem(1250n, [part(1250n)])).toBeNull();
  });
});

describe("withdrawApprovalProblem", () => {
  it("is null for one approved part in a selectable category", () => {
    expect(withdrawApprovalProblem(-1250n, [part(-1250n, true)])).toBeNull();
    expect(withdrawApprovalProblem(-1250n, [approvedLabeledPart(-1250n, "etykieta 1")])).toBeNull();
  });

  it("is null for an approved split that sums exactly to the amount", () => {
    expect(withdrawApprovalProblem(4000n, [part(3000n, true), part(1000n, true)])).toBeNull();
    const large = 2n ** 62n;
    expect(withdrawApprovalProblem(large, [part(large - 1n, true), part(1n, true)])).toBeNull();
  });

  it("is not-approved for a transaction to review and one without parts", () => {
    expect(withdrawApprovalProblem(-1250n, [])).toBe("not-approved");
    expect(withdrawApprovalProblem(-1250n, [part(-1250n)])).toBe("not-approved");
    expect(withdrawApprovalProblem(4000n, [part(3000n, true), part(1000n)])).toBe("not-approved");
    // Approved parts that do not sum to the amount leave the transaction to review.
    expect(withdrawApprovalProblem(-1250n, [part(-1000n, true)])).toBe("not-approved");
  });

  it("is not-reapprovable when the parts could not be approved again unchanged", () => {
    // A part in a root category with subcategories.
    expect(withdrawApprovalProblem(-1250n, [part(-1250n, true, false)])).toBe("not-reapprovable");
    expect(withdrawApprovalProblem(4000n, [part(3000n, true), part(1000n, true, false)])).toBe(
      "not-reapprovable",
    );
    // A label too long, empty or missing in a labeled category.
    expect(
      withdrawApprovalProblem(-1250n, [
        approvedLabeledPart(-1250n, "x".repeat(LABEL_MAX_LENGTH + 1)),
      ]),
    ).toBe("not-reapprovable");
    expect(withdrawApprovalProblem(-1250n, [approvedLabeledPart(-1250n, "  ")])).toBe(
      "not-reapprovable",
    );
    expect(withdrawApprovalProblem(-1250n, [approvedLabeledPart(-1250n, null)])).toBe(
      "not-reapprovable",
    );
    // A part that goes the other way.
    expect(withdrawApprovalProblem(-1000n, [part(-2000n, true), part(1000n, true)])).toBe(
      "not-reapprovable",
    );
    // A part of zero, and a split that mixes kinds.
    expect(withdrawApprovalProblem(-1250n, [part(-1250n, true), part(0n, true)])).toBe(
      "not-reapprovable",
    );
    expect(
      withdrawApprovalProblem(-4000n, [part(-3000n, true), partOfKind(-1000n, "transfer", true)]),
    ).toBe("not-reapprovable");
  });

  it("agrees with the withdrawal approvalActions offers", () => {
    const cases: [bigint, ApprovalPart[]][] = [
      [-1250n, []],
      [-1250n, [part(-1250n)]],
      [-1250n, [part(-1250n, true)]],
      [-1250n, [part(-1000n, true)]],
      [-1250n, [part(-1250n, true, false)]],
      [-1250n, [approvedLabeledPart(-1250n, "etykieta 1")]],
      [-1250n, [approvedLabeledPart(-1250n, null)]],
      [4000n, [part(3000n, true), part(1000n, true)]],
      [4000n, [part(3000n, true), part(1000n)]],
      [-1000n, [part(-2000n, true), part(1000n, true)]],
    ];
    for (const [amountMinor, parts] of cases) {
      expect(approvalActions(amountMinor, parts).withdraw).toBe(
        withdrawApprovalProblem(amountMinor, parts) === null,
      );
    }
    expect(cases.filter(([amount, parts]) => approvalActions(amount, parts).withdraw)).toHaveLength(
      3,
    );
  });
});

const expense: SplitCategory = { type: "standard", kind: "expense", selectable: true };
const income: SplitCategory = { type: "standard", kind: "income", selectable: true };
const transfer: SplitCategory = { type: "standard", kind: "transfer", selectable: true };
const mixed: SplitCategory = { type: "standard", kind: "mixed", selectable: true };
const labeledExpense: SplitCategory = { type: "labeled", kind: "expense", selectable: true };

/** A part as the editor holds it, in an expense category unless given. */
function draft(amount: string, values: Partial<SplitPartDraft> = {}): SplitPartDraft {
  return { category: expense, amount, label: null, reportingClass: "standard", ...values };
}

describe("effectiveKind", () => {
  it("keeps every kind but mixed", () => {
    for (const kind of ["income", "expense", "transfer"] as const) {
      expect(effectiveKind(kind, -100n)).toBe(kind);
      expect(effectiveKind(kind, 100n)).toBe(kind);
    }
  });

  it("counts mixed as income on an inflow and expense on an outflow", () => {
    expect(effectiveKind("mixed", 100n)).toBe("income");
    expect(effectiveKind("mixed", -100n)).toBe("expense");
  });
});

describe("splitProblems", () => {
  it("accepts a split of an expense and gives the parts the sign of the transaction", () => {
    expect(
      splitProblems(-10000n, "PLN", [
        draft("70"),
        draft(" 30,00 ", {
          category: labeledExpense,
          label: "  etykieta 1 ",
          reportingClass: "business_tax",
        }),
      ]),
    ).toEqual({
      parts: [
        { amountMinor: -7000n, label: null, reportingClass: "standard" },
        { amountMinor: -3000n, label: "etykieta 1", reportingClass: "business_tax" },
      ],
      problems: [],
    });
  });

  it("accepts a split of an inflow with positive parts", () => {
    expect(
      splitProblems(12345n, "PLN", [
        draft("100,45", { category: income }),
        draft("23", { category: income }),
      ]),
    ).toEqual({
      parts: [
        { amountMinor: 10045n, label: null, reportingClass: "standard" },
        { amountMinor: 2300n, label: null, reportingClass: "standard" },
      ],
      problems: [],
    });
  });

  it("accepts one part, its label dropped in a standard category", () => {
    expect(splitProblems(-1250n, "PLN", [draft("12,50", { label: "etykieta 1" })])).toEqual({
      parts: [{ amountMinor: -1250n, label: null, reportingClass: "standard" }],
      problems: [],
    });
  });

  it("keeps amounts beyond the safe integer range exact", () => {
    const large = -(2n ** 62n);
    const result = splitProblems(large, "PLN", [
      draft("46 116 860 184 273 879,03"),
      draft("0,01"),
    ]);
    expect(result).toEqual({
      parts: [
        { amountMinor: large + 1n, label: null, reportingClass: "standard" },
        { amountMinor: -1n, label: null, reportingClass: "standard" },
      ],
      problems: [],
    });
  });

  it("is no-parts alone for an empty list", () => {
    expect(splitProblems(-1250n, "PLN", [])).toEqual({ problems: [{ reason: "no-parts" }] });
  });

  it.each([
    [draft("12,50", { category: null }), "categoryId", "category-missing"],
    [
      draft("12,50", { category: { ...expense, selectable: false } }),
      "categoryId",
      "category-not-selectable",
    ],
    [draft("12,50", { category: labeledExpense, label: "  " }), "label", "label-required"],
    [draft("12,50", { category: labeledExpense, label: null }), "label", "label-required"],
    [
      draft("12,50", { category: labeledExpense, label: "x".repeat(LABEL_MAX_LENGTH + 1) }),
      "label",
      "label-too-long",
    ],
    [draft(""), "amount", "amount-missing"],
    [draft("-12,50"), "amount", "amount-invalid"],
    [draft("12,505"), "amount", "amount-too-precise"],
    [draft("0,00"), "amount", "amount-zero"],
  ] as const)("names the part and the field of %j: %s %s", (bad, field, reason) => {
    const result = splitProblems(-2500n, "PLN", [draft("12,50"), bad]);
    expect(result.problems).toContainEqual({ part: 1, field, reason });
    expect(result.problems.filter((problem) => problem.part !== undefined)).toHaveLength(1);
  });

  it("gives every problem at once, part by part, then those of the split", () => {
    const result = splitProblems(-10000n, "PLN", [
      draft("50", { category: null }),
      draft("abc", { category: labeledExpense, label: "" }),
      draft("0", { category: { ...expense, selectable: false } }),
      draft("10", { category: income }),
    ]);
    expect(result).toEqual({
      problems: [
        { part: 0, field: "categoryId", reason: "category-missing" },
        { part: 1, field: "label", reason: "label-required" },
        { part: 1, field: "amount", reason: "amount-invalid" },
        { part: 2, field: "categoryId", reason: "category-not-selectable" },
        { part: 2, field: "amount", reason: "amount-zero" },
        { reason: "kinds-mixed" },
      ],
    });
  });

  it("is total-mismatch when the amounts can be read and do not sum to the amount", () => {
    expect(splitProblems(-10000n, "PLN", [draft("70"), draft("29,99")])).toEqual({
      problems: [{ reason: "total-mismatch" }],
    });
    expect(splitProblems(-10000n, "PLN", [draft("70"), draft("30,01")])).toEqual({
      problems: [{ reason: "total-mismatch" }],
    });
    // Not while an amount cannot be read: its own problem says enough.
    expect(splitProblems(-10000n, "PLN", [draft("70"), draft("30,001")])).toEqual({
      problems: [{ part: 1, field: "amount", reason: "amount-too-precise" }],
    });
  });

  it("refuses income with expense and a transfer in a split of two or more parts", () => {
    const mixedKinds = { problems: [{ reason: "kinds-mixed" }] };
    expect(splitProblems(-10000n, "PLN", [draft("70"), draft("30", { category: income })])).toEqual(
      mixedKinds,
    );
    expect(
      splitProblems(-10000n, "PLN", [draft("70"), draft("30", { category: transfer })]),
    ).toEqual(mixedKinds);
    expect(
      splitProblems(-10000n, "PLN", [
        draft("70", { category: transfer }),
        draft("30", { category: transfer }),
      ]),
    ).toEqual(mixedKinds);
  });

  it("accepts a transfer in a single part", () => {
    expect(splitProblems(-10000n, "PLN", [draft("100", { category: transfer })])).toMatchObject({
      problems: [],
    });
  });

  it("counts a mixed category by the direction of the transaction", () => {
    expect(
      splitProblems(-10000n, "PLN", [draft("70"), draft("30", { category: mixed })]),
    ).toMatchObject({ problems: [] });
    expect(splitProblems(10000n, "PLN", [draft("70"), draft("30", { category: mixed })])).toEqual({
      problems: [{ reason: "kinds-mixed" }],
    });
    expect(
      splitProblems(10000n, "PLN", [
        draft("70", { category: income }),
        draft("30", { category: mixed }),
      ]),
    ).toMatchObject({ problems: [] });
  });

  it("leaves parts without a category out of the kinds", () => {
    expect(
      splitProblems(-10000n, "PLN", [
        draft("70", { category: null }),
        draft("30", { category: transfer }),
      ]),
    ).toEqual({ problems: [{ part: 0, field: "categoryId", reason: "category-missing" }] });
  });

  it("reads the amounts in the decimal places of the currency", () => {
    expect(splitProblems(-1234n, "JPY", [draft("1000"), draft("234")])).toMatchObject({
      problems: [],
    });
    expect(splitProblems(-1234n, "JPY", [draft("1000,0"), draft("234")])).toEqual({
      problems: [{ part: 0, field: "amount", reason: "amount-too-precise" }],
    });
  });
});

describe("splitRemaining", () => {
  it("is the size of the amount less the amounts typed", () => {
    expect(splitRemaining(-10000n, "PLN", ["70"])).toEqual({
      remainingMinor: 3000n,
      allAmountsValid: true,
    });
    expect(splitRemaining(10000n, "PLN", ["70", "30,00"])).toEqual({
      remainingMinor: 0n,
      allAmountsValid: true,
    });
    expect(splitRemaining(-10000n, "PLN", [])).toEqual({
      remainingMinor: 10000n,
      allAmountsValid: true,
    });
  });

  it("is negative when the parts exceed the amount", () => {
    expect(splitRemaining(-10000n, "PLN", ["70", "30,01"])).toEqual({
      remainingMinor: -1n,
      allAmountsValid: true,
    });
  });

  it("counts an amount that cannot be read as nothing, and a zero as not valid", () => {
    expect(splitRemaining(-10000n, "PLN", ["70", "", "30,505"])).toEqual({
      remainingMinor: 3000n,
      allAmountsValid: false,
    });
    expect(splitRemaining(-10000n, "PLN", ["100", "0"])).toEqual({
      remainingMinor: 0n,
      allAmountsValid: false,
    });
  });
});

describe("refundWarning", () => {
  it("warns about an inflow in an expense category only", () => {
    expect(refundWarning(1000n, "expense")).toBe(true);
    expect(refundWarning(-1000n, "expense")).toBe(false);
    expect(refundWarning(1000n, "income")).toBe(false);
    expect(refundWarning(1000n, "mixed")).toBe(false);
    expect(refundWarning(1000n, "transfer")).toBe(false);
    expect(refundWarning(0n, "expense")).toBe(false);
  });
});

describe("duplicateParts", () => {
  const a = "0190a000-0000-7000-8000-00000000000a";
  const b = "0190a000-0000-7000-8000-00000000000b";

  it("groups two and three parts with the same category, label and class", () => {
    expect(
      duplicateParts([
        { categoryId: a, label: null, reportingClass: "standard" },
        { categoryId: b, label: null, reportingClass: "standard" },
        { categoryId: a, label: null, reportingClass: "standard" },
      ]),
    ).toEqual([[1, 3]]);
    expect(
      duplicateParts([
        { categoryId: a, label: "etykieta 1", reportingClass: "standard" },
        { categoryId: a, label: "etykieta 1", reportingClass: "standard" },
        { categoryId: a, label: "etykieta 1", reportingClass: "standard" },
      ]),
    ).toEqual([[1, 2, 3]]);
  });

  it("gives two groups at once, by their first part", () => {
    expect(
      duplicateParts([
        { categoryId: b, label: null, reportingClass: "standard" },
        { categoryId: a, label: null, reportingClass: "standard" },
        { categoryId: a, label: null, reportingClass: "standard" },
        { categoryId: b, label: null, reportingClass: "standard" },
      ]),
    ).toEqual([
      [1, 4],
      [2, 3],
    ]);
  });

  it("tells apart parts that differ only in the class or the label", () => {
    expect(
      duplicateParts([
        { categoryId: a, label: "etykieta 1", reportingClass: "standard" },
        { categoryId: a, label: "etykieta 1", reportingClass: "business_tax" },
        { categoryId: a, label: "etykieta 2", reportingClass: "standard" },
      ]),
    ).toEqual([]);
  });

  it("compares the label with its letter case, after trimming", () => {
    expect(
      duplicateParts([
        { categoryId: a, label: "VAT", reportingClass: "standard" },
        { categoryId: a, label: "vat", reportingClass: "standard" },
      ]),
    ).toEqual([]);
    expect(
      duplicateParts([
        { categoryId: a, label: " VAT ", reportingClass: "standard" },
        { categoryId: a, label: "VAT", reportingClass: "standard" },
      ]),
    ).toEqual([[1, 2]]);
    expect(
      duplicateParts([
        { categoryId: a, label: "  ", reportingClass: "standard" },
        { categoryId: a, label: null, reportingClass: "standard" },
      ]),
    ).toEqual([[1, 2]]);
  });

  it("leaves out parts without a category", () => {
    expect(
      duplicateParts([
        { categoryId: null, label: null, reportingClass: "standard" },
        { categoryId: null, label: null, reportingClass: "standard" },
        { categoryId: a, label: null, reportingClass: "standard" },
      ]),
    ).toEqual([]);
  });
});

describe("samePartLayout", () => {
  const x = (amountMinor: bigint, values: Partial<LayoutPart> = {}): LayoutPart => ({
    categoryId: rootId,
    label: "etykieta 1",
    reportingClass: "standard",
    amountMinor,
    ...values,
  });
  const otherId = "0190a000-0000-7000-8000-000000000002";

  it("is true for the same parts in another order", () => {
    expect(
      samePartLayout(
        [x(-7000n), x(-3000n, { categoryId: otherId })],
        [x(-3000n, { categoryId: otherId }), x(-7000n)],
      ),
    ).toBe(true);
    expect(samePartLayout([], [])).toBe(true);
  });

  it("is false for the same classification in other parts", () => {
    expect(samePartLayout([x(-7000n), x(-3000n)], [x(-10000n)])).toBe(false);
    expect(samePartLayout([x(-10000n)], [x(-7000n), x(-3000n)])).toBe(false);
    expect(samePartLayout([x(-6000n), x(-4000n)], [x(-7000n), x(-3000n)])).toBe(false);
  });

  it("counts each part as often as it occurs", () => {
    expect(
      samePartLayout([x(-5000n), x(-5000n), x(-3000n)], [x(-5000n), x(-3000n), x(-3000n)]),
    ).toBe(false);
  });

  it("is false when the label differs in letter case only, or the class differs", () => {
    expect(samePartLayout([x(-10000n)], [x(-10000n, { label: "Etykieta 1" })])).toBe(false);
    expect(samePartLayout([x(-10000n)], [x(-10000n, { reportingClass: "business_tax" })])).toBe(
      false,
    );
  });
});

describe("suggestsBusinessTax", () => {
  const a = "0190a000-0000-7000-8000-00000000000a";
  const b = "0190a000-0000-7000-8000-00000000000b";
  const taxLabels = new Set([taxLabelKey(a, "VAT")]);

  it("matches the label in the same category whatever its letter case and end spaces", () => {
    expect(suggestsBusinessTax(taxLabels, a, "VAT")).toBe(true);
    expect(suggestsBusinessTax(taxLabels, a, "vat")).toBe(true);
    expect(suggestsBusinessTax(taxLabels, a, "  Vat ")).toBe(true);
  });

  it("does not match in another category, another label, or without either", () => {
    expect(suggestsBusinessTax(taxLabels, b, "VAT")).toBe(false);
    expect(suggestsBusinessTax(taxLabels, a, "VAT 2")).toBe(false);
    expect(suggestsBusinessTax(taxLabels, null, "VAT")).toBe(false);
    expect(suggestsBusinessTax(taxLabels, a, null)).toBe(false);
    expect(suggestsBusinessTax(taxLabels, a, "  ")).toBe(false);
  });

  it("keys a label by its category and labelKey", () => {
    expect(taxLabelKey(a, " VAT ")).toBe(`${a}:vat`);
  });
});
