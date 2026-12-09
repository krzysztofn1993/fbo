// The occurrences of a fixed item of the plan in a month, worked out on every
// read from its schedule (`recurrence.ts`), its terms and what was decided
// about single occurrences; never stored.
//
// An occurrence of the month M takes the terms with the latest
// `effective_from` not after M (`termFor`), so a change of the terms from a
// month on leaves the months before it as they were planned. What was
// decided about one occurrence overrides the terms: an occurrence matched to
// a transaction plans the amount, category, label and class its match froze
// (what it planned when the user confirmed the match, never the amount of
// the transaction), else another amount set for that month, else the amount
// of the terms; a skipped occurrence stays in the list but plans nothing.
//
// Its state on a day (`occurrenceStatus`): `matched` once a transaction was
// matched to it, `skipped`, `overdue` once its due date is more than
// `OVERDUE_AFTER_DAYS` days behind the day, `expected` otherwise.
//
// Pure, loaded by the browser, the database tests and plain `node` scripts,
// so it imports only relative `.ts` paths and uses erasable TypeScript only.

import type { AccountId, CategoryId, FixedPlanItemId } from "../ids.ts";
import type { Month } from "../reporting/month.ts";
import type { ReportingClass } from "../transactions/filters.ts";
import {
  addDays,
  dueDatesInMonth,
  type FixedPlanSchedule,
  OVERDUE_AFTER_DAYS,
} from "./recurrence.ts";

/** The terms of a fixed item from a month on. */
export type FixedPlanTerms = {
  /** `YYYY-MM-01`. */
  effectiveFrom: string;
  /** In minor units, above zero, without a sign (the direction of the item gives it). */
  amountMinor: bigint;
  categoryId: CategoryId;
  label: string | null;
  reportingClass: ReportingClass;
  accountId: AccountId | null;
};

/** The values a match to a transaction froze for its occurrence. */
export type OccurrenceMatch = {
  amountMinor: bigint;
  categoryId: CategoryId;
  label: string | null;
  reportingClass: ReportingClass;
};

/** What was decided about one occurrence, by its due date. */
export type OccurrenceEvent = {
  dueDate: string;
  skipped: boolean;
  /** Another amount for this occurrence, in minor units; null for the amount of the terms. */
  amountOverrideMinor: bigint | null;
  /** The match to a transaction, when there is one. */
  match?: OccurrenceMatch | null;
};

/** A fixed item as the occurrences need it. */
export type FixedPlanItemSchedule = FixedPlanSchedule & { id: FixedPlanItemId };

/** One occurrence of a fixed item. */
export type Occurrence = {
  itemId: FixedPlanItemId;
  dueDate: string;
  /** What the occurrence plans, in minor units, without a sign. */
  amountMinor: bigint;
  categoryId: CategoryId;
  label: string | null;
  reportingClass: ReportingClass;
  accountId: AccountId | null;
  skipped: boolean;
  /** Whether another amount was set for this occurrence. */
  overridden: boolean;
  /** Whether a transaction was matched to it. */
  matched: boolean;
};

export type OccurrenceStatus = "expected" | "overdue" | "matched" | "skipped";

/** The terms in force in `month`: those with the latest `effective_from` not after it. */
export function termFor<T extends { effectiveFrom: string }>(
  terms: readonly T[],
  month: Month,
): T | null {
  const first = `${month}-01`;
  let found: T | null = null;
  for (const term of terms) {
    if (term.effectiveFrom <= first && (found === null || term.effectiveFrom > found.effectiveFrom)) {
      found = term;
    }
  }
  return found;
}

/**
 * The occurrences of `item` in `month`, by due date, with the terms of the
 * month and what `events` decided about each.
 */
export function monthOccurrences(
  item: FixedPlanItemSchedule,
  terms: readonly FixedPlanTerms[],
  events: readonly OccurrenceEvent[],
  month: Month,
): Occurrence[] {
  const term = termFor(terms, month);
  if (term === null) {
    return [];
  }
  const byDate = new Map(events.map((event) => [event.dueDate, event]));
  return dueDatesInMonth(item, month).map((dueDate): Occurrence => {
    const event = byDate.get(dueDate);
    const match = event?.match ?? null;
    const override = event?.amountOverrideMinor ?? null;
    return {
      itemId: item.id,
      dueDate,
      amountMinor: match?.amountMinor ?? override ?? term.amountMinor,
      categoryId: match?.categoryId ?? term.categoryId,
      label: match === null ? term.label : match.label,
      reportingClass: match?.reportingClass ?? term.reportingClass,
      accountId: term.accountId,
      skipped: event?.skipped ?? false,
      overridden: override !== null,
      matched: match !== null,
    };
  });
}

/** The state of `occurrence` on the day `today` (`YYYY-MM-DD`, in Poland). */
export function occurrenceStatus(
  occurrence: Pick<Occurrence, "dueDate" | "skipped" | "matched">,
  today: string,
): OccurrenceStatus {
  if (occurrence.matched) {
    return "matched";
  }
  if (occurrence.skipped) {
    return "skipped";
  }
  return addDays(occurrence.dueDate, OVERDUE_AFTER_DAYS) < today ? "overdue" : "expected";
}
