import { describe, expect, it } from "vitest";

import { readExpectedTarget } from "@/lib/category-suggestions/expected-target";

const CATEGORY_ID = "01936b2e-7c4a-7d3e-8f10-123456789abc";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  data.set("version", "3");
  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }
  return data;
}

describe("readExpectedTarget", () => {
  it("checks nothing for a form without any of the three fields (the details card)", () => {
    expect(readExpectedTarget(form({}))).toBeUndefined();
  });

  it("reads the target of a form with all three fields", () => {
    expect(
      readExpectedTarget(
        form({
          expectedCategoryId: CATEGORY_ID,
          expectedLabel: "Etykieta A",
          expectedReportingClass: "business_expense",
        }),
      ),
    ).toEqual({ categoryId: CATEGORY_ID, label: "Etykieta A", reportingClass: "business_expense" });
  });

  it("reads an empty or blank label as no label", () => {
    for (const expectedLabel of ["", "  "]) {
      expect(
        readExpectedTarget(
          form({
            expectedCategoryId: CATEGORY_ID,
            expectedLabel,
            expectedReportingClass: "standard",
          }),
        ),
      ).toEqual({ categoryId: CATEGORY_ID, label: null, reportingClass: "standard" });
    }
  });

  it("gives no target when a field is missing, empty or malformed while another is sent", () => {
    const broken: Record<string, string>[] = [
      { expectedLabel: "" },
      { expectedCategoryId: CATEGORY_ID, expectedLabel: "" },
      { expectedCategoryId: "", expectedLabel: "", expectedReportingClass: "standard" },
      { expectedCategoryId: "not-an-id", expectedLabel: "", expectedReportingClass: "standard" },
      { expectedCategoryId: CATEGORY_ID, expectedLabel: "", expectedReportingClass: "" },
      { expectedCategoryId: CATEGORY_ID, expectedLabel: "", expectedReportingClass: "other" },
    ];
    for (const fields of broken) {
      expect(readExpectedTarget(form(fields))).toBeNull();
    }
  });
});
