// What the pages read of the fixed items of the plan: the list of the items,
// active and ended apart, each with its terms of today and its next due date;
// one item with all its terms and its version; the occurrences of a month in a
// currency, each with its state on the day `today`; and every overdue
// occurrence of a currency, from the start of each item to `today`.
//
// The occurrences are worked out on every read from the schedule, the terms
// and the stored decisions about single occurrences (`occurrences.ts`); the
// day `today` (in Poland) is given by the caller, so a page reads it once at
// request time and a test chooses it.
//
// An item whose terms of today plan a transfer category, or a category that
// can no longer be planned, or one of the other kind than its direction, has
// a problem of its terms (`termProblem`): it is to be fixed, while its
// occurrences still count in the plan by the kind its category has now.
//
// An occurrence matched to a transaction carries that transaction (`match`)
// and plans the category and label its match froze. The fixed items pages
// ask for the candidates of each occurrence still expected or overdue too
// (`candidates: true`, `occurrenceCandidates` in `matching.ts`); the budget
// does not need them.
//
// Reads only. Takes the database handle as a parameter and is loaded by the
// database tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, gte, inArray, isNull, lte, or, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { alias } from "drizzle-orm/pg-core";

import { isPlannableCategory, type PlanCategory } from "../budget/plan-rules.ts";
import { labelKeySql } from "../catalog/label-sql.ts";
import {
  accounts,
  categories,
  fixedPlanItems,
  fixedPlanItemTerms,
  fixedPlanMatches,
  fixedPlanOccurrences,
  transactions,
} from "../db/schema.ts";
import type { CategoryId, FixedPlanItemId, TransactionId } from "../ids.ts";
import { addMonths, type Month } from "../reporting/month.ts";
import { categoryHasChildren } from "../transactions/approval-sql.ts";
import { occurrenceCandidates, occurrenceKey } from "./matching.ts";
import type { MatchCandidate, MatchTarget } from "./matching-rank.ts";
import {
  type FixedPlanTerms,
  monthOccurrences,
  type Occurrence,
  type OccurrenceEvent,
  type OccurrenceStatus,
  occurrenceStatus,
  termFor,
} from "./occurrences.ts";
import {
  addDays,
  dueDatesBetween,
  type FixedPlanSchedule,
  monthDays,
  monthOfDate,
  OVERDUE_AFTER_DAYS,
} from "./recurrence.ts";
import type { FixedPlanDirection } from "./rules.ts";
import { fixedItemVersion } from "./version-sql.ts";

/** Why the terms of an item are to be fixed: their category plans no more, or not its direction. */
export type FixedTermProblem = "category-not-plannable" | "category-kind-mismatch";

/** What a view needs of the category of terms. */
export type FixedTermCategory = PlanCategory & {
  /** "Root / Subcategory", or the root alone. */
  path: string;
  rootId: CategoryId;
};

/** Terms with the names a view shows and the key of their label. */
export type FixedItemTermsView = FixedPlanTerms & {
  /** The key of the label (`labelKey`), as the execution gives it; null without a label. */
  labelKey: string | null;
  category: FixedTermCategory;
  /** Null without an account. */
  accountName: string | null;
};

/** A fixed item as it is stored, with its version. */
export type FixedItemRecord = {
  id: FixedPlanItemId;
  name: string;
  direction: FixedPlanDirection;
  currency: string;
  schedule: FixedPlanSchedule;
  note: string | null;
  /** `updated_at` in microseconds, as text (`fixedItemVersion`). */
  version: string;
};

/** An item of the list: its terms of today and its next due date. */
export type FixedItemSummary = FixedItemRecord & {
  /** The terms in force today, or the first ones of an item that starts later. */
  terms: FixedItemTermsView;
  /** The first due date from today on; null for an item that has none any more (ended). */
  nextDueDate: string | null;
  termProblem: FixedTermProblem | null;
};

export type FixedItemLists = {
  /** By next due date, then name. */
  active: FixedItemSummary[];
  /** Ended: no due date from today on; the last ended first. */
  ended: FixedItemSummary[];
};

/** One item with every one of its terms, for its page. */
export type FixedItemDetails = FixedItemRecord & {
  /** By the month they start in. */
  terms: FixedItemTermsView[];
  /** The decisions about its occurrences that are stored, which lock its schedule. */
  eventCount: number;
  /**
   * The latest due date of an occurrence matched to a transaction, before
   * which it cannot end; null without a match, which alone lets it be deleted
   * (with no occurrence before the current month).
   */
  lastMatchedDueDate: string | null;
};

/** The transaction an occurrence was matched to, as the pages show it. */
export type OccurrenceMatchView = {
  transactionId: TransactionId;
  bookingDate: string;
  /** With its sign: below zero for money out. */
  amountMinor: bigint;
  description: string | null;
  accountName: string;
};

/** An occurrence with its state, its item and what its terms plan. */
export type DatedOccurrence = Occurrence & {
  /** The transaction it was matched to; null for one not matched. */
  match: OccurrenceMatchView | null;
  /**
   * The transactions that may pay it, in the order they are offered, the
   * first being the suggestion; only when asked for, and only for an
   * occurrence expected or overdue.
   */
  candidates: MatchCandidate[];
  status: OccurrenceStatus;
  name: string;
  direction: FixedPlanDirection;
  currency: string;
  /** What the terms plan, before another amount set for this occurrence. */
  termsAmountMinor: bigint;
  /** The key of its label: that of its terms, or of the label its match froze. */
  labelKey: string | null;
  /** The category it plans: that of its terms, or the one its match froze. */
  category: FixedTermCategory;
  accountName: string | null;
  termProblem: FixedTermProblem | null;
};

/** The problem of terms in `category` for an item of `direction`, if any. */
export function termProblem(
  direction: FixedPlanDirection,
  category: PlanCategory,
): FixedTermProblem | null {
  if (!isPlannableCategory(category)) {
    return "category-not-plannable";
  }
  return category.kind === direction ? null : "category-kind-mismatch";
}

const parentCategories = alias(categories, "fixed_plan_parent_categories");

async function readItems(db: NodePgDatabase, where: SQL | undefined): Promise<FixedItemRecord[]> {
  const rows = await db
    .select({
      id: fixedPlanItems.id,
      name: fixedPlanItems.name,
      direction: fixedPlanItems.direction,
      currency: fixedPlanItems.currency,
      frequency: fixedPlanItems.frequency,
      interval: fixedPlanItems.interval,
      startDate: fixedPlanItems.startDate,
      endDate: fixedPlanItems.endDate,
      note: fixedPlanItems.note,
      version: fixedItemVersion,
    })
    .from(fixedPlanItems)
    .where(where)
    .orderBy(asc(fixedPlanItems.id));
  return rows.map(({ frequency, interval, startDate, endDate, ...item }) => ({
    ...item,
    schedule: { frequency, interval, startDate, endDate },
  }));
}

/** The terms of the items, by item and by the month they start in. */
async function readTerms(
  db: NodePgDatabase,
  itemIds: readonly FixedPlanItemId[],
): Promise<Map<FixedPlanItemId, FixedItemTermsView[]>> {
  const byItem = new Map<FixedPlanItemId, FixedItemTermsView[]>();
  if (itemIds.length === 0) {
    return byItem;
  }
  const rows = await db
    .select({
      itemId: fixedPlanItemTerms.itemId,
      effectiveFrom: fixedPlanItemTerms.effectiveFrom,
      amountMinor: fixedPlanItemTerms.amountMinor,
      categoryId: fixedPlanItemTerms.categoryId,
      label: fixedPlanItemTerms.label,
      labelKey: sql<string | null>`${labelKeySql(fixedPlanItemTerms.label)}`,
      reportingClass: fixedPlanItemTerms.reportingClass,
      accountId: fixedPlanItemTerms.accountId,
      accountName: accounts.name,
      categoryName: categories.name,
      parentName: parentCategories.name,
      parentId: categories.parentId,
      kind: categories.kind,
      type: categories.type,
      hasChildren: categoryHasChildren,
    })
    .from(fixedPlanItemTerms)
    .innerJoin(categories, eq(categories.id, fixedPlanItemTerms.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .leftJoin(accounts, eq(accounts.id, fixedPlanItemTerms.accountId))
    .where(inArray(fixedPlanItemTerms.itemId, [...itemIds]))
    .orderBy(asc(fixedPlanItemTerms.itemId), asc(fixedPlanItemTerms.effectiveFrom));
  for (const row of rows) {
    const terms: FixedItemTermsView = {
      effectiveFrom: row.effectiveFrom,
      amountMinor: row.amountMinor,
      categoryId: row.categoryId,
      label: row.label,
      labelKey: row.labelKey,
      reportingClass: row.reportingClass,
      accountId: row.accountId,
      accountName: row.accountName,
      category: categoryView(row),
    };
    byItem.set(row.itemId, [...(byItem.get(row.itemId) ?? []), terms]);
  }
  return byItem;
}

/** A stored decision about an occurrence, with its match as the pages show it. */
type LoadedEvent = OccurrenceEvent & {
  matchView: (OccurrenceMatchView & { category: FixedTermCategory; labelKey: string | null }) | null;
};

/** The category of a row read with its parent, as a view needs it. */
function categoryView(row: {
  categoryId: CategoryId;
  categoryName: string;
  parentName: string | null;
  parentId: CategoryId | null;
  hasChildren: boolean;
  kind: FixedTermCategory["kind"];
  type: FixedTermCategory["type"];
}): FixedTermCategory {
  return {
    path: row.parentName === null ? row.categoryName : `${row.parentName} / ${row.categoryName}`,
    rootId: row.parentId ?? row.categoryId,
    parentId: row.parentId,
    hasChildren: row.hasChildren,
    kind: row.kind,
    type: row.type,
  };
}

/** The stored decisions about the occurrences of the items, with their matches, by item. */
async function readEvents(
  db: NodePgDatabase,
  itemIds: readonly FixedPlanItemId[],
): Promise<Map<FixedPlanItemId, LoadedEvent[]>> {
  const byItem = new Map<FixedPlanItemId, LoadedEvent[]>();
  if (itemIds.length === 0) {
    return byItem;
  }
  const rows = await db
    .select({
      itemId: fixedPlanOccurrences.itemId,
      dueDate: fixedPlanOccurrences.dueDate,
      skipped: fixedPlanOccurrences.skipped,
      amountOverrideMinor: fixedPlanOccurrences.amountOverrideMinor,
      transactionId: fixedPlanMatches.transactionId,
      resolvedAmountMinor: fixedPlanMatches.resolvedAmountMinor,
      resolvedCategoryId: fixedPlanMatches.resolvedCategoryId,
      resolvedLabel: fixedPlanMatches.resolvedLabel,
      resolvedLabelKey: sql<string | null>`${labelKeySql(fixedPlanMatches.resolvedLabel)}`,
      resolvedReportingClass: fixedPlanMatches.resolvedReportingClass,
      bookingDate: transactions.bookingDate,
      transactionAmountMinor: transactions.amountMinor,
      description: transactions.description,
      accountName: accounts.name,
      categoryName: categories.name,
      parentName: parentCategories.name,
      parentId: categories.parentId,
      kind: categories.kind,
      type: categories.type,
      hasChildren: categoryHasChildren,
    })
    .from(fixedPlanOccurrences)
    .leftJoin(
      fixedPlanMatches,
      and(
        eq(fixedPlanMatches.itemId, fixedPlanOccurrences.itemId),
        eq(fixedPlanMatches.dueDate, fixedPlanOccurrences.dueDate),
      ),
    )
    .leftJoin(transactions, eq(transactions.id, fixedPlanMatches.transactionId))
    .leftJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, fixedPlanMatches.resolvedCategoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(inArray(fixedPlanOccurrences.itemId, [...itemIds]))
    .orderBy(asc(fixedPlanOccurrences.dueDate));
  for (const row of rows) {
    const {
      transactionId,
      resolvedAmountMinor,
      resolvedCategoryId,
      resolvedReportingClass,
      bookingDate,
      transactionAmountMinor,
      accountName,
      categoryName,
      kind,
      type,
    } = row;
    const matched =
      transactionId !== null &&
      resolvedAmountMinor !== null &&
      resolvedCategoryId !== null &&
      resolvedReportingClass !== null &&
      bookingDate !== null &&
      transactionAmountMinor !== null &&
      accountName !== null &&
      categoryName !== null &&
      kind !== null &&
      type !== null;
    const event: LoadedEvent = {
      dueDate: row.dueDate,
      skipped: row.skipped,
      amountOverrideMinor: row.amountOverrideMinor,
      match: matched
        ? {
            amountMinor: resolvedAmountMinor,
            categoryId: resolvedCategoryId,
            label: row.resolvedLabel,
            reportingClass: resolvedReportingClass,
          }
        : null,
      matchView: matched
        ? {
            transactionId,
            bookingDate,
            amountMinor: transactionAmountMinor,
            description: row.description,
            accountName,
            labelKey: row.resolvedLabelKey,
            category: categoryView({
              categoryId: resolvedCategoryId,
              categoryName,
              parentName: row.parentName,
              parentId: row.parentId,
              hasChildren: row.hasChildren,
              kind,
              type,
            }),
          }
        : null,
    };
    byItem.set(row.itemId, [...(byItem.get(row.itemId) ?? []), event]);
  }
  return byItem;
}

/** Items with their terms and stored decisions. */
type LoadedItem = FixedItemRecord & {
  terms: FixedItemTermsView[];
  events: LoadedEvent[];
};

async function loadItems(db: NodePgDatabase, where: SQL | undefined): Promise<LoadedItem[]> {
  const items = await readItems(db, where);
  const ids = items.map((item) => item.id);
  const [terms, events] = await Promise.all([readTerms(db, ids), readEvents(db, ids)]);
  return items.map((item) => ({
    ...item,
    terms: terms.get(item.id) ?? [],
    events: events.get(item.id) ?? [],
  }));
}

/** Days enough to reach the next due date of a schedule from any day. */
function periodDays(schedule: FixedPlanSchedule): number {
  switch (schedule.frequency) {
    case "once":
      return 0;
    case "weekly":
      return 7 * schedule.interval;
    case "monthly":
      return 31 * (schedule.interval + 1);
    case "yearly":
      return 366 * (schedule.interval + 1);
  }
}

/** The first due date of `schedule` on `today` or after it; null when there is none. */
export function nextDueDate(schedule: FixedPlanSchedule, today: string): string | null {
  const from = schedule.startDate > today ? schedule.startDate : today;
  return dueDatesBetween(schedule, from, addDays(from, periodDays(schedule)))[0] ?? null;
}

/** The terms of an item a view shows as its own on the day `today`. */
export function currentTerms<T extends { effectiveFrom: string }>(
  terms: readonly T[],
  today: string,
): T | undefined {
  return termFor(terms, monthOfDate(today)) ?? terms[0];
}

/** The summary of an item on the day `today`, or null for one without terms (gone data). */
export function fixedItemSummary(
  item: FixedItemRecord & { terms: readonly FixedItemTermsView[] },
  today: string,
): FixedItemSummary | null {
  const terms = currentTerms(item.terms, today);
  if (terms === undefined) {
    return null;
  }
  return {
    id: item.id,
    name: item.name,
    direction: item.direction,
    currency: item.currency,
    schedule: item.schedule,
    note: item.note,
    version: item.version,
    terms,
    nextDueDate: nextDueDate(item.schedule, today),
    termProblem: termProblem(item.direction, terms.category),
  };
}

const polishOrder = new Intl.Collator("pl");

/**
 * The fixed items (of `currency` only, when given), active and ended apart:
 * an active item has a due date on `today` or later.
 */
export async function listFixedItems(
  db: NodePgDatabase,
  { currency, today }: { currency?: string; today: string },
): Promise<FixedItemLists> {
  const items = await loadItems(
    db,
    currency === undefined ? undefined : eq(fixedPlanItems.currency, currency),
  );
  const active: FixedItemSummary[] = [];
  const ended: FixedItemSummary[] = [];
  for (const item of items) {
    const summary = fixedItemSummary(item, today);
    if (summary === null) {
      continue;
    }
    (summary.nextDueDate === null ? ended : active).push(summary);
  }
  active.sort(
    (a, b) =>
      (a.nextDueDate ?? "").localeCompare(b.nextDueDate ?? "") ||
      polishOrder.compare(a.name, b.name),
  );
  const lastDay = (item: FixedItemSummary) => item.schedule.endDate ?? item.schedule.startDate;
  ended.sort((a, b) => lastDay(b).localeCompare(lastDay(a)) || polishOrder.compare(a.name, b.name));
  return { active, ended };
}

/** The item `id` with every one of its terms, or null for one that is not there. */
export async function readFixedItem(
  db: NodePgDatabase,
  id: FixedPlanItemId,
): Promise<FixedItemDetails | null> {
  const [item] = await loadItems(db, eq(fixedPlanItems.id, id));
  if (item === undefined) {
    return null;
  }
  const { events, ...rest } = item;
  const matched = events.filter((event) => event.matchView !== null).map((event) => event.dueDate);
  return {
    ...rest,
    eventCount: events.length,
    lastMatchedDueDate: matched.length === 0 ? null : matched.sort().at(-1) ?? null,
  };
}

/** The occurrences of `item` due from `from` to `to` (both inclusive), with their state on `today`. */
function occurrencesBetween(
  item: LoadedItem,
  from: string,
  to: string,
  today: string,
): DatedOccurrence[] {
  const found: DatedOccurrence[] = [];
  if (from > to) {
    return found;
  }
  const last = monthOfDate(to);
  const matches = new Map(
    item.events.flatMap((event) =>
      event.matchView === null ? [] : [[event.dueDate, event.matchView] as const],
    ),
  );
  for (let month = monthOfDate(from); month <= last; month = addMonths(month, 1)) {
    const terms = termFor(item.terms, month);
    if (terms === null) {
      continue;
    }
    for (const occurrence of monthOccurrences(
      { ...item.schedule, id: item.id },
      item.terms,
      item.events,
      month,
    )) {
      if (occurrence.dueDate < from || occurrence.dueDate > to) {
        continue;
      }
      const matchView = matches.get(occurrence.dueDate) ?? null;
      found.push({
        ...occurrence,
        match:
          matchView === null
            ? null
            : {
                transactionId: matchView.transactionId,
                bookingDate: matchView.bookingDate,
                amountMinor: matchView.amountMinor,
                description: matchView.description,
                accountName: matchView.accountName,
              },
        candidates: [],
        status: occurrenceStatus(occurrence, today),
        name: item.name,
        direction: item.direction,
        currency: item.currency,
        termsAmountMinor: terms.amountMinor,
        labelKey: matchView === null ? terms.labelKey : matchView.labelKey,
        category: matchView === null ? terms.category : matchView.category,
        accountName: terms.accountName,
        termProblem: termProblem(item.direction, terms.category),
      });
    }
  }
  return found;
}

function compareOccurrences(a: DatedOccurrence, b: DatedOccurrence): number {
  return (
    a.dueDate.localeCompare(b.dueDate) ||
    polishOrder.compare(a.name, b.name) ||
    a.itemId.localeCompare(b.itemId)
  );
}

/**
 * `occurrences`, all in `currency`, each expected or overdue one with its
 * candidates (`occurrenceCandidates`): two queries for all of them.
 */
async function withCandidates(
  db: NodePgDatabase,
  currency: string,
  occurrences: DatedOccurrence[],
): Promise<DatedOccurrence[]> {
  const open = occurrences.filter(
    (occurrence) => occurrence.status === "expected" || occurrence.status === "overdue",
  );
  const targets = open.map(
    (occurrence): MatchTarget => ({
      itemId: occurrence.itemId,
      dueDate: occurrence.dueDate,
      direction: occurrence.direction,
      currency: occurrence.currency,
      amountMinor: occurrence.amountMinor,
      accountId: occurrence.accountId,
      categoryId: occurrence.categoryId,
      label: occurrence.label,
    }),
  );
  const candidates = await occurrenceCandidates(db, currency, targets);
  return occurrences.map((occurrence) => ({
    ...occurrence,
    candidates: candidates.get(occurrenceKey(occurrence)) ?? [],
  }));
}

/**
 * The occurrences of `month` of the items of `currency`, by due date, with
 * their state on `today`, and with their candidates when asked for.
 */
export async function readMonthOccurrences(
  db: NodePgDatabase,
  {
    month,
    currency,
    today,
    candidates = false,
  }: { month: Month; currency: string; today: string; candidates?: boolean },
): Promise<DatedOccurrence[]> {
  const { first, last } = monthDays(month);
  const items = await loadItems(
    db,
    and(
      eq(fixedPlanItems.currency, currency),
      lte(fixedPlanItems.startDate, last),
      or(isNull(fixedPlanItems.endDate), gte(fixedPlanItems.endDate, first)),
    ),
  );
  const occurrences = items
    .flatMap((item) => occurrencesBetween(item, first, last, today))
    .sort(compareOccurrences);
  return candidates ? withCandidates(db, currency, occurrences) : occurrences;
}

/**
 * Every overdue occurrence of the items of `currency` on `today`, from the
 * start of each item: neither skipped nor matched, due more than
 * `OVERDUE_AFTER_DAYS` days before `today`. By due date, with their
 * candidates when asked for.
 */
export async function listOverdueOccurrences(
  db: NodePgDatabase,
  {
    currency,
    today,
    candidates = false,
  }: { currency: string; today: string; candidates?: boolean },
): Promise<DatedOccurrence[]> {
  const occurrences = await overdueOccurrences(db, currency, today);
  return candidates ? withCandidates(db, currency, occurrences) : occurrences;
}

/** How many overdue occurrences the page of fixed items shows, the newest ones. */
export const OVERDUE_OCCURRENCES_SHOWN = 20;

/**
 * The newest `OVERDUE_OCCURRENCES_SHOWN` overdue occurrences of the items of
 * `currency` on `today` (as `listOverdueOccurrences` gives them), by due
 * date with their candidates, and how many older ones are left out, so an
 * item that started long ago does not fill the page.
 */
export async function readNewestOverdueOccurrences(
  db: NodePgDatabase,
  { currency, today }: { currency: string; today: string },
): Promise<{ occurrences: DatedOccurrence[]; older: number }> {
  const all = await overdueOccurrences(db, currency, today);
  const older = Math.max(0, all.length - OVERDUE_OCCURRENCES_SHOWN);
  return { occurrences: await withCandidates(db, currency, all.slice(older)), older };
}

async function overdueOccurrences(
  db: NodePgDatabase,
  currency: string,
  today: string,
): Promise<DatedOccurrence[]> {
  const lastDue = addDays(today, -(OVERDUE_AFTER_DAYS + 1));
  const items = await loadItems(
    db,
    and(eq(fixedPlanItems.currency, currency), lte(fixedPlanItems.startDate, lastDue)),
  );
  return items
    .flatMap((item) =>
      occurrencesBetween(item, item.schedule.startDate, lastDue, today).filter(
        (occurrence) => occurrence.status === "overdue",
      ),
    )
    .sort(compareOccurrences);
}

/** How many of the latest occurrences of an item its page shows. */
export const ITEM_OCCURRENCES_SHOWN = 12;

/**
 * The latest occurrences of the item `itemId`, up to its end or the end of
 * the month of `today`, whichever is first: at most `ITEM_OCCURRENCES_SHOWN`,
 * the latest first, with their state on `today` and their candidates. None
 * for an item that is not there.
 */
export async function readItemOccurrences(
  db: NodePgDatabase,
  { itemId, today }: { itemId: FixedPlanItemId; today: string },
): Promise<DatedOccurrence[]> {
  const [item] = await loadItems(db, eq(fixedPlanItems.id, itemId));
  if (item === undefined) {
    return [];
  }
  const monthEnd = monthDays(monthOfDate(today)).last;
  const { endDate } = item.schedule;
  const to = endDate !== null && endDate < monthEnd ? endDate : monthEnd;
  const occurrences = occurrencesBetween(item, item.schedule.startDate, to, today)
    .slice(-ITEM_OCCURRENCES_SHOWN)
    .reverse();
  return withCandidates(db, item.currency, occurrences);
}

/** The occurrence of a fixed item a transaction paid, for the page of the transaction. */
export type TransactionFixedPlanMatch = {
  itemId: FixedPlanItemId;
  itemName: string;
  dueDate: string;
  currency: string;
  /** What the match froze: the amount planned, without a sign. */
  amountMinor: bigint;
  categoryId: CategoryId;
  /** "Root / Subcategory", or the root alone. */
  categoryPath: string;
  label: string | null;
  reportingClass: FixedPlanTerms["reportingClass"];
  /** The transaction's own amount, with its sign, and booking date, for the differences. */
  transactionAmountMinor: bigint;
  bookingDate: string;
};

/** The occurrence of a fixed item the transaction `transactionId` paid, or null for none. */
export async function getTransactionFixedPlanMatch(
  db: NodePgDatabase,
  transactionId: TransactionId,
): Promise<TransactionFixedPlanMatch | null> {
  const [row] = await db
    .select({
      itemId: fixedPlanMatches.itemId,
      itemName: fixedPlanItems.name,
      dueDate: fixedPlanMatches.dueDate,
      currency: fixedPlanItems.currency,
      amountMinor: fixedPlanMatches.resolvedAmountMinor,
      categoryId: fixedPlanMatches.resolvedCategoryId,
      categoryName: categories.name,
      parentName: parentCategories.name,
      label: fixedPlanMatches.resolvedLabel,
      reportingClass: fixedPlanMatches.resolvedReportingClass,
      transactionAmountMinor: transactions.amountMinor,
      bookingDate: transactions.bookingDate,
    })
    .from(fixedPlanMatches)
    .innerJoin(fixedPlanItems, eq(fixedPlanItems.id, fixedPlanMatches.itemId))
    .innerJoin(transactions, eq(transactions.id, fixedPlanMatches.transactionId))
    .innerJoin(categories, eq(categories.id, fixedPlanMatches.resolvedCategoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(eq(fixedPlanMatches.transactionId, transactionId));
  if (row === undefined) {
    return null;
  }
  const { categoryName, parentName, ...match } = row;
  return {
    ...match,
    categoryPath: parentName === null ? categoryName : `${parentName} / ${categoryName}`,
  };
}

/** What the occurrence a transaction paid plans for it: the target its match froze. */
export type FixedPlanHint = {
  categoryId: CategoryId;
  label: string | null;
  reportingClass: FixedPlanTerms["reportingClass"];
};

/**
 * The target each of the transactions `ids` takes from the occurrence it paid
 * (the category, label and class its match froze), by transaction, in one
 * query; a transaction that paid no occurrence is not in the map. The list of
 * transactions presets its quick approval with it.
 */
export async function readFixedPlanHints(
  db: NodePgDatabase,
  ids: readonly TransactionId[],
): Promise<Map<TransactionId, FixedPlanHint>> {
  const hints = new Map<TransactionId, FixedPlanHint>();
  if (ids.length === 0) {
    return hints;
  }
  const rows = await db
    .select({
      transactionId: fixedPlanMatches.transactionId,
      categoryId: fixedPlanMatches.resolvedCategoryId,
      label: fixedPlanMatches.resolvedLabel,
      reportingClass: fixedPlanMatches.resolvedReportingClass,
    })
    .from(fixedPlanMatches)
    .where(inArray(fixedPlanMatches.transactionId, [...ids]));
  for (const { transactionId, ...hint } of rows) {
    hints.set(transactionId, hint);
  }
  return hints;
}
