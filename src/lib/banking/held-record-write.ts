// The decision about a transaction of a bank that waits for one (FR-007): once
// taken, it is kept with the version of the transaction it was taken on, so a
// later download that brings the same version again counts it as decided and
// never asks again.
//
// What may be decided follows why the transaction waits:
// - `uncertain` (not recognised, booked no later than the last migrated one)
//   and `manual_match` (the same amount as a transaction added by hand on the
//   account, booked at most three days apart): `add` inserts it as a new
//   transaction of the bank with its source, as a download does
//   (`insertBankTransactions`), and `skip` turns it down as a duplicate;
// - `manual_match` also `replace`: the transaction of the bank comes in with
//   the parts, the approval, the comment, the person, the scope and the tags
//   of the transaction added by hand, which is deleted. The amount is the same, so
//   the classification state stays. The transaction added by hand is locked
//   with the version the page showed it with (`lockTransaction`): changed
//   since, the decision is refused as `stale`; gone, no longer added by hand,
//   or with another amount or account than the bank's, as `manual-gone`, and
//   the page offers the choices of `uncertain`;
// - `changed` (a known entry the bank now gives with other data): `apply`
//   takes the booking date, the operation date, the amount, the description
//   and the name of the other party of the bank into the known transaction,
//   whose version moves on; its parts stay, so with another amount it needs
//   review again. `keep` leaves it as it is.
// `add` and `replace` are refused as `already-known` when the account already
// holds the entry (`findKnownEntries`), so an entry never comes in twice.
//
// Each decision appends one entry (`bank_record_resolved`, source `manual`,
// about the account of the app). `replace` decides about two transactions at
// once: the deletion of the one added by hand appends its own entry
// (`transaction_deleted`, with the snapshot `deleteManualTransaction` keeps),
// and both entries share a batch ID the database gives (`SELECT uuidv7()`), as
// do those about the copy that got its match to a fixed item
// (`fixed_occurrence_matched`) and its tags (`transaction_tags_changed`). A
// refusal writes nothing.
//
// Locks are taken in the order of the other writes: the transaction the
// decision changes or deletes first (`FOR UPDATE`), then the account of the
// app a transaction goes into (`FOR SHARE`), then the row that waits
// (`FOR UPDATE`), whose state is checked again under the lock.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { count, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  accounts,
  bankConnectionAccounts,
  bankHeldRecords,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { BankHeldDecision, HistoryDetails, NewHistoryEntry } from "../history/entries.ts";
import { appendHistoryEntries, newHistoryBatchId } from "../history/write.ts";
import {
  type BankHeldRecordId,
  type TransactionId,
} from "../ids.ts";
import { moveTransactionOccurrences } from "../fixed-plan/match-write.ts";
import type { Month } from "../reporting/month.ts";
import { moveTransactionTags } from "../tags/transaction-tag-write.ts";
import { deletedTransactionSnapshot } from "../transactions/transaction-snapshot.ts";
import { lockTransaction, NEXT_VERSION } from "../transactions/transaction-version-write.ts";
import { type CarriedSettings, insertBankTransactions } from "./bank-transaction-write.ts";
import { findKnownEntries } from "./known-entries.ts";

type HeldReason = (typeof bankHeldRecords.$inferSelect)["reason"];

/** The decisions each reason allows. */
export const ALLOWED_DECISIONS: Record<HeldReason, readonly BankHeldDecision[]> = {
  changed: ["apply", "keep"],
  uncertain: ["add", "skip"],
  manual_match: ["add", "skip", "replace"],
  // Its amount cannot be read: the administrator adds it by hand and closes
  // it ("Dodałem ręcznie / pomiń").
  unreadable: ["skip"],
};

export type ResolveHeldRecordInput = {
  heldRecordId: BankHeldRecordId;
  decision: BankHeldDecision;
  /** For `replace`: the version of the transaction added by hand the page showed. */
  expectedVersion?: string;
  /** When the decision is taken. */
  now: Date;
};

/** Why a decision was not taken. */
export type ResolveHeldRecordRefusal =
  | "already-decided"
  | "not-found"
  | "decision-not-allowed"
  | "stale"
  | "manual-gone"
  | "already-known";

/** The month a transaction left and the month it went to, by its booking date. */
export type MonthChange = { from: Month; to: Month };

export type ResolveHeldRecordResult =
  | {
      ok: true;
      /** The transaction inserted, changed or kept; none for an uncertain one skipped. */
      transactionId?: TransactionId;
      /** For `apply` and `replace`, when the booking date is in another month than before. */
      monthChange?: MonthChange;
      /** For `apply`: the amount changed and the parts stayed, so the transaction needs review. */
      backToReview?: boolean;
    }
  | { ok: false; reason: ResolveHeldRecordRefusal };

function monthOf(isoDate: string): Month {
  return isoDate.slice(0, 7);
}

function monthChange(from: string, to: string): MonthChange | undefined {
  return monthOf(from) === monthOf(to) ? undefined : { from: monthOf(from), to: monthOf(to) };
}

/** The known transaction a change of the bank is about, locked. */
async function lockKnownTransaction(tx: DbTransaction, id: TransactionId) {
  const [row] = await tx
    .select({
      bookingDate: transactions.bookingDate,
      operationDate: transactions.operationDate,
      amountMinor: transactions.amountMinor,
      description: transactions.description,
      counterpartyName: transactions.counterpartyName,
    })
    .from(transactions)
    .where(eq(transactions.id, id))
    .for("update");
  return row;
}

/**
 * Takes the decision `decision` about the transaction of a bank that waits as
 * `heldRecordId`, with its history entry, or gives why not; a refusal writes
 * nothing.
 */
export async function resolveHeldRecord(
  db: NodePgDatabase,
  input: ResolveHeldRecordInput,
): Promise<ResolveHeldRecordResult> {
  return db.transaction(async (tx): Promise<ResolveHeldRecordResult> => {
    const refuse = (reason: ResolveHeldRecordRefusal): ResolveHeldRecordResult => ({
      ok: false,
      reason,
    });
    const { decision } = input;

    // Read first without a lock, to know which transaction to lock before it.
    const [seen] = await tx
      .select({
        status: bankHeldRecords.status,
        reason: bankHeldRecords.reason,
        accountId: bankHeldRecords.accountId,
        existingTransactionId: bankHeldRecords.existingTransactionId,
      })
      .from(bankHeldRecords)
      .where(eq(bankHeldRecords.id, input.heldRecordId));
    if (seen === undefined) {
      return refuse("not-found");
    }
    if (seen.status !== "open") {
      return refuse("already-decided");
    }
    if (!ALLOWED_DECISIONS[seen.reason].includes(decision)) {
      return refuse("decision-not-allowed");
    }
    const existingId = seen.existingTransactionId;

    // The transaction the decision changes or deletes, locked first.
    let known: Awaited<ReturnType<typeof lockKnownTransaction>> | undefined;
    if (decision === "replace") {
      if (existingId === null) {
        return refuse("manual-gone");
      }
      const locked = await lockTransaction(tx, existingId, input.expectedVersion ?? "");
      if ("reason" in locked) {
        return refuse(locked.reason === "not-found" ? "manual-gone" : "stale");
      }
    } else if (decision === "apply") {
      known = existingId === null ? undefined : await lockKnownTransaction(tx, existingId);
      if (known === undefined) {
        return refuse("not-found");
      }
    }

    if (decision === "add" || decision === "replace") {
      // Kept until the transaction is in, so the account cannot go before it;
      // taken before the waiting row, as a merge of accounts locks the
      // accounts before it moves the waiting rows.
      await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.id, seen.accountId))
        .for("share");
    }

    const [held] = await tx
      .select()
      .from(bankHeldRecords)
      .where(eq(bankHeldRecords.id, input.heldRecordId))
      .for("update");
    if (held === undefined) {
      return refuse("not-found");
    }
    if (held.status !== "open") {
      return refuse("already-decided");
    }
    // Only a deletion or a merge of accounts changes these while the row is
    // open, and the locks above keep the transaction and the account there;
    // another value means the page is behind.
    if (held.existingTransactionId !== existingId || held.accountId !== seen.accountId) {
      return refuse("stale");
    }

    // Only an unreadable one has no amount, and it is only skipped.
    const heldAmount = held.amountMinor;
    if (heldAmount === null && decision !== "skip") {
      return refuse("decision-not-allowed");
    }
    const insertOne = async (
      amountMinor: bigint,
      carried?: CarriedSettings,
    ): Promise<TransactionId> => {
      const [bankAccount] = await tx
        .select({ connectionId: bankConnectionAccounts.connectionId })
        .from(bankConnectionAccounts)
        .where(eq(bankConnectionAccounts.id, held.connectionAccountId));
      const [id] = await insertBankTransactions(tx, [
        {
          accountId: held.accountId,
          connectionId: bankAccount.connectionId,
          connectionAccountId: held.connectionAccountId,
          firstSyncRunId: held.firstSeenRunId,
          entry: {
            entryHash: held.entryHash,
            bookingDate: held.bookingDate,
            operationDate: held.operationDate,
            amountMinor,
            description: held.description,
            counterpartyName: held.counterpartyName,
            metadata: held.metadata,
          },
          ...(carried === undefined ? {} : { carried }),
        },
      ]);
      return id;
    };

    if (decision === "add" || decision === "replace") {
      const alreadyKnown = await findKnownEntries(tx, held.accountId, [held.entryHash]);
      if (alreadyKnown.has(held.entryHash)) {
        return refuse("already-known");
      }
    }

    const base = {
      heldRecordId: held.id,
      reason: held.reason,
      decision,
      accountId: held.accountId,
    };
    const entries: NewHistoryEntry[] = [];
    let result: Extract<ResolveHeldRecordResult, { ok: true }>;

    if (decision === "replace" && existingId !== null && heldAmount !== null) {
      const snapshot = await deletedTransactionSnapshot(tx, existingId);
      // The one added by hand must still be the same operation: changed to
      // another amount or moved to another account since the download, it no
      // longer is, and its parts would not fit the amount of the bank.
      if (
        snapshot === null ||
        snapshot.origin !== "manual" ||
        snapshot.details.amountMinor !== held.amountMinor ||
        snapshot.details.accountId !== held.accountId
      ) {
        return refuse("manual-gone");
      }
      const [manual] = await tx
        .select({
          comment: transactions.comment,
          personOverrideId: transactions.personOverrideId,
          reportingScopeOverride: transactions.reportingScopeOverride,
        })
        .from(transactions)
        .where(eq(transactions.id, existingId));
      const transactionId = await insertOne(
        heldAmount,
        manual ?? { comment: null, personOverrideId: null, reportingScopeOverride: null },
      );
      const { parts } = snapshot.details;
      if (parts.length > 0) {
        await tx.insert(transactionParts).values(parts.map((part) => ({ transactionId, ...part })));
      }
      // The occurrence the transaction by hand paid stays paid, by its copy.
      const movedMatch = await moveTransactionOccurrences(tx, {
        fromId: existingId,
        toId: transactionId,
      });
      const movedTags = await moveTransactionTags(tx, {
        fromId: existingId,
        toId: transactionId,
      });
      await tx.delete(transactions).where(eq(transactions.id, existingId));
      const batchId = await newHistoryBatchId(tx);
      // The deletion broke no match and took no tag: they moved to the copy.
      const deleted = { ...snapshot.details };
      delete deleted.fixedPlanMatch;
      delete deleted.tagIds;
      entries.push(
        {
          kind: "bank_record_resolved",
          source: "manual",
          transactionId,
          batchId,
          details: {
            ...base,
            replacedTransactionId: existingId,
            parts: { before: [], after: parts },
          },
        },
        {
          kind: "transaction_deleted",
          source: "manual",
          transactionId: existingId,
          batchId,
          details: deleted,
        },
      );
      if (movedMatch !== null) {
        const { transactionId: paidBy, ...details } = movedMatch;
        entries.push({
          kind: "fixed_occurrence_matched",
          source: "manual",
          transactionId: paidBy,
          batchId,
          details,
        });
      }
      if (movedTags.length > 0) {
        entries.push({
          kind: "transaction_tags_changed",
          source: "manual",
          transactionId,
          batchId,
          details: { added: movedTags, removed: [] },
        });
      }
      const moved = monthChange(snapshot.details.bookingDate, held.bookingDate);
      result = { ok: true, transactionId, ...(moved === undefined ? {} : { monthChange: moved }) };
    } else if (decision === "add" && heldAmount !== null) {
      const transactionId = await insertOne(heldAmount);
      entries.push({ kind: "bank_record_resolved", source: "manual", transactionId, details: base });
      result = { ok: true, transactionId };
    } else if (decision === "apply" && known !== undefined && existingId !== null && heldAmount !== null) {
      const counterpartyName = held.counterpartyName ?? known.counterpartyName;
      const amountChanged = known.amountMinor !== heldAmount;
      const dateChanged = known.bookingDate !== held.bookingDate;
      const change: NonNullable<HistoryDetails<"bank_record_resolved">["change"]> = {
        before: {
          ...(dateChanged ? { bookingDate: known.bookingDate } : {}),
          ...(amountChanged ? { amountMinor: known.amountMinor } : {}),
        },
        after: {
          ...(dateChanged ? { bookingDate: held.bookingDate } : {}),
          ...(amountChanged ? { amountMinor: heldAmount } : {}),
        },
        descriptionChanged: known.description !== held.description,
        counterpartyChanged: known.counterpartyName !== counterpartyName,
      };
      const changed =
        amountChanged ||
        dateChanged ||
        change.descriptionChanged ||
        change.counterpartyChanged ||
        known.operationDate !== held.operationDate;
      if (changed) {
        await tx
          .update(transactions)
          .set({
            bookingDate: held.bookingDate,
            operationDate: held.operationDate,
            amountMinor: heldAmount,
            description: held.description,
            counterpartyName,
            updatedAt: NEXT_VERSION,
          })
          .where(eq(transactions.id, existingId));
      }
      const [parts] = await tx
        .select({ count: count() })
        .from(transactionParts)
        .where(eq(transactionParts.transactionId, existingId));
      entries.push({
        kind: "bank_record_resolved",
        source: "manual",
        transactionId: existingId,
        details: { ...base, change },
      });
      const moved = monthChange(known.bookingDate, held.bookingDate);
      result = {
        ok: true,
        transactionId: existingId,
        ...(moved === undefined ? {} : { monthChange: moved }),
        ...(amountChanged && parts.count > 0 ? { backToReview: true } : {}),
      };
    } else {
      // `skip` and `keep`: the transaction it was compared with, if any,
      // stays as it is; an uncertain or unreadable one was compared with none.
      const transactionId =
        held.reason === "uncertain" || held.reason === "unreadable" ? null : existingId;
      entries.push({ kind: "bank_record_resolved", source: "manual", transactionId, details: base });
      result = { ok: true, ...(transactionId === null ? {} : { transactionId }) };
    }

    await tx
      .update(bankHeldRecords)
      .set({
        status: decision === "skip" || decision === "keep" ? "rejected" : "accepted",
        decidedAt: input.now,
      })
      .where(eq(bankHeldRecords.id, held.id));
    await appendHistoryEntries(tx, entries);
    return result;
  });
}
