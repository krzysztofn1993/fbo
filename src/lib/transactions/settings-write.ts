// Writes the settings of one transaction: the person and the reporting scope
// set on it by hand in place of those of its account, and its comment. The
// save runs in one database transaction: it locks the transaction row and
// compares its version (`lockTransaction`), writes only the fields that
// changed, moves the version once (`touchTransaction`) and appends one history
// entry for each changed field, in the order person, scope, comment
// (`transaction_person_changed`, `transaction_scope_changed`,
// `transaction_comment_changed`). A save that changes no field writes nothing,
// appends no entry and leaves the version where it was; a refused one returns
// its reason as a value and writes nothing either.
//
// None of the settings touches the parts, so the classification state of the
// transaction stays what it was: a change of the scope moves an approved
// transaction between the views of the month without asking for a new
// approval. The comment entry says only whether a comment was added, changed
// or removed, never its text.
//
// The chosen person is locked `FOR SHARE` after the transaction row, so it
// cannot be deleted before the transaction takes it; the foreign key stays the
// last guard against a race.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { persons, type reportingScope, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { CommentChange } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { PersonId, TransactionId } from "../ids.ts";
import { normalizeComment } from "./comment.ts";
import { lockTransaction, touchTransaction } from "./transaction-version-write.ts";

type ReportingScope = (typeof reportingScope.enumValues)[number];

/** The value of the account rather than one set on the transaction. */
export const AS_ACCOUNT = "account";

/** The settings as the form gives them, the comment as typed. */
export type TransactionSettingsInput = {
  transactionId: TransactionId;
  /** The version of the transaction the form was shown with. */
  version: string;
  personOverrideId: PersonId | typeof AS_ACCOUNT;
  scopeOverride: ReportingScope | typeof AS_ACCOUNT;
  comment: string;
};

/** `unchanged: true` for a save that changes no field: nothing written, no entry. */
export type TransactionSettingsResult =
  | { ok: true; unchanged: boolean }
  | {
      ok: false;
      reason: "not-found" | "stale" | "person-not-found" | "comment-too-long";
    };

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

/** Whether the person `id` is there, locking it against a delete until the write commits. */
async function personExists(tx: DbTransaction, id: PersonId): Promise<boolean> {
  const [row] = await tx
    .select({ id: persons.id })
    .from(persons)
    .where(eq(persons.id, id))
    .for("share");
  return row !== undefined;
}

/** Saves the person, the scope and the comment of a transaction from `input`. */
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
        personOverrideId: transactions.personOverrideId,
        reportingScopeOverride: transactions.reportingScopeOverride,
        comment: transactions.comment,
      })
      .from(transactions)
      .where(eq(transactions.id, input.transactionId));

    const personChanged = before.personOverrideId !== after.personOverrideId;
    const scopeChanged = before.reportingScopeOverride !== after.reportingScopeOverride;
    const change = commentChange(before.comment, after.comment);
    if (!personChanged && !scopeChanged && change === null) {
      return { ok: true, unchanged: true };
    }
    if (
      personChanged &&
      after.personOverrideId !== null &&
      !(await personExists(tx, after.personOverrideId))
    ) {
      return { ok: false, reason: "person-not-found" };
    }

    await tx
      .update(transactions)
      .set({
        ...(personChanged && { personOverrideId: after.personOverrideId }),
        ...(scopeChanged && { reportingScopeOverride: after.reportingScopeOverride }),
        ...(change !== null && { comment: after.comment }),
      })
      .where(eq(transactions.id, input.transactionId));
    await touchTransaction(tx, input.transactionId);

    const entry = { source: "manual", transactionId: input.transactionId } as const;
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
