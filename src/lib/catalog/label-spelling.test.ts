import { describe, expect, it } from "vitest";

import { chooseLabelSpelling } from "@/lib/catalog/label-spelling";

describe("chooseLabelSpelling", () => {
  it("takes the spelling of the most parts", () => {
    expect(
      chooseLabelSpelling([
        { label: "Paliwo", parts: 2 },
        { label: "PALIWO", parts: 5 },
      ]),
    ).toBe("PALIWO");
  });

  it("gives a capital first letter to every spelling and adds up those that become one", () => {
    // "paliwo" 3 + "Paliwo" 2 is "Paliwo" 5, more than "PALIWO" 4.
    expect(
      chooseLabelSpelling([
        { label: "paliwo", parts: 3 },
        { label: "PALIWO", parts: 4 },
        { label: "Paliwo", parts: 2 },
      ]),
    ).toBe("Paliwo");
    expect(chooseLabelSpelling([{ label: "paliwo", parts: 1 }])).toBe("Paliwo");
  });

  it("puts upper case before lower case when spellings have as many parts", () => {
    expect(
      chooseLabelSpelling([
        { label: "Paypal", parts: 2 },
        { label: "PayPal", parts: 2 },
      ]),
    ).toBe("PayPal");
    expect(
      chooseLabelSpelling([
        { label: "paliwo", parts: 1 },
        { label: "PALIWO", parts: 1 },
      ]),
    ).toBe("PALIWO");
  });

  it("breaks a tie of three spellings the same way", () => {
    expect(
      chooseLabelSpelling([
        { label: "Etykieta jeden", parts: 2 },
        { label: "ETYKIETA JEDEN", parts: 2 },
        { label: "Etykieta Jeden", parts: 2 },
      ]),
    ).toBe("ETYKIETA JEDEN");
    expect(
      chooseLabelSpelling([
        { label: "Etykieta jeden", parts: 2 },
        { label: "Etykieta Jeden", parts: 2 },
        { label: "etykieta jeden", parts: 1 },
      ]),
    ).toBe("Etykieta jeden");
  });

  it("handles Polish letters", () => {
    expect(
      chooseLabelSpelling([
        { label: "ślub", parts: 1 },
        { label: "Ślub", parts: 1 },
      ]),
    ).toBe("Ślub");
    expect(
      chooseLabelSpelling([
        { label: "Żółć", parts: 1 },
        { label: "ŻÓŁĆ", parts: 1 },
      ]),
    ).toBe("ŻÓŁĆ");
  });

  it("refuses no spellings", () => {
    expect(() => chooseLabelSpelling([])).toThrow();
  });
});
