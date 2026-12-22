import { describe, expect, it } from "vitest";

import {
  checkPattern,
  compilePattern,
  containsPattern,
  describePattern,
  describeRule,
  equalsPattern,
  escapePattern,
  matchesDescription,
  PATTERN_MAX_LENGTH,
  patternFor,
} from "@/lib/rules/pattern";

describe("checkPattern", () => {
  it.each([
    "^SKLEP",
    "sklep 1",
    "^Sklep \\(test\\)\\. 1$",
    "kawiarnia|piekarnia",
    "^(sklep|market) \\d+",
    "(?:abc)+",
    "a.*b",
    "\\p{L}+ 1",
    "[a-z]+",
    "x{2,3}",
  ])("accepts %s", (pattern) => {
    expect(checkPattern(pattern)).toEqual({ ok: true });
  });

  it("refuses an empty or blank pattern", () => {
    expect(checkPattern("")).toEqual({ ok: false, reason: "empty" });
    expect(checkPattern("   ")).toEqual({ ok: false, reason: "empty" });
  });

  it("refuses a pattern longer than the limit, counted in code points", () => {
    expect(checkPattern("a".repeat(PATTERN_MAX_LENGTH + 1))).toEqual({
      ok: false,
      reason: "too-long",
    });
    expect(checkPattern("ż".repeat(PATTERN_MAX_LENGTH))).toEqual({ ok: true });
  });

  it.each(["(", "[a-", "a{2", "\\", "*a", "(?<x>a)(?<x>b)"])(
    "refuses %s, which does not compile with the flags iu",
    (pattern) => {
      expect(checkPattern(pattern)).toEqual({ ok: false, reason: "invalid" });
    },
  );

  it.each([
    "^(a+)+$",
    "(a*)*b",
    "(\\d+){2,}",
    "((ab)+)+",
    "(a|b+)*",
    "(a)\\1",
    "(?<x>a)\\k<x>",
    "(?<=a)b",
    "(?<!a)b",
    "a.*b.*c",
    "a.+b.*c",
    "(\\w|\\d)+x",
    "(a|a)*b",
    "((a|b)c)+",
    "(a|b){2,}",
    "\\w*\\w*\\w*!",
    "\\d+\\s*\\d+x",
    "a{0,50}b{0,50}c{0,50}",
  ])("refuses %s as unsafe", (pattern) => {
    expect(checkPattern(pattern)).toEqual({ ok: false, reason: "unsafe" });
  });

  it("does not take a quantifier or a dot inside a class or after a backslash for syntax", () => {
    expect(checkPattern("([+*])+")).toEqual({ ok: true });
    expect(checkPattern("a\\.*b\\.*c")).toEqual({ ok: true });
    expect(checkPattern("[.]*a.*b")).toEqual({ ok: true });
  });

  it("accepts an alternative not repeated, and at most two unbounded quantifiers", () => {
    expect(checkPattern("(sklep|kiosk) \\d+")).toEqual({ ok: true });
    expect(checkPattern("(a|b)?c")).toEqual({ ok: true });
    expect(checkPattern("^opłata|prowizja$")).toEqual({ ok: true });
    expect(checkPattern("\\d+ \\w+")).toEqual({ ok: true });
    expect(checkPattern("\\d{2,4}-\\d{2}")).toEqual({ ok: true });
  });

  it("runs accepted patterns fast on a description of the longest normalised length", () => {
    const text = "1".repeat(1000) + "a".repeat(1000);
    for (const pattern of ["(sklep|kiosk) \\d+", "\\d+ \\w+", ".*x"]) {
      expect(checkPattern(pattern)).toEqual({ ok: true });
      const started = performance.now();
      compilePattern(pattern).test(text);
      expect(performance.now() - started).toBeLessThan(500);
    }
  });
});

describe("escapePattern", () => {
  it("escapes the characters of the syntax and nothing else", () => {
    expect(escapePattern("Sklep (test). 1 ^$\\*+?[]{}|/")).toBe(
      "Sklep \\(test\\)\\. 1 \\^\\$\\\\\\*\\+\\?\\[\\]\\{\\}\\|\\/",
    );
    expect(escapePattern("abc 123 żółć")).toBe("abc 123 żółć");
  });
});

describe("describePattern", () => {
  it.each([
    "Sklep (test). 1",
    "Żuraw 1",
    "a^b$c",
    "\\back\\slash",
    "[kawa] {2} | herbata?",
    "50% + 1/2",
  ])("reads back %s through equalsPattern and containsPattern", (text) => {
    expect(describePattern(equalsPattern(text))).toEqual({ mode: "equals", text });
    expect(describePattern(containsPattern(text))).toEqual({ mode: "contains", text });
  });

  it("reads back the normalised text", () => {
    expect(describePattern(equalsPattern("  Sklep   1 "))).toEqual({
      mode: "equals",
      text: "Sklep 1",
    });
  });

  it("reads a plain pattern of an old rule as contains, and a plain one from start to end as equals", () => {
    expect(describePattern("SKLEP 1")).toEqual({ mode: "contains", text: "SKLEP 1" });
    expect(describePattern("^SKLEP 1$")).toEqual({ mode: "equals", text: "SKLEP 1" });
  });

  it.each(["^SKLEP", "SKLEP$", "kawa|herbata", "sklep \\d+", "^a\\$", "^$", "a.b"])(
    "reads %s as an expression",
    (pattern) => {
      expect(describePattern(pattern)).toEqual({ mode: "regex", text: pattern });
    },
  );
});

describe("matchesDescription", () => {
  it("tests the normalised description without regard to case", () => {
    const compiled = compilePattern(equalsPattern("Sklep (test). 1"));
    expect(matchesDescription(compiled, "  sklep  (TEST). 1 ")).toBe(true);
    expect(matchesDescription(compiled, "Sklep (test). 12")).toBe(false);
  });

  it("matches a text anywhere for contains, Polish letters in any case", () => {
    const compiled = compilePattern(containsPattern("żuraw"));
    expect(matchesDescription(compiled, "Zakupy ŻURAW 1")).toBe(true);
    expect(matchesDescription(compiled, "Zakupy zuraw 1")).toBe(false);
  });

  it("never matches a transaction without a description", () => {
    expect(matchesDescription(compilePattern(".*"), null)).toBe(false);
  });

  it("gives the same answer when asked twice", () => {
    const compiled = compilePattern("sklep");
    expect(matchesDescription(compiled, "sklep 1")).toBe(true);
    expect(matchesDescription(compiled, "sklep 1")).toBe(true);
  });
});

describe("describeRule", () => {
  it("reads the pattern of a rule, or names the other party", () => {
    expect(describeRule({ pattern: "^Sklep 1$", counterpartyName: null })).toEqual({
      mode: "equals",
      text: "Sklep 1",
    });
    expect(describeRule({ pattern: null, counterpartyName: "SKLEP 1" })).toEqual({
      mode: "counterparty",
      text: "SKLEP 1",
    });
  });
});

describe("patternFor", () => {
  it("writes the pattern of each mode of the form", () => {
    expect(patternFor("contains", " Sklep (1) ")).toBe("Sklep \\(1\\)");
    expect(patternFor("equals", "Sklep 1")).toBe("^Sklep 1$");
    expect(patternFor("regex", "^sklep \\d+")).toBe("^sklep \\d+");
  });
});
