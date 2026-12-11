import { describe, expect, it } from "vitest";

import {
  exactHistoryCandidate,
  type HistoryReference,
  historyText,
  historyTokens,
  jaccardBps,
  parseExactHistoryReason,
  similarCandidateFromScores,
  similarHistoryCandidate,
} from "@/lib/category-suggestions/history";
import { CategoryIdSchema, TransactionIdSchema } from "@/lib/ids";
import type { Target } from "@/lib/rules/target";

const CATEGORY_A = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");
const CATEGORY_B = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c2");

const TARGET_A: Target = { categoryId: CATEGORY_A, label: "Etykieta A", reportingClass: "standard" };
const TARGET_B: Target = { categoryId: CATEGORY_B, label: null, reportingClass: "standard" };

let next = 0;

/** A reference with the description `description` and the target `target`. */
function reference(description: string, target: Target): HistoryReference {
  next += 1;
  const text = historyText(description);
  if (text === null) {
    throw new Error("A reference needs a description.");
  }
  return {
    transactionId: TransactionIdSchema.parse(
      `019a1b2c-3d4e-7f00-8a00-${String(next).padStart(12, "0")}`,
    ),
    normalizedDescription: text,
    tokens: historyTokens(text),
    target,
  };
}

function references(count: number, description: string, target: Target): HistoryReference[] {
  return Array.from({ length: count }, () => reference(description, target));
}

describe("historyText and historyTokens", () => {
  it("normalise a description and put it in capitals by Polish rules", () => {
    expect(historyText("  sklep 1   żółw ")).toBe("SKLEP 1 ŻÓŁW");
    expect(historyText("   ")).toBeNull();
    expect(historyText(null)).toBeNull();
  });

  it("split into words of letters and digits of two characters or more", () => {
    expect([...historyTokens("SKLEP 1 ŻÓŁW/NR-12, A.B")].sort()).toEqual(["NR", "SKLEP", "ŻÓŁW", "12"].sort());
    expect(historyTokens("SKLEP SKLEP").size).toBe(1);
    expect(historyTokens("1 2 / 3").size).toBe(0);
  });
});

describe("exactHistoryCandidate", () => {
  it("gives the target of one reference with the same description, scored 7500", () => {
    expect(exactHistoryCandidate({ description: "sklep  1" }, [reference("SKLEP 1", TARGET_A)])).toEqual({
      kind: "target",
      source: "exact_history",
      ruleIds: [],
      target: TARGET_A,
      confidenceBps: 7500,
      reason: "1/1",
    });
  });

  it("gives nothing without a description or a reference with the same one", () => {
    const refs = [reference("Sklep 1", TARGET_A)];
    expect(exactHistoryCandidate({ description: null }, refs)).toEqual({ kind: "none" });
    expect(exactHistoryCandidate({ description: "Sklep 2" }, refs)).toEqual({ kind: "none" });
    expect(exactHistoryCandidate({ description: "Sklep 1" }, [])).toEqual({ kind: "none" });
  });

  it("gives the target of the majority from 80 % of the references, scored by its share", () => {
    const at80 = [...references(80, "Sklep 1", TARGET_A), ...references(20, "Sklep 1", TARGET_B)];
    expect(exactHistoryCandidate({ description: "Sklep 1" }, at80)).toMatchObject({
      kind: "target",
      target: TARGET_A,
      confidenceBps: 8000,
      reason: "80/100",
    });
    const at79 = [...references(79, "Sklep 1", TARGET_A), ...references(21, "Sklep 1", TARGET_B)];
    expect(exactHistoryCandidate({ description: "Sklep 1" }, at79)).toEqual({ kind: "none" });
  });

  it("counts references of other descriptions out of the share", () => {
    const refs = [
      ...references(3, "Sklep 1", TARGET_A),
      ...references(5, "Sklep 2", TARGET_B),
    ];
    expect(exactHistoryCandidate({ description: "Sklep 1" }, refs)).toMatchObject({
      target: TARGET_A,
      confidenceBps: 10000,
      reason: "3/3",
    });
  });

  it("counts labels in another case as one target, in the spelling of the newest reference", () => {
    const refs = [
      reference("Sklep 1", { ...TARGET_A, label: "etykieta a" }),
      reference("Sklep 1", TARGET_A),
      reference("Sklep 1", { ...TARGET_A, label: "ETYKIETA A" }),
      reference("Sklep 1", TARGET_B),
    ];
    // 3 of 4 is 75 %: none; a fifth reference of the label makes 80 %.
    expect(exactHistoryCandidate({ description: "Sklep 1" }, refs)).toEqual({ kind: "none" });
    expect(
      exactHistoryCandidate({ description: "Sklep 1" }, [...refs, reference("Sklep 1", TARGET_A)]),
    ).toMatchObject({ target: { ...TARGET_A, label: "etykieta a" }, reason: "4/5" });
  });

  it("gives nothing for two references with different targets", () => {
    const refs = [reference("Sklep 1", TARGET_A), reference("Sklep 1", TARGET_B)];
    expect(exactHistoryCandidate({ description: "Sklep 1" }, refs)).toEqual({ kind: "none" });
  });
});

describe("parseExactHistoryReason", () => {
  it("reads the share back, and nothing from another text", () => {
    expect(parseExactHistoryReason("3/4")).toEqual({ agreeing: 3, total: 4 });
    expect(parseExactHistoryReason(null)).toBeNull();
    expect(parseExactHistoryReason("powód")).toBeNull();
  });
});

describe("jaccardBps", () => {
  it("gives the shared words of all words in basis points, rounded down", () => {
    expect(jaccardBps(new Set(["A1", "B1"]), new Set(["A1", "B1"]))).toBe(10000);
    expect(jaccardBps(new Set(["A1", "B1"]), new Set(["A1", "C1"]))).toBe(3333);
    expect(jaccardBps(new Set(), new Set())).toBe(0);
  });
});

describe("similarCandidateFromScores", () => {
  it("suggests the best target from 8500", () => {
    expect(similarCandidateFromScores([{ target: TARGET_A, bps: 8500 }])).toEqual({
      kind: "target",
      source: "similar_history",
      ruleIds: [],
      target: TARGET_A,
      confidenceBps: 8500,
      reason: null,
    });
    expect(similarCandidateFromScores([{ target: TARGET_A, bps: 8499 }])).toEqual({ kind: "none" });
    expect(similarCandidateFromScores([])).toEqual({ kind: "none" });
  });

  it("gives nothing while another target scores within 500 of the best", () => {
    expect(
      similarCandidateFromScores([
        { target: TARGET_A, bps: 9500 },
        { target: TARGET_B, bps: 9000 },
      ]),
    ).toEqual({ kind: "none" });
    expect(
      similarCandidateFromScores([
        { target: TARGET_B, bps: 8999 },
        { target: TARGET_A, bps: 9500 },
      ]),
    ).toMatchObject({ kind: "target", target: TARGET_A, confidenceBps: 9500 });
  });
});

describe("similarHistoryCandidate", () => {
  // 17 shared words of 20: 8500. 17 of 21: 8095.
  const words = (count: number, from = 0) =>
    Array.from({ length: count }, (_, index) => `słowo${index + from}`).join(" ");

  it("suggests from 17 of 20 words and not from 17 of 21", () => {
    const transaction = { description: words(17) };
    expect(
      similarHistoryCandidate(transaction, [reference(words(20), TARGET_A)]),
    ).toMatchObject({ kind: "target", target: TARGET_A, confidenceBps: 8500 });
    expect(similarHistoryCandidate(transaction, [reference(words(21), TARGET_A)])).toEqual({
      kind: "none",
    });
  });

  it("drops words of one character, so a number alone makes no difference", () => {
    expect(
      similarHistoryCandidate({ description: "Zakupy 4" }, [reference("Zakupy 7", TARGET_A)]),
    ).toMatchObject({ kind: "target", target: TARGET_A, confidenceBps: 10000 });
  });

  it("takes the best reference of each target, labels in another case as one target", () => {
    const refs = [
      reference(words(30), TARGET_B),
      reference(words(20), { ...TARGET_A, label: "etykieta a" }),
      reference(words(17), TARGET_A),
    ];
    expect(similarHistoryCandidate({ description: words(17) }, refs)).toMatchObject({
      kind: "target",
      target: { ...TARGET_A, label: "etykieta a" },
      confidenceBps: 10000,
    });
  });

  it("gives nothing for two targets with the same words, or a description without words", () => {
    const refs = [reference("Sklep 1 zakupy", TARGET_A), reference("Sklep 2 zakupy", TARGET_B)];
    expect(similarHistoryCandidate({ description: "Sklep 3 zakupy" }, refs)).toEqual({
      kind: "none",
    });
    expect(similarHistoryCandidate({ description: "1 / 2" }, refs)).toEqual({ kind: "none" });
    expect(similarHistoryCandidate({ description: null }, refs)).toEqual({ kind: "none" });
  });
});
