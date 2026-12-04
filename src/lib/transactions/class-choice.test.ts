import { describe, expect, it } from "vitest";

import { pickClass, startClassChoice, suggestClass } from "@/lib/transactions/class-choice";

const notApproved = (suggests: boolean) => ({ approved: false, suggests });

describe("startClassChoice", () => {
  it("takes the suggestion for a part that is not approved", () => {
    expect(startClassChoice("standard", notApproved(true))).toEqual({
      reportingClass: "business_tax",
      picked: false,
      beforeSuggestion: "standard",
    });
    expect(startClassChoice("savings_investment", notApproved(false))).toEqual({
      reportingClass: "savings_investment",
      picked: false,
      beforeSuggestion: null,
    });
  });

  it("keeps the class of an approved part as picked, with or without a suggestion", () => {
    for (const suggests of [true, false]) {
      expect(startClassChoice("standard", { approved: true, suggests })).toEqual(
        pickClass("standard"),
      );
    }
  });
});

describe("suggestClass", () => {
  it("sets the business tax class and restores the class from before", () => {
    const suggested = suggestClass(startClassChoice("business_expense", notApproved(false)), true);
    expect(suggested).toEqual({
      reportingClass: "business_tax",
      picked: false,
      beforeSuggestion: "business_expense",
    });
    // Still a tax label: nothing changes.
    expect(suggestClass(suggested, true)).toEqual(suggested);
    expect(suggestClass(suggested, false)).toEqual({
      reportingClass: "business_expense",
      picked: false,
      beforeSuggestion: null,
    });
  });

  it("leaves a business tax class it did not set where it is", () => {
    const taxed = startClassChoice("business_tax", notApproved(false));
    expect(suggestClass(taxed, true)).toEqual(taxed);
    expect(suggestClass(taxed, false)).toEqual(taxed);
  });

  it("leaves a picked class alone, also over a suggestion it set before", () => {
    const suggested = startClassChoice("standard", notApproved(true));
    expect(suggested.reportingClass).toBe("business_tax");
    const picked = pickClass("savings_investment");
    expect(suggestClass(picked, true)).toEqual(picked);
    expect(suggestClass(picked, false)).toEqual(picked);
    expect(pickClass("business_tax")).toEqual({
      reportingClass: "business_tax",
      picked: true,
      beforeSuggestion: null,
    });
  });

  it("never changes the class of an approved part when its label or category changes", () => {
    // An approved part in a labeled category whose label has the business tax
    // class elsewhere, approved with the standard class: the label typed again
    // or the same category chosen again keeps the standard class.
    let choice = startClassChoice("standard", { approved: true, suggests: true });
    for (const suggests of [false, true, true, false, true]) {
      choice = suggestClass(choice, suggests);
      expect(choice.reportingClass).toBe("standard");
    }
  });
});
