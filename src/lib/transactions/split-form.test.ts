import { describe, expect, it } from "vitest";

import { CategoryIdSchema } from "@/lib/ids";
import { readSplitForm } from "@/lib/transactions/split-form";

const categoryId = (n: number) =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000003${String(n).padStart(2, "0")}`);

function form(entries: [string, string | Blob][]): FormData {
  const data = new FormData();
  for (const [key, value] of entries) {
    data.append(key, value);
  }
  return data;
}

/** The fields of one part as the editor sends them. */
function part(
  index: number,
  values: { categoryId?: string; amount?: string; label?: string; reportingClass?: string },
): [string, string][] {
  return Object.entries(values).map(([field, value]) => [`parts.${index}.${field}`, value]);
}

describe("readSplitForm", () => {
  it("reads the version and the parts in the order of their indices", () => {
    expect(
      readSplitForm(
        form([
          ["version", "1700000000000000"],
          // Fields of a later part first: the order of the fields does not matter.
          ...part(1, {
            categoryId: categoryId(2),
            amount: "30,00",
            label: " etykieta 1 ",
            reportingClass: "business_tax",
          }),
          ...part(0, { categoryId: categoryId(1), amount: "70", reportingClass: "standard" }),
          // Fields Next adds to a form with an action are not parts.
          ["$ACTION_KEY", "k1"],
        ]),
      ),
    ).toEqual({
      version: "1700000000000000",
      parts: [
        { categoryId: categoryId(1), amount: "70", label: null, reportingClass: "standard" },
        {
          categoryId: categoryId(2),
          amount: "30,00",
          label: " etykieta 1 ",
          reportingClass: "business_tax",
        },
      ],
    });
  });

  it("takes many parts, with no limit on their number", () => {
    const entries = Array.from({ length: 25 }, (_, index) =>
      part(index, { categoryId: categoryId(1), amount: "1", reportingClass: "standard" }),
    ).flat();
    expect(readSplitForm(form([["version", "1"], ...entries])).parts).toHaveLength(25);
  });

  it("leaves a missing or malformed category and a missing amount to the rule of a split", () => {
    expect(
      readSplitForm(
        form([
          ["version", "1"],
          ...part(0, { categoryId: "", amount: "", reportingClass: "standard" }),
          ...part(1, { categoryId: "not-a-uuid", reportingClass: "standard" }),
          ...part(2, { amount: "5", reportingClass: "savings_investment" }),
        ]),
      ).parts,
    ).toEqual([
      { categoryId: null, amount: "", label: null, reportingClass: "standard" },
      { categoryId: null, amount: "", label: null, reportingClass: "standard" },
      { categoryId: null, amount: "5", label: null, reportingClass: "savings_investment" },
    ]);
  });

  it("gives no version when it is missing or not digits", () => {
    const parts = part(0, { categoryId: categoryId(1), amount: "1", reportingClass: "standard" });
    expect(readSplitForm(form(parts)).version).toBeNull();
    for (const version of ["", "12a", "-1", " 1"]) {
      expect(readSplitForm(form([["version", version], ...parts])).version).toBeNull();
    }
  });

  it("refuses a form whose indices are not 0…n−1", () => {
    const valid = { categoryId: categoryId(1), amount: "1", reportingClass: "standard" };
    for (const entries of [
      [...part(1, valid)],
      [...part(0, valid), ...part(2, valid)],
      [...part(0, valid), ["parts.01.amount", "1"]],
      [...part(0, valid), ["parts.-1.amount", "1"]],
      [...part(0, valid), ["parts.x.amount", "1"]],
    ] as [string, string][][]) {
      expect(readSplitForm(form([["version", "1"], ...entries])).parts).toBeNull();
    }
  });

  it("refuses a form without parts", () => {
    expect(readSplitForm(form([["version", "1"]])).parts).toBeNull();
  });

  it("refuses a class outside the enum or missing, never turning it into standard", () => {
    for (const reportingClass of ["", "tax", "Standard", undefined]) {
      expect(
        readSplitForm(
          form([
            ["version", "1"],
            ...part(0, {
              categoryId: categoryId(1),
              amount: "1",
              ...(reportingClass === undefined ? {} : { reportingClass }),
            }),
          ]),
        ).parts,
      ).toBeNull();
    }
  });

  it("refuses an unknown field of a part, a field given twice, and a file", () => {
    const valid = part(0, { categoryId: categoryId(1), amount: "1", reportingClass: "standard" });
    for (const extra of [
      ["parts.0.note", "x"],
      ["parts.0.amount", "2"],
      ["parts.0.label", new Blob(["x"])],
    ] as [string, string | Blob][]) {
      expect(readSplitForm(form([["version", "1"], ...valid, extra])).parts).toBeNull();
    }
  });
});
