// Reads the history of decisions in the shape the history page shows it: one
// page of entries narrowed by the filters of `filters.ts`, with their subjects
// and the size of their batch; the transaction, the subject or the batch a
// filter card is about; and the current names of the categories the entries
// point at.
//
// A record merged into another is that other record wherever the history
// shows it (`listMergeRedirects`): a subject of an entry is listed as the
// record it went into, with that record's name and link, and a subject filter
// by either record narrows the history to both. Entries and their subjects
// stay as they were written; the redirect applies only when they are read.
//
// Takes the database handle as a parameter and knows nothing about Next, so
// the database tests can load it. Enum values stay the English identifiers and
// amounts stay bigint in minor units; the page translates and formats them.
// The details of every entry are read through the strict schema of its kind
// (`parseHistoryDetails`), the same one they were written with. An entry this
// version cannot read (a kind, a source or a field written by a newer version,
// still there after the deployment is rolled back) is listed as unreadable and
// its problem logged, so one entry does not take the whole history down. Its
// subjects and batch come from the subjects table and the `batch_id` column,
// never from its details, so an unreadable entry has them too; a subject of a
// kind this version does not know is left out and logged the same way.
// Imports only packages and relative `.ts` paths.

import { and, count, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";

import { categoryFilterOptions } from "../catalog/category-options.ts";
import type { RootCategoryNode } from "../catalog/queries.ts";
import { APP_TIME_ZONE } from "../dates/time-zone.ts";
import {
  accounts,
  categories,
  classificationRules,
  fixedPlanItems,
  historyEntries,
  historyEntryKind,
  historyEntrySubjects,
  historySource,
  persons,
  tags,
  transactions,
} from "../db/schema.ts";
import type {
  AccountId,
  CategoryId,
  ClassificationRuleId,
  FixedPlanItemId,
  HistoryBatchId,
  HistoryEntryId,
  PersonId,
  TagId,
  TransactionId,
} from "../ids.ts";
import { describeRule, type RuleMatch } from "../rules/pattern.ts";
import type { HistoryArea } from "./areas.ts";
import {
  type HistoryDetails,
  type HistoryEntryKind,
  type HistorySource,
  parseHistoryDetails,
} from "./entries.ts";
import type { HistoryFilters } from "./filters.ts";
import {
  historyKinds,
  type HistorySubject,
  type HistorySubjectKind,
  HistorySubjectSchema,
} from "./kinds.ts";

type Transaction = typeof transactions.$inferSelect;

export const HISTORY_PAGE_SIZE = 50;

const HistorySourceSchema = z.enum(historySource.enumValues);

/**
 * The transaction an entry is about, as the history shows it; its description
 * is shown only in its details.
 */
export type HistoryTransaction = Pick<Transaction, "id" | "bookingDate" | "amountMinor"> & {
  accountName: string;
  /** The currency of the account, which is the currency of the transaction. */
  currency: string;
};

/** The subject of kind `K`. */
type HistorySubjectOf<K extends HistorySubjectKind> = Extract<HistorySubject, { kind: K }>;

/**
 * The kinds of subject whose name the query resolves, with the type of the
 * name: null when the record is gone. The view names the other kinds itself
 * (a category by its path from `historyCategoryPaths`).
 */
type ResolvedSubjectNames = {
  account: string | null;
  person: string | null;
  fixed_plan_item: string | null;
  classification_rule: RuleSubjectName | null;
  tag: string | null;
};

/**
 * What names a classification rule in the history: what it matches in words
 * and the category and label it suggests now, which the view names by the
 * path of the category. A deleted rule is hidden, not gone, so it keeps its
 * name; it is gone only with its category or the account it is narrowed to.
 */
export type RuleSubjectName = { match: RuleMatch; categoryId: CategoryId; label: string | null };

/**
 * The kinds of subject whose records keep their name in the entry of their
 * deletion (`removedName`), which the history shows once they are gone.
 */
type RemovedNameSubjectKind = "fixed_plan_item" | "tag";

/**
 * The kinds of subject whose records can be merged into another record of the
 * kind, each with its map in `MergeRedirects`.
 */
type MergedSubjectKind = "account" | "category";

/**
 * A subject of an entry of the list: `{ kind, id }`, and its current `name`
 * for a kind the query resolves (an account or a person, null when it is
 * gone). A record merged into another is listed as the record it went into,
 * once however many of its subjects went there; `mergedIds` then holds the
 * IDs the entry named, so a renderer finds the name by the IDs of its details.
 */
export type HistorySubjectItem = {
  [K in HistorySubjectKind]: HistorySubjectOf<K> &
    (K extends keyof ResolvedSubjectNames ? { name: ResolvedSubjectNames[K] } : unknown) &
    (K extends RemovedNameSubjectKind ? { removedName?: string } : unknown) &
    (K extends MergedSubjectKind
      ? { mergedIds?: readonly HistorySubjectOf<K>["id"][] }
      : unknown);
}[HistorySubjectKind];

/**
 * Where each merged record went: for an account or a category merged into
 * another, the record it is now part of, at the end of the chain when that
 * record was merged in turn (A into B, then B into C: A and B both to C).
 */
export type MergeRedirects = {
  accounts: ReadonlyMap<AccountId, AccountId>;
  categories: ReadonlyMap<CategoryId, CategoryId>;
};

/** Merged into nothing: the redirects of a history without merges. */
export const NO_MERGE_REDIRECTS: MergeRedirects = {
  accounts: new Map(),
  categories: new Map(),
};

/** The batch of an entry, with the number of entries in it. */
export type HistoryBatch = { id: HistoryBatchId; size: number };

/** What every entry of the list has, whether it can be read or not. */
type HistoryListItemBase = {
  id: HistoryEntryId;
  recordedAt: Date;
  /** The transaction the entry is about, kept when the transaction is gone. */
  transactionId: TransactionId | null;
  /** Null for an entry about no transaction and for a transaction that no longer exists. */
  transaction: HistoryTransaction | null;
  /** Null for an entry of no batch. */
  batch: HistoryBatch | null;
  /** The records the entry is about besides its transaction, in a fixed order. */
  subjects: HistorySubjectItem[];
};

/** One entry of the history, its details typed by its kind. */
export type ReadableHistoryListItem = {
  [K in HistoryEntryKind]: HistoryListItemBase & {
    kind: K;
    source: HistorySource;
    details: HistoryDetails<K>;
  };
}[HistoryEntryKind];

/**
 * An entry whose kind, source or details do not match what this version
 * knows; it keeps only what every entry has, and `kind` is null.
 */
export type UnreadableHistoryListItem = HistoryListItemBase & { kind: null };

/** One entry of the list: readable, or unreadable and shown as such. */
export type HistoryListItem = ReadableHistoryListItem | UnreadableHistoryListItem;

export type HistoryList = {
  items: HistoryListItem[];
  total: number;
  /** The page shown, from 1 to `pageCount`. */
  page: number;
  /** At least 1, even without entries. */
  pageCount: number;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** The kinds of the area, by the registry; none for an area without kinds yet. */
function kindsOfArea(area: HistoryArea): HistoryEntryKind[] {
  return historyEntryKind.enumValues.filter((kind) => historyKinds[kind].area === area);
}

/**
 * The conditions of the filters, all of which must hold. The period is made of
 * calendar days in Poland, both inclusive: from midnight of `from` to before
 * midnight of the day after `to`, in `APP_TIME_ZONE` whatever the time zone of
 * the database session, so a day has 23 or 25 hours when the clocks change.
 */
function filterConditions(
  filters: HistoryFilters,
  subjectIds: readonly string[],
): SQL | undefined {
  const conditions: SQL[] = [];
  if (filters.transactionId !== undefined) {
    conditions.push(eq(historyEntries.transactionId, filters.transactionId));
  }
  if (filters.area !== undefined) {
    const kinds = kindsOfArea(filters.area);
    // An area without kinds has no entries, rather than no filter.
    conditions.push(kinds.length === 0 ? sql`false` : inArray(historyEntries.kind, kinds));
  }
  if (filters.kind !== undefined) {
    conditions.push(eq(historyEntries.kind, filters.kind));
  }
  if (filters.source !== undefined) {
    conditions.push(eq(historyEntries.source, filters.source));
  }
  if (filters.batchId !== undefined) {
    conditions.push(eq(historyEntries.batchId, filters.batchId));
  }
  if (filters.subject !== undefined) {
    // By history_entry_subjects_subject_kind_subject_id_entry_id_idx.
    conditions.push(
      sql`exists (select 1 from ${historyEntrySubjects} where ${and(
        eq(historyEntrySubjects.subjectKind, filters.subject.kind),
        inArray(historyEntrySubjects.subjectId, [...subjectIds]),
        eq(historyEntrySubjects.entryId, historyEntries.id),
      )})`,
    );
  }
  if (filters.from !== undefined) {
    conditions.push(
      sql`${historyEntries.recordedAt} >=
        ((${filters.from}::date)::timestamp AT TIME ZONE ${APP_TIME_ZONE}::text)`,
    );
  }
  if (filters.to !== undefined) {
    conditions.push(
      sql`${historyEntries.recordedAt} <
        (((${filters.to}::date) + 1)::timestamp AT TIME ZONE ${APP_TIME_ZONE}::text)`,
    );
  }
  return and(...conditions);
}

/**
 * One page of the entries that match the filters, the latest first; entries
 * recorded at the same moment (one database transaction) by ID, the later
 * first (IDs are UUIDv7). A page outside `1…pageCount` gives the nearest one.
 * `redirects` are the merges as `listMergeRedirects` read them for the whole
 * request; read here when not given.
 */
export async function listHistoryEntries(
  db: NodePgDatabase,
  filters: HistoryFilters,
  page: number,
  redirects?: MergeRedirects,
): Promise<HistoryList> {
  redirects ??= await listMergeRedirects(db);
  const where = filterConditions(
    filters,
    filters.subject === undefined ? [] : subjectRecordIds(filters.subject, redirects),
  );
  const [{ total }] = await db.select({ total: count() }).from(historyEntries).where(where);
  const pageCount = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
  const shown = clamp(Number.isInteger(page) ? page : 1, 1, pageCount);

  const rows = await db
    .select({
      id: historyEntries.id,
      recordedAt: historyEntries.recordedAt,
      kind: historyEntries.kind,
      source: historyEntries.source,
      details: historyEntries.details,
      transactionId: historyEntries.transactionId,
      batchId: historyEntries.batchId,
      // Null when the entry has no transaction or its transaction is gone.
      foundTransactionId: transactions.id,
      bookingDate: transactions.bookingDate,
      amountMinor: transactions.amountMinor,
      accountName: accounts.name,
      currency: accounts.currency,
    })
    .from(historyEntries)
    .leftJoin(transactions, eq(transactions.id, historyEntries.transactionId))
    .leftJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(where)
    // NULLS LAST matches history_entries_recorded_at_id_idx, so the page is read
    // from the index; a plain DESC means NULLS FIRST, which PostgreSQL does not
    // take as the same order even on NOT NULL columns, and sorts every entry.
    .orderBy(
      sql`${historyEntries.recordedAt} DESC NULLS LAST`,
      sql`${historyEntries.id} DESC NULLS LAST`,
    )
    .limit(HISTORY_PAGE_SIZE)
    .offset((shown - 1) * HISTORY_PAGE_SIZE);

  // Read for the entries of the page only, so the page query keeps its index.
  const entryIds = rows.map((row) => row.id);
  const batchIds = [
    ...new Set(rows.flatMap((row) => (row.batchId === null ? [] : [row.batchId]))),
  ];
  const [subjects, batchSizes] = await Promise.all([
    listSubjects(db, entryIds, redirects),
    countBatchEntries(db, batchIds),
  ]);

  const items = rows.map((row) => {
    const { foundTransactionId, bookingDate, amountMinor, accountName, currency } = row;
    const transaction =
      foundTransactionId === null ||
      bookingDate === null ||
      amountMinor === null ||
      accountName === null ||
      currency === null
        ? null
        : { id: foundTransactionId, bookingDate, amountMinor, accountName, currency };
    const base = {
      id: row.id,
      recordedAt: row.recordedAt,
      transactionId: row.transactionId,
      transaction,
      batch:
        row.batchId === null
          ? null
          : { id: row.batchId, size: batchSizes.get(row.batchId) ?? 0 },
      subjects: subjects.get(row.id) ?? [],
    };
    try {
      // The details are typed by the kind of the same row, which TypeScript cannot follow.
      return {
        ...base,
        kind: row.kind,
        source: HistorySourceSchema.parse(row.source),
        details: parseHistoryDetails(row.kind, row.details),
      } as ReadableHistoryListItem;
    } catch (error) {
      // The problem names the kind, paths and codes, never a value.
      const problem =
        error instanceof z.ZodError
          ? "its source is not known"
          : error instanceof Error
            ? error.message
            : "unknown problem";
      console.error(`History entry ${row.id} cannot be read: ${problem}`);
      return { ...base, kind: null } satisfies UnreadableHistoryListItem;
    }
  });

  return { items, total, page: shown, pageCount };
}

/** A subject as stored, its kind as the database gives it. */
export type HistorySubjectRow = {
  entryId: HistoryEntryId;
  subjectKind: string;
  subjectId: string;
};

/**
 * The subjects of the rows by entry, in the order of the rows. A row whose
 * kind this version does not know (a value of `history_subject_kind` added by
 * a newer version, still there after the deployment is rolled back) or whose
 * ID does not fit its kind is left out and logged with the ID of its entry,
 * never its values, so the entry is still listed.
 */
export function readHistorySubjects(
  rows: readonly HistorySubjectRow[],
): Map<HistoryEntryId, HistorySubject[]> {
  const subjects = new Map<HistoryEntryId, HistorySubject[]>();
  for (const row of rows) {
    const parsed = HistorySubjectSchema.safeParse({ kind: row.subjectKind, id: row.subjectId });
    if (!parsed.success) {
      const problem = parsed.error.issues.map((issue) => issue.code).join(", ");
      console.error(`A subject of history entry ${row.entryId} cannot be read: ${problem}`);
      continue;
    }
    subjects.set(row.entryId, [...(subjects.get(row.entryId) ?? []), parsed.data]);
  }
  return subjects;
}

/** The current names of the records whose names the query resolves, by kind. */
type SubjectNames = {
  accounts: ReadonlyMap<AccountId, string>;
  persons: ReadonlyMap<PersonId, string>;
  fixedPlanItems: ReadonlyMap<FixedPlanItemId, string>;
  rules: ReadonlyMap<ClassificationRuleId, RuleSubjectName>;
  tags: ReadonlyMap<TagId, string>;
  /** The names the entries of their deletion kept, of the fixed items that are gone. */
  removedFixedPlanItems: ReadonlyMap<FixedPlanItemId, string>;
  /** The same of the tags that are gone. */
  removedTags: ReadonlyMap<TagId, string>;
};

/** The subject with its name, for a kind whose name the query resolves. */
function namedSubject(subject: HistorySubject, names: SubjectNames): HistorySubjectItem {
  switch (subject.kind) {
    case "account":
      return { ...subject, name: names.accounts.get(subject.id) ?? null };
    case "category":
      return subject;
    case "person":
      return { ...subject, name: names.persons.get(subject.id) ?? null };
    case "fixed_plan_item": {
      const name = names.fixedPlanItems.get(subject.id) ?? null;
      const removedName = name === null ? names.removedFixedPlanItems.get(subject.id) : undefined;
      return removedName === undefined ? { ...subject, name } : { ...subject, name, removedName };
    }
    case "classification_rule":
      return { ...subject, name: names.rules.get(subject.id) ?? null };
    case "tag": {
      const name = names.tags.get(subject.id) ?? null;
      const removedName = name === null ? names.removedTags.get(subject.id) : undefined;
      return removedName === undefined ? { ...subject, name } : { ...subject, name, removedName };
    }
  }
}

/** The rules `ids` that are still there, by ID, with what names them. */
async function ruleSubjectNames(
  db: NodePgDatabase,
  ids: readonly ClassificationRuleId[],
): Promise<Map<ClassificationRuleId, RuleSubjectName>> {
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({
      id: classificationRules.id,
      pattern: classificationRules.pattern,
      counterpartyName: classificationRules.counterpartyName,
      categoryId: classificationRules.categoryId,
      label: classificationRules.label,
    })
    .from(classificationRules)
    .where(inArray(classificationRules.id, [...ids]));
  return new Map(
    rows.map((row) => [
      row.id,
      { match: describeRule(row), categoryId: row.categoryId, label: row.label },
    ]),
  );
}

/**
 * The details of the entries of the deletion `kind` about the records `ids`,
 * named by `field` in the details; an entry this version cannot read is left
 * out.
 */
async function deletionDetails<K extends "fixed_item_deleted" | "tag_deleted">(
  db: NodePgDatabase,
  kind: K,
  field: keyof HistoryDetails<K> & string,
  ids: readonly string[],
): Promise<HistoryDetails<K>[]> {
  if (ids.length === 0) {
    return [];
  }
  const rows = await db
    .select({ details: historyEntries.details })
    .from(historyEntries)
    .where(
      and(
        eq(historyEntries.kind, kind),
        inArray(sql<string>`${historyEntries.details} ->> ${field}`, [...ids]),
      ),
    );
  return rows.flatMap((row) => {
    try {
      return [parseHistoryDetails(kind, row.details)];
    } catch (error) {
      console.error(error instanceof Error ? error.message : `An entry "${kind}" cannot be read.`);
      return [];
    }
  });
}

/** The names the entries of the deletion of the fixed items `ids` kept, for the items that are gone. */
async function removedFixedItemNames(
  db: NodePgDatabase,
  ids: readonly FixedPlanItemId[],
): Promise<Map<FixedPlanItemId, string>> {
  const deletions = await deletionDetails(db, "fixed_item_deleted", "itemId", ids);
  return new Map(deletions.map((details) => [details.itemId, details.removedName]));
}

/** The names the entries of the deletion of the tags `ids` kept, for the tags that are gone. */
async function removedTagNames(
  db: NodePgDatabase,
  ids: readonly TagId[],
): Promise<Map<TagId, string>> {
  const deletions = await deletionDetails(db, "tag_deleted", "tagId", ids);
  return new Map(deletions.map((details) => [details.tagId, details.removedName]));
}

/**
 * The subject as the history shows it: a record merged into another as the
 * record it went into, with the ID the entry named in `mergedIds`.
 */
function redirectedSubject(
  subject: HistorySubject,
  redirects: MergeRedirects,
): { subject: HistorySubject; mergedId: string | null } {
  switch (subject.kind) {
    case "account": {
      const target = redirects.accounts.get(subject.id);
      return target === undefined
        ? { subject, mergedId: null }
        : { subject: { kind: "account", id: target }, mergedId: subject.id };
    }
    case "category": {
      const target = redirects.categories.get(subject.id);
      return target === undefined
        ? { subject, mergedId: null }
        : { subject: { kind: "category", id: target }, mergedId: subject.id };
    }
    case "person":
    case "fixed_plan_item":
    case "classification_rule":
    case "tag":
      return { subject, mergedId: null };
  }
}

/**
 * The subjects of one entry as the history shows them: each merged record
 * replaced by the record it went into, and each record once, in the order of
 * its first mention, with the merged IDs that led to it.
 */
function redirectedSubjects(
  subjects: readonly HistorySubject[],
  redirects: MergeRedirects,
): { subject: HistorySubject; mergedIds: string[] }[] {
  const shown = new Map<string, { subject: HistorySubject; mergedIds: string[] }>();
  for (const recorded of subjects) {
    const { subject, mergedId } = redirectedSubject(recorded, redirects);
    const key = `${subject.kind}:${subject.id}`;
    const item = shown.get(key) ?? { subject, mergedIds: [] };
    if (mergedId !== null && !item.mergedIds.includes(mergedId)) {
      item.mergedIds.push(mergedId);
    }
    shown.set(key, item);
  }
  return [...shown.values()];
}

/**
 * The subjects with the names the query resolves: the current names of the
 * accounts and of the people, in one query for each kind; null for a record
 * that is gone. A merged account or category is listed as the record it went
 * into.
 */
async function resolveSubjectNames(
  db: NodePgDatabase,
  subjects: ReadonlyMap<HistoryEntryId, HistorySubject[]>,
  redirects: MergeRedirects,
): Promise<Map<HistoryEntryId, HistorySubjectItem[]>> {
  const shown = new Map(
    [...subjects].map(([entryId, entrySubjects]) => [
      entryId,
      redirectedSubjects(entrySubjects, redirects),
    ]),
  );
  const all = [...shown.values()].flat().map((item) => item.subject);
  const accountIds = [
    ...new Set(all.flatMap((subject) => (subject.kind === "account" ? [subject.id] : []))),
  ];
  const personIds = [
    ...new Set(all.flatMap((subject) => (subject.kind === "person" ? [subject.id] : []))),
  ];
  const fixedItemIds = [
    ...new Set(all.flatMap((subject) => (subject.kind === "fixed_plan_item" ? [subject.id] : []))),
  ];
  const ruleIds = [
    ...new Set(
      all.flatMap((subject) => (subject.kind === "classification_rule" ? [subject.id] : [])),
    ),
  ];
  const tagIds = [
    ...new Set(all.flatMap((subject) => (subject.kind === "tag" ? [subject.id] : []))),
  ];
  const [accountRows, personRows, fixedItemRows, rules, tagRows] = await Promise.all([
    accountIds.length === 0
      ? []
      : db
          .select({ id: accounts.id, name: accounts.name })
          .from(accounts)
          .where(inArray(accounts.id, accountIds)),
    personIds.length === 0
      ? []
      : db
          .select({ id: persons.id, name: persons.name })
          .from(persons)
          .where(inArray(persons.id, personIds)),
    fixedItemIds.length === 0
      ? []
      : db
          .select({ id: fixedPlanItems.id, name: fixedPlanItems.name })
          .from(fixedPlanItems)
          .where(inArray(fixedPlanItems.id, fixedItemIds)),
    ruleSubjectNames(db, ruleIds),
    tagIds.length === 0
      ? []
      : db.select({ id: tags.id, name: tags.name }).from(tags).where(inArray(tags.id, tagIds)),
  ]);
  const fixedItemNames = new Map(fixedItemRows.map((row) => [row.id, row.name]));
  const tagNames = new Map(tagRows.map((row) => [row.id, row.name]));
  const names: SubjectNames = {
    accounts: new Map(accountRows.map((row) => [row.id, row.name])),
    persons: new Map(personRows.map((row) => [row.id, row.name])),
    fixedPlanItems: fixedItemNames,
    rules,
    removedFixedPlanItems: await removedFixedItemNames(
      db,
      fixedItemIds.filter((id) => !fixedItemNames.has(id)),
    ),
    tags: tagNames,
    removedTags: await removedTagNames(
      db,
      tagIds.filter((id) => !tagNames.has(id)),
    ),
  };
  return new Map(
    [...shown].map(([entryId, items]) => [
      entryId,
      items.map(({ subject, mergedIds }) => withMergedIds(namedSubject(subject, names), mergedIds)),
    ]),
  );
}

/**
 * The subject with the IDs of the merged records the entry named for it, when
 * there are any. The IDs are those of records of its own kind, which the
 * redirects of that kind gave.
 */
function withMergedIds(item: HistorySubjectItem, mergedIds: readonly string[]): HistorySubjectItem {
  if (mergedIds.length === 0) {
    return item;
  }
  switch (item.kind) {
    case "account":
      return { ...item, mergedIds: mergedIds as AccountId[] };
    case "category":
      return { ...item, mergedIds: mergedIds as CategoryId[] };
    case "person":
    case "fixed_plan_item":
    case "classification_rule":
    case "tag":
      return item;
  }
}

/** The subjects of the entries, with their names, by entry. */
async function listSubjects(
  db: NodePgDatabase,
  entryIds: readonly HistoryEntryId[],
  redirects: MergeRedirects,
): Promise<Map<HistoryEntryId, HistorySubjectItem[]>> {
  if (entryIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({
      entryId: historyEntrySubjects.entryId,
      // As text, so a value this version's enum does not know is still read.
      subjectKind: sql<string>`${historyEntrySubjects.subjectKind}::text`,
      subjectId: historyEntrySubjects.subjectId,
    })
    .from(historyEntrySubjects)
    .where(inArray(historyEntrySubjects.entryId, [...entryIds]))
    .orderBy(
      historyEntrySubjects.entryId,
      historyEntrySubjects.subjectKind,
      historyEntrySubjects.subjectId,
    );
  return resolveSubjectNames(db, readHistorySubjects(rows), redirects);
}

/** The number of entries of each batch, in one query. */
async function countBatchEntries(
  db: NodePgDatabase,
  batchIds: readonly HistoryBatchId[],
): Promise<Map<HistoryBatchId, number>> {
  if (batchIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({ batchId: historyEntries.batchId, size: count() })
    .from(historyEntries)
    .where(inArray(historyEntries.batchId, [...batchIds]))
    .groupBy(historyEntries.batchId);
  return new Map(
    rows.flatMap(({ batchId, size }) => (batchId === null ? [] : [[batchId, size] as const])),
  );
}

/**
 * The transaction of a transaction filter: found, gone but with entries about
 * it (so it was deleted), or unknown, with neither the transaction nor an
 * entry about it (an address with a typo, or a transaction deleted before it
 * had any entry, which the history cannot tell apart).
 */
export type HistoryTransactionLookup =
  | { status: "found"; transaction: HistoryTransaction }
  | { status: "deleted" }
  | { status: "unknown" };

/** The transaction a transaction filter is about, also when it has no entries. */
export async function getHistoryTransaction(
  db: NodePgDatabase,
  id: TransactionId,
): Promise<HistoryTransactionLookup> {
  const [row] = await db
    .select({
      id: transactions.id,
      bookingDate: transactions.bookingDate,
      amountMinor: transactions.amountMinor,
      accountName: accounts.name,
      currency: accounts.currency,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(eq(transactions.id, id));
  if (row !== undefined) {
    return { status: "found", transaction: row };
  }
  const [entry] = await db
    .select({ id: historyEntries.id })
    .from(historyEntries)
    .where(eq(historyEntries.transactionId, id))
    .limit(1);
  return entry === undefined ? { status: "unknown" } : { status: "deleted" };
}

/**
 * The current name of every category of the tree, as "Root" or "Root /
 * Subcategory" by `categoryFilterOptions`, by ID, and of every category merged
 * into another (`redirects`) the name of the category it went into, at the
 * end of its chain. This is the one place where the history turns the
 * category IDs of its entries into names: entries never change, so they show
 * the name a category has now, and a category missing from the map was
 * deleted without a merge.
 */
export function historyCategoryPaths(
  tree: readonly RootCategoryNode[],
  redirects: MergeRedirects,
): ReadonlyMap<CategoryId, string> {
  const paths = new Map(categoryFilterOptions(tree).map((option) => [option.id, option.label]));
  for (const [source, target] of redirects.categories) {
    const path = paths.get(target);
    // A target deleted since (without a merge) names its merged categories deleted too.
    if (path !== undefined && !paths.has(source)) {
      paths.set(source, path);
    }
  }
  return paths;
}

/**
 * The record of a subject filter, by kind: found (an account or a person with
 * its current name; a category is named by the view from `historyCategoryPaths`), gone but
 * with entries about it (deleted), or unknown, with neither the record nor an
 * entry about it, as for a transaction filter.
 */
export type HistorySubjectLookup = {
  [K in HistorySubjectKind]:
    | ({ kind: K; status: "found" } & (K extends keyof ResolvedSubjectNames
        ? { name: NonNullable<ResolvedSubjectNames[K]> }
        : unknown))
    | ({ kind: K; status: "deleted" } & (K extends RemovedNameSubjectKind
        ? { removedName?: string }
        : unknown))
    | { kind: K; status: "unknown" };
}[HistorySubjectKind];

/**
 * Where each merged record went, from the entries of the merges: one query for
 * the entries of every kind of merge, each merge read through the schema of
 * its kind. A chain of merges ends at its last record, as `MergeRedirects`
 * says. An entry of a merge this version cannot read is left out and logged,
 * as on the list.
 */
export async function listMergeRedirects(db: NodePgDatabase): Promise<MergeRedirects> {
  const rows = await db
    .select({
      id: historyEntries.id,
      kind: historyEntries.kind,
      details: historyEntries.details,
    })
    .from(historyEntries)
    // In no order: a record is merged once, as it is gone after it. Read
    // through the index `history_entries_kind_idx`.
    .where(inArray(historyEntries.kind, ["account_merged", "category_merged"]));
  const accountsMerged = new Map<AccountId, AccountId>();
  const categoriesMerged = new Map<CategoryId, CategoryId>();
  for (const row of rows) {
    try {
      if (row.kind === "category_merged") {
        const { sourceId, targetId } = parseHistoryDetails("category_merged", row.details);
        categoriesMerged.set(sourceId, targetId);
      } else {
        const { sourceId, targetId } = parseHistoryDetails("account_merged", row.details);
        accountsMerged.set(sourceId, targetId);
      }
    } catch (error) {
      const problem = error instanceof Error ? error.message : "unknown problem";
      console.error(`History entry ${row.id} cannot be read: ${problem}`);
    }
  }
  return {
    accounts: lastRecords(accountsMerged),
    categories: lastRecords(categoriesMerged),
  };
}

/**
 * Every source of `direct` (merged into the record it maps to) mapped to the
 * last record of its chain. A record is merged once, as it is gone after it,
 * so a chain has no loop; one in broken data ends where it would repeat.
 */
function lastRecords<Id extends string>(direct: ReadonlyMap<Id, Id>): Map<Id, Id> {
  const last = new Map<Id, Id>();
  for (const source of direct.keys()) {
    const seen = new Set<Id>([source]);
    let target = direct.get(source) as Id;
    for (let next = direct.get(target); next !== undefined && !seen.has(target); ) {
      seen.add(target);
      target = next;
      next = direct.get(target);
    }
    last.set(source, target);
  }
  return last;
}

/**
 * The IDs a subject filter takes: the record the history shows for it (the
 * record it went into, when it was merged) and every record merged into that
 * one, so the history of a record includes the entries about the records
 * merged into it, from before the merge too.
 */
function subjectRecordIds(subject: HistorySubject, redirects: MergeRedirects): string[] {
  const shown = redirectedSubject(subject, redirects).subject.id;
  const ofKind: ReadonlyMap<string, string> | null =
    subject.kind === "account"
      ? redirects.accounts
      : subject.kind === "category"
        ? redirects.categories
        : null;
  if (ofKind === null) {
    return [shown];
  }
  const merged = [...ofKind].flatMap(([source, target]) => (target === shown ? [source] : []));
  return [shown, ...merged];
}

/** The record of `subject` when it exists, as a found lookup. */
async function findSubjectRecord(
  db: NodePgDatabase,
  subject: HistorySubject,
): Promise<HistorySubjectLookup | null> {
  switch (subject.kind) {
    case "account": {
      const [row] = await db
        .select({ name: accounts.name })
        .from(accounts)
        .where(eq(accounts.id, subject.id));
      return row === undefined ? null : { kind: "account", status: "found", name: row.name };
    }
    case "category": {
      const [row] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.id, subject.id));
      return row === undefined ? null : { kind: "category", status: "found" };
    }
    case "person": {
      const [row] = await db
        .select({ name: persons.name })
        .from(persons)
        .where(eq(persons.id, subject.id));
      return row === undefined ? null : { kind: "person", status: "found", name: row.name };
    }
    case "fixed_plan_item": {
      const [row] = await db
        .select({ name: fixedPlanItems.name })
        .from(fixedPlanItems)
        .where(eq(fixedPlanItems.id, subject.id));
      return row === undefined
        ? null
        : { kind: "fixed_plan_item", status: "found", name: row.name };
    }
    case "classification_rule": {
      const name = (await ruleSubjectNames(db, [subject.id])).get(subject.id);
      return name === undefined ? null : { kind: "classification_rule", status: "found", name };
    }
    case "tag": {
      const [row] = await db.select({ name: tags.name }).from(tags).where(eq(tags.id, subject.id));
      return row === undefined ? null : { kind: "tag", status: "found", name: row.name };
    }
  }
}

/**
 * The record a subject filter is about, also when it has no entries. A record
 * merged into another is that other record: its lookup is the lookup of the
 * record it went into. `redirects` as for `listHistoryEntries`.
 */
export async function getHistorySubject(
  db: NodePgDatabase,
  subject: HistorySubject,
  redirects?: MergeRedirects,
): Promise<HistorySubjectLookup> {
  redirects ??= await listMergeRedirects(db);
  const found = await findSubjectRecord(db, redirectedSubject(subject, redirects).subject);
  if (found !== null) {
    return found;
  }
  const [entry] = await db
    .select({ entryId: historyEntrySubjects.entryId })
    .from(historyEntrySubjects)
    .where(
      and(
        eq(historyEntrySubjects.subjectKind, subject.kind),
        inArray(historyEntrySubjects.subjectId, subjectRecordIds(subject, redirects)),
      ),
    )
    .limit(1);
  if (entry === undefined) {
    return { kind: subject.kind, status: "unknown" };
  }
  if (subject.kind === "fixed_plan_item") {
    const removedName = (await removedFixedItemNames(db, [subject.id])).get(subject.id);
    return removedName === undefined
      ? { kind: subject.kind, status: "deleted" }
      : { kind: subject.kind, status: "deleted", removedName };
  }
  if (subject.kind === "tag") {
    const removedName = (await removedTagNames(db, [subject.id])).get(subject.id);
    return removedName === undefined
      ? { kind: subject.kind, status: "deleted" }
      : { kind: subject.kind, status: "deleted", removedName };
  }
  return { kind: subject.kind, status: "deleted" };
}

/**
 * The batch of a batch filter: found with the number of its entries, or
 * unknown when no entry has it. A batch is never deleted, since its entries
 * never change.
 */
export type HistoryBatchLookup = { status: "found"; size: number } | { status: "unknown" };

/** The batch a batch filter is about. */
export async function getHistoryBatch(
  db: NodePgDatabase,
  id: HistoryBatchId,
): Promise<HistoryBatchLookup> {
  const [{ size }] = await db
    .select({ size: count() })
    .from(historyEntries)
    .where(eq(historyEntries.batchId, id));
  return size === 0 ? { status: "unknown" } : { status: "found", size };
}
