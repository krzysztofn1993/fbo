// The rules of manual classification approval, shared by the form (which
// actions to offer) and the write functions in `classification-write.ts`
// (what to accept), so the form never offers an action the write refuses:
// which categories can take a part, what label a part gets, and which of the
// three actions a transaction allows: choosing a category, approving the
// existing parts as they are, and withdrawing the approval of an approved
// transaction (only when its parts could then be approved again unchanged).
//
// Loaded by the database tests through `classification-write.ts`, so it
// imports nothing but relative `.ts` paths and uses erasable TypeScript only.

import type { CategoryId } from "../ids.ts";
import { assertSplitDirection, assertSplitTotal, InvalidSplitError } from "../money/split-total.ts";
import { classificationState } from "./classification-state.ts";

/** The longest label, in UTF-16 code units, as `maxLength` on an input counts them. */
export const LABEL_MAX_LENGTH = 200;

/** The type of a category: a `labeled` one takes a label on each part. */
export type CategoryType = "standard" | "labeled";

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
  label: string | null;
};

/** Why the existing parts cannot be approved as they are. */
export type ApproveAsIsProblem = "not-approvable" | "category-not-selectable" | LabelProblem;

/**
 * Null when the existing parts can be approved without a change: the
 * transaction needs review, the parts sum exactly to the amount and none goes
 * the other way, every part is in a selectable category, and every label
 * passes `normalizeLabel` as it is. Otherwise `category-not-selectable` when
 * the category of a part stands in the way, the label problem of the first
 * part whose label does, else `not-approvable`. (A label of the old version may
 * be longer than `LABEL_MAX_LENGTH`: the migration does not limit it.)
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
