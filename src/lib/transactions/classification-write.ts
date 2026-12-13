// Writes the manual approval of a transaction's classification: a category
// chosen for the whole amount, the existing parts approved as they are, or a
// split saved and approved, which replaces every part with the parts of the
// split editor; and its withdrawal, which keeps the parts as they are and only
// takes their approval away, so the transaction needs review again with its
// classification as the suggestion.
//
// Each write runs in one database transaction that first locks the
// transaction row and compares its version (`lockTransaction` of
// `transaction-version-write.ts`), and only then reads the parts and checks
// every rule of `classification-approval.ts`, so of two concurrent writes from
// the same version only the first passes. A refused write returns its reason
// as a value and changes nothing; a successful one moves the version of the
// transaction on (`touchTransaction`), so the old version stops matching, and
// sets `updated_at` of the parts it writes. The lock guards the parts only
// because every write of `transaction_parts` takes it: a new write of the
// parts must lock its transaction row the same way and move its version.
//
// The state stays derived from the parts (`classification-state.ts`): an
// approval leaves approved parts that sum exactly to the amount, which is all
// the month totals need to count the transaction, and a withdrawal leaves the
// same parts not approved, which takes it out of them.
//
// Every write of the parts appends its entry to the history of decisions
// (`appendHistoryEntry`) in the same database transaction, with the parts
// before and after it, read under the lock; so a change without its entry, or
// an entry without its change, cannot be committed. The kind of the entry
// comes from comparing the parts (`classificationEntryKind`), not from the
// action. A write that would change nothing, such as approving the category
// and label an approved transaction already has, writes nothing: no parts, no
// new version, no entry; it gives `changed: false`. A refusal comes before
// that comparison, and a stale version before everything.
//
// A saved split replaces the whole set of parts: it deletes them and inserts
// the new ones, approved, in one statement in the order of the editor, so
// their IDs (`uuidv7()` of the database, ascending within a session) keep that
// order. Its entry is `split_saved` when either side has two or more parts,
// otherwise the kind the comparison gives. It is the one write of the parts
// without an entry: when the comparison finds the same classification (parts
// with the same category, label and class summed) but the parts are laid out
// differently, such as "X 70 + X 30" saved in place of "X 100", the new parts
// are written and the version moves, while the history gets nothing, because
// the classification did not change. Only the very same parts, in any order,
// write nothing at all.
//
// An approval of a category and a saved split also end the current suggestion
// of a category of the transaction (`settleCategorySuggestion`), the last
// lock they take: a suggestion is kept next to a transaction without parts,
// never as a part, and these are the writes that give such a transaction its
// first parts.
//
// The withdrawal names its own kind of entry (`approval_withdrawn`) rather
// than comparing the parts: taking the approval away is not a decision about
// the classification, and it always changes something. It is allowed only
// when the parts could then be approved again unchanged
// (`withdrawApprovalProblem`), so one approval brings the transaction back.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { asc, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { settleCategorySuggestion } from "../category-suggestions/settle-write.ts";
import { canonicalSplitLabels } from "../catalog/label-canonical.ts";
import { accounts, categories, transactionParts, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { classificationEntryKind } from "../history/classification-change.ts";
import type { ApprovedSuggestion, HistorySource, PartSnapshot } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { CategoryId, HistoryBatchId, TransactionId, TransactionPartId } from "../ids.ts";
import { categoryHasChildren } from "./approval-sql.ts";
import {
  type ApprovalPart,
  approveAsIsProblem,
  type CategoryKind,
  type CategoryType,
  isSelectableCategory,
  type LabelProblem,
  samePartLayout,
  type SplitPartDraft,
  type SplitProblem,
  splitProblems,
  type WithdrawApprovalProblem,
  withdrawApprovalProblem,
} from "./classification-approval.ts";
import type { ReportingClass } from "./filters.ts";
import { lockPartCategories, partCategoryLabel } from "./part-category.ts";
import { lockTransaction, touchTransaction } from "./transaction-version-write.ts";

export type ApprovalFailure =
  | "not-found"
  | "stale"
  | "category-not-found"
  | "category-not-selectable"
  | LabelProblem
  | "split-not-editable"
  | "not-approvable";

/**
 * A successful write says whether it changed anything: `changed: false` means
 * nothing was written, not even a new version or a history entry.
 */
export type ApprovalResult = { ok: true; changed: boolean } | { ok: false; reason: ApprovalFailure };

export type ApproveCategoryInput = {
  transactionId: TransactionId;
  /** The version the form was shown with; any other text is stale. */
  version: string;
  categoryId: CategoryId;
  /** Required for a `labeled` category, dropped for a `standard` one. */
  label: string | null;
  /** The reporting class of the part, new or existing. */
  reportingClass: ReportingClass;
};

export type ApprovePartsInput = {
  transactionId: TransactionId;
  version: string;
};

export type WithdrawalFailure = "not-found" | "stale" | WithdrawApprovalProblem;

export type WithdrawalResult = { ok: true } | { ok: false; reason: WithdrawalFailure };

export type WithdrawApprovalInput = {
  transactionId: TransactionId;
  /** The version the form was shown with; any other text is stale. */
  version: string;
};

/** A part of a split as the editor sends it. */
export type SplitPartInput = {
  /** Null when no category is chosen. */
  categoryId: CategoryId | null;
  /** As typed, without a sign: read by `parseAmountInput` in the currency of the account. */
  amount: string;
  label: string | null;
  reportingClass: ReportingClass;
};

export type SaveSplitInput = {
  transactionId: TransactionId;
  /** The version the editor was shown with; any other text is stale. */
  version: string;
  /** The parts in the order of the editor, which is the order they are written in. */
  parts: readonly SplitPartInput[];
};

/**
 * A saved split: `saved` with its history entry; `parts-merged` and
 * `parts-regrouped` for new parts with the same classification, written
 * without an entry, with fewer parts than before or not; `unchanged` for the
 * very same parts, nothing written. A refusal changes nothing: `invalid-split`
 * gives every problem of the parts by their index in the input, with the
 * currency of the account the amounts were read in, which the message of an
 * amount with too many decimal places needs.
 */
export type SplitResult =
  | { ok: true; outcome: "saved" | "parts-merged" | "parts-regrouped" | "unchanged" }
  | { ok: false; reason: "not-found" | "stale" }
  | { ok: false; reason: "invalid-split"; problems: SplitProblem[]; currency: string };

function failure(reason: ApprovalFailure): ApprovalResult {
  return { ok: false, reason };
}

/** A part read under the lock: its ID, its state for the history, and its category. */
type LockedPart = {
  id: TransactionPartId;
  snapshot: PartSnapshot;
  parentId: CategoryId | null;
  categoryType: CategoryType;
  categoryKind: CategoryKind;
  hasChildren: boolean;
};

/**
 * Reads the parts of a locked transaction in the order of their IDs: each as
 * a `PartSnapshot`, the state the history records, with what the rules need
 * of its category.
 */
async function readParts(tx: DbTransaction, transactionId: TransactionId): Promise<LockedPart[]> {
  const rows = await tx
    .select({
      id: transactionParts.id,
      categoryId: transactionParts.categoryId,
      amountMinor: transactionParts.amountMinor,
      label: transactionParts.label,
      reportingClass: transactionParts.reportingClass,
      approved: transactionParts.approved,
      parentId: categories.parentId,
      categoryType: categories.type,
      categoryKind: categories.kind,
      hasChildren: categoryHasChildren,
    })
    .from(transactionParts)
    .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
    .where(eq(transactionParts.transactionId, transactionId))
    .orderBy(asc(transactionParts.id));
  return rows.map((row) => ({
    id: row.id,
    snapshot: {
      categoryId: row.categoryId,
      amountMinor: row.amountMinor,
      label: row.label,
      reportingClass: row.reportingClass,
      approved: row.approved,
    },
    parentId: row.parentId,
    categoryType: row.categoryType,
    categoryKind: row.categoryKind,
    hasChildren: row.hasChildren,
  }));
}

/** What the rules of `classification-approval.ts` need of a part read under the lock. */
function approvalPart(row: LockedPart): ApprovalPart {
  return {
    amountMinor: row.snapshot.amountMinor,
    approved: row.snapshot.approved,
    label: row.snapshot.label,
    categoryType: row.categoryType,
    categoryKind: row.categoryKind,
    categorySelectable: isSelectableCategory(row),
  };
}

/**
 * Puts the whole amount of a transaction with at most one part in the category
 * and approves it with the given reporting class. Without parts it inserts one
 * part; with one part it updates that part in place: same ID, the amount of
 * the transaction, the new category, label and reporting class. When the part
 * is already approved in that category with that label, class and amount, it
 * writes nothing and gives `changed: false`.
 */
export async function approveCategory(
  db: NodePgDatabase,
  input: ApproveCategoryInput,
): Promise<ApprovalResult> {
  return db.transaction((tx) =>
    approveCategoryInTx(tx, input, { source: "manual", batchId: null }),
  );
}

/** Who made an approval, and the batch of the decision it is a part of. */
export type ApprovalDecision = {
  source: HistorySource;
  /** The batch of a decision about several transactions; null for one alone. */
  batchId: HistoryBatchId | null;
  /** The suggestion of a category the approval takes its target from, recorded in its entry. */
  suggestion?: ApprovedSuggestion;
};

/**
 * The approval of `approveCategory` inside the open database transaction
 * `tx`, for a decision that approves many transactions in one transaction (an
 * applied proposal of the chat) or one taken from a suggestion of a category:
 * the same lock, version check, label spelling, "no change" rule and history
 * entry, recorded with the source, batch and suggestion of `decision`. A
 * write ends the current suggestion of the transaction, as `approved` when it
 * had this target, else as `overridden` (`settleCategorySuggestion`). A
 * refusal is returned and writes nothing of its own; the caller decides
 * whether it rolls back what it wrote before.
 */
export async function approveCategoryInTx(
  tx: DbTransaction,
  input: ApproveCategoryInput,
  decision: ApprovalDecision,
): Promise<ApprovalResult> {
  const locked = await lockTransaction(tx, input.transactionId, input.version);
  if ("reason" in locked) {
    return failure(locked.reason);
  }

  const parts = await readParts(tx, input.transactionId);
  if (parts.length > 1) {
    return failure("split-not-editable");
  }

  const label = await partCategoryLabel(tx, input.categoryId, input.label);
  if (!label.ok) {
    return failure(label.reason);
  }

  const [part] = parts;
  const before = parts.map((row) => row.snapshot);
  const after: PartSnapshot[] = [
    {
      categoryId: input.categoryId,
      amountMinor: locked.amountMinor,
      label: label.label,
      reportingClass: input.reportingClass,
      approved: true,
    },
  ];
  const kind = classificationEntryKind(before, after);
  if (kind === null) {
    return { ok: true, changed: false };
  }

  if (part === undefined) {
    await tx.insert(transactionParts).values({
      transactionId: input.transactionId,
      categoryId: input.categoryId,
      amountMinor: locked.amountMinor,
      label: label.label,
      reportingClass: input.reportingClass,
      approved: true,
    });
  } else {
    await tx
      .update(transactionParts)
      .set({
        categoryId: input.categoryId,
        amountMinor: locked.amountMinor,
        label: label.label,
        reportingClass: input.reportingClass,
        approved: true,
        updatedAt: sql`now()`,
      })
      .where(eq(transactionParts.id, part.id));
  }
  await touchTransaction(tx, input.transactionId);
  await appendHistoryEntry(tx, {
    kind,
    source: decision.source,
    transactionId: input.transactionId,
    batchId: decision.batchId,
    details:
      decision.suggestion === undefined
        ? { before, after }
        : { before, after, suggestion: decision.suggestion },
  });
  await settleCategorySuggestion(tx, input.transactionId, {
    categoryId: input.categoryId,
    label: label.label,
    reportingClass: input.reportingClass,
  });
  return { ok: true, changed: true };
}

/**
 * Approves the existing parts of a transaction that needs review without
 * changing them, when they sum exactly to the amount, none goes the other way,
 * each is in a selectable category and each label fits its category.
 */
export async function approveParts(
  db: NodePgDatabase,
  input: ApprovePartsInput,
): Promise<ApprovalResult> {
  return db.transaction(async (tx) => {
    const locked = await lockTransaction(tx, input.transactionId, input.version);
    if ("reason" in locked) {
      return failure(locked.reason);
    }

    // The categories of the parts are locked before they are read, so their
    // kind, type and subcategories hold until the approval commits.
    const placed = await tx
      .selectDistinct({ categoryId: transactionParts.categoryId })
      .from(transactionParts)
      .where(eq(transactionParts.transactionId, input.transactionId));
    await lockPartCategories(
      tx,
      placed.map((row) => row.categoryId),
    );
    const rows = await readParts(tx, input.transactionId);

    // Checks the labels of the parts too, as they are.
    const problem = approveAsIsProblem(locked.amountMinor, rows.map(approvalPart));
    if (problem !== null) {
      return failure(problem);
    }

    // The kind comes from the parts, as in `approveCategory`: today only a
    // transaction that needs review gets here, so it is always an approval,
    // but should the rule let approved parts through, nothing is written.
    const before = rows.map((row) => row.snapshot);
    const after = before.map((part) => ({ ...part, approved: true }));
    const kind = classificationEntryKind(before, after);
    if (kind === null) {
      return { ok: true, changed: false };
    }
    await tx
      .update(transactionParts)
      .set({ approved: true, updatedAt: sql`now()` })
      .where(eq(transactionParts.transactionId, input.transactionId));
    await touchTransaction(tx, input.transactionId);
    await appendHistoryEntry(tx, {
      kind,
      source: "manual",
      transactionId: input.transactionId,
      details: { before, after },
    });
    return { ok: true, changed: true };
  });
}

/**
 * Withdraws the approval of an approved transaction: every part keeps its ID,
 * category, label, amount and reporting class and is no longer approved, so
 * the transaction needs review again. Refused as `not-approved` for a
 * transaction that is not approved, and as `not-reapprovable` when its parts
 * could not then be approved again unchanged (`withdrawApprovalProblem`).
 */
export async function withdrawApproval(
  db: NodePgDatabase,
  input: WithdrawApprovalInput,
): Promise<WithdrawalResult> {
  return db.transaction(async (tx): Promise<WithdrawalResult> => {
    const locked = await lockTransaction(tx, input.transactionId, input.version);
    if ("reason" in locked) {
      return { ok: false, reason: locked.reason };
    }

    const rows = await readParts(tx, input.transactionId);
    const problem = withdrawApprovalProblem(locked.amountMinor, rows.map(approvalPart));
    if (problem !== null) {
      return { ok: false, reason: problem };
    }

    const before = rows.map((row) => row.snapshot);
    const after = before.map((part) => ({ ...part, approved: false }));
    await tx
      .update(transactionParts)
      .set({ approved: false, updatedAt: sql`now()` })
      .where(eq(transactionParts.transactionId, input.transactionId));
    await touchTransaction(tx, input.transactionId);
    await appendHistoryEntry(tx, {
      kind: "approval_withdrawn",
      source: "manual",
      transactionId: input.transactionId,
      details: { before, after },
    });
    return { ok: true };
  });
}

/**
 * Replaces every part of a transaction with the parts of a split, all
 * approved, when `splitProblems` finds no problem: each part in a selectable
 * category (an unknown one is `category-not-selectable` at its row), with a
 * label that fits it and an amount read in the currency of the account, the
 * amounts summing exactly to the amount of the transaction and taking its sign,
 * and two or more parts all of one kind. The new parts are inserted in the
 * order of `input.parts`, which is the order of their IDs.
 *
 * Compares the parts before and after it (`classificationEntryKind`): the same
 * parts in any order (`samePartLayout`) write nothing (`unchanged`); the same
 * classification in other parts writes the parts and moves the version without
 * a history entry (`parts-merged` with fewer parts than before, otherwise
 * `parts-regrouped`); anything else writes the parts with an entry, `split_saved`
 * when either side has two or more parts, otherwise the kind of the comparison
 * (`saved`).
 */
export async function saveSplit(db: NodePgDatabase, input: SaveSplitInput): Promise<SplitResult> {
  return db.transaction(async (tx): Promise<SplitResult> => {
    const locked = await lockTransaction(tx, input.transactionId, input.version);
    if ("reason" in locked) {
      return { ok: false, reason: locked.reason };
    }

    // The account row is not locked: its currency does not change with a split.
    const [account] = await tx
      .select({ currency: accounts.currency })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(eq(transactions.id, input.transactionId));
    const before = (await readParts(tx, input.transactionId)).map((row) => row.snapshot);

    const categoryIds = [
      ...new Set(input.parts.flatMap((part) => (part.categoryId === null ? [] : [part.categoryId]))),
    ];
    // Locked before they are read, so their kind, type and subcategories hold
    // until the split commits.
    await lockPartCategories(tx, categoryIds);
    const rows =
      categoryIds.length === 0
        ? []
        : await tx
            .select({
              id: categories.id,
              parentId: categories.parentId,
              type: categories.type,
              kind: categories.kind,
              hasChildren: categoryHasChildren,
            })
            .from(categories)
            .where(inArray(categories.id, categoryIds));
    const found = new Map(rows.map((row) => [row.id, row]));

    // An unknown category goes to the rule as none, and its problem is then
    // told as a category that cannot be chosen.
    const drafts: SplitPartDraft[] = input.parts.map((part) => {
      const category = part.categoryId === null ? undefined : found.get(part.categoryId);
      return {
        category:
          category === undefined
            ? null
            : { type: category.type, kind: category.kind, selectable: isSelectableCategory(category) },
        amount: part.amount,
        label: part.label,
        reportingClass: part.reportingClass,
      };
    });
    const check = splitProblems(locked.amountMinor, account.currency, drafts);
    if (!("parts" in check)) {
      const problems = check.problems.map((problem): SplitProblem =>
        problem.part !== undefined &&
        problem.reason === "category-missing" &&
        input.parts[problem.part].categoryId !== null
          ? { part: problem.part, field: "categoryId", reason: "category-not-selectable" }
          : problem,
      );
      return { ok: false, reason: "invalid-split", problems, currency: account.currency };
    }

    // Without problems every part has a known category. Each label takes the
    // spelling of its category, so another case of a label already used
    // compares as the same part.
    const labeled = check.parts.map((part, index) => ({
      categoryId: input.parts[index].categoryId as CategoryId,
      label: part.label,
    }));
    const labels = await canonicalSplitLabels(tx, labeled);
    const after: PartSnapshot[] = check.parts.map((part, index) => ({
      categoryId: labeled[index].categoryId,
      amountMinor: part.amountMinor,
      label: labels[index],
      reportingClass: part.reportingClass,
      approved: true,
    }));
    const kind = classificationEntryKind(before, after);
    if (kind === null && samePartLayout(before, after)) {
      return { ok: true, outcome: "unchanged" };
    }

    await tx.delete(transactionParts).where(eq(transactionParts.transactionId, input.transactionId));
    await tx.insert(transactionParts).values(
      after.map((part) => ({
        transactionId: input.transactionId,
        categoryId: part.categoryId,
        amountMinor: part.amountMinor,
        label: part.label,
        reportingClass: part.reportingClass,
        approved: true,
      })),
    );
    await touchTransaction(tx, input.transactionId);
    // A split is no target of a suggestion, even with one part.
    await settleCategorySuggestion(tx, input.transactionId, null);

    if (kind === null) {
      // The same classification in other parts: not a decision to record.
      return { ok: true, outcome: after.length < before.length ? "parts-merged" : "parts-regrouped" };
    }
    await appendHistoryEntry(tx, {
      kind: before.length >= 2 || after.length >= 2 ? "split_saved" : kind,
      source: "manual",
      transactionId: input.transactionId,
      details: { before, after },
    });
    return { ok: true, outcome: "saved" };
  });
}
