// Writes the fixed items of the plan: add one, change it from a month on, end
// it and delete it, each in one database transaction with one entry in the
// history of decisions (`fixed_item_created`, `fixed_item_changed`,
// `fixed_item_ended`, `fixed_item_deleted`, area "Planowanie"), about the
// item and the categories and accounts of the terms concerned.
//
// The months before the current one (in Poland, from the clock `now` the
// caller passes) stay as they were planned:
//
// - A change works from a month (`fromMonth`) not before the current one, or
//   from the month of the start when that is later: it sets the terms of that
//   month and deletes the terms planned for later months, which it replaces.
//   The terms of earlier months stay. A change that changes nothing writes
//   nothing.
// - The schedule changes only while the item has no occurrence before the
//   current month (its start, the first due date, is in it or later) and no
//   decision about an occurrence is stored (`schedule-locked`), and only to a
//   start in the current month or later. The first terms then start in the
//   month of the new start.
// - An end is not before the last day of the previous month, nor before the
//   start, nor before an occurrence matched to a transaction
//   (`matched-after-end`); the decisions about occurrences after it are
//   deleted with it.
// - A delete is allowed only while the item has no occurrence before the
//   current month and no occurrence matched to a transaction (`has-history`).
// - A change of the terms leaves the matched occurrences as they were: a
//   match froze their amount, category, label and class (`occurrences.ts`).
//
// A change, an end and a delete lock the item (`FOR UPDATE`) and compare its
// version (`fixedItemVersion`), else `stale`; a write that changed the item
// moves the version on. Locks, in the order of the writes of the catalog:
// first the category of the terms (`FOR KEY SHARE`, so no edit of the tree
// changes what the rules check of it), then its row for the spelling of the
// label (`canonicalLabel`), then the account (`FOR SHARE`, so its currency
// cannot change before the terms point at it), and only then the item.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, count, eq, gt, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { normalizeNote, type PlanCategory } from "../budget/plan-rules.ts";
import { canonicalLabel } from "../catalog/label-canonical.ts";
import {
  accounts,
  categories,
  fixedPlanItems,
  fixedPlanItemTerms,
  fixedPlanMatches,
  fixedPlanOccurrences,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { FixedPlanScheduleSnapshot, FixedPlanTermsSnapshot } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { FixedPlanItemId } from "../ids.ts";
import { addMonths, currentMonth, type Month, monthLastDay } from "../reporting/month.ts";
import { categoryHasChildren } from "../transactions/approval-sql.ts";
import { lockPartCategories } from "../transactions/part-category.ts";
import { termFor } from "./occurrences.ts";
import { type FixedPlanSchedule, monthOfDate } from "./recurrence.ts";
import {
  checkTerms,
  type FixedItemProblem,
  type FixedItemTermsInput,
  type FixedPlanDirection,
  isIsoDate,
  itemFieldProblems,
  monthStart,
  normalizeName,
  scheduleProblems,
} from "./rules.ts";
import { fixedItemVersion, NEXT_FIXED_ITEM_VERSION } from "./version-sql.ts";

export type CreateFixedItemInput = {
  name: string;
  direction: FixedPlanDirection;
  currency: string;
  schedule: FixedPlanSchedule;
  note: string | null;
  terms: FixedItemTermsInput;
};

export type CreateFixedItemResult =
  | { ok: true; itemId: FixedPlanItemId; version: string }
  | { ok: false; reason: "invalid"; problems: FixedItemProblem[] };

export type ChangeFixedItemInput = {
  itemId: FixedPlanItemId;
  /** The version the form was read with (`fixedItemVersion`). */
  version: string;
  /** The month the change works from: the current one or later. */
  fromMonth: Month;
  name: string;
  note: string | null;
  terms: FixedItemTermsInput;
  /** A new schedule, or left out to keep it. */
  schedule?: FixedPlanSchedule;
};

/** Why a write of an item that exists is refused, besides the problems of its fields. */
export type FixedItemRefusal = "not-found" | "stale";

export type ChangeFixedItemResult =
  | { ok: true; changed: boolean; version: string }
  | { ok: false; reason: FixedItemRefusal | "schedule-locked" }
  | { ok: false; reason: "invalid"; problems: FixedItemProblem[] };

export type EndFixedItemInput = {
  itemId: FixedPlanItemId;
  version: string;
  /** `YYYY-MM-DD`, the last day an occurrence may fall on. */
  endDate: string;
};

export type EndFixedItemResult =
  | { ok: true; changed: boolean; version: string }
  | { ok: false; reason: FixedItemRefusal }
  | { ok: false; reason: "invalid"; problems: FixedItemProblem[] };

export type DeleteFixedItemInput = { itemId: FixedPlanItemId; version: string };

export type DeleteFixedItemResult = { ok: true } | { ok: false; reason: FixedItemRefusal | "has-history" };

/** A row of terms as the writes read and write it. */
type StoredTerms = FixedPlanTermsSnapshot;

/** The item as the writes read it, locked. */
type LockedItem = {
  name: string;
  direction: FixedPlanDirection;
  currency: string;
  note: string | null;
  schedule: FixedPlanSchedule;
};

/** The first day of the current month in Poland. */
function currentMonthStart(now: Date): string {
  return monthStart(currentMonth(now));
}

/**
 * Checks the terms of an item against their category and account, locking
 * them, and gives the terms with the label in the spelling of the category,
 * or the problems found.
 */
async function lockedTerms(
  tx: DbTransaction,
  input: FixedItemTermsInput,
  item: { direction: FixedPlanDirection; currency: string },
  effectiveFrom: string,
): Promise<{ ok: true; terms: StoredTerms } | { ok: false; problems: FixedItemProblem[] }> {
  let category: PlanCategory | undefined;
  if (input.categoryId !== null) {
    await lockPartCategories(tx, [input.categoryId]);
    const [row] = await tx
      .select({
        parentId: categories.parentId,
        kind: categories.kind,
        type: categories.type,
        hasChildren: categoryHasChildren,
      })
      .from(categories)
      .where(eq(categories.id, input.categoryId));
    category = row;
  }
  const checked = checkTerms(input, item.direction, category);
  const problems = checked.ok ? [] : [...checked.problems];
  if (input.accountId !== null) {
    const [account] = await tx
      .select({ currency: accounts.currency })
      .from(accounts)
      .where(eq(accounts.id, input.accountId))
      .for("share");
    if (account === undefined) {
      problems.push({ field: "accountId", reason: "account-not-found" });
    } else if (account.currency !== item.currency) {
      problems.push({ field: "accountId", reason: "account-currency-mismatch" });
    }
  }
  if (!checked.ok || problems.length > 0) {
    return { ok: false, problems };
  }
  const { terms } = checked;
  const label =
    terms.label === null
      ? null
      : await canonicalLabel(tx, { categoryId: terms.categoryId, label: terms.label });
  return {
    ok: true,
    terms: {
      effectiveFrom,
      amountMinor: terms.amountMinor,
      categoryId: terms.categoryId,
      label,
      reportingClass: terms.reportingClass,
      accountId: terms.accountId,
    },
  };
}

/** The item `itemId` locked for a write, or why not: gone, or not of the version given. */
async function lockItem(
  tx: DbTransaction,
  itemId: FixedPlanItemId,
  version: string,
): Promise<LockedItem | FixedItemRefusal> {
  const [row] = await tx
    .select({
      name: fixedPlanItems.name,
      direction: fixedPlanItems.direction,
      currency: fixedPlanItems.currency,
      note: fixedPlanItems.note,
      frequency: fixedPlanItems.frequency,
      interval: fixedPlanItems.interval,
      startDate: fixedPlanItems.startDate,
      endDate: fixedPlanItems.endDate,
      current: sql<boolean>`${fixedItemVersion} = ${version}::text`,
    })
    .from(fixedPlanItems)
    .where(eq(fixedPlanItems.id, itemId))
    .for("update");
  if (row === undefined) {
    return "not-found";
  }
  if (!row.current) {
    return "stale";
  }
  return {
    name: row.name,
    direction: row.direction,
    currency: row.currency,
    note: row.note,
    schedule: {
      frequency: row.frequency,
      interval: row.interval,
      startDate: row.startDate,
      endDate: row.endDate,
    },
  };
}

/** The terms of the item, by the month they start in. */
async function readTerms(tx: DbTransaction, itemId: FixedPlanItemId): Promise<StoredTerms[]> {
  return tx
    .select({
      effectiveFrom: fixedPlanItemTerms.effectiveFrom,
      amountMinor: fixedPlanItemTerms.amountMinor,
      categoryId: fixedPlanItemTerms.categoryId,
      label: fixedPlanItemTerms.label,
      reportingClass: fixedPlanItemTerms.reportingClass,
      accountId: fixedPlanItemTerms.accountId,
    })
    .from(fixedPlanItemTerms)
    .where(eq(fixedPlanItemTerms.itemId, itemId))
    .orderBy(asc(fixedPlanItemTerms.effectiveFrom));
}

/** The version of the item now. */
async function versionOf(tx: DbTransaction, itemId: FixedPlanItemId): Promise<string> {
  const [row] = await tx
    .select({ version: fixedItemVersion })
    .from(fixedPlanItems)
    .where(eq(fixedPlanItems.id, itemId));
  return row.version;
}

/** Whether two terms plan the same, whatever month they start in. */
function samePlan(a: StoredTerms, b: StoredTerms): boolean {
  return (
    a.amountMinor === b.amountMinor &&
    a.categoryId === b.categoryId &&
    a.label === b.label &&
    a.reportingClass === b.reportingClass &&
    a.accountId === b.accountId
  );
}

function sameSchedule(a: FixedPlanSchedule, b: FixedPlanSchedule): boolean {
  return (
    a.frequency === b.frequency &&
    a.interval === b.interval &&
    a.startDate === b.startDate &&
    a.endDate === b.endDate
  );
}

function scheduleSnapshot(schedule: FixedPlanSchedule): FixedPlanScheduleSnapshot {
  return {
    frequency: schedule.frequency,
    interval: schedule.interval,
    startDate: schedule.startDate,
    endDate: schedule.endDate,
  };
}

/**
 * Adds a fixed item with its first terms, from the month of its start, and
 * appends `fixed_item_created`. Refused with the problems of its fields
 * (`invalid`), a start before the current month in Poland on `now` among
 * them, since an item added later never changes the plan of a month before;
 * a refusal writes nothing.
 */
export async function createFixedItem(
  db: NodePgDatabase,
  input: CreateFixedItemInput,
  now: Date,
): Promise<CreateFixedItemResult> {
  return db.transaction(async (tx): Promise<CreateFixedItemResult> => {
    const problems = [
      ...itemFieldProblems({ name: input.name, note: input.note, currency: input.currency }),
      ...scheduleProblems(input.schedule),
    ];
    if (
      isIsoDate(input.schedule.startDate) &&
      input.schedule.startDate < currentMonthStart(now) &&
      !problems.some((problem) => problem.field === "startDate")
    ) {
      problems.push({ field: "startDate", reason: "start-before-current-month" });
    }
    const effectiveFrom = isIsoDate(input.schedule.startDate)
      ? monthStart(monthOfDate(input.schedule.startDate))
      : "";
    const terms = await lockedTerms(tx, input.terms, input, effectiveFrom);
    if (!terms.ok) {
      problems.push(...terms.problems);
    }
    if (problems.length > 0 || !terms.ok) {
      return { ok: false, reason: "invalid", problems };
    }

    const [item] = await tx
      .insert(fixedPlanItems)
      .values({
        name: normalizeName(input.name),
        direction: input.direction,
        currency: input.currency,
        frequency: input.schedule.frequency,
        interval: input.schedule.interval,
        startDate: input.schedule.startDate,
        endDate: input.schedule.endDate,
        note: normalizeNote(input.note),
      })
      .returning({ id: fixedPlanItems.id, version: fixedItemVersion });
    await tx.insert(fixedPlanItemTerms).values({ itemId: item.id, ...terms.terms });
    await appendHistoryEntry(tx, {
      kind: "fixed_item_created",
      source: "manual",
      transactionId: null,
      details: {
        itemId: item.id,
        direction: input.direction,
        currency: input.currency,
        schedule: scheduleSnapshot(input.schedule),
        terms: terms.terms,
      },
    });
    return { ok: true, itemId: item.id, version: item.version };
  });
}

/**
 * The terms of an item once its schedule starts in the month `start`: the
 * terms of earlier months give way to the last of them, which starts in
 * `start` (unless terms already do), and when every one starts later the
 * first one starts in `start`, so every month of the item has terms.
 */
function termsFromStart(terms: readonly StoredTerms[], start: string): StoredTerms[] {
  const before = terms.filter((term) => term.effectiveFrom < start);
  const rest = terms.filter((term) => term.effectiveFrom >= start);
  if (rest.length > 0 && rest[0].effectiveFrom === start) {
    return rest;
  }
  const first = before.at(-1) ?? rest[0];
  if (first === undefined) {
    return [];
  }
  return [{ ...first, effectiveFrom: start }, ...rest.filter((term) => term !== first)];
}

/**
 * Changes a fixed item from a month on: its terms from the month
 * `fromMonth` (or from the month of its start, when that is later), which
 * replace the terms planned for later months, its name and note, and, while
 * it is allowed, its schedule. Appends `fixed_item_changed` when something
 * changed; a change that changes nothing writes nothing (`changed: false`).
 * Refused with the problems of its fields (`invalid`: also a month before the
 * current one, `from-month-past`), for a schedule that may no longer change
 * (`schedule-locked`), and for an item that is gone or not of the version
 * given; a refusal writes nothing.
 */
export async function changeFixedItem(
  db: NodePgDatabase,
  input: ChangeFixedItemInput,
  now: Date,
): Promise<ChangeFixedItemResult> {
  return db.transaction(async (tx): Promise<ChangeFixedItemResult> => {
    const thisMonthStart = currentMonthStart(now);
    const problems = itemFieldProblems({ name: input.name, note: input.note });
    if (input.schedule !== undefined) {
      problems.push(...scheduleProblems(input.schedule));
    }
    if (monthStart(input.fromMonth) < thisMonthStart) {
      problems.push({ field: "fromMonth", reason: "from-month-past" });
    }

    // The direction and currency never change, so they are read before the
    // locks, which take the category and the account before the item.
    const [known] = await tx
      .select({ direction: fixedPlanItems.direction, currency: fixedPlanItems.currency })
      .from(fixedPlanItems)
      .where(eq(fixedPlanItems.id, input.itemId));
    if (known === undefined) {
      return { ok: false, reason: "not-found" };
    }
    const terms = await lockedTerms(tx, input.terms, known, "");
    if (!terms.ok) {
      problems.push(...terms.problems);
    }

    const item = await lockItem(tx, input.itemId, input.version);
    if (typeof item === "string") {
      return { ok: false, reason: item };
    }
    const schedule = input.schedule ?? item.schedule;
    const scheduleChanged = !sameSchedule(schedule, item.schedule);
    if (
      scheduleChanged &&
      problems.length === 0 &&
      isIsoDate(schedule.startDate) &&
      schedule.startDate < thisMonthStart
    ) {
      problems.push({ field: "startDate", reason: "start-before-current-month" });
    }
    if (problems.length > 0 || !terms.ok) {
      return { ok: false, reason: "invalid", problems };
    }
    if (scheduleChanged) {
      const [events] = await tx
        .select({ rows: count() })
        .from(fixedPlanOccurrences)
        .where(eq(fixedPlanOccurrences.itemId, input.itemId));
      if (item.schedule.startDate < thisMonthStart || events.rows > 0) {
        return { ok: false, reason: "schedule-locked" };
      }
    }

    const stored = await readTerms(tx, input.itemId);
    const start = monthStart(monthOfDate(schedule.startDate));
    const fromStart = scheduleChanged ? termsFromStart(stored, start) : stored;
    const from = monthStart(input.fromMonth) > start ? monthStart(input.fromMonth) : start;
    const fromMonth = monthOfDate(from);
    const kept = fromStart.filter((term) => term.effectiveFrom < from);
    const replaced = fromStart.filter((term) => term.effectiveFrom > from).length;
    const next: StoredTerms = { ...terms.terms, effectiveFrom: from };
    const previous = kept.at(-1);
    const after =
      previous !== undefined && samePlan(previous, next) ? kept : [...kept, next];

    const name = normalizeName(input.name);
    const note = normalizeNote(input.note);
    const termsChanged =
      after.length !== stored.length ||
      after.some(
        (term, index) =>
          term.effectiveFrom !== stored[index].effectiveFrom || !samePlan(term, stored[index]),
      );
    const nameChanged = name !== item.name;
    const noteChanged = note !== item.note;
    if (!termsChanged && !nameChanged && !noteChanged && !scheduleChanged) {
      return { ok: true, changed: false, version: await versionOf(tx, input.itemId) };
    }

    await tx
      .update(fixedPlanItems)
      .set({
        name,
        note,
        frequency: schedule.frequency,
        interval: schedule.interval,
        startDate: schedule.startDate,
        endDate: schedule.endDate,
        updatedAt: NEXT_FIXED_ITEM_VERSION,
      })
      .where(eq(fixedPlanItems.id, input.itemId));
    if (termsChanged) {
      // Only the terms that change are written: the others stay untouched,
      // so their categories and accounts need no lock of this write.
      const sameTerm = (a: StoredTerms, b: StoredTerms) =>
        a.effectiveFrom === b.effectiveFrom && samePlan(a, b);
      const gone = stored.filter((term) => !after.some((next) => sameTerm(term, next)));
      const added = after.filter((term) => !stored.some((old) => sameTerm(old, term)));
      if (gone.length > 0) {
        await tx.delete(fixedPlanItemTerms).where(
          and(
            eq(fixedPlanItemTerms.itemId, input.itemId),
            inArray(
              fixedPlanItemTerms.effectiveFrom,
              gone.map((term) => term.effectiveFrom),
            ),
          ),
        );
      }
      if (added.length > 0) {
        await tx
          .insert(fixedPlanItemTerms)
          .values(added.map((term) => ({ itemId: input.itemId, ...term })));
      }
    }

    const before = termFor(stored, fromMonth) ?? stored[0];
    const inForce = termFor(after, fromMonth) ?? after[0];
    await appendHistoryEntry(tx, {
      kind: "fixed_item_changed",
      source: "manual",
      transactionId: null,
      details: {
        itemId: input.itemId,
        currency: item.currency,
        fromMonth,
        before,
        after: inForce,
        replacedLaterTerms: replaced,
        nameChanged,
        noteChanged,
        ...(scheduleChanged
          ? {
              schedule: {
                before: scheduleSnapshot(item.schedule),
                after: scheduleSnapshot(schedule),
              },
            }
          : {}),
      },
    });
    return { ok: true, changed: true, version: await versionOf(tx, input.itemId) };
  });
}

/**
 * Ends a fixed item on `endDate`, the last day an occurrence may fall on, and
 * deletes the decisions about occurrences after it; appends
 * `fixed_item_ended` when the end changed (`changed: false` for the end it
 * already has). Refused (`invalid`) for an end before the last day of the
 * previous month or before the start, for any new end of an item that ended
 * before the last day of the previous month, for an end before an occurrence
 * matched to a transaction (`matched-after-end`), for an item that comes
 * once, and for an item that is gone or not of the version given; a refusal
 * writes nothing.
 */
export async function endFixedItem(
  db: NodePgDatabase,
  input: EndFixedItemInput,
  now: Date,
): Promise<EndFixedItemResult> {
  return db.transaction(async (tx): Promise<EndFixedItemResult> => {
    const item = await lockItem(tx, input.itemId, input.version);
    if (typeof item === "string") {
      return { ok: false, reason: item };
    }
    const earliest = monthLastDay(addMonths(currentMonth(now), -1));
    const problems: FixedItemProblem[] = [];
    if (!isIsoDate(input.endDate)) {
      problems.push({ field: "endDate", reason: "date-invalid" });
    } else if (item.schedule.frequency === "once") {
      problems.push({ field: "endDate", reason: "end-not-allowed" });
    } else if (input.endDate < item.schedule.startDate) {
      problems.push({ field: "endDate", reason: "end-before-start" });
    } else if (
      item.schedule.endDate !== null &&
      item.schedule.endDate < earliest &&
      input.endDate !== item.schedule.endDate
    ) {
      // Ended before the previous month: a new end would bring its
      // occurrences back into the plans of months before the current one.
      problems.push({ field: "endDate", reason: "ended-in-past" });
    } else if (input.endDate < earliest) {
      problems.push({ field: "endDate", reason: "end-too-early" });
    }
    if (problems.length === 0) {
      const [matched] = await tx
        .select({ rows: count() })
        .from(fixedPlanMatches)
        .where(
          and(eq(fixedPlanMatches.itemId, input.itemId), gt(fixedPlanMatches.dueDate, input.endDate)),
        );
      if (matched.rows > 0) {
        problems.push({ field: "endDate", reason: "matched-after-end" });
      }
    }
    if (problems.length > 0) {
      return { ok: false, reason: "invalid", problems };
    }
    if (input.endDate === item.schedule.endDate) {
      return { ok: true, changed: false, version: await versionOf(tx, input.itemId) };
    }

    const removed = await tx
      .delete(fixedPlanOccurrences)
      .where(
        and(
          eq(fixedPlanOccurrences.itemId, input.itemId),
          gt(fixedPlanOccurrences.dueDate, input.endDate),
        ),
      );
    await tx
      .update(fixedPlanItems)
      .set({ endDate: input.endDate, updatedAt: NEXT_FIXED_ITEM_VERSION })
      .where(eq(fixedPlanItems.id, input.itemId));
    const stored = await readTerms(tx, input.itemId);
    const terms = termFor(stored, monthOfDate(input.endDate)) ?? stored[0];
    await appendHistoryEntry(tx, {
      kind: "fixed_item_ended",
      source: "manual",
      transactionId: null,
      details: {
        itemId: input.itemId,
        endDate: { before: item.schedule.endDate, after: input.endDate },
        removedEvents: removed.rowCount ?? 0,
        categoryId: terms.categoryId,
        accountId: terms.accountId,
      },
    });
    return { ok: true, changed: true, version: await versionOf(tx, input.itemId) };
  });
}

/**
 * Deletes a fixed item with its terms and the decisions about its
 * occurrences, and appends `fixed_item_deleted` with its name and terms.
 * Refused while the item has an occurrence before the current month or an
 * occurrence matched to a transaction (`has-history`), and for an item that
 * is gone or not of the version given; a refusal writes nothing.
 */
export async function deleteFixedItem(
  db: NodePgDatabase,
  input: DeleteFixedItemInput,
  now: Date,
): Promise<DeleteFixedItemResult> {
  return db.transaction(async (tx): Promise<DeleteFixedItemResult> => {
    const item = await lockItem(tx, input.itemId, input.version);
    if (typeof item === "string") {
      return { ok: false, reason: item };
    }
    if (item.schedule.startDate < currentMonthStart(now)) {
      return { ok: false, reason: "has-history" };
    }
    const [matched] = await tx
      .select({ rows: count() })
      .from(fixedPlanMatches)
      .where(eq(fixedPlanMatches.itemId, input.itemId));
    if (matched.rows > 0) {
      return { ok: false, reason: "has-history" };
    }
    const terms = await readTerms(tx, input.itemId);
    await tx.delete(fixedPlanItems).where(eq(fixedPlanItems.id, input.itemId));
    await appendHistoryEntry(tx, {
      kind: "fixed_item_deleted",
      source: "manual",
      transactionId: null,
      details: { itemId: input.itemId, removedName: item.name, terms },
    });
    return { ok: true };
  });
}
