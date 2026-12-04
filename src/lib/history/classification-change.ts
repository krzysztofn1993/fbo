// What a decision about the classification of a transaction did, worked out
// from its parts before and after the decision rather than from the button
// that was pressed.
//
// Loaded by the database tests and by plain `node` scripts, so it imports only
// relative `.ts` paths and uses erasable TypeScript only.

import type { PartSnapshot } from "./entries.ts";

/** The kinds of entry a decision about the classification records. */
export type ClassificationEntryKind =
  "classification_assigned" | "classification_changed" | "classification_approved";

/** The category, label and reporting class of a part, as one map key. */
function classificationKey(part: PartSnapshot): string {
  return JSON.stringify([part.categoryId, part.label, part.reportingClass]);
}

/** The sum of the amounts per key, the key given by `keyOf`. */
function aggregate(
  parts: readonly PartSnapshot[],
  keyOf: (part: PartSnapshot) => string,
): Map<string, bigint> {
  const sums = new Map<string, bigint>();
  for (const part of parts) {
    const key = keyOf(part);
    sums.set(key, (sums.get(key) ?? 0n) + part.amountMinor);
  }
  return sums;
}

function sameSums(a: Map<string, bigint>, b: Map<string, bigint>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const [key, sum] of a) {
    if (b.get(key) !== sum) {
      return false;
    }
  }
  return true;
}

/**
 * The kind of history entry for a change of the parts from `before` to
 * `after`, or null when nothing changed.
 *
 * Each side is aggregated first: parts with the same category, label and
 * reporting class count as one with the sum of their amounts, so the order of
 * the parts and a split into such parts do not matter (aggregation is the
 * user's decision of 2026-12-03). Then:
 * - `classification_assigned`: no parts before, some after;
 * - `classification_changed`: the aggregated parts differ in a category,
 *   label, reporting class or amount;
 * - `classification_approved`: the same aggregated parts, every part after
 *   approved and some part before not;
 * - null: the same aggregated parts with the same approval.
 *
 * Any other change of the approval alone, such as withdrawing it, is not a
 * decision about the classification and throws: such an entry names its own
 * kind.
 */
export function classificationEntryKind(
  before: readonly PartSnapshot[],
  after: readonly PartSnapshot[],
): ClassificationEntryKind | null {
  if (before.length === 0 && after.length > 0) {
    return "classification_assigned";
  }
  if (!sameSums(aggregate(before, classificationKey), aggregate(after, classificationKey))) {
    return "classification_changed";
  }
  const withApproval = (part: PartSnapshot) =>
    JSON.stringify([classificationKey(part), part.approved]);
  if (sameSums(aggregate(before, withApproval), aggregate(after, withApproval))) {
    return null;
  }
  if (after.every((part) => part.approved)) {
    return "classification_approved";
  }
  throw new Error(
    "The parts differ in their approval only, without approving every part: " +
      "that is not a decision about the classification.",
  );
}
