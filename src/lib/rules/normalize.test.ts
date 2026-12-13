import { describe, expect, it } from "vitest";

import {
  NORMALIZED_TEXT_MAX_LENGTH,
  counterpartyKey,
  normalizeCounterparty,
  normalizeText,
} from "@/lib/rules/normalize";

describe("normalizeText", () => {
  it("turns each run of white space into one space and trims the ends", () => {
    expect(normalizeText("  Sklep\t 1\n\nzakupy  ")).toBe("Sklep 1 zakupy");
  });

  it("takes the compatibility form, so a no-break space and a full-width letter are plain", () => {
    expect(normalizeText("Sklep 1 Ｚ")).toBe("Sklep 1 Z");
  });

  it("keeps Polish letters and the case", () => {
    expect(normalizeText("Żółta Łódź")).toBe("Żółta Łódź");
  });

  it("cuts a long text to its first code points", () => {
    expect(normalizeText("a".repeat(NORMALIZED_TEXT_MAX_LENGTH + 10))).toHaveLength(
      NORMALIZED_TEXT_MAX_LENGTH,
    );
    const emoji = "😀".repeat(NORMALIZED_TEXT_MAX_LENGTH + 1);
    expect(Array.from(normalizeText(emoji))).toHaveLength(NORMALIZED_TEXT_MAX_LENGTH);
  });
});

describe("normalizeCounterparty", () => {
  it("is the normalised name in the case it was written in", () => {
    expect(normalizeCounterparty("  sklep   Żabka 1 ")).toBe("sklep Żabka 1");
  });
});

describe("counterpartyKey", () => {
  it("is the normalised name in capitals, by Polish rules, so case does not matter", () => {
    expect(counterpartyKey("  sklep   żabka 1 ")).toBe("SKLEP ŻABKA 1");
    expect(counterpartyKey("Sklep Żabka 1")).toBe(counterpartyKey("SKLEP ŻABKA 1"));
  });
});
