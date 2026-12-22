import { describe, expect, it } from "vitest";

import {
  type CascadeRule,
  type CascadeTransaction,
  evaluateCascade,
  evaluateRules,
  isRejected,
} from "@/lib/category-suggestions/cascade";
import {
  type HistoryReference,
  historyText,
  historyTokens,
} from "@/lib/category-suggestions/history";
import {
  AccountIdSchema,
  CategoryIdSchema,
  ClassificationRuleIdSchema,
  TransactionIdSchema,
} from "@/lib/ids";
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
    counterpartyName: null,
    target: TARGET_A,
    priority: 100,
    direction: null,
    accountId: null,
    deleted: false,
    problem: null,
    ...rest,
  };
}

/** A rule `counterparty_exact` on the normalised name `name`. */
function counterpartyRule(
  n: number,
  name: string,
  overrides: Partial<CascadeRule> = {},
): CascadeRule {
  return rule(n, { kind: "counterparty_exact", pattern: null, counterpartyName: name, ...overrides });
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

  it("matches a rule on the other party by the normalised name of the other party", () => {
    const named = { ...TRANSACTION, counterpartyName: "  sklep   żuraw 1 " };
    expect(evaluateRules(named, [counterpartyRule(1, "SKLEP ŻURAW 1")], [])).toEqual({
      kind: "target",
      source: "counterparty_rule",
      ruleIds: [ruleId(1)],
      target: TARGET_A,
      confidenceBps: null,
      reason: null,
    });
    // The name of the rule is kept as written; the case does not matter.
    expect(evaluateRules(named, [counterpartyRule(1, "Sklep Żuraw 1")], [])).toMatchObject({
      kind: "target",
      ruleIds: [ruleId(1)],
    });
    // Another name, a part of it, or no name at all does not match.
    expect(evaluateRules(named, [counterpartyRule(1, "SKLEP ŻURAW")], [])).toEqual({
      kind: "none",
    });
    expect(evaluateRules(TRANSACTION, [counterpartyRule(1, "SKLEP 1")], [])).toEqual({
      kind: "none",
    });
    // The description is not compared with the name of a rule on the other party.
    expect(
      evaluateRules({ ...TRANSACTION, description: "SKLEP 1" }, [counterpartyRule(1, "SKLEP 1")], []),
    ).toEqual({ kind: "none" });
  });

  it("narrows a rule on the other party and leaves it out like any rule", () => {
    const named = { ...TRANSACTION, counterpartyName: "Sklep 1" };
    expect(
      evaluateRules(named, [counterpartyRule(1, "SKLEP 1", { direction: "income" })], []),
    ).toEqual({ kind: "none" });
    expect(
      evaluateRules(named, [counterpartyRule(1, "SKLEP 1", { accountId: ACCOUNT_2 })], []),
    ).toEqual({ kind: "none" });
    expect(evaluateRules(named, [counterpartyRule(1, "SKLEP 1", { deleted: true })], [])).toEqual({
      kind: "none",
    });
    expect(
      evaluateRules(named, [counterpartyRule(1, "SKLEP 1", { problem: "label-missing" })], []),
    ).toEqual({ kind: "none" });
  });

  it("tries the rules on the other party before those on the description, whatever their priority", () => {
    const named = { ...TRANSACTION, counterpartyName: "Sklep 1" };
    const rules = [
      rule(1, { priority: 0 }),
      counterpartyRule(2, "SKLEP 1", { priority: 10000, target: TARGET_B }),
    ];
    expect(evaluateRules(named, rules, [])).toMatchObject({
      kind: "target",
      source: "counterparty_rule",
      ruleIds: [ruleId(2)],
      target: TARGET_B,
    });
    // A conflict on the other party ends the rules too.
    expect(
      evaluateRules(
        named,
        [...rules, counterpartyRule(3, "SKLEP 1", { priority: 10000 })],
        [],
      ),
    ).toEqual({ kind: "conflict", source: "counterparty_rule", ruleIds: [ruleId(2), ruleId(3)] });
    // Rejected on the other party, the description layer suggests.
    const rejected = [
      { source: "counterparty_rule" as const, target: TARGET_B, ruleIds: [ruleId(2)] },
    ];
    expect(evaluateRules(named, rules, rejected)).toMatchObject({
      kind: "target",
      source: "description_rule",
      ruleIds: [ruleId(1)],
    });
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
    // One rejection stands for both layers of the history, not for the model.
    expect(isRejected({ ...candidate, source: "similar_history" }, rejected)).toBe(true);
    expect(isRejected({ ...candidate, source: "model" }, rejected)).toBe(false);
  });
});

describe("evaluateCascade", () => {
  const CATEGORY_C = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c3");
  const TARGET_C: Target = { categoryId: CATEGORY_C, label: null, reportingClass: "standard" };

  function reference(n: number, description: string, target: Target): HistoryReference {
    const text = historyText(description) ?? "";
    return {
      transactionId: TransactionIdSchema.parse(`019a1b2c-3d4e-7f00-8a00-0000000003${String(n).padStart(2, "0")}`),
      normalizedDescription: text,
      tokens: historyTokens(text),
      target,
    };
  }

  const SAME = reference(1, TRANSACTION.description ?? "", TARGET_B);
  // The same words with another number of one digit: as similar as can be, yet not the same.
  const SIMILAR = reference(2, "Płatność kartą SKLEP 2 nr 123", TARGET_C);

  it("takes the rules first, a conflict of the rules included", () => {
    expect(evaluateCascade(TRANSACTION, [rule(1)], [SAME, SIMILAR], [])).toMatchObject({
      source: "description_rule",
      target: TARGET_A,
    });
    expect(
      evaluateCascade(TRANSACTION, [rule(1), rule(2, { target: TARGET_B })], [SAME], []),
    ).toMatchObject({ kind: "conflict", source: "description_rule" });
  });

  it("takes the same description, then a similar one, without a rule", () => {
    expect(evaluateCascade(TRANSACTION, [], [SAME, SIMILAR], [])).toMatchObject({
      source: "exact_history",
      target: TARGET_B,
      confidenceBps: 7500,
      reason: "1/1",
    });
    expect(evaluateCascade(TRANSACTION, [], [SIMILAR], [])).toMatchObject({
      source: "similar_history",
      target: TARGET_C,
      confidenceBps: 10000,
    });
    expect(evaluateCascade(TRANSACTION, [], [], [])).toEqual({ kind: "none" });
  });

  it("goes on past a rejected candidate to the next layer", () => {
    const rejectedRule = [{ source: "description_rule" as const, target: TARGET_A, ruleIds: [ruleId(1)] }];
    expect(evaluateCascade(TRANSACTION, [rule(1)], [SAME], rejectedRule)).toMatchObject({
      source: "exact_history",
    });
    // A rejection from the history stands for both of its layers
    // (`isRejected`): the same description of one reference is also the most
    // similar one, so its target does not come back from the similar layer.
    const rejectedExact = [{ source: "exact_history" as const, target: TARGET_B, ruleIds: [] }];
    expect(evaluateCascade(TRANSACTION, [], [SAME], rejectedExact)).toEqual({ kind: "none" });
    const rejectedSimilar = [{ source: "similar_history" as const, target: TARGET_B, ruleIds: [] }];
    expect(evaluateCascade(TRANSACTION, [], [SAME], rejectedSimilar)).toEqual({ kind: "none" });
    // Another target of the history is still offered.
    const rejectedOther = [{ source: "exact_history" as const, target: TARGET_C, ruleIds: [] }];
    expect(evaluateCascade(TRANSACTION, [], [SAME], rejectedOther)).toMatchObject({
      source: "exact_history",
      target: TARGET_B,
    });
  });

  it("goes on to a similar description when the same one does not agree", () => {
    const disagreeing = [SAME, reference(4, TRANSACTION.description ?? "", TARGET_C)];
    // Both targets score 10000 among the similar ones too: none.
    expect(evaluateCascade(TRANSACTION, [], disagreeing, [])).toEqual({ kind: "none" });
  });
});
