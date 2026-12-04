import { describe, expect, it } from "vitest";

import { classificationEntryKind } from "@/lib/history/classification-change";
import type { PartSnapshot } from "@/lib/history/entries";
import { CategoryIdSchema } from "@/lib/ids";

const CATEGORY_A = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000a1");
const CATEGORY_B = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000b1");

function part(overrides: Partial<PartSnapshot> = {}): PartSnapshot {
  return {
    categoryId: CATEGORY_A,
    amountMinor: -10000n,
    label: null,
    reportingClass: "standard",
    approved: true,
    ...overrides,
  };
}

const suggested = (overrides: Partial<PartSnapshot> = {}) =>
  part({ ...overrides, approved: false });

describe("classificationEntryKind", () => {
  it("is classification_assigned when parts appear where there were none", () => {
    expect(classificationEntryKind([], [part()])).toBe("classification_assigned");
    expect(classificationEntryKind([], [suggested()])).toBe("classification_assigned");
    expect(
      classificationEntryKind([], [part({ amountMinor: -7000n }), part({ amountMinor: -3000n })]),
    ).toBe("classification_assigned");
  });

  it("is null without parts on either side", () => {
    expect(classificationEntryKind([], [])).toBeNull();
  });

  it("is classification_changed when the category changes", () => {
    expect(classificationEntryKind([part()], [part({ categoryId: CATEGORY_B })])).toBe(
      "classification_changed",
    );
    expect(classificationEntryKind([suggested()], [part({ categoryId: CATEGORY_B })])).toBe(
      "classification_changed",
    );
  });

  it("is classification_changed when only the label changes", () => {
    expect(
      classificationEntryKind([part({ label: "etykieta 1" })], [part({ label: "etykieta 2" })]),
    ).toBe("classification_changed");
    expect(classificationEntryKind([part({ label: "etykieta 1" })], [part()])).toBe(
      "classification_changed",
    );
  });

  it("is classification_changed when only the amount changes", () => {
    expect(classificationEntryKind([suggested({ amountMinor: -9000n })], [part()])).toBe(
      "classification_changed",
    );
  });

  it("is classification_changed when only the reporting class changes", () => {
    expect(classificationEntryKind([part()], [part({ reportingClass: "business_tax" })])).toBe(
      "classification_changed",
    );
  });

  it("is classification_changed when the parts go away", () => {
    expect(classificationEntryKind([part()], [])).toBe("classification_changed");
  });

  it("is classification_approved when the same parts all become approved", () => {
    expect(classificationEntryKind([suggested()], [part()])).toBe("classification_approved");
    expect(
      classificationEntryKind(
        [suggested({ amountMinor: -7000n }), part({ categoryId: CATEGORY_B, amountMinor: -3000n })],
        [part({ amountMinor: -7000n }), part({ categoryId: CATEGORY_B, amountMinor: -3000n })],
      ),
    ).toBe("classification_approved");
  });

  it("is null when nothing changes", () => {
    expect(classificationEntryKind([part()], [part()])).toBeNull();
    expect(classificationEntryKind([suggested()], [suggested()])).toBeNull();
    expect(
      classificationEntryKind([part({ label: "etykieta 1" })], [part({ label: "etykieta 1" })]),
    ).toBeNull();
  });

  it("ignores the order of the parts", () => {
    const first = part({ amountMinor: -7000n });
    const second = part({ categoryId: CATEGORY_B, amountMinor: -3000n });
    expect(classificationEntryKind([first, second], [second, first])).toBeNull();
    expect(
      classificationEntryKind(
        [
          suggested({ amountMinor: -7000n }),
          suggested({ categoryId: CATEGORY_B, amountMinor: -3000n }),
        ],
        [second, first],
      ),
    ).toBe("classification_approved");
  });

  it("sums parts with the same category, label and reporting class", () => {
    const split = [part({ amountMinor: -7000n }), part({ amountMinor: -3000n })];
    expect(classificationEntryKind(split, [part()])).toBeNull();
    expect(classificationEntryKind([part()], split)).toBeNull();
    expect(
      classificationEntryKind(
        [suggested({ amountMinor: -7000n }), suggested({ amountMinor: -3000n })],
        [part()],
      ),
    ).toBe("classification_approved");
  });

  it("does not sum parts that differ in the label or the reporting class", () => {
    expect(
      classificationEntryKind(
        [part({ amountMinor: -7000n }), part({ amountMinor: -3000n, label: "etykieta 1" })],
        [part()],
      ),
    ).toBe("classification_changed");
    expect(
      classificationEntryKind(
        [
          part({ amountMinor: -7000n }),
          part({ amountMinor: -3000n, reportingClass: "business_tax" }),
        ],
        [part()],
      ),
    ).toBe("classification_changed");
  });

  it("compares amounts beyond 2^53 exactly", () => {
    const large = 2n ** 53n;
    expect(
      classificationEntryKind([part({ amountMinor: large })], [part({ amountMinor: large + 1n })]),
    ).toBe("classification_changed");
  });

  it("throws, without values, for an approval withdrawn", () => {
    const label = "etykieta prywatna 1";
    expect(() => classificationEntryKind([part({ label })], [suggested({ label })])).toThrow(
      "not a decision about the classification",
    );
    expect(() => classificationEntryKind([part({ label })], [suggested({ label })])).not.toThrow(
      label,
    );
  });

  it("throws when the approval moves between the same parts without approving all", () => {
    const first = { amountMinor: -7000n };
    const second = { categoryId: CATEGORY_B, amountMinor: -3000n };
    expect(() =>
      classificationEntryKind([suggested(first), part(second)], [part(first), suggested(second)]),
    ).toThrow("not a decision about the classification");
  });
});
