// The rules of manual classification approval, shared by the form (which
// actions to offer) and the write functions in `classification-write.ts`
// (what to accept), so the form never offers an action the write refuses:
// which categories can take a part, what label a part gets, and which of the
// three actions a transaction allows: choosing a category, approving the
// existing parts as they are, and withdrawing the approval of an approved
// transaction (only when its parts could then be approved again unchanged).
//
// The rule of a split is here too, for the split editor (the amount left, when
// it may be saved, the warnings) and the write of a split (what it accepts):
// every part with a selectable category, a label that fits it and an amount
// typed without a sign, the parts summing exactly to the amount and, in a
// split into two or more parts, all of one kind, income or expense.
//
// Loaded by the database tests through `classification-write.ts`, so it
// imports nothing but relative `.ts` paths and uses erasable TypeScript only.

import { labelKey } from "../catalog/labels.ts";
import type { CategoryId } from "../ids.ts";
import { type AmountInputProblem, parseAmountInput } from "../money/parse.ts";
import { assertSplitDirection, assertSplitTotal, InvalidSplitError } from "../money/split-total.ts";
import { classificationState } from "./classification-state.ts";
import type { ReportingClass } from "./filters.ts";

/** The longest label, in UTF-16 code units, as `maxLength` on an input counts them. */
export const LABEL_MAX_LENGTH = 200;

/** The type of a category: a `labeled` one takes a label on each part. */
export type CategoryType = "standard" | "labeled";

/** The kind of a category, as the `category_kind` enum has it. */
export type CategoryKind = "income" | "expense" | "transfer" | "mixed";

/** The kind a part counts as: a `mixed` category resolved by the direction of the transaction. */
export type EffectiveCategoryKind = Exclude<CategoryKind, "mixed">;

/**
 * The kind of a category for a part of a transaction of `transactionAmount`:
 * a `mixed` category counts as income on an inflow and as expense otherwise,
 * as the month totals count it; any other kind as it is. (The `mixed` branch
 * goes with the kind itself.)
 */
export function effectiveKind(
  kind: CategoryKind,
  transactionAmount: bigint,
): EffectiveCategoryKind {
  if (kind !== "mixed") {
    return kind;
  }
  return transactionAmount > 0n ? "income" : "expense";
}

/**
 * Whether parts in categories of these kinds mix kinds: two or more parts of
 * which one is in a transfer category, or whose effective kinds differ. A
 * single part may be of any kind.
 */
function kindsMixed(transactionAmount: bigint, kinds: readonly CategoryKind[]): boolean {
  if (kinds.length < 2) {
    return false;
  }
  const effective = new Set(kinds.map((kind) => effectiveKind(kind, transactionAmount)));
  return effective.has("transfer") || effective.size > 1;
}

/** What selectability needs of a category. */
export type SelectableCategoryInput = { parentId: CategoryId | null; hasChildren: boolean };

/**
 * A part can be put in a subcategory or in a root category without
 * subcategories, never in a root category that has subcategories.
 */
export function isSelectableCategory({ parentId, hasChildren }: SelectableCategoryInput): boolean {
  return parentId !== null || !hasChildren;
}

export type LabelProblem = "label-required" | "label-too-long";

export type NormalizedLabel = { ok: true; label: string | null } | { ok: false; reason: LabelProblem };

/**
 * The label a part in a category of this type gets: for a `labeled` category
 * the given label trimmed, which must not be empty nor longer than
 * `LABEL_MAX_LENGTH`; for a `standard` category none, whatever was given.
 */
export function normalizeLabel(
  categoryType: CategoryType,
  label: string | null | undefined,
): NormalizedLabel {
  if (categoryType === "standard") {
    return { ok: true, label: null };
  }
  const trimmed = (label ?? "").trim();
  if (trimmed === "") {
    return { ok: false, reason: "label-required" };
  }
  if (trimmed.length > LABEL_MAX_LENGTH) {
    return { ok: false, reason: "label-too-long" };
  }
  return { ok: true, label: trimmed };
}

/** What the actions need of a part. */
export type ApprovalPart = {
  amountMinor: bigint;
  approved: boolean;
  /** Whether the category of the part passes `isSelectableCategory`. */
  categorySelectable: boolean;
  categoryType: CategoryType;
  categoryKind: CategoryKind;
  label: string | null;
};

/** Why the existing parts cannot be approved as they are. */
export type ApproveAsIsProblem = "not-approvable" | "category-not-selectable" | LabelProblem;

/**
 * Null when the existing parts can be approved without a change: the
 * transaction needs review, the parts sum exactly to the amount and none goes
 * the other way, no part is zero, a split into two or more parts does not mix
 * kinds (as `splitProblems` refuses it), every part is in a selectable
 * category, and every label passes `normalizeLabel` as it is. Otherwise
 * `category-not-selectable` when the category of a part stands in the way, the
 * label problem of the first part whose label does, else `not-approvable`. (A
 * label of the old version may be longer than `LABEL_MAX_LENGTH`: the
 * migration does not limit it.)
 */
export function approveAsIsProblem(
  amountMinor: bigint,
  parts: readonly ApprovalPart[],
): ApproveAsIsProblem | null {
  if (classificationState(amountMinor, parts) !== "needs_review") {
    return "not-approvable";
  }
  const amounts = parts.map((part) => part.amountMinor);
  try {
    assertSplitTotal(amountMinor, amounts);
    assertSplitDirection(amountMinor, amounts);
  } catch (error) {
    if (error instanceof InvalidSplitError) {
      return "not-approvable";
    }
    throw error;
  }
  if (amounts.some((amount) => amount === 0n)) {
    return "not-approvable";
  }
  if (kindsMixed(amountMinor, parts.map((part) => part.categoryKind))) {
    return "not-approvable";
  }
  if (!parts.every((part) => part.categorySelectable)) {
    return "category-not-selectable";
  }
  for (const part of parts) {
    const label = normalizeLabel(part.categoryType, part.label);
    if (!label.ok) {
      return label.reason;
    }
  }
  return null;
}

/** Why the approval of a transaction cannot be withdrawn. */
export type WithdrawApprovalProblem = "not-approved" | "not-reapprovable";

/**
 * Null when the approval can be withdrawn: the transaction is approved, and
 * its parts, once no longer approved, pass `approveAsIsProblem`, so a single
 * approval brings back what the withdrawal took away. Otherwise `not-approved`
 * or `not-reapprovable`.
 */
export function withdrawApprovalProblem(
  amountMinor: bigint,
  parts: readonly ApprovalPart[],
): WithdrawApprovalProblem | null {
  if (classificationState(amountMinor, parts) !== "approved") {
    return "not-approved";
  }
  const withdrawn = parts.map((part) => ({ ...part, approved: false }));
  return approveAsIsProblem(amountMinor, withdrawn) === null ? null : "not-reapprovable";
}

export type ApprovalActions = {
  /** Choose a category for the whole amount and approve it: with at most one part. */
  assignCategory: boolean;
  /** Approve the existing parts without a change. */
  approveAsIs: boolean;
  /** Withdraw the approval and keep the parts as they are. */
  withdraw: boolean;
};

/** The actions a transaction with this amount and these parts allows. */
export function approvalActions(
  amountMinor: bigint,
  parts: readonly ApprovalPart[],
): ApprovalActions {
  return {
    assignCategory: parts.length <= 1,
    approveAsIs: approveAsIsProblem(amountMinor, parts) === null,
    withdraw: withdrawApprovalProblem(amountMinor, parts) === null,
  };
}

/** What the rule of a split needs of the category of a part. */
export type SplitCategory = {
  type: CategoryType;
  kind: CategoryKind;
  /** Whether the category passes `isSelectableCategory`. */
  selectable: boolean;
};

/** A part as the split editor holds it: the amount as typed, without a sign. */
export type SplitPartDraft = {
  /** Null when no category is chosen. */
  category: SplitCategory | null;
  amount: string;
  label: string | null;
  reportingClass: ReportingClass;
};

/** A part of an accepted split, ready to be written. */
export type SplitPart = {
  /** With the sign of the transaction. */
  amountMinor: bigint;
  /** As `normalizeLabel` gives it for the category. */
  label: string | null;
  reportingClass: ReportingClass;
};

/** Why a part of a split cannot be saved, by the field that holds the problem. */
export type SplitPartProblem =
  | { part: number; field: "categoryId"; reason: "category-missing" | "category-not-selectable" }
  | { part: number; field: "label"; reason: LabelProblem }
  | { part: number; field: "amount"; reason: AmountInputProblem | "amount-zero" };

/** Why the split as a whole cannot be saved. */
export type SplitSetProblem = {
  part?: undefined;
  reason: "no-parts" | "total-mismatch" | "kinds-mixed";
};

/**
 * A problem of a split: of one part, `part` being its index in the list (from
 * 0, the order of the editor), or of the whole split.
 */
export type SplitProblem = SplitPartProblem | SplitSetProblem;

export type SplitCheck = { parts: SplitPart[]; problems: [] } | { problems: SplitProblem[] };

/** The size `minor` with the sign of `transactionAmount`. */
function withSign(transactionAmount: bigint, minor: bigint): bigint {
  return transactionAmount < 0n ? -minor : minor;
}

/**
 * Checks a split of a transaction of `transactionAmount` in `currency` into
 * `parts`, in their order, and gives every problem at once, so the editor can
 * mark each wrong field together: for each part, in this order, a missing or
 * not selectable category, a label that does not fit the category
 * (`normalizeLabel`, checked whenever a category is chosen) and an amount that
 * cannot be read (`parseAmountInput`) or is zero; then, for the whole split,
 * `no-parts` (alone), `total-mismatch` when every amount can be read and they
 * do not sum to the size of the amount, and `kinds-mixed` when two or more
 * parts mix kinds (a transfer among them, or income with expense, a `mixed`
 * category by the direction of the transaction). Without problems, the parts
 * with their amounts signed like the transaction and their labels normalized.
 */
export function splitProblems(
  transactionAmount: bigint,
  currency: string,
  parts: readonly SplitPartDraft[],
): SplitCheck {
  if (parts.length === 0) {
    return { problems: [{ reason: "no-parts" }] };
  }

  const problems: SplitProblem[] = [];
  const accepted: SplitPart[] = [];
  const amounts: bigint[] = [];
  let allAmountsRead = true;
  parts.forEach((part, index) => {
    let label: string | null = null;
    if (part.category === null) {
      problems.push({ part: index, field: "categoryId", reason: "category-missing" });
    } else {
      if (!part.category.selectable) {
        problems.push({ part: index, field: "categoryId", reason: "category-not-selectable" });
      }
      const normalized = normalizeLabel(part.category.type, part.label);
      if (normalized.ok) {
        label = normalized.label;
      } else {
        problems.push({ part: index, field: "label", reason: normalized.reason });
      }
    }

    const amount = parseAmountInput(part.amount, currency);
    if (!amount.ok) {
      allAmountsRead = false;
      problems.push({ part: index, field: "amount", reason: amount.reason });
      return;
    }
    if (amount.minor === 0n) {
      problems.push({ part: index, field: "amount", reason: "amount-zero" });
    }
    const amountMinor = withSign(transactionAmount, amount.minor);
    amounts.push(amountMinor);
    accepted.push({ amountMinor, label, reportingClass: part.reportingClass });
  });

  if (allAmountsRead) {
    try {
      assertSplitTotal(transactionAmount, amounts);
      // Every amount takes the sign of the transaction, so this only guards
      // the rule: it cannot fail once the total matches.
      assertSplitDirection(transactionAmount, amounts);
    } catch (error) {
      if (!(error instanceof InvalidSplitError) || error.reason !== "total-mismatch") {
        throw error;
      }
      problems.push({ reason: "total-mismatch" });
    }
  }

  const kinds = parts.flatMap((part) => (part.category === null ? [] : [part.category.kind]));
  if (parts.length >= 2 && kindsMixed(transactionAmount, kinds)) {
    problems.push({ reason: "kinds-mixed" });
  }

  return problems.length === 0 ? { parts: accepted, problems: [] } : { problems };
}

export type SplitRemaining = {
  /**
   * The size of the amount less the sum of the amounts that can be read:
   * what is left to split, negative when the parts exceed the amount.
   */
  remainingMinor: bigint;
  /** Whether every amount can be read and none is zero. */
  allAmountsValid: boolean;
};

/**
 * What is left to split of a transaction of `transactionAmount` in `currency`
 * after the amounts typed so far, for the counter of the editor and the amount
 * of a new part; the split can be saved only when nothing is left and every
 * amount is valid (the rest of `splitProblems` aside). An amount that cannot
 * be read counts as nothing.
 */
export function splitRemaining(
  transactionAmount: bigint,
  currency: string,
  amounts: readonly string[],
): SplitRemaining {
  let remainingMinor = transactionAmount < 0n ? -transactionAmount : transactionAmount;
  let allAmountsValid = true;
  for (const text of amounts) {
    const amount = parseAmountInput(text, currency);
    if (!amount.ok) {
      allAmountsValid = false;
      continue;
    }
    if (amount.minor === 0n) {
      allAmountsValid = false;
    }
    remainingMinor -= amount.minor;
  }
  return { remainingMinor, allAmountsValid };
}

/**
 * Whether a part of a transaction of `transactionAmount` in a category of
 * `kind` may be a refund put in an expense category: an inflow in an `expense`
 * category. A warning only; the part can be saved.
 */
export function refundWarning(transactionAmount: bigint, kind: CategoryKind): boolean {
  return transactionAmount > 0n && kind === "expense";
}

/** What `duplicateParts` compares of a part. */
export type DuplicateCandidate = {
  /** Null when no category is chosen: such a part is never a duplicate. */
  categoryId: string | null;
  label: string | null;
  reportingClass: ReportingClass;
};

/**
 * The groups of parts with the same category, label and reporting class, the
 * key by which the history sums parts before comparing them: the category ID,
 * the label trimmed (exactly, letter case included; empty means none) and the
 * class. Each group lists the numbers of its parts from 1, ascending, and the
 * groups go by their first part; only groups of two or more parts, and parts
 * without a category are left out. The editor warns about them; they can be
 * saved.
 */
export function duplicateParts(parts: readonly DuplicateCandidate[]): number[][] {
  const groups = new Map<string, number[]>();
  parts.forEach((part, index) => {
    if (part.categoryId === null) {
      return;
    }
    const label = (part.label ?? "").trim();
    const key = JSON.stringify([part.categoryId, label === "" ? null : label, part.reportingClass]);
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [index + 1]);
    } else {
      group.push(index + 1);
    }
  });
  return [...groups.values()].filter((group) => group.length >= 2);
}

/** What `samePartLayout` compares of a part. */
export type LayoutPart = {
  categoryId: string;
  label: string | null;
  reportingClass: ReportingClass;
  amountMinor: bigint;
};

/** How many times each part occurs, by category, label, class and amount. */
function layoutCounts(parts: readonly LayoutPart[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const part of parts) {
    const key = JSON.stringify([
      part.categoryId,
      part.label,
      part.reportingClass,
      part.amountMinor.toString(),
    ]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * Whether `before` and `after` are the same parts in any order: each part,
 * by its category, label (exactly), reporting class and amount, occurs as
 * many times on both sides. Unlike the comparison of the history, nothing is
 * summed: "X 70 + X 30" and "X 100" are the same classification but not the
 * same parts.
 */
export function samePartLayout(
  before: readonly LayoutPart[],
  after: readonly LayoutPart[],
): boolean {
  if (before.length !== after.length) {
    return false;
  }
  const a = layoutCounts(before);
  const b = layoutCounts(after);
  if (a.size !== b.size) {
    return false;
  }
  for (const [key, count] of a) {
    if (b.get(key) !== count) {
      return false;
    }
  }
  return true;
}

/**
 * The key of a label in a category among the labels with the business tax
 * class: `${categoryId}:${labelKey(label)}`, so labels that differ only in
 * letter case or in spaces at their ends share it.
 */
export function taxLabelKey(categoryId: string, label: string): string {
  return `${categoryId}:${labelKey(label)}`;
}

/**
 * Whether a part in `categoryId` with `label` should take the business tax
 * class: the same label (by `labelKey`) has that class in the same category
 * among `taxLabels`, keys by `taxLabelKey`. False without a category or a
 * label.
 */
export function suggestsBusinessTax(
  taxLabels: ReadonlySet<string>,
  categoryId: string | null,
  label: string | null,
): boolean {
  if (categoryId === null || label === null || label.trim() === "") {
    return false;
  }
  return taxLabels.has(taxLabelKey(categoryId, label));
}
