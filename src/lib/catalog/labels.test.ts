import { describe, expect, it } from "vitest";

import { capitalizeLabel, labelKey } from "@/lib/catalog/labels";

describe("labelKey", () => {
  it("ignores the case of the letters, Polish ones included", () => {
    expect(labelKey("VAT")).toBe(labelKey("vat"));
    expect(labelKey("ÓSEMKA")).toBe("ósemka");
    expect(labelKey("ŻÓŁĆ Ę Ą Ś Ń Ź")).toBe("żółć ę ą ś ń ź");
  });

  it("ignores spaces at the ends, not inside", () => {
    expect(labelKey("  etykieta 1 \t")).toBe("etykieta 1");
    expect(labelKey(" Etykieta  1 ")).not.toBe(labelKey("etykieta 1"));
  });

  it("tells different labels apart", () => {
    expect(labelKey("etykieta 1")).not.toBe(labelKey("etykieta 2"));
  });
});

/** Labels of every sort the capital first letter has to handle. */
const EXAMPLES = [
  "paliwo",
  "ślub",
  "payPal",
  "Paliwo",
  "PALIWO",
  "1 rata",
  "#etykieta",
  "🚗 auto",
  "żółć",
  "ßtraße",
  " etykieta 1",
  "",
];

describe("capitalizeLabel", () => {
  it("turns the first letter into a capital and leaves the rest as it is", () => {
    expect(capitalizeLabel("paliwo")).toBe("Paliwo");
    expect(capitalizeLabel("ślub")).toBe("Ślub");
    expect(capitalizeLabel("żółć")).toBe("Żółć");
    expect(capitalizeLabel("payPal")).toBe("PayPal");
    expect(capitalizeLabel("etykieta 1")).toBe("Etykieta 1");
  });

  it("leaves a label that starts with a capital as it is", () => {
    expect(capitalizeLabel("Paliwo")).toBe("Paliwo");
    expect(capitalizeLabel("PALIWO")).toBe("PALIWO");
  });

  it("leaves a label that starts with a digit, a sign or an emoji as it is", () => {
    expect(capitalizeLabel("1 rata")).toBe("1 rata");
    expect(capitalizeLabel("#etykieta")).toBe("#etykieta");
    expect(capitalizeLabel("🚗 auto")).toBe("🚗 auto");
    expect(capitalizeLabel("")).toBe("");
  });

  it("capitalizes the first letter after spaces at the start, keeping the spaces", () => {
    expect(capitalizeLabel(" etykieta 1")).toBe(" Etykieta 1");
  });

  it("keeps a letter whose capital is no single letter", () => {
    expect(capitalizeLabel("ßtraße")).toBe("ßtraße");
  });

  it("never changes the key of a label", () => {
    for (const label of EXAMPLES) {
      expect(labelKey(capitalizeLabel(label)), JSON.stringify(label)).toBe(labelKey(label));
    }
  });
});
