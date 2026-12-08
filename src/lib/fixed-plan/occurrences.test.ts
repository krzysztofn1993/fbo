import { describe, expect, it } from "vitest";

import {
  type FixedPlanItemSchedule,
  type FixedPlanTerms,
  monthOccurrences,
  occurrenceStatus,
  termFor,
} from "@/lib/fixed-plan/occurrences";
import { CategoryIdSchema, FixedPlanItemIdSchema } from "@/lib/ids";

const ITEM = FixedPlanItemIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000f2");
const CATEGORY = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");
const OTHER_CATEGORY = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c2");

const item: FixedPlanItemSchedule = {
  id: ITEM,
  frequency: "monthly",
  interval: 1,
  startDate: "2026-01-31",
  endDate: null,
};

const january: FixedPlanTerms = {
  effectiveFrom: "2026-01-01",
  amountMinor: 10_000n,
  categoryId: CATEGORY,
  label: null,
  reportingClass: "standard",
  accountId: null,
};
const june: FixedPlanTerms = {
  ...january,
  effectiveFrom: "2026-06-01",
  amountMinor: 12_000n,
  categoryId: OTHER_CATEGORY,
};

describe("termFor", () => {
  it("takes the terms with the latest start not after the month", () => {
    expect(termFor([june, january], "2026-05")).toBe(january);
    expect(termFor([june, january], "2026-06")).toBe(june);
    expect(termFor([june, january], "2027-01")).toBe(june);
    expect(termFor([june], "2026-05")).toBeNull();
  });
});

describe("monthOccurrences", () => {
  it("plans May by the old terms and June by the terms changed from June", () => {
    expect(monthOccurrences(item, [january, june], [], "2026-05")).toEqual([
      {
        itemId: ITEM,
        dueDate: "2026-05-31",
        amountMinor: 10_000n,
        categoryId: CATEGORY,
        label: null,
        reportingClass: "standard",
        accountId: null,
        skipped: false,
        overridden: false,
        matched: false,
      },
    ]);
    const [inJune] = monthOccurrences(item, [january, june], [], "2026-06");
    expect(inJune).toMatchObject({
      dueDate: "2026-06-30",
      amountMinor: 12_000n,
      categoryId: OTHER_CATEGORY,
    });
  });

  it("keeps a skipped occurrence and gives another amount of one month", () => {
    const events = [
      { dueDate: "2026-02-28", skipped: true, amountOverrideMinor: null },
      { dueDate: "2026-03-31", skipped: false, amountOverrideMinor: 15_000n },
    ];
    expect(monthOccurrences(item, [january], events, "2026-02")).toMatchObject([
      { dueDate: "2026-02-28", skipped: true, overridden: false, amountMinor: 10_000n },
    ]);
    expect(monthOccurrences(item, [january], events, "2026-03")).toMatchObject([
      { dueDate: "2026-03-31", skipped: false, overridden: true, amountMinor: 15_000n },
    ]);
    expect(monthOccurrences(item, [january], events, "2026-04")).toMatchObject([
      { dueDate: "2026-04-30", skipped: false, overridden: false, amountMinor: 10_000n },
    ]);
  });

  it("takes the values a match froze before another amount and the terms", () => {
    const events = [
      {
        dueDate: "2026-03-31",
        skipped: false,
        amountOverrideMinor: 15_000n,
        match: {
          amountMinor: 10_500n,
          categoryId: OTHER_CATEGORY,
          label: "Etykieta 1",
          reportingClass: "business_expense" as const,
        },
      },
    ];
    expect(monthOccurrences(item, [january], events, "2026-03")).toMatchObject([
      {
        amountMinor: 10_500n,
        categoryId: OTHER_CATEGORY,
        label: "Etykieta 1",
        reportingClass: "business_expense",
        matched: true,
      },
    ]);
  });

  it("gives nothing in a month before the start or after the end", () => {
    expect(monthOccurrences(item, [january], [], "2025-12")).toEqual([]);
    expect(
      monthOccurrences({ ...item, endDate: "2026-03-15" }, [january], [], "2026-03"),
    ).toEqual([]);
  });
});

describe("occurrenceStatus", () => {
  const occurrence = { dueDate: "2026-03-10", skipped: false, matched: false };

  it("is expected up to 14 days after the due date and overdue from the 15th", () => {
    expect(occurrenceStatus(occurrence, "2026-03-01")).toBe("expected");
    expect(occurrenceStatus(occurrence, "2026-03-24")).toBe("expected");
    expect(occurrenceStatus(occurrence, "2026-03-25")).toBe("overdue");
  });

  it("is matched or skipped whatever the day", () => {
    expect(occurrenceStatus({ ...occurrence, skipped: true }, "2026-06-01")).toBe("skipped");
    expect(occurrenceStatus({ ...occurrence, matched: true, skipped: true }, "2026-06-01")).toBe(
      "matched",
    );
  });
});
