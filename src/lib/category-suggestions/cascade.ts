// Which suggestion a transaction gets: one pure rule for every run. The
// cascade tries the rules, then the approved history with the same
// description, then with a similar one (`history.ts`), and the first of these
// with a candidate the user has not rejected ends it (`evaluateCascade`).
//
// A rule takes part when it is not deleted, its target still fits its
// category (`ruleProblem` is null), its pattern compiles, and the direction
// and the account it is narrowed to are those of the transaction. The rules
// are tried in layers, the first layer with a match ending the cascade: the
// rules on the other party (`counterparty_exact`: the name of the other party
// of the transaction equal to the name of the rule regardless of case, both
// compared as `counterpartyKey`), then the patterns of the description
// (`description_pattern`), whatever the priorities of the two. Within a layer the lowest priority wins; several rules of that priority
// with the same target (`sameTarget`) give one candidate with all their IDs,
// and different targets give a conflict, which ends the cascade too. A
// candidate the user already rejected (the same source, target and set of
// rules) counts as no match in its layer, so the cascade goes on to the next.
// A conflict exists in the layers of the rules only and ends the cascade, so
// the history is not asked; in the history, references that do not agree give
// no candidate of their layer.
//
// Imports only relative `.ts` paths, so plain `node` scripts and the
// database tests can load it.

import type { AccountId, ClassificationRuleId } from "../ids.ts";
import { counterpartyKey } from "../rules/normalize.ts";
import { matchesDescription } from "../rules/pattern.ts";
import type { RuleProblem } from "../rules/rule-problem.ts";
import type { RuleDirection } from "../rules/rule-write.ts";
import { sameTarget, type Target } from "../rules/target.ts";
import { exactHistoryCandidate, type HistoryReference, similarHistoryCandidate } from "./history.ts";
import {
  isRuleSource,
  ruleIdSet,
  sameRejectionSource,
  sameRuleIds,
  type SuggestionSource,
} from "./sources.ts";

/** What the cascade reads of a transaction. */
export type CascadeTransaction = {
  description: string | null;
  counterpartyName: string | null;
  /** Null for an amount of zero, which no narrowed rule matches. */
  direction: RuleDirection | null;
  accountId: AccountId;
};

/** A rule as the cascade tries it. */
export type CascadeRule = {
  id: ClassificationRuleId;
  kind: "description_pattern" | "counterparty_exact";
  /** The compiled pattern of a `description_pattern` rule; null for another kind or a pattern that does not compile. */
  pattern: RegExp | null;
  /** The name of the other party of a `counterparty_exact` rule, as stored; null for another kind. */
  counterpartyName: string | null;
  target: Target;
  priority: number;
  /** Null for both directions. */
  direction: RuleDirection | null;
  /** Null for every account. */
  accountId: AccountId | null;
  deleted: boolean;
  problem: RuleProblem | null;
};

/** What a source suggests for a transaction, before it is compared with what the transaction has. */
export type Candidate =
  | { kind: "none" }
  | {
      kind: "target";
      source: SuggestionSource;
      /** In ascending order; empty for a source that is not a rule. */
      ruleIds: readonly ClassificationRuleId[];
      target: Target;
      confidenceBps: number | null;
      reason: string | null;
    }
  | {
      kind: "conflict";
      source: SuggestionSource;
      /** The rules of the conflict, in ascending order. */
      ruleIds: readonly ClassificationRuleId[];
    };

export const NO_CANDIDATE: Candidate = { kind: "none" };

/** A suggestion the user rejected for the transaction, which does not come back. */
export type RejectedSuggestion = {
  source: SuggestionSource;
  target: Target;
  ruleIds: readonly ClassificationRuleId[];
};

/**
 * Whether the user already rejected this candidate: a rejected suggestion of
 * the same source and target, for rules also with the same set of rules; a
 * rejection from the history stands for both of its layers. A conflict is
 * never rejected.
 */
export function isRejected(candidate: Candidate, rejected: readonly RejectedSuggestion[]): boolean {
  if (candidate.kind !== "target") {
    return false;
  }
  return rejected.some(
    (item) =>
      sameRejectionSource(item.source, candidate.source) &&
      sameTarget(item.target, candidate.target) &&
      (!isRuleSource(candidate.source) || sameRuleIds(item.ruleIds, candidate.ruleIds)),
  );
}

/** Whether the rule takes part for this transaction: not deleted, not to fix, of its direction and account. */
function takesPart(rule: CascadeRule, transaction: CascadeTransaction): boolean {
  return (
    !rule.deleted &&
    rule.problem === null &&
    (rule.direction === null || rule.direction === transaction.direction) &&
    (rule.accountId === null || rule.accountId === transaction.accountId)
  );
}

/** Whether the rule on the description takes part for this transaction and matches it. */
function matchesDescriptionRule(rule: CascadeRule, transaction: CascadeTransaction): boolean {
  return (
    rule.kind === "description_pattern" &&
    rule.pattern !== null &&
    takesPart(rule, transaction) &&
    matchesDescription(rule.pattern, transaction.description)
  );
}

/**
 * Whether the rule on the other party takes part for this transaction and
 * matches it: the name of the other party is the name of the rule,
 * regardless of case (`counterpartyKey`). A transaction without a name never
 * matches.
 */
function matchesCounterpartyRule(
  rule: CascadeRule,
  transaction: CascadeTransaction,
  counterpartyName: string | null,
): boolean {
  return (
    rule.kind === "counterparty_exact" &&
    rule.counterpartyName !== null &&
    counterpartyName !== null &&
    takesPart(rule, transaction) &&
    counterpartyKey(rule.counterpartyName) === counterpartyName
  );
}

/** The candidate of one layer from the rules it matched: the lowest priority wins. */
function layerCandidate(source: SuggestionSource, matched: readonly CascadeRule[]): Candidate {
  if (matched.length === 0) {
    return NO_CANDIDATE;
  }
  const best = Math.min(...matched.map((rule) => rule.priority));
  const winners = matched
    .filter((rule) => rule.priority === best)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ruleIds = ruleIdSet(winners.map((rule) => rule.id));
  const [first] = winners;
  if (!winners.every((rule) => sameTarget(rule.target, first.target))) {
    return { kind: "conflict", source, ruleIds };
  }
  // Rules with one target may spell its label in another case; the rule with
  // the lowest ID gives its spelling.
  return { kind: "target", source, ruleIds, target: first.target, confidenceBps: null, reason: null };
}

/**
 * The candidate of the rules for the transaction, layer by layer: the first
 * layer with a match the user has not rejected, or a conflict; none when no
 * rule matches.
 */
export function evaluateRules(
  transaction: CascadeTransaction,
  rules: readonly CascadeRule[],
  rejected: readonly RejectedSuggestion[],
): Candidate {
  const counterpartyName =
    transaction.counterpartyName === null ? null : counterpartyKey(transaction.counterpartyName);
  const layers: { source: SuggestionSource; matches: (rule: CascadeRule) => boolean }[] = [
    {
      source: "counterparty_rule",
      matches: (rule) => matchesCounterpartyRule(rule, transaction, counterpartyName),
    },
    {
      source: "description_rule",
      matches: (rule) => matchesDescriptionRule(rule, transaction),
    },
  ];
  for (const layer of layers) {
    const candidate = layerCandidate(layer.source, rules.filter(layer.matches));
    if (candidate.kind !== "none" && !isRejected(candidate, rejected)) {
      return candidate;
    }
  }
  return NO_CANDIDATE;
}

/**
 * The candidate of the whole cascade for the transaction: that of the rules
 * (a conflict included), else that of the same description in the history,
 * else that of a similar one, each unless the user rejected it; none when no
 * layer gives one. `references` are those of the currency and direction of
 * the transaction, newest first.
 */
export function evaluateCascade(
  transaction: CascadeTransaction,
  rules: readonly CascadeRule[],
  references: readonly HistoryReference[],
  rejected: readonly RejectedSuggestion[],
): Candidate {
  const fromRules = evaluateRules(transaction, rules, rejected);
  if (fromRules.kind !== "none") {
    return fromRules;
  }
  for (const layer of [exactHistoryCandidate, similarHistoryCandidate]) {
    const candidate = layer(transaction, references);
    if (candidate.kind !== "none" && !isRejected(candidate, rejected)) {
      return candidate;
    }
  }
  return NO_CANDIDATE;
}
