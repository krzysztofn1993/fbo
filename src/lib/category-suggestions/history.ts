// The layers of the suggestions after the rules: the approved history of
// transactions with the same description, then with a similar one. Both read
// the same references (`loadHistoryReferences`): transactions of the currency
// and direction of the transaction, each with one approved part of its whole
// amount.
//
// - The same description (`exactHistoryCandidate`): one reference gives its
//   target with a score of 7500; several give the target most of them share
//   when at least 80 % do, scored by that share in basis points; otherwise
//   none. The reason is the share as "N/M" (`exactHistoryReason`), which the
//   card shows as "N z M".
// - A similar description (`similarHistoryCandidate`): the Jaccard index of
//   the sets of words (runs of letters and digits of two characters or more)
//   in basis points, the best per target; the best target is suggested at
//   8500 or more, unless another target scores within 500 of it.
//
// Targets are grouped by `sameTarget`, so labels in another case count as one
// target, and a candidate takes the spelling of the newest reference of its
// target. The scores are heuristics, not probabilities.
//
// Imports only relative `.ts` paths, so plain `node` scripts and the
// database tests can load it.

import type { TransactionId } from "../ids.ts";
import { normalizeText } from "../rules/normalize.ts";
import { sameTarget, type Target } from "../rules/target.ts";
import type { Candidate } from "./cascade.ts";

/** An approved transaction the history layers learn from. */
export type HistoryReference = {
  transactionId: TransactionId;
  /** As `historyText` gives it. */
  normalizedDescription: string;
  /** As `historyTokens` gives them. */
  tokens: ReadonlySet<string>;
  target: Target;
};

/** The score of one reference with the same description, in basis points. */
export const EXACT_SINGLE_BPS = 7500;
/** The least share of the references with the same description that agree on a target, in basis points. */
export const EXACT_AGREEMENT_BPS = 8000;
/** The least Jaccard index of a similar description, in basis points. */
export const SIMILAR_THRESHOLD_BPS = 8500;
/** How close another target may score to the best one before neither is suggested, in basis points. */
export const SIMILAR_MARGIN_BPS = 500;

const NONE: Candidate = { kind: "none" };

/** A description as the history compares it: normalised and in capitals (Polish rules); null for none. */
export function historyText(description: string | null): string | null {
  if (description === null) {
    return null;
  }
  const text = normalizeText(description).toLocaleUpperCase("pl");
  return text === "" ? null : text;
}

/** The words of a text as `historyText` gives it: runs of letters and digits of two characters or more. */
export function historyTokens(text: string): Set<string> {
  return new Set(
    text.split(/[^\p{L}\p{N}]+/u).filter((token) => Array.from(token).length >= 2),
  );
}

/** The reason of a candidate of the same description: `agreeing` of `total` references, as "N/M". */
export function exactHistoryReason(agreeing: number, total: number): string {
  return `${agreeing}/${total}`;
}

/** The share of a reason of `exactHistoryReason`, or null for another text. */
export function parseExactHistoryReason(
  reason: string | null,
): { agreeing: number; total: number } | null {
  const match = reason === null ? null : /^(\d+)\/(\d+)$/.exec(reason);
  if (match === null) {
    return null;
  }
  return { agreeing: Number(match[1]), total: Number(match[2]) };
}

/** The references grouped by target (`sameTarget`), in the order of their first reference. */
function groupByTarget<T extends { target: Target }>(
  items: readonly T[],
): { target: Target; items: T[] }[] {
  const groups: { target: Target; items: T[] }[] = [];
  for (const item of items) {
    const group = groups.find((candidate) => sameTarget(candidate.target, item.target));
    if (group === undefined) {
      groups.push({ target: item.target, items: [item] });
    } else {
      group.items.push(item);
    }
  }
  return groups;
}

/**
 * The candidate of the references `references` (of the currency and
 * direction of the transaction, newest first) with the same description as
 * the transaction.
 */
export function exactHistoryCandidate(
  transaction: { description: string | null },
  references: readonly HistoryReference[],
): Candidate {
  const text = historyText(transaction.description);
  if (text === null) {
    return NONE;
  }
  const same = references.filter((reference) => reference.normalizedDescription === text);
  if (same.length === 0) {
    return NONE;
  }
  const groups = groupByTarget(same);
  const best = groups.reduce((a, b) => (b.items.length > a.items.length ? b : a));
  const agreeing = best.items.length;
  const total = same.length;
  if (agreeing * 10000 < EXACT_AGREEMENT_BPS * total) {
    return NONE;
  }
  return {
    kind: "target",
    source: "exact_history",
    ruleIds: [],
    target: best.target,
    confidenceBps: total === 1 ? EXACT_SINGLE_BPS : Math.floor((agreeing * 10000) / total),
    reason: exactHistoryReason(agreeing, total),
  };
}

/** The Jaccard index of two sets of words in basis points, rounded down; 0 when both are empty. */
export function jaccardBps(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let common = 0;
  for (const token of a) {
    if (b.has(token)) {
      common += 1;
    }
  }
  const union = a.size + b.size - common;
  return union === 0 ? 0 : Math.floor((common * 10000) / union);
}

/**
 * The candidate of targets scored by their best similar reference: the best
 * one at `SIMILAR_THRESHOLD_BPS` or more when every other target scores more
 * than `SIMILAR_MARGIN_BPS` below it.
 */
export function similarCandidateFromScores(
  scores: readonly { target: Target; bps: number }[],
): Candidate {
  if (scores.length === 0) {
    return NONE;
  }
  const best = scores.reduce((a, b) => (b.bps > a.bps ? b : a));
  if (best.bps < SIMILAR_THRESHOLD_BPS) {
    return NONE;
  }
  const close = scores.some(
    (score) => score !== best && best.bps - score.bps <= SIMILAR_MARGIN_BPS,
  );
  if (close) {
    return NONE;
  }
  return {
    kind: "target",
    source: "similar_history",
    ruleIds: [],
    target: best.target,
    confidenceBps: best.bps,
    reason: null,
  };
}

/**
 * The candidate of the references `references` (of the currency and
 * direction of the transaction, newest first) with a description similar to
 * that of the transaction.
 */
export function similarHistoryCandidate(
  transaction: { description: string | null },
  references: readonly HistoryReference[],
): Candidate {
  const text = historyText(transaction.description);
  if (text === null) {
    return NONE;
  }
  const tokens = historyTokens(text);
  if (tokens.size === 0) {
    return NONE;
  }
  const scored = references.map((reference) => ({
    target: reference.target,
    bps: jaccardBps(tokens, reference.tokens),
  }));
  return similarCandidateFromScores(
    groupByTarget(scored).map((group) => ({
      target: group.target,
      bps: Math.max(...group.items.map((item) => item.bps)),
    })),
  );
}
