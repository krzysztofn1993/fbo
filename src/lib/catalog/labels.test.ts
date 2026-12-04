import { describe, expect, it } from "vitest";

import { labelKey } from "@/lib/catalog/labels";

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
