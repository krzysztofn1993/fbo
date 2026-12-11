// The decisions about many suggestions of categories at once, from the
// confirmation page the bar of the transaction list leads to: the current
// pending suggestions of the transactions chosen on its page, or of every
// transaction of its filters, approved or rejected together, all or none.
//
// An approval of many is the approval of each suggestion alone
// (`approveCategoryInTx`, with the source `manual` and the source of its
// suggestion in the entry), one history entry per transaction, all with one
// batch ID the database gives when two or more transactions are approved; one
// transaction alone gets no batch. A rejection of many changes no financial
// data and records no decision, as a rejection of one.
//
// Locks follow the order of every write of transactions: the transactions of
// the set first, in one statement by ascending ID (`FOR UPDATE` for an
// approval; `FOR NO KEY UPDATE` for a rejection, which changes no transaction
// but keeps a run of the suggestions and an approval out), then the categories
// of the targets (`lockPartCategories`, `FOR KEY SHARE`, by ascending ID),
// then the suggestion rows (`FOR UPDATE`, by ascending ID), the last lock.
// Under the locks the set is counted again: the confirmation page counted it
// when it was shown and the form sends that count back, and a set that grew
// or shrank in between (a suggestion decided, rejected or made stale in
// another tab, a new one in the filters) is refused as `count-changed`. Every
// target is checked before the first write, so a refusal writes nothing.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { labelKey } from "../catalog/labels.ts";
import { categorySuggestions, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { uuidIn } from "../db/uuid-any.ts";
import { newHistoryBatchId } from "../history/write.ts";
import type { CategoryId, CategorySuggestionId, TransactionId } from "../ids.ts";
import { approveCategoryInTx } from "../transactions/classification-write.ts";
import type { ReportingClass } from "../transactions/filters.ts";
import { MOVE_SELECTION_LIMIT, type MoveSelection } from "../transactions/move-selection.ts";
import { lockPartCategories, partCategoryLabel } from "../transactions/part-category.ts";
import { pendingSuggestionTransactionIds } from "./bulk-queries.ts";
import type { SuggestionSource } from "./sources.ts";
import { isCurrentSuggestion } from "./suggestion-sql.ts";

export type SuggestionDecisionInput = {
  /** The transactions chosen by ID (at most `MOVE_SELECTION_LIMIT`), or every one of the filters. */
  selection: MoveSelection;
  /** The number of transactions with a pending suggestion the confirmation showed. */
  expectedCount: number;
};

/**
 * Why a decision about many suggestions wrote nothing: no transaction with a
 * pending suggestion chosen, more IDs than one page of the list, or a set of
 * another size than the confirmation showed.
 */
export type SuggestionSelectionRefusal = "nothing-selected" | "too-many" | "count-changed";

export type ApproveSuggestionsResult =
  | { ok: true; approved: number }
  | { ok: false; reason: SuggestionSelectionRefusal }
  /** `count` suggestions whose category no longer takes their target. */
  | { ok: false; reason: "category-changed"; count: number };

export type RejectSuggestionsResult =
  { ok: true; rejected: number } | { ok: false; reason: SuggestionSelectionRefusal };

/** A current pending suggestion read under the lock of its transaction. */
type LockedSuggestion = {
  id: CategorySuggestionId;
  transactionId: TransactionId;
  transactionVersion: string;
  source: SuggestionSource;
  categoryId: CategoryId;
  label: string | null;
  reportingClass: ReportingClass;
};

/** Same members, both ascending. */
function sameIds(a: readonly TransactionId[], b: readonly TransactionId[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * Locks the transactions of the selection that have a current pending
 * suggestion, in one statement by ascending ID with the lock `strength`,
 * counts the set again under the locks and reads their suggestions, ordered
 * by transaction. Gives the refusal instead when the selection is empty or
 * too long, or the set is not the one of `expectedCount` any more.
 */
async function lockPendingSelection(
  tx: DbTransaction,
  { selection, expectedCount }: SuggestionDecisionInput,
  strength: "update" | "no key update",
): Promise<LockedSuggestion[] | SuggestionSelectionRefusal> {
  if ("ids" in selection) {
    if (selection.ids.length === 0) {
      return "nothing-selected";
    }
    if (selection.ids.length > MOVE_SELECTION_LIMIT) {
      return "too-many";
    }
  }
  const chosen = await pendingSuggestionTransactionIds(tx, selection);
  if (chosen.length > 0) {
    await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(uuidIn(transactions.id, chosen))
      .orderBy(asc(transactions.id))
      .for(strength);
  }
  // A new statement sees what was committed while it waited: under the locks
  // no write changes the parts, the version or the suggestion of these
  // transactions, and a transaction that joined the set is counted here.
  const again = await pendingSuggestionTransactionIds(tx, selection);
  if (!sameIds(chosen, again) || again.length !== expectedCount) {
    return "count-changed";
  }
  if (again.length === 0) {
    return "nothing-selected";
  }
  const rows = await tx
    .select({
      id: categorySuggestions.id,
      transactionId: categorySuggestions.transactionId,
      transactionVersion: categorySuggestions.transactionVersion,
      source: categorySuggestions.source,
      categoryId: categorySuggestions.categoryId,
      label: categorySuggestions.label,
      reportingClass: categorySuggestions.reportingClass,
    })
    .from(categorySuggestions)
    .innerJoin(transactions, eq(transactions.id, categorySuggestions.transactionId))
    .where(
      and(
        uuidIn(transactions.id, again),
        isCurrentSuggestion,
        eq(categorySuggestions.status, "pending"),
      ),
    )
    .orderBy(asc(categorySuggestions.transactionId));
  return rows.map((row) => {
    if (row.categoryId === null || row.reportingClass === null) {
      // A pending suggestion always has a target (`category_suggestions_target_check`).
      throw new Error("A pending suggestion has no target.");
    }
    return {
      id: row.id,
      transactionId: row.transactionId,
      transactionVersion: row.transactionVersion,
      source: row.source,
      categoryId: row.categoryId,
      label: row.label,
      reportingClass: row.reportingClass,
    };
  });
}

/** Locks the suggestion rows by ascending ID: the last lock of the write. */
async function lockSuggestionRows(
  tx: DbTransaction,
  suggestions: readonly LockedSuggestion[],
): Promise<void> {
  await tx
    .select({ id: categorySuggestions.id })
    .from(categorySuggestions)
    .where(
      uuidIn(
        categorySuggestions.id,
        suggestions.map((suggestion) => suggestion.id),
      ),
    )
    .orderBy(asc(categorySuggestions.id))
    .for("update");
}

/**
 * How many of the suggestions their category no longer takes: gone, with
 * subcategories now, or not taking their label (`partCategoryLabel`, which
 * the approval checks again), or with its labels turned off, which would drop
 * their label. Each category and label is checked once.
 */
async function countUnavailableTargets(
  tx: DbTransaction,
  suggestions: readonly LockedSuggestion[],
): Promise<number> {
  await lockPartCategories(
    tx,
    suggestions.map((suggestion) => suggestion.categoryId),
  );
  const available = new Map<string, boolean>();
  let unavailable = 0;
  for (const suggestion of suggestions) {
    const key = `${suggestion.categoryId}\u0000${suggestion.label === null ? "" : labelKey(suggestion.label)}`;
    let fits = available.get(key);
    if (fits === undefined) {
      const category = await partCategoryLabel(tx, suggestion.categoryId, suggestion.label);
      fits = category.ok && (suggestion.label === null || category.label !== null);
      available.set(key, fits);
    }
    if (!fits) {
      unavailable += 1;
    }
  }
  return unavailable;
}

/**
 * Approves the current pending suggestions of the transactions of the
 * selection when there are exactly `expectedCount` of them: each transaction
 * gets one approved part for its whole amount in the target of its
 * suggestion, with one history entry of the source `manual` naming the source
 * of the suggestion, and the entries share a batch when two or more are
 * approved. Refused, writing nothing: an empty selection, more IDs than one
 * page, a set of another size (`count-changed`), and any suggestion whose
 * category no longer takes its target (`category-changed`, with how many).
 */
export async function approveCategorySuggestions(
  db: NodePgDatabase,
  input: SuggestionDecisionInput,
): Promise<ApproveSuggestionsResult> {
  return db.transaction(async (tx): Promise<ApproveSuggestionsResult> => {
    // 1. The transactions, locked, and their suggestions.
    const suggestions = await lockPendingSelection(tx, input, "update");
    if (!Array.isArray(suggestions)) {
      return { ok: false, reason: suggestions };
    }

    // 2. The categories, locked, and every target checked before the first write.
    const unavailable = await countUnavailableTargets(tx, suggestions);
    if (unavailable > 0) {
      return { ok: false, reason: "category-changed", count: unavailable };
    }

    // 3. The suggestion rows, the last lock.
    await lockSuggestionRows(tx, suggestions);

    // 4. The approvals, by ascending transaction ID. A transaction with a
    // current suggestion has no parts, so each approval changes it.
    const batchId = suggestions.length >= 2 ? await newHistoryBatchId(tx) : null;
    for (const suggestion of suggestions) {
      const result = await approveCategoryInTx(
        tx,
        {
          transactionId: suggestion.transactionId,
          version: suggestion.transactionVersion,
          categoryId: suggestion.categoryId,
          label: suggestion.label,
          reportingClass: suggestion.reportingClass,
        },
        { source: "manual", batchId, suggestion: { source: suggestion.source } },
      );
      if (!result.ok || !result.changed) {
        // Checked above under the same locks, so this is a bug: roll back.
        throw new Error(
          `A suggestion was not approved with the others: ${result.ok ? "no change" : result.reason}.`,
        );
      }
    }
    return { ok: true, approved: suggestions.length };
  });
}

/**
 * Rejects the current pending suggestions of the transactions of the
 * selection when there are exactly `expectedCount` of them: each becomes
 * `rejected`, and no later run gives the same suggestion again. Writes no
 * financial data and no history entry. Refused, writing nothing, like an
 * approval of many for its selection.
 */
export async function rejectCategorySuggestions(
  db: NodePgDatabase,
  input: SuggestionDecisionInput,
): Promise<RejectSuggestionsResult> {
  return db.transaction(async (tx): Promise<RejectSuggestionsResult> => {
    const suggestions = await lockPendingSelection(tx, input, "no key update");
    if (!Array.isArray(suggestions)) {
      return { ok: false, reason: suggestions };
    }
    await lockSuggestionRows(tx, suggestions);
    await tx
      .update(categorySuggestions)
      .set({ status: "rejected", decidedAt: sql`now()` })
      .where(
        and(
          uuidIn(
            categorySuggestions.id,
            suggestions.map((suggestion) => suggestion.id),
          ),
          eq(categorySuggestions.status, "pending"),
        ),
      );
    return { ok: true, rejected: suggestions.length };
  });
}
