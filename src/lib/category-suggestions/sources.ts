// The sources of the suggestions of categories, from the strongest to the
// weakest, and what a suggestion of each is compared by: a suggestion from
// rules is the same suggestion only with the same set of rules.
//
// Loaded by plain `node` scripts and the database tests, so it imports only
// packages and relative `.ts` paths.

import { categorySuggestionSource } from "../db/schema.ts";
import type { ClassificationRuleId } from "../ids.ts";

export type SuggestionSource = (typeof categorySuggestionSource.enumValues)[number];

/** The sources whose suggestions come from rules, the only ones that can give a conflict. */
export const RULE_SOURCES: readonly SuggestionSource[] = ["counterparty_rule", "description_rule"];

/** How strong a source is: 0 for the strongest, in the order of the enum. */
export function sourceRank(source: SuggestionSource): number {
  return categorySuggestionSource.enumValues.indexOf(source);
}

export function isRuleSource(source: SuggestionSource): boolean {
  return RULE_SOURCES.includes(source);
}

/** The sources of the approved history: the same description, and a similar one. */
export const HISTORY_SOURCES: readonly SuggestionSource[] = ["exact_history", "similar_history"];

/**
 * Whether a rejection of a suggestion of `rejected` also stands for one of
 * `candidate`: the same source, or both of the history, since the same
 * description is also the most similar one.
 */
export function sameRejectionSource(rejected: SuggestionSource, candidate: SuggestionSource): boolean {
  return (
    rejected === candidate ||
    (HISTORY_SOURCES.includes(rejected) && HISTORY_SOURCES.includes(candidate))
  );
}

/** The IDs of rules in ascending order, without repeats, so two sets compare by their elements. */
export function ruleIdSet(ids: readonly ClassificationRuleId[]): ClassificationRuleId[] {
  return [...new Set(ids)].sort();
}

/** Whether two sets of rules (as `ruleIdSet` gives them, or in any order) hold the same rules. */
export function sameRuleIds(
  a: readonly ClassificationRuleId[],
  b: readonly ClassificationRuleId[],
): boolean {
  const left = ruleIdSet(a);
  const right = ruleIdSet(b);
  return left.length === right.length && left.every((id, index) => id === right[index]);
}
