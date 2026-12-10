import { describe, expect, it } from "vitest";

import type { PlanCategory } from "@/lib/budget/plan-rules";
import {
  checkTerms,
  type FixedItemTermsInput,
  isIsoDate,
  itemFieldProblems,
  scheduleProblems,
} from "@/lib/fixed-plan/rules";
import { CategoryIdSchema } from "@/lib/ids";

const CATEGORY = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");
const ROOT = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c2");

const expense: PlanCategory = { parentId: ROOT, hasChildren: false, kind: "expense", type: "standard" };
const labeled: PlanCategory = { parentId: null, hasChildren: false, kind: "expense", type: "labeled" };

const terms: FixedItemTermsInput = {
  amountMinor: 5000n,
  categoryId: CATEGORY,
  label: null,
  reportingClass: "standard",
  accountId: null,
};

describe("itemFieldProblems", () => {
  it("refuses an empty or too long name, a too long note and a currency that is not ISO", () => {
    expect(itemFieldProblems({ name: "  ", note: null })).toEqual([
      { field: "name", reason: "name-required" },
    ]);
    expect(
      itemFieldProblems({ name: "x".repeat(201), note: "y".repeat(1001), currency: "pln" }),
    ).toEqual([
      { field: "name", reason: "name-too-long" },
      { field: "note", reason: "note-too-long" },
      { field: "currency", reason: "currency-invalid" },
    ]);
    expect(itemFieldProblems({ name: " Czynsz testowy ", note: "  ", currency: "PLN" })).toEqual([]);
  });
});

describe("scheduleProblems", () => {
  it("refuses an interval out of range, or above 1 for a single item", () => {
    const monthly = { frequency: "monthly", interval: 1, startDate: "2026-01-31", endDate: null } as const;
    expect(scheduleProblems(monthly)).toEqual([]);
    expect(scheduleProblems({ ...monthly, interval: 121 })).toEqual([
      { field: "interval", reason: "interval-invalid" },
    ]);
    expect(scheduleProblems({ ...monthly, interval: 0 })).toEqual([
      { field: "interval", reason: "interval-invalid" },
    ]);
    expect(scheduleProblems({ ...monthly, frequency: "once", interval: 2 })).toEqual([
      { field: "interval", reason: "interval-invalid" },
    ]);
  });

  it("refuses a date that is no day, an end before the start and an end of a single item", () => {
    const monthly = { frequency: "monthly", interval: 1, startDate: "2026-01-31", endDate: null } as const;
    expect(scheduleProblems({ ...monthly, startDate: "2026-02-30" })).toEqual([
      { field: "startDate", reason: "date-invalid" },
    ]);
    expect(scheduleProblems({ ...monthly, endDate: "2026-01-30" })).toEqual([
      { field: "endDate", reason: "end-before-start" },
    ]);
    expect(scheduleProblems({ ...monthly, endDate: "2026-01-31" })).toEqual([]);
    expect(scheduleProblems({ ...monthly, frequency: "once", endDate: "2026-03-01" })).toEqual([
      { field: "endDate", reason: "end-not-allowed" },
    ]);
  });
});

describe("checkTerms", () => {
  it("accepts terms in a plannable category of the kind of the direction", () => {
    expect(checkTerms(terms, "expense", expense)).toEqual({ ok: true, terms });
  });

  it("refuses an amount of zero, a category of the other kind and a transfer", () => {
    expect(checkTerms({ ...terms, amountMinor: 0n }, "expense", expense)).toEqual({
      ok: false,
      problems: [{ field: "amount", reason: "amount-invalid" }],
    });
    expect(checkTerms(terms, "income", expense)).toEqual({
      ok: false,
      problems: [{ field: "categoryId", reason: "category-kind-mismatch" }],
    });
    expect(checkTerms(terms, "expense", { ...expense, kind: "transfer" })).toEqual({
      ok: false,
      problems: [{ field: "categoryId", reason: "category-not-plannable" }],
    });
    expect(
      checkTerms(terms, "expense", { ...expense, parentId: null, hasChildren: true }),
    ).toEqual({ ok: false, problems: [{ field: "categoryId", reason: "category-not-plannable" }] });
    expect(checkTerms(terms, "expense", undefined)).toEqual({
      ok: false,
      problems: [{ field: "categoryId", reason: "category-not-plannable" }],
    });
  });

  it("requires a label in a labeled category, with a capital first letter, and drops one elsewhere", () => {
    expect(checkTerms(terms, "expense", labeled)).toEqual({
      ok: false,
      problems: [{ field: "label", reason: "label-required" }],
    });
    expect(checkTerms({ ...terms, label: " subskrypcja " }, "expense", labeled)).toEqual({
      ok: true,
      terms: { ...terms, label: "Subskrypcja" },
    });
    expect(checkTerms({ ...terms, label: "Subskrypcja" }, "expense", expense)).toEqual({
      ok: true,
      terms,
    });
  });
});

describe("isIsoDate", () => {
  it("accepts a day of the calendar only", () => {
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-1-01")).toBe(false);
    expect(isIsoDate("1899-12-31")).toBe(false);
  });
});
