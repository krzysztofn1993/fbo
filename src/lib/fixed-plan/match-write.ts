// Writes the matches of occurrences of fixed items of the plan to
// transactions: a match the user confirmed, a match undone, and a candidate
// turned down. Each runs in one database transaction with one entry in the
// history of decisions, area "Planowanie", whose transaction is the
// transaction matched, undone or turned down, about the item and the
// category of the occurrence: `fixed_occurrence_matched`,
// `fixed_occurrence_unmatched`, `fixed_candidate_dismissed`.
//
// A match is written only when the user confirms it, and only to a candidate
// of the occurrence (`matching.ts`, checked again here under the locks): a
// transaction of the currency and direction of the item, booked at most 14
// days from the due date, matched to no other occurrence and not turned down
// for this one. One transaction pays one occurrence, and one occurrence is
// paid by one transaction; an occurrence skipped is not matched. The match
// freezes what the occurrence planned (its amount, category, label and
// reporting class), so a later change of the terms leaves it as it was. It
// changes no total: the transaction counts in the execution by its parts, as
// every transaction does. Allowed in a past month too.
//
// The row of the occurrence (`fixed_plan_occurrences`) is the parent of its
// match and of its turned-down candidates: a write adds it when it is
// missing, and an undone match deletes it when nothing else stays in it (no
// skip, no other amount, no turned-down candidate).
//
// A transaction deleted takes its match and its turned-down candidacies with
// it; `releaseTransactionOccurrences`, which the deletion calls first, also
// deletes the rows of their occurrences that are left with nothing in them.
//
// Locks, in the order of the other writes: the category of the terms of the
// month (`FOR KEY SHARE`), the item (`FOR UPDATE`, as the decisions about
// occurrences take it, neither comparing nor moving its version), then the
// transaction (`FOR NO KEY UPDATE`, so two matches of one transaction wait
// for each other and the second sees it taken).
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, count, eq, inArray, notExists, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  fixedPlanDismissedCandidates,
  fixedPlanItems,
  fixedPlanMatches,
  fixedPlanOccurrences,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { FixedOccurrenceMatchDetails } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { FixedPlanItemId, TransactionId } from "../ids.ts";
import { lockPartCategories } from "../transactions/part-category.ts";
import {
  type MatchableOccurrence,
  matchCandidates,
  readMatchableOccurrence,
} from "./matching.ts";

export type OccurrenceRef = {
  itemId: FixedPlanItemId;
  /** `YYYY-MM-DD`, a due date of the item. */
  dueDate: string;
};

export type ConfirmMatchInput = OccurrenceRef & { transactionId: TransactionId };

/**
 * Why a match is refused: the item gone or the date no due date of it
 * (`not-found`), the occurrence skipped or already paid, the transaction
 * paying another occurrence (`transaction-taken`), or no candidate of this
 * one (gone, of another currency or direction, outside the window, or turned
 * down for it).
 */
export type ConfirmMatchRefusal =
  | "not-found"
  | "skipped"
  | "already-matched"
  | "transaction-taken"
  | "not-candidate";

export type ConfirmMatchResult = { ok: true } | { ok: false; reason: ConfirmMatchRefusal };

export type UndoMatchInput = OccurrenceRef & {
  /** The transaction the page showed as the match; another one there is not undone. */
  transactionId?: TransactionId;
};

export type UndoMatchResult = { ok: true } | { ok: false; reason: "not-found" | "not-matched" };

export type DismissCandidateInput = OccurrenceRef & { transactionId: TransactionId };

export type DismissCandidateResult =
  | { ok: true; changed: boolean }
  | { ok: false; reason: "not-found" | "matched" | "not-candidate" };

/**
 * The occurrence locked for a write: the category of the terms of its month
 * first, then the item; null when the item is gone or the date is no due
 * date of it.
 */
async function lockOccurrence(
  tx: DbTransaction,
  ref: OccurrenceRef,
): Promise<MatchableOccurrence | null> {
  const before = await readMatchableOccurrence(tx, ref);
  if (before === null) {
    return null;
  }
  await lockPartCategories(tx, [before.target.categoryId]);
  const [item] = await tx
    .select({ id: fixedPlanItems.id })
    .from(fixedPlanItems)
    .where(eq(fixedPlanItems.id, ref.itemId))
    .for("update");
  if (item === undefined) {
    return null;
  }
  // Read again under the lock: the terms may have changed while it waited.
  const locked = await readMatchableOccurrence(tx, ref);
  if (locked !== null && locked.target.categoryId !== before.target.categoryId) {
    await lockPartCategories(tx, [locked.target.categoryId]);
  }
  return locked;
}

/** The row of the occurrence, added when it is missing, with no skip and no other amount. */
async function ensureOccurrenceRow(tx: DbTransaction, ref: OccurrenceRef): Promise<void> {
  await tx
    .insert(fixedPlanOccurrences)
    .values({ itemId: ref.itemId, dueDate: ref.dueDate })
    .onConflictDoNothing({ target: [fixedPlanOccurrences.itemId, fixedPlanOccurrences.dueDate] });
}

/**
 * Matches the occurrence of the item `itemId` due on `dueDate` to the
 * transaction `transactionId`, which the user confirmed, freezing what the
 * occurrence plans, and appends `fixed_occurrence_matched`. Refused, writing
 * nothing, as `ConfirmMatchRefusal` says.
 */
export async function confirmMatch(
  db: NodePgDatabase,
  input: ConfirmMatchInput,
): Promise<ConfirmMatchResult> {
  return db.transaction(async (tx): Promise<ConfirmMatchResult> => {
    const occurrence = await lockOccurrence(tx, input);
    if (occurrence === null) {
      return { ok: false, reason: "not-found" };
    }
    if (occurrence.skipped) {
      return { ok: false, reason: "skipped" };
    }
    if (occurrence.matchedTransactionId !== null) {
      return { ok: false, reason: "already-matched" };
    }
    const [transaction] = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.id, input.transactionId))
      .for("no key update");
    if (transaction === undefined) {
      return { ok: false, reason: "not-candidate" };
    }
    // Read after the lock, in a statement of its own: a confirmation of the
    // same transaction for another occurrence that held the lock is seen.
    const [taken] = await tx
      .select({ itemId: fixedPlanMatches.itemId })
      .from(fixedPlanMatches)
      .where(eq(fixedPlanMatches.transactionId, input.transactionId));
    if (taken !== undefined) {
      return { ok: false, reason: "transaction-taken" };
    }
    const candidates = await matchCandidates(tx, input);
    if (!candidates.some((candidate) => candidate.id === input.transactionId)) {
      return { ok: false, reason: "not-candidate" };
    }

    const { target } = occurrence;
    const resolved = {
      amountMinor: target.amountMinor,
      categoryId: target.categoryId,
      label: target.label,
      reportingClass: occurrence.reportingClass,
    };
    await ensureOccurrenceRow(tx, input);
    await tx.insert(fixedPlanMatches).values({
      itemId: input.itemId,
      dueDate: input.dueDate,
      transactionId: input.transactionId,
      resolvedAmountMinor: resolved.amountMinor,
      resolvedCategoryId: resolved.categoryId,
      resolvedLabel: resolved.label,
      resolvedReportingClass: resolved.reportingClass,
    });
    await appendHistoryEntry(tx, {
      kind: "fixed_occurrence_matched",
      source: "manual",
      transactionId: input.transactionId,
      details: {
        itemId: input.itemId,
        dueDate: input.dueDate,
        currency: target.currency,
        resolved,
      },
    });
    return { ok: true };
  });
}

/**
 * Undoes the match of the occurrence of the item `itemId` due on `dueDate`
 * (of the transaction `transactionId`, when given), so it is expected again,
 * or overdue, and appends `fixed_occurrence_unmatched` with what the match
 * froze. The row of the occurrence goes too when nothing else stays in it.
 * Refused, writing nothing, for an item that is gone (`not-found`) and an
 * occurrence that is not matched, or matched to another transaction
 * (`not-matched`).
 */
export async function undoMatch(
  db: NodePgDatabase,
  input: UndoMatchInput,
): Promise<UndoMatchResult> {
  return db.transaction(async (tx): Promise<UndoMatchResult> => {
    const [item] = await tx
      .select({ currency: fixedPlanItems.currency })
      .from(fixedPlanItems)
      .where(eq(fixedPlanItems.id, input.itemId))
      .for("update");
    if (item === undefined) {
      return { ok: false, reason: "not-found" };
    }
    const where = and(
      eq(fixedPlanMatches.itemId, input.itemId),
      eq(fixedPlanMatches.dueDate, input.dueDate),
    );
    const [match] = await tx
      .select({
        transactionId: fixedPlanMatches.transactionId,
        amountMinor: fixedPlanMatches.resolvedAmountMinor,
        categoryId: fixedPlanMatches.resolvedCategoryId,
        label: fixedPlanMatches.resolvedLabel,
        reportingClass: fixedPlanMatches.resolvedReportingClass,
      })
      .from(fixedPlanMatches)
      .where(where);
    if (
      match === undefined ||
      (input.transactionId !== undefined && match.transactionId !== input.transactionId)
    ) {
      return { ok: false, reason: "not-matched" };
    }

    await tx.delete(fixedPlanMatches).where(where);
    const [dismissed] = await tx
      .select({ rows: count() })
      .from(fixedPlanDismissedCandidates)
      .where(
        and(
          eq(fixedPlanDismissedCandidates.itemId, input.itemId),
          eq(fixedPlanDismissedCandidates.dueDate, input.dueDate),
        ),
      );
    if (dismissed.rows === 0) {
      await tx
        .delete(fixedPlanOccurrences)
        .where(
          and(
            eq(fixedPlanOccurrences.itemId, input.itemId),
            eq(fixedPlanOccurrences.dueDate, input.dueDate),
            eq(fixedPlanOccurrences.skipped, false),
            sql`${fixedPlanOccurrences.amountOverrideMinor} IS NULL`,
          ),
        );
    }
    const { transactionId, ...resolved } = match;
    await appendHistoryEntry(tx, {
      kind: "fixed_occurrence_unmatched",
      source: "manual",
      transactionId,
      details: {
        itemId: input.itemId,
        dueDate: input.dueDate,
        currency: item.currency,
        resolved,
      },
    });
    return { ok: true };
  });
}

/**
 * Turns down the transaction `transactionId` as the match of the occurrence
 * of the item `itemId` due on `dueDate`, so it is no longer suggested for it,
 * and appends `fixed_candidate_dismissed` (`changed: false`, writing nothing,
 * when it was turned down already). Refused, writing nothing, for an item
 * that is gone or a date that is no due date of it (`not-found`), an
 * occurrence matched already (`matched`) and a transaction that is no
 * candidate of it (also any of a skipped occurrence, which offers none).
 */
export async function dismissCandidate(
  db: NodePgDatabase,
  input: DismissCandidateInput,
): Promise<DismissCandidateResult> {
  return db.transaction(async (tx): Promise<DismissCandidateResult> => {
    const occurrence = await lockOccurrence(tx, input);
    if (occurrence === null) {
      return { ok: false, reason: "not-found" };
    }
    if (occurrence.matchedTransactionId !== null) {
      return { ok: false, reason: "matched" };
    }
    const [already] = await tx
      .select({ rows: count() })
      .from(fixedPlanDismissedCandidates)
      .where(
        and(
          eq(fixedPlanDismissedCandidates.itemId, input.itemId),
          eq(fixedPlanDismissedCandidates.dueDate, input.dueDate),
          eq(fixedPlanDismissedCandidates.transactionId, input.transactionId),
        ),
      );
    if (already.rows > 0) {
      return { ok: true, changed: false };
    }
    // A skipped occurrence offers no candidates, so none is turned down there.
    const candidates = await matchCandidates(tx, input);
    if (!candidates.some((each) => each.id === input.transactionId)) {
      return { ok: false, reason: "not-candidate" };
    }

    await ensureOccurrenceRow(tx, input);
    await tx.insert(fixedPlanDismissedCandidates).values({
      itemId: input.itemId,
      dueDate: input.dueDate,
      transactionId: input.transactionId,
    });
    await appendHistoryEntry(tx, {
      kind: "fixed_candidate_dismissed",
      source: "manual",
      transactionId: input.transactionId,
      details: {
        itemId: input.itemId,
        dueDate: input.dueDate,
        categoryId: occurrence.target.categoryId,
      },
    });
    return { ok: true, changed: true };
  });
}

/**
 * Moves the match and the turned-down candidacies of the transaction
 * `fromId` to the transaction `toId`, inside the write that replaces a
 * transaction added by hand with its copy from the bank (`toId` new, so it
 * has none of its own): the occurrence stays paid, by the copy. Gives the
 * match it moved with what the match froze and the currency of its item, for
 * the entry of that write, or null for a transaction without a match.
 */
export async function moveTransactionOccurrences(
  tx: DbTransaction,
  { fromId, toId }: { fromId: TransactionId; toId: TransactionId },
): Promise<(FixedOccurrenceMatchDetails & { transactionId: TransactionId }) | null> {
  const [moved] = await tx
    .update(fixedPlanMatches)
    .set({ transactionId: toId })
    .where(eq(fixedPlanMatches.transactionId, fromId))
    .returning({
      itemId: fixedPlanMatches.itemId,
      dueDate: fixedPlanMatches.dueDate,
      amountMinor: fixedPlanMatches.resolvedAmountMinor,
      categoryId: fixedPlanMatches.resolvedCategoryId,
      label: fixedPlanMatches.resolvedLabel,
      reportingClass: fixedPlanMatches.resolvedReportingClass,
    });
  await tx
    .update(fixedPlanDismissedCandidates)
    .set({ transactionId: toId })
    .where(eq(fixedPlanDismissedCandidates.transactionId, fromId));
  if (moved === undefined) {
    return null;
  }
  const [item] = await tx
    .select({ currency: fixedPlanItems.currency })
    .from(fixedPlanItems)
    .where(eq(fixedPlanItems.id, moved.itemId));
  return {
    transactionId: toId,
    itemId: moved.itemId,
    dueDate: moved.dueDate,
    currency: item.currency,
    resolved: {
      amountMinor: moved.amountMinor,
      categoryId: moved.categoryId,
      label: moved.label,
      reportingClass: moved.reportingClass,
    },
  };
}

/**
 * Deletes the match of the transaction `transactionId` and the candidacies
 * turned down of it, and the rows of their occurrences left with nothing in
 * them (no skip, no other amount, no match, no other turned-down candidate),
 * inside the write that deletes the transaction, which records the match it
 * broke in its own entry (`transaction_deleted`). Gives the occurrences it
 * touched.
 */
export async function releaseTransactionOccurrences(
  tx: DbTransaction,
  transactionId: TransactionId,
): Promise<OccurrenceRef[]> {
  const matched = await tx
    .delete(fixedPlanMatches)
    .where(eq(fixedPlanMatches.transactionId, transactionId))
    .returning({ itemId: fixedPlanMatches.itemId, dueDate: fixedPlanMatches.dueDate });
  const dismissed = await tx
    .delete(fixedPlanDismissedCandidates)
    .where(eq(fixedPlanDismissedCandidates.transactionId, transactionId))
    .returning({
      itemId: fixedPlanDismissedCandidates.itemId,
      dueDate: fixedPlanDismissedCandidates.dueDate,
    });
  const touched = [...matched, ...dismissed];
  if (touched.length === 0) {
    return [];
  }
  const itemIds = [...new Set(touched.map((ref) => ref.itemId))];
  await tx.delete(fixedPlanOccurrences).where(
    and(
      inArray(fixedPlanOccurrences.itemId, itemIds),
      or(
        ...touched.map((ref) =>
          and(
            eq(fixedPlanOccurrences.itemId, ref.itemId),
            eq(fixedPlanOccurrences.dueDate, ref.dueDate),
          ),
        ),
      ),
      eq(fixedPlanOccurrences.skipped, false),
      sql`${fixedPlanOccurrences.amountOverrideMinor} IS NULL`,
      notExists(
        tx
          .select({ one: sql`1` })
          .from(fixedPlanMatches)
          .where(
            and(
              eq(fixedPlanMatches.itemId, fixedPlanOccurrences.itemId),
              eq(fixedPlanMatches.dueDate, fixedPlanOccurrences.dueDate),
            ),
          ),
      ),
      notExists(
        tx
          .select({ one: sql`1` })
          .from(fixedPlanDismissedCandidates)
          .where(
            and(
              eq(fixedPlanDismissedCandidates.itemId, fixedPlanOccurrences.itemId),
              eq(fixedPlanDismissedCandidates.dueDate, fixedPlanOccurrences.dueDate),
            ),
          ),
      ),
    ),
  );
  return touched;
}
