// Writes what was decided about one occurrence of a fixed item of the plan,
// by its due date: skipped in its month, planned there with another amount,
// or put back to the terms. One database transaction with one
// `fixed_occurrence_set` entry in the history of decisions (area
// "Planowanie"), about the item and the category and account of the terms of
// the month of the occurrence.
//
// Allowed in a past month too, on purpose: a skip or another amount of a past
// occurrence changes the plan of that month. An occurrence matched to a
// transaction is paid: it is neither skipped nor given another amount until
// its match is undone (`matched`). A row of `fixed_plan_occurrences` exists
// only while it records something: a write that would leave it without a
// skip, another amount and a turned-down candidate (`match-write.ts`) deletes
// it. Another amount equal to that of the terms is kept as it is: it pins the
// amount of the occurrence, so a later change of the terms leaves it. A write
// that changes nothing writes nothing.
//
// The item is locked (`FOR UPDATE`), so a change of its schedule or its end,
// which counts and deletes these rows, waits for it; a decision about an
// occurrence neither compares nor moves the version of the item.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, count, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  fixedPlanDismissedCandidates,
  fixedPlanItems,
  fixedPlanItemTerms,
  fixedPlanMatches,
  fixedPlanOccurrences,
} from "../db/schema.ts";
import type { FixedOccurrenceState } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { FixedPlanItemId } from "../ids.ts";
import { termFor } from "./occurrences.ts";
import { isDueDate, monthOfDate } from "./recurrence.ts";
import { isFixedAmount, isIsoDate } from "./rules.ts";

/** What to decide about an occurrence. */
export type OccurrenceChange = { skip: true } | { amountMinor: bigint } | { reset: true };

export type SetOccurrenceInput = {
  itemId: FixedPlanItemId;
  /** `YYYY-MM-DD`, a due date of the item. */
  dueDate: string;
  change: OccurrenceChange;
};

export type SetOccurrenceResult =
  | { ok: true; changed: boolean }
  | { ok: false; reason: "not-found" | "not-due-date" | "amount-invalid" | "matched" };

function sameState(a: FixedOccurrenceState, b: FixedOccurrenceState): boolean {
  return a.skipped === b.skipped && a.amountMinor === b.amountMinor;
}

/**
 * Skips the occurrence of the item on `dueDate`, gives it another amount, or
 * puts it back to the terms, and appends `fixed_occurrence_set` when that
 * changed it. Refused for an item that is gone, a date that is not a due
 * date of the item (`not-due-date`), an occurrence matched to a transaction
 * (`matched`) and an amount the item cannot plan; a refusal writes nothing.
 */
export async function setOccurrence(
  db: NodePgDatabase,
  input: SetOccurrenceInput,
): Promise<SetOccurrenceResult> {
  return db.transaction(async (tx): Promise<SetOccurrenceResult> => {
    const [item] = await tx
      .select({
        currency: fixedPlanItems.currency,
        frequency: fixedPlanItems.frequency,
        interval: fixedPlanItems.interval,
        startDate: fixedPlanItems.startDate,
        endDate: fixedPlanItems.endDate,
      })
      .from(fixedPlanItems)
      .where(eq(fixedPlanItems.id, input.itemId))
      .for("update");
    if (item === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (!isIsoDate(input.dueDate) || !isDueDate(item, input.dueDate)) {
      return { ok: false, reason: "not-due-date" };
    }
    const { change } = input;
    if ("amountMinor" in change && !isFixedAmount(change.amountMinor)) {
      return { ok: false, reason: "amount-invalid" };
    }

    const terms = termFor(
      await tx
        .select({
          effectiveFrom: fixedPlanItemTerms.effectiveFrom,
          amountMinor: fixedPlanItemTerms.amountMinor,
          categoryId: fixedPlanItemTerms.categoryId,
          accountId: fixedPlanItemTerms.accountId,
        })
        .from(fixedPlanItemTerms)
        .where(eq(fixedPlanItemTerms.itemId, input.itemId)),
      monthOfDate(input.dueDate),
    );
    if (terms === null) {
      // Every due date falls in a month with terms; one without is gone data.
      return { ok: false, reason: "not-found" };
    }
    const where = and(
      eq(fixedPlanOccurrences.itemId, input.itemId),
      eq(fixedPlanOccurrences.dueDate, input.dueDate),
    );
    const [row] = await tx
      .select({
        skipped: fixedPlanOccurrences.skipped,
        amountMinor: fixedPlanOccurrences.amountOverrideMinor,
      })
      .from(fixedPlanOccurrences)
      .where(where);
    const [match] = await tx
      .select({ rows: count() })
      .from(fixedPlanMatches)
      .where(
        and(
          eq(fixedPlanMatches.itemId, input.itemId),
          eq(fixedPlanMatches.dueDate, input.dueDate),
        ),
      );
    if (match.rows > 0) {
      return { ok: false, reason: "matched" };
    }
    const before: FixedOccurrenceState = row ?? { skipped: false, amountMinor: null };
    const after: FixedOccurrenceState =
      "skip" in change
        ? { skipped: true, amountMinor: null }
        : "amountMinor" in change
          ? { skipped: false, amountMinor: change.amountMinor }
          : { skipped: false, amountMinor: null };
    if (sameState(before, after)) {
      return { ok: true, changed: false };
    }

    const [dismissed] = await tx
      .select({ rows: count() })
      .from(fixedPlanDismissedCandidates)
      .where(
        and(
          eq(fixedPlanDismissedCandidates.itemId, input.itemId),
          eq(fixedPlanDismissedCandidates.dueDate, input.dueDate),
        ),
      );
    if (!after.skipped && after.amountMinor === null && dismissed.rows === 0) {
      await tx.delete(fixedPlanOccurrences).where(where);
    } else {
      await tx
        .insert(fixedPlanOccurrences)
        .values({
          itemId: input.itemId,
          dueDate: input.dueDate,
          skipped: after.skipped,
          amountOverrideMinor: after.amountMinor,
        })
        .onConflictDoUpdate({
          target: [fixedPlanOccurrences.itemId, fixedPlanOccurrences.dueDate],
          set: {
            skipped: after.skipped,
            amountOverrideMinor: after.amountMinor,
            updatedAt: sql`now()`,
          },
        });
    }
    await appendHistoryEntry(tx, {
      kind: "fixed_occurrence_set",
      source: "manual",
      transactionId: null,
      details: {
        itemId: input.itemId,
        currency: item.currency,
        dueDate: input.dueDate,
        before,
        after,
        categoryId: terms.categoryId,
        accountId: terms.accountId,
      },
    });
    return { ok: true, changed: true };
  });
}
