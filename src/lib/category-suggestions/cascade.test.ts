import { describe, expect, it } from "vitest";

import {
  type CascadeRule,
  type CascadeTransaction,
  evaluateRules,
  isRejected,
} from "@/lib/category-suggestions/cascade";
import { AccountIdSchema, CategoryIdSchema, ClassificationRuleIdSchema } from "@/lib/ids";
import { compilePattern, containsPattern } from "@/lib/rules/pattern";
import type { Target } from "@/lib/rules/target";

const ruleId = (n: number) =>
  ClassificationRuleIdSchema.parse(`019a1b2c-3d4e-7f00-8a00-0000000001${String(n).padStart(2, "0")}`);
const CATEGORY_A = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");
const CATEGORY_B = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c2");
const ACCOUNT_1 = AccountIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000a1");
const ACCOUNT_2 = AccountIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000a2");

const TARGET_A: Target = { categoryId: CATEGORY_A, label: "Etykieta A", reportingClass: "standard" };
const TARGET_B: Target = { categoryId: CATEGORY_B, label: null, reportingClass: "standard" };

const TRANSACTION: CascadeTransaction = {
  description: "Płatność kartą SKLEP 1 nr 123",
  counterpartyName: null,
  direction: "expense",
  accountId: ACCOUNT_1,
};

function rule(n: number, overrides: Partial<CascadeRule> & { text?: string } = {}): CascadeRule {
  const { text = "sklep 1", ...rest } = overrides;
  return {
    id: ruleId(n),
    kind: "description_pattern",
    pattern: compilePattern(containsPattern(text)),
    target: TARGET_A,
    priority: 100,
    direction: null,
    accountId: null,
    deleted: false,
    problem: null,
    ...rest,
  };
}

describe("evaluateRules", () => {
  it("gives no candidate when no rule matches, or the transaction has no description", () => {
    expect(evaluateRules(TRANSACTION, [rule(1, { text: "sklep 2" })], [])).toEqual({ kind: "none" });
    expect(evaluateRules({ ...TRANSACTION, description: null }, [rule(1)], [])).toEqual({
      kind: "none",
    });
    expect(evaluateRules(TRANSACTION, [], [])).toEqual({ kind: "none" });
  });

  it("gives the target of the matching rule from the layer of the description", () => {
    expect(evaluateRules(TRANSACTION, [rule(1)], [])).toEqual({
      kind: "target",
      source: "description_rule",
      ruleIds: [ruleId(1)],
      target: TARGET_A,
      confidenceBps: null,
      reason: null,
    });
  });

  it("lets the lowest priority win", () => {
    const candidate = evaluateRules(
      TRANSACTION,
      [rule(1), rule(2, { priority: 10, target: TARGET_B }), rule(3, { priority: 50 })],
      [],
    );
    expect(candidate).toMatchObject({ kind: "target", ruleIds: [ruleId(2)], target: TARGET_B });
  });

  it("gives one candidate with every rule of one target, labels in another case included", () => {
    const candidate = evaluateRules(
      TRANSACTION,
      [rule(2, { target: { ...TARGET_A, label: "etykieta a" } }), rule(1)],
      [],
    );
    expect(candidate).toEqual({
      kind: "target",
      source: "description_rule",
      ruleIds: [ruleId(1), ruleId(2)],
      target: TARGET_A,
      confidenceBps: null,
      reason: null,
    });
  });

  it("gives a conflict for rules of equal priority with different targets", () => {
    expect(
      evaluateRules(TRANSACTION, [rule(2, { target: TARGET_B }), rule(1), rule(3, { priority: 200 })], []),
    ).toEqual({ kind: "conflict", source: "description_rule", ruleIds: [ruleId(1), ruleId(2)] });
    // Another class is another target too.
    expect(
      evaluateRules(
        TRANSACTION,
        [rule(1), rule(2, { target: { ...TARGET_A, reportingClass: "business_expense" } })],
        [],
      ),
    ).toMatchObject({ kind: "conflict" });
  });

  it("leaves out a deleted rule, a rule to fix and a pattern that does not compile", () => {
    expect(evaluateRules(TRANSACTION, [rule(1, { deleted: true })], [])).toEqual({ kind: "none" });
    expect(
      evaluateRules(TRANSACTION, [rule(1, { problem: "category-not-selectable" })], []),
    ).toEqual({ kind: "none" });
    expect(evaluateRules(TRANSACTION, [rule(1, { pattern: null })], [])).toEqual({ kind: "none" });
    // The rule left out takes no part in a conflict either.
    expect(
      evaluateRules(TRANSACTION, [rule(1), rule(2, { target: TARGET_B, problem: "label-missing" })], []),
    ).toMatchObject({ kind: "target", ruleIds: [ruleId(1)] });
  });

  it("keeps a rule narrowed to another direction or account out", () => {
    expect(evaluateRules(TRANSACTION, [rule(1, { direction: "income" })], [])).toEqual({
      kind: "none",
    });
    expect(evaluateRules(TRANSACTION, [rule(1, { direction: "expense" })], [])).toMatchObject({
      kind: "target",
    });
    expect(evaluateRules(TRANSACTION, [rule(1, { accountId: ACCOUNT_2 })], [])).toEqual({
      kind: "none",
    });
    expect(evaluateRules(TRANSACTION, [rule(1, { accountId: ACCOUNT_1 })], [])).toMatchObject({
      kind: "target",
    });
    expect(
      evaluateRules({ ...TRANSACTION, direction: null }, [rule(1, { direction: "expense" })], []),
    ).toEqual({ kind: "none" });
  });

  it("does not suggest from a rule on the other party yet", () => {
    expect(
      evaluateRules(
        { ...TRANSACTION, counterpartyName: "SKLEP 1" },
        [rule(1, { kind: "counterparty_exact", pattern: null })],
        [],
      ),
    ).toEqual({ kind: "none" });
  });

  it("gives nothing for a candidate the user rejected, also with its label in another case", () => {
    const rejected = [
      { source: "description_rule" as const, target: { ...TARGET_A, label: "ETYKIETA A" }, ruleIds: [ruleId(1)] },
    ];
    expect(evaluateRules(TRANSACTION, [rule(1)], rejected)).toEqual({ kind: "none" });
  });

  it("gives the candidate again with another set of rules or another target", () => {
    const rejected = [{ source: "description_rule" as const, target: TARGET_A, ruleIds: [ruleId(1)] }];
    expect(evaluateRules(TRANSACTION, [rule(1), rule(2)], rejected)).toMatchObject({
      kind: "target",
      ruleIds: [ruleId(1), ruleId(2)],
    });
    expect(evaluateRules(TRANSACTION, [rule(1, { target: TARGET_B })], rejected)).toMatchObject({
      kind: "target",
      target: TARGET_B,
    });
  });
});

describe("isRejected", () => {
  it("never takes a conflict or no candidate for a rejected one", () => {
    const rejected = [{ source: "description_rule" as const, target: TARGET_A, ruleIds: [ruleId(1)] }];
    expect(
      isRejected({ kind: "conflict", source: "description_rule", ruleIds: [ruleId(1)] }, rejected),
    ).toBe(false);
    expect(isRejected({ kind: "none" }, rejected)).toBe(false);
  });

  it("compares a source that is not a rule by its target alone", () => {
    const rejected = [{ source: "exact_history" as const, target: TARGET_A, ruleIds: [] }];
    const candidate = {
      kind: "target" as const,
      source: "exact_history" as const,
      ruleIds: [],
      target: { ...TARGET_A, label: "etykieta a" },
      confidenceBps: 7500,
      reason: null,
    };
    expect(isRejected(candidate, rejected)).toBe(true);
    expect(isRejected({ ...candidate, source: "similar_history" }, rejected)).toBe(false);
  });
});
