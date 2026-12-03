// Writes the manual approval of a transaction's classification: a category
// chosen for the whole amount, or the existing parts approved as they are; and
// its withdrawal, which keeps the parts as they are and only takes their
// approval away, so the transaction needs review again with its classification
// as the suggestion.
//
// Each write runs in one database transaction that first locks the
// transaction row (`SELECT … FOR UPDATE`) and compares its version, and only
// then reads the parts and checks every rule of `classification-approval.ts`,
// so of two concurrent writes from the same version only the first passes. The
// version is `updated_at` of the transaction in microseconds since the epoch,
// as text, read and compared in SQL: a JavaScript Date would drop the
// microseconds. A refused write returns its reason as a value and changes
// nothing; a successful one moves `updated_at` of the transaction past its
// previous value, so the old version stops matching, and sets `updated_at` of
// the parts it writes. The lock guards the parts only because every write of
// `transaction_parts` takes it: a new write of the parts (such as editing a
// split) must lock its transaction row the same way and move its version.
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
// The withdrawal names its own kind of entry (`approval_withdrawn`) rather
// than comparing the parts: taking the approval away is not a decision about
// the classification, and it always changes something. It is allowed only
// when the parts could then be approved again unchanged
// (`withdrawApprovalProblem`), so one approval brings the transaction back.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { asc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { categories, transactionParts, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { classificationEntryKind } from "../history/classification-change.ts";
import type { PartSnapshot } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { CategoryId, TransactionId, TransactionPartId } from "../ids.ts";
import { categoryHasChildren, transactionVersion } from "./approval-sql.ts";
import {
  type ApprovalPart,
  approveAsIsProblem,
  type CategoryKind,
  type CategoryType,
  isSelectableCategory,
  type LabelProblem,
  normalizeLabel,
  type WithdrawApprovalProblem,
  withdrawApprovalProblem,
} from "./classification-approval.ts";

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

function failure(reason: ApprovalFailure): ApprovalResult {
  return { ok: false, reason };
}

/**
 * Locks the transaction row and compares its version in SQL. Gives the amount,
 * or the reason to stop: `not-found` or `stale`.
 */
async function lockTransaction(
  tx: DbTransaction,
  transactionId: TransactionId,
  version: string,
): Promise<{ amountMinor: bigint } | { reason: "not-found" | "stale" }> {
  const [row] = await tx
    .select({
      amountMinor: transactions.amountMinor,
      current: sql<boolean>`${transactionVersion} = ${version}::text`,
    })
    .from(transactions)
    .where(eq(transactions.id, transactionId))
    .for("update");
  if (row === undefined) {
    return { reason: "not-found" };
  }
  return row.current ? { amountMinor: row.amountMinor } : { reason: "stale" };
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
 * Moves the version of the transaction on: `now()`, or one microsecond past
 * the previous version when the clock has not moved past it, so a write always
 * changes the version and never takes it back.
 */
async function touchTransaction(tx: DbTransaction, transactionId: TransactionId): Promise<void> {
  await tx
    .update(transactions)
    .set({
      updatedAt: sql`greatest(now(), ${transactions.updatedAt} + interval '1 microsecond')`,
    })
    .where(eq(transactions.id, transactionId));
}

/**
 * Puts the whole amount of a transaction with at most one part in the category
 * and approves it. Without parts it inserts one part (`standard` reporting
 * class); with one part it updates that part in place: same ID and reporting
 * class, the amount of the transaction, the new category and label. When the
 * part is already approved in that category with that label and amount, it
 * writes nothing and gives `changed: false`.
 */
export async function approveCategory(
  db: NodePgDatabase,
  input: ApproveCategoryInput,
): Promise<ApprovalResult> {
  return db.transaction(async (tx) => {
    const locked = await lockTransaction(tx, input.transactionId, input.version);
    if ("reason" in locked) {
      return failure(locked.reason);
    }

    const parts = await readParts(tx, input.transactionId);
    if (parts.length > 1) {
      return failure("split-not-editable");
    }

    const [category] = await tx
      .select({
        parentId: categories.parentId,
        type: categories.type,
        hasChildren: categoryHasChildren,
      })
      .from(categories)
      .where(eq(categories.id, input.categoryId));
    if (category === undefined) {
      return failure("category-not-found");
    }
    if (!isSelectableCategory(category)) {
      return failure("category-not-selectable");
    }
    const label = normalizeLabel(category.type, input.label);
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
        reportingClass: part?.snapshot.reportingClass ?? "standard",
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
        reportingClass: "standard",
        approved: true,
      });
    } else {
      await tx
        .update(transactionParts)
        .set({
          categoryId: input.categoryId,
          amountMinor: locked.amountMinor,
          label: label.label,
          approved: true,
          updatedAt: sql`now()`,
        })
        .where(eq(transactionParts.id, part.id));
    }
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

    const rows = await readParts(tx, input.transactionId);

    // Checks the labels of the parts too, as they are.
    const problem = approveAsIsProblem(locked.amountMinor, rows.map(approvalPart));
    if (problem !== null) {
      return failure(problem);
    }

    // Only a transaction that needs review gets here, so some part is not
    // approved yet and the approval always changes something.
    const before = rows.map((row) => row.snapshot);
    const after = before.map((part) => ({ ...part, approved: true }));
    await tx
      .update(transactionParts)
      .set({ approved: true, updatedAt: sql`now()` })
      .where(eq(transactionParts.transactionId, input.transactionId));
    await touchTransaction(tx, input.transactionId);
    await appendHistoryEntry(tx, {
      kind: "classification_approved",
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
