// What becomes of the current suggestion of a transaction when a run of the
// suggestions finds a candidate for it: the one rule of replacing a
// suggestion, which every run goes through, whatever started it.
//
// - Without a current suggestion a candidate is created, unless the user
//   already rejected it (`isRejected`).
// - The same suggestion (source, target, and for rules the same set of rules)
//   is kept; at another version of the transaction it is refreshed, which
//   only records the new version.
// - A stronger candidate, or one of the same source with another target or
//   set of rules (a conflict among them), supersedes it.
// - A weaker candidate or none means that the source of the current one no
//   longer gives it, when that source was evaluated in this run: it is
//   withdrawn, and the weaker candidate, if any, takes its place. A source not
//   evaluated in this run (the model, say) cannot be checked, so its
//   suggestion stays, refreshed at another version of the transaction (the
//   write withdraws it, kept or refreshed, when its target no longer fits its
//   category).
//
// Imports only relative `.ts` paths, so plain `node` scripts and the
// database tests can load it.

import type { ClassificationRuleId } from "../ids.ts";
import { sameTarget, type Target } from "../rules/target.ts";
import { type Candidate, isRejected, NO_CANDIDATE, type RejectedSuggestion } from "./cascade.ts";
import { sameRuleIds, sourceRank, type SuggestionSource } from "./sources.ts";

/** The current suggestion of a transaction (pending, or a conflict), as a run compares it. */
export type CurrentSuggestion = {
  source: SuggestionSource;
  status: "pending" | "conflict";
  /** Null for a conflict. */
  target: Target | null;
  ruleIds: readonly ClassificationRuleId[];
  /** Whether it was written at the version the transaction has now. */
  fresh: boolean;
};

/**
 * What a run does: nothing (`none`, `keep`), records the new version
 * (`refresh`), writes the candidate (`create`), ends the current suggestion
 * with `oldStatus` and writes the candidate (`replace`), or ends it as
 * withdrawn (`withdraw`).
 */
export type SuggestionDecision =
  | { action: "none" }
  | { action: "keep" }
  | { action: "refresh" }
  | { action: "create" }
  | { action: "replace"; oldStatus: "superseded" | "withdrawn" }
  | { action: "withdraw" };

/** Whether the candidate is the current suggestion: the same source, kind, target and rules. */
function sameSuggestion(current: CurrentSuggestion, candidate: Candidate): boolean {
  if (candidate.kind === "none" || candidate.source !== current.source) {
    return false;
  }
  if (!sameRuleIds(candidate.ruleIds, current.ruleIds)) {
    return false;
  }
  if (candidate.kind === "conflict") {
    return current.status === "conflict";
  }
  return current.target !== null && sameTarget(candidate.target, current.target);
}

/**
 * What to do with the current suggestion `current` (null for none) of a
 * transaction without parts, given the candidate of this run, the
 * suggestions the user rejected for it, and the sources this run evaluated.
 */
export function decideSuggestion(
  current: CurrentSuggestion | null,
  candidate: Candidate,
  rejected: readonly RejectedSuggestion[],
  evaluatedSources: readonly SuggestionSource[],
): SuggestionDecision {
  const offered = isRejected(candidate, rejected) ? NO_CANDIDATE : candidate;
  if (current === null) {
    return offered.kind === "none" ? { action: "none" } : { action: "create" };
  }
  if (sameSuggestion(current, offered)) {
    return current.fresh ? { action: "keep" } : { action: "refresh" };
  }
  if (offered.kind !== "none" && sourceRank(offered.source) <= sourceRank(current.source)) {
    return { action: "replace", oldStatus: "superseded" };
  }
  if (!evaluatedSources.includes(current.source)) {
    // Not judged by this run: it stays, at the version the transaction has
    // now, so a change of the transaction does not hide it for good.
    return current.fresh ? { action: "keep" } : { action: "refresh" };
  }
  return offered.kind === "none"
    ? { action: "withdraw" }
    : { action: "replace", oldStatus: "withdrawn" };
}
