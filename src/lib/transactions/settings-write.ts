// Writes the settings of one transaction: its account, the person and the
// reporting scope set on it by hand in place of those of its account, and its
// comment; and of a transaction added by hand (origin `manual`) also its
// booking date, amount and description, which no other transaction lets
// change. The save runs in one database transaction: it locks the transaction
// row and compares its version (`lockTransaction`), writes only the fields
// that changed, moves the version once and appends one history entry for each
// changed setting, in the order account, fields of a transaction added by
// hand (one entry for all three), person, scope, comment
// (`transaction_account_changed`, `transaction_updated`,
// `transaction_person_changed`, `transaction_scope_changed`,
// `transaction_comment_changed`). A save that
// changes no field writes nothing, appends no entry and leaves the version
// where it was; a refused one returns its reason as a value and writes nothing
// either, not even the fields that could have been written.
//
// A new account goes through the core of the move to another account
// (`moveLockedTransactions` in `account-move-write.ts`), the same rule as a
// move of many transactions from the list: an account of the same currency
// only, a scope or person set by hand kept. The core moves the version itself,
// so the save moves it only when the account stays.
//
// None of the settings touches the parts, so the classification state of the
// transaction stays what it was: a change of the scope moves an approved
// transaction between the views of the month without asking for a new
// approval. The one exception is a new amount of a transaction added by hand
// with one part: the part takes the new amount, so an approved transaction
// stays approved. With several parts a new amount is refused
// (`split-amount-changed`): the split is put right first. The comment entry
// says only whether a comment was added, changed or removed, and the entry of
// the fields only whether the description changed, never their text.
//
// The chosen person, and the chosen account in the core of the move, are
// locked `FOR SHARE` after the transaction row, so neither can be deleted
// before the transaction takes it; the foreign keys stay the last guard
// against a race.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { count, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  accounts,
  persons,
  type reportingScope,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type {
  CommentChange,
  PartSnapshot,
  TransactionUpdatedDetails,
} from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { AccountId, PersonId, TransactionId } from "../ids.ts";
import { type MoveRefusal, moveLockedTransactions } from "./account-move-write.ts";
import { normalizeComment } from "./comment.ts";
import {
  type ManualFieldProblem,
  type ManualFields,
  type ManualFieldsInput,
  readManualFields,
} from "./manual-fields.ts";
import { lockTransaction, touchTransaction } from "./transaction-version-write.ts";

type ReportingScope = (typeof reportingScope.enumValues)[number];

/** The value of the account rather than one set on the transaction. */
export const AS_ACCOUNT = "account";

/** The settings as the form gives them, the comment as typed. */
export type TransactionSettingsInput = {
  transactionId: TransactionId;
  /** The version of the transaction the form was shown with. */
  version: string;
  /** An account of the currency of the transaction: its own, or one to move it to. */
  accountId: AccountId;
  personOverrideId: PersonId | typeof AS_ACCOUNT;
  scopeOverride: ReportingScope | typeof AS_ACCOUNT;
  comment: string;
  /**
   * The booking date, direction, amount and description, given only for a
   * transaction added by hand; any other transaction refuses them.
   */
  manual?: ManualFieldsInput;
};

/**
 * `unchanged: true` for a save that changes no field: nothing written, no
 * entry. A refusal of the amount carries the currency of the transaction,
 * which says how many decimal places it may have.
 */
export type TransactionSettingsResult =
  | { ok: true; unchanged: boolean }
  | {
      ok: false;
      reason:
        | "not-found"
        | "stale"
        | "person-not-found"
        | "comment-too-long"
        | MoveRefusal
        | "not-manual"
        | ManualFieldProblem
        | "split-amount-changed";
      currency?: string;
    };

/** The fields of a transaction added by hand as they are and as the form gives them. */
type ManualFieldsChange = {
  after: ManualFields;
  dateChanged: boolean;
  amountChanged: boolean;
  descriptionChanged: boolean;
};

/** The history details of a correction: the date and amount on both sides when they changed. */
function updatedDetails(
  before: Pick<ManualFields, "bookingDate" | "amountMinor">,
  change: ManualFieldsChange,
  parts: TransactionUpdatedDetails["parts"],
): TransactionUpdatedDetails {
  return {
    ...(parts !== undefined && { parts }),
    before: {
      ...(change.dateChanged && { bookingDate: before.bookingDate }),
      ...(change.amountChanged && { amountMinor: before.amountMinor }),
    },
    after: {
      ...(change.dateChanged && { bookingDate: change.after.bookingDate }),
      ...(change.amountChanged && { amountMinor: change.after.amountMinor }),
    },
    descriptionChanged: change.descriptionChanged,
  };
}

/** What happened to the comment, or null when it stayed the same. */
function commentChange(before: string | null, after: string | null): CommentChange | null {
  if (before === after) {
    return null;
  }
  if (before === null) {
    return "added";
  }
  return after === null ? "removed" : "changed";
}

/** The number of parts of the transaction. */
async function partCount(tx: DbTransaction, transactionId: TransactionId): Promise<number> {
  const [row] = await tx
    .select({ parts: count() })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, transactionId));
  return row.parts;
}

/** Whether the person `id` is there, locking it against a delete until the write commits. */
async function personExists(tx: DbTransaction, id: PersonId): Promise<boolean> {
  const [row] = await tx
    .select({ id: persons.id })
    .from(persons)
    .where(eq(persons.id, id))
    .for("share");
  return row !== undefined;
}

/**
 * Saves the account, the person, the scope and the comment of a transaction
 * from `input`, and the date, amount and description of one added by hand.
 */
export async function updateTransactionSettings(
  db: NodePgDatabase,
  input: TransactionSettingsInput,
): Promise<TransactionSettingsResult> {
  const comment = normalizeComment(input.comment);
  if (!comment.ok) {
    return comment;
  }
  const after = {
    personOverrideId: input.personOverrideId === AS_ACCOUNT ? null : input.personOverrideId,
    reportingScopeOverride: input.scopeOverride === AS_ACCOUNT ? null : input.scopeOverride,
    comment: comment.comment,
  };
  return db.transaction(async (tx): Promise<TransactionSettingsResult> => {
    const locked = await lockTransaction(tx, input.transactionId, input.version);
    if ("reason" in locked) {
      return { ok: false, reason: locked.reason };
    }
    const [before] = await tx
      .select({
        accountId: transactions.accountId,
        personOverrideId: transactions.personOverrideId,
        reportingScopeOverride: transactions.reportingScopeOverride,
        comment: transactions.comment,
        origin: transactions.origin,
        bookingDate: transactions.bookingDate,
        amountMinor: transactions.amountMinor,
        description: transactions.description,
        currency: accounts.currency,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(eq(transactions.id, input.transactionId));

    let fields: ManualFieldsChange | null = null;
    if (input.manual !== undefined) {
      if (before.origin !== "manual") {
        return { ok: false, reason: "not-manual" };
      }
      // A move keeps the currency, so the amount is read in the one it has.
      const read = readManualFields(input.manual, before.currency);
      if (!read.ok) {
        return { ok: false, reason: read.reason, currency: before.currency };
      }
      fields = {
        after: read.fields,
        dateChanged: read.fields.bookingDate !== before.bookingDate,
        amountChanged: read.fields.amountMinor !== before.amountMinor,
        descriptionChanged: read.fields.description !== before.description,
      };
    }
    const fieldsChanged =
      fields !== null && (fields.dateChanged || fields.amountChanged || fields.descriptionChanged);

    const accountChanged = before.accountId !== input.accountId;
    const personChanged = before.personOverrideId !== after.personOverrideId;
    const scopeChanged = before.reportingScopeOverride !== after.reportingScopeOverride;
    const change = commentChange(before.comment, after.comment);
    if (!accountChanged && !fieldsChanged && !personChanged && !scopeChanged && change === null) {
      return { ok: true, unchanged: true };
    }
    // One part takes the new amount with it; several would no longer sum to it.
    const parts =
      fields?.amountChanged === true ? await partCount(tx, input.transactionId) : 0;
    if (parts > 1) {
      return { ok: false, reason: "split-amount-changed" };
    }
    if (
      personChanged &&
      after.personOverrideId !== null &&
      !(await personExists(tx, after.personOverrideId))
    ) {
      return { ok: false, reason: "person-not-found" };
    }
    // The move checks the account before it writes, and nothing else is
    // written before it: a refused account leaves every field as it was.
    if (accountChanged) {
      const moved = await moveLockedTransactions(tx, [input.transactionId], input.accountId, null);
      if (!moved.ok) {
        return moved;
      }
    }

    if (fieldsChanged || personChanged || scopeChanged || change !== null) {
      await tx
        .update(transactions)
        .set({
          ...(fields?.dateChanged === true && { bookingDate: fields.after.bookingDate }),
          ...(fields?.amountChanged === true && { amountMinor: fields.after.amountMinor }),
          ...(fields?.descriptionChanged === true && { description: fields.after.description }),
          ...(personChanged && { personOverrideId: after.personOverrideId }),
          ...(scopeChanged && { reportingScopeOverride: after.reportingScopeOverride }),
          ...(change !== null && { comment: after.comment }),
        })
        .where(eq(transactions.id, input.transactionId));
    }
    // The part before and after the new amount, which its entry records.
    let movedPart: TransactionUpdatedDetails["parts"];
    if (fields?.amountChanged === true && parts === 1) {
      const snapshot = {
        categoryId: transactionParts.categoryId,
        amountMinor: transactionParts.amountMinor,
        label: transactionParts.label,
        reportingClass: transactionParts.reportingClass,
        approved: transactionParts.approved,
      };
      const [partBefore]: PartSnapshot[] = await tx
        .select(snapshot)
        .from(transactionParts)
        .where(eq(transactionParts.transactionId, input.transactionId));
      const [partAfter]: PartSnapshot[] = await tx
        .update(transactionParts)
        .set({ amountMinor: fields.after.amountMinor, updatedAt: sql`now()` })
        .where(eq(transactionParts.transactionId, input.transactionId))
        .returning(snapshot);
      movedPart = { before: [partBefore], after: [partAfter] };
    }
    if (!accountChanged) {
      await touchTransaction(tx, input.transactionId);
    }

    const entry = { source: "manual", transactionId: input.transactionId } as const;
    if (fields !== null && fieldsChanged) {
      await appendHistoryEntry(tx, {
        ...entry,
        kind: "transaction_updated",
        details: updatedDetails(before, fields, movedPart),
      });
    }
    if (personChanged) {
      await appendHistoryEntry(tx, {
        ...entry,
        kind: "transaction_person_changed",
        details: { before: before.personOverrideId, after: after.personOverrideId },
      });
    }
    if (scopeChanged) {
      await appendHistoryEntry(tx, {
        ...entry,
        kind: "transaction_scope_changed",
        details: { before: before.reportingScopeOverride, after: after.reportingScopeOverride },
      });
    }
    if (change !== null) {
      await appendHistoryEntry(tx, {
        ...entry,
        kind: "transaction_comment_changed",
        details: { change },
      });
    }
    return { ok: true, unchanged: false };
  });
}
