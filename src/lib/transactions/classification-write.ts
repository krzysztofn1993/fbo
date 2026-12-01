// Writes the manual approval of a transaction's classification: a category
// chosen for the whole amount, or the existing parts approved as they are.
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
// the parts it writes.
//
// The state stays derived from the parts (`classification-state.ts`): a write
// leaves approved parts that sum exactly to the amount, which is all the
// month totals need to count the transaction.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { asc, eq, exists, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

import { categories, transactionParts, transactions } from "../db/schema.ts";
import type { CategoryId, TransactionId } from "../ids.ts";
import {
  approveAsIsProblem,
  isSelectableCategory,
  type LabelProblem,
  normalizeLabel,
} from "./classification-approval.ts";

/**
 * The version of a transaction row: `updated_at` in microseconds since the
 * epoch, as text. For the select list of a query on `transactions`.
 */
export const transactionVersion: SQL<string> =
  sql<string>`(extract(epoch from ${transactions.updatedAt}) * 1000000)::bigint::text`;

export type ApprovalFailure =
  | "not-found"
  | "stale"
  | "category-not-found"
  | "category-not-selectable"
  | LabelProblem
  | "split-not-editable"
  | "not-approvable";

export type ApprovalResult = { ok: true } | { ok: false; reason: ApprovalFailure };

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

type Tx = Parameters<Parameters<NodePgDatabase["transaction"]>[0]>[0];

const childCategories = alias(categories, "child_categories");

/**
 * Whether the category of the enclosing query (the `categories` table, not an
 * alias of it) has subcategories.
 */
export const categoryHasChildren = sql<boolean>`${exists(
  new QueryBuilder()
    .select({ one: sql`1` })
    .from(childCategories)
    .where(eq(childCategories.parentId, categories.id)),
)}`;

function failure(reason: ApprovalFailure): ApprovalResult {
  return { ok: false, reason };
}

/**
 * Locks the transaction row and compares its version in SQL. Gives the amount,
 * or the reason to stop: `not-found` or `stale`.
 */
async function lockTransaction(
  tx: Tx,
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

/**
 * Moves the version of the transaction on: `now()`, or one microsecond past
 * the previous version when the clock has not moved past it, so a write always
 * changes the version and never takes it back.
 */
async function touchTransaction(tx: Tx, transactionId: TransactionId): Promise<void> {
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
 * class, the amount of the transaction, the new category and label.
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

    const parts = await tx
      .select({ id: transactionParts.id })
      .from(transactionParts)
      .where(eq(transactionParts.transactionId, input.transactionId))
      .orderBy(asc(transactionParts.id));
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
    return { ok: true };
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

    const rows = await tx
      .select({
        amountMinor: transactionParts.amountMinor,
        approved: transactionParts.approved,
        label: transactionParts.label,
        parentId: categories.parentId,
        type: categories.type,
        hasChildren: categoryHasChildren,
      })
      .from(transactionParts)
      .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
      .where(eq(transactionParts.transactionId, input.transactionId))
      .orderBy(asc(transactionParts.id));
    const parts = rows.map((row) => ({ ...row, categorySelectable: isSelectableCategory(row) }));

    const problem = approveAsIsProblem(locked.amountMinor, parts);
    if (problem !== null) {
      return failure(problem);
    }
    for (const part of parts) {
      const label = normalizeLabel(part.type, part.label);
      if (!label.ok) {
        return failure(label.reason);
      }
    }

    await tx
      .update(transactionParts)
      .set({ approved: true, updatedAt: sql`now()` })
      .where(eq(transactionParts.transactionId, input.transactionId));
    await touchTransaction(tx, input.transactionId);
    return { ok: true };
  });
}
