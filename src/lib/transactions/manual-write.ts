// Adds a transaction by hand (a cash payment, say) and deletes one added so.
// A transaction added by hand has the origin `manual`; only such a transaction
// may later have its date, amount and description corrected (in its settings,
// `updateTransactionSettings` of `settings-write.ts`) or be deleted here. One
// moved over from the old version, or later from a bank, keeps what its
// source said.
//
// A transaction is added with or without a category. With one, the whole
// amount goes into one approved part, checked by the same rule as the
// approval of a category (`partCategoryLabel`): adding it by hand is the
// decision about its classification, so it is approved at once and counts in
// the month totals. Either way the addition is one history entry
// (`transaction_created`) with the part it was added with, not an addition
// and an approval.
//
// The deletion locks the transaction row and compares its version
// (`lockTransaction`), so a page shown before a change deletes nothing. Its
// parts, its possible duplicate pairs and the other rows that belong to it go
// with it (`ON DELETE CASCADE`). Its entry (`transaction_deleted`) keeps a
// snapshot of what it was, its account, date, amount, currency and parts, but
// never its description or comment; the entries about it stay, since the
// history outlives the transaction.
//
// Each write runs in one database transaction and gives a refusal as a value,
// having written nothing.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { asc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { accounts, transactionParts, transactions } from "../db/schema.ts";
import type { PartSnapshot } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { AccountId, CategoryId, TransactionId } from "../ids.ts";
import { normalizeComment } from "./comment.ts";
import type { ReportingClass } from "./filters.ts";
import {
  type ManualFieldProblem,
  type ManualFieldsInput,
  readManualFields,
} from "./manual-fields.ts";
import { type PartCategoryProblem, partCategoryLabel } from "./part-category.ts";
import { lockTransaction } from "./transaction-version-write.ts";

/** The category the whole amount goes into, approved. */
export type ManualCategoryInput = {
  categoryId: CategoryId;
  /** Required for a `labeled` category, dropped for a `standard` one. */
  label: string | null;
  reportingClass: ReportingClass;
};

/** A transaction as the form gives it, the amount and texts as typed. */
export type CreateManualTransactionInput = ManualFieldsInput & {
  accountId: AccountId;
  comment: string;
  /** Null for a transaction added without a category, which waits for one. */
  category: ManualCategoryInput | null;
};

/**
 * The ID of the transaction added, or why not. A refusal of the amount carries
 * the currency of the account, which says how many decimal places it may have.
 */
export type CreateManualTransactionResult =
  | { ok: true; id: TransactionId }
  | {
      ok: false;
      reason: "account-not-found" | ManualFieldProblem | "comment-too-long" | PartCategoryProblem;
      currency?: string;
    };

/**
 * Adds a transaction with the origin `manual` to the account `accountId`, in
 * its currency, and with a category one approved part for the whole amount.
 * Refuses an account that is not there, a field of `readManualFields`, a
 * comment that is too long and a category or label the approval of a category
 * would refuse.
 */
export async function createManualTransaction(
  db: NodePgDatabase,
  input: CreateManualTransactionInput,
): Promise<CreateManualTransactionResult> {
  return db.transaction(async (tx): Promise<CreateManualTransactionResult> => {
    // Locked until the transaction is in, so the account cannot go before it.
    const [account] = await tx
      .select({ currency: accounts.currency })
      .from(accounts)
      .where(eq(accounts.id, input.accountId))
      .for("share");
    if (account === undefined) {
      return { ok: false, reason: "account-not-found" };
    }
    const fields = readManualFields(input, account.currency);
    if (!fields.ok) {
      return { ok: false, reason: fields.reason, currency: account.currency };
    }
    const comment = normalizeComment(input.comment);
    if (!comment.ok) {
      return comment;
    }
    const { category } = input;
    const label =
      category === null ? null : await partCategoryLabel(tx, category.categoryId, category.label);
    if (label !== null && !label.ok) {
      return label;
    }

    const { amountMinor, bookingDate, description } = fields.fields;
    const [row] = await tx
      .insert(transactions)
      .values({
        accountId: input.accountId,
        bookingDate,
        amountMinor,
        description,
        comment: comment.comment,
        origin: "manual",
      })
      .returning({ id: transactions.id });
    const parts: PartSnapshot[] =
      category === null || label === null
        ? []
        : [
            {
              categoryId: category.categoryId,
              amountMinor,
              label: label.label,
              reportingClass: category.reportingClass,
              approved: true,
            },
          ];
    if (parts.length > 0) {
      await tx
        .insert(transactionParts)
        .values(parts.map((part) => ({ transactionId: row.id, ...part })));
    }
    await appendHistoryEntry(tx, {
      kind: "transaction_created",
      source: "manual",
      transactionId: row.id,
      details: {
        accountId: input.accountId,
        bookingDate,
        amountMinor,
        currency: account.currency,
        parts,
      },
    });
    return { ok: true, id: row.id };
  });
}

export type DeleteManualTransactionInput = {
  transactionId: TransactionId;
  /** The version the page was shown with; any other text is stale. */
  version: string;
};

export type DeleteManualTransactionResult =
  | { ok: true }
  | { ok: false; reason: "not-found" | "stale" | "not-manual" };

/**
 * Deletes a transaction added by hand, with everything that belongs to it.
 * Refuses one that is not there, a stale version and a transaction of another
 * origin (`not-manual`).
 */
export async function deleteManualTransaction(
  db: NodePgDatabase,
  input: DeleteManualTransactionInput,
): Promise<DeleteManualTransactionResult> {
  return db.transaction(async (tx): Promise<DeleteManualTransactionResult> => {
    const locked = await lockTransaction(tx, input.transactionId, input.version);
    if ("reason" in locked) {
      return { ok: false, reason: locked.reason };
    }
    const [transaction] = await tx
      .select({
        origin: transactions.origin,
        accountId: transactions.accountId,
        bookingDate: transactions.bookingDate,
        amountMinor: transactions.amountMinor,
        currency: accounts.currency,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(eq(transactions.id, input.transactionId));
    if (transaction.origin !== "manual") {
      return { ok: false, reason: "not-manual" };
    }
    const parts: PartSnapshot[] = await tx
      .select({
        categoryId: transactionParts.categoryId,
        amountMinor: transactionParts.amountMinor,
        label: transactionParts.label,
        reportingClass: transactionParts.reportingClass,
        approved: transactionParts.approved,
      })
      .from(transactionParts)
      .where(eq(transactionParts.transactionId, input.transactionId))
      .orderBy(asc(transactionParts.id));

    await tx.delete(transactions).where(eq(transactions.id, input.transactionId));
    await appendHistoryEntry(tx, {
      kind: "transaction_deleted",
      source: "manual",
      transactionId: input.transactionId,
      details: {
        accountId: transaction.accountId,
        bookingDate: transaction.bookingDate,
        amountMinor: transaction.amountMinor,
        currency: transaction.currency,
        parts,
      },
    });
    return { ok: true };
  });
}
