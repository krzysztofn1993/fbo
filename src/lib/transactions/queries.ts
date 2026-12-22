// Reads the transaction list and the details of one transaction in the shape
// the pages show them, the list narrowed by the filters of `filters.ts`.
//
// Takes the database handle as a parameter and knows nothing about Next, so
// the database tests can load it. Enum values stay the English identifiers and
// amounts stay bigint in minor units; the pages translate and format them. The
// list and the details derive the classification state from the parts by the
// SQL rule in `classification-state-sql.ts`, never read from a column, so the
// state shown, the state filter and the count agree; its TypeScript twin, with
// a parity test, is in `classification-state.ts`. The details also carry what
// the approval form needs: the category of each part, its type and kind and
// whether it can take a part (`isSelectableCategory`), and the version of the
// transaction that the writes of `classification-write.ts` compare; and the
// labels that carry the business tax class, which the form suggests the class
// for; and whether a rule can be made from a transaction (`canRememberAsRule`). The person of a transaction is the one set on it by hand, else the
// person of its account (`effectivePerson`), as its reporting scope is
// (`effectiveScope`). Imports only packages and relative `.ts` paths.

import {
  and,
  asc,
  count,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

import {
  type CategorySuggestionDetails,
  type CategorySuggestionMark,
  getCurrentCategorySuggestion,
  readSuggestionMarks,
} from "../category-suggestions/queries.ts";
import { hasCurrentSuggestion } from "../category-suggestions/suggestion-sql.ts";
import { labelKeySql } from "../catalog/label-sql.ts";
import { effectivePerson } from "../catalog/person-sql.ts";
import {
  accounts,
  bankConnections,
  bankSyncRuns,
  categories,
  legacyTransactionSources,
  persons,
  possibleDuplicates,
  transactionBankSources,
  transactionParts,
  transactions,
  transactionTags,
} from "../db/schema.ts";
import { uuidIn } from "../db/uuid-any.ts";
import type { CategoryId, PersonId, TagId, TransactionId } from "../ids.ts";
import { countedPartLabel } from "../reporting/part-rules-sql.ts";
import { inView } from "../reporting/view-sql.ts";
import { type FixedPlanHint, readFixedPlanHints } from "../fixed-plan/queries.ts";
import { normalizeText } from "../rules/normalize.ts";
import type { Target } from "../rules/target.ts";
import { readTransactionTags, type TagSummary } from "../tags/queries.ts";
import { isSelectableCategory, taxLabelKey } from "./classification-approval.ts";
import type { ClassificationState } from "./classification-state.ts";
import {
  classificationStateColumn,
  classificationStates,
} from "./classification-state-sql.ts";
import { categoryHasChildren, transactionVersion } from "./approval-sql.ts";
import type { ReportingClass, TransactionFilters } from "./filters.ts";
import type { MoveGroup } from "./move-impact.ts";
import type { MoveSelection } from "./move-selection.ts";
import { hasPossibleDuplicate } from "./possible-duplicate-sql.ts";

type Account = typeof accounts.$inferSelect;
type Transaction = typeof transactions.$inferSelect;
type TransactionPart = typeof transactionParts.$inferSelect;
type Category = typeof categories.$inferSelect;
type LegacySourceKind = (typeof legacyTransactionSources.$inferSelect)["sourceKind"];

export const TRANSACTIONS_PAGE_SIZE = 50;

/** The category of a part; `parentCategoryName` is null when it is a root category. */
export type PartCategory = { categoryName: string; parentCategoryName: string | null };

/**
 * What a quick approval from the list needs of a row it is offered on: the
 * target of the only part (null without parts), and for a row without parts
 * the target of the occurrence of a fixed item it paid (null otherwise).
 */
export type QuickApprovalRow = {
  part: Target | null;
  fixedPlanHint: FixedPlanHint | null;
};

export type TransactionListItem = Pick<
  Transaction,
  "id" | "bookingDate" | "description" | "amountMinor" | "reportingScopeOverride"
> & {
  accountName: string;
  /** Whether the transaction has a comment; the list shows only that it has one. */
  hasComment: boolean;
  /** The currency of the account, which is the currency of the transaction. */
  currency: string;
  state: ClassificationState;
  /** In the order of the part IDs. */
  parts: PartCategory[];
  hasPossibleDuplicate: boolean;
  /** The current suggestion of a category, or null without one. */
  categorySuggestion: CategorySuggestionMark | null;
  /** The version of the transaction (`transactionVersion`), which an approval sends back. */
  version: string;
  /**
   * Null unless the transaction is `unclassified`, or `needs_review` with
   * exactly one part: only then is a quick approval offered on its row.
   */
  quickApproval: QuickApprovalRow | null;
  /** In Polish order of the names. */
  tags: TagSummary[];
};

/**
 * The full amounts of the listed transactions of one currency: what came in,
 * what went out (zero or negative) and both together. Whatever the
 * classification: also without a category, in review and between own accounts.
 */
export type TransactionListSum = {
  currency: string;
  inflowMinor: bigint;
  outflowMinor: bigint;
  totalMinor: bigint;
};

export type TransactionList = {
  items: TransactionListItem[];
  total: number;
  /**
   * The sums of all `total` transactions, on every page of the list, by
   * currency code; never added across currencies.
   */
  sums: TransactionListSum[];
  /** The page shown, from 1 to `pageCount`. */
  page: number;
  /** At least 1, even without transactions. */
  pageCount: number;
};

export type TransactionPartDetails = PartCategory &
  Pick<
    TransactionPart,
    "id" | "categoryId" | "amountMinor" | "label" | "reportingClass" | "approved"
  > & {
    categoryType: Category["type"];
    categoryKind: Category["kind"];
    /** Whether the category can take a part, by `isSelectableCategory`. */
    categorySelectable: boolean;
  };

/** The other transaction of a possible duplicate pair. */
export type PossibleDuplicate = Pick<
  Transaction,
  "id" | "bookingDate" | "amountMinor" | "description" | "origin"
> & {
  currency: string;
  sourceKind: LegacySourceKind | null;
};

type LegacyTransactionSource = typeof legacyTransactionSources.$inferSelect;

/**
 * Where a migrated transaction can be found in its source: the file, sheet,
 * cell and raw value of a spreadsheet row, the import that read it, or the bank
 * and the start of the sync that fetched it. Any field may be missing. Leaves
 * out the hashes, the size and type of the file, the old IDs and the provider
 * metadata.
 */
export type SourceTrace = Pick<
  LegacyTransactionSource,
  | "sourceFileName"
  | "sourceSheet"
  | "sourceCell"
  | "sourceRecordIndex"
  | "rawSourceValue"
  | "importerType"
  | "importerVersion"
  | "bankName"
  | "bankProvider"
  | "bankCountry"
  | "bankSyncStartedAt"
>;

type BankConnection = typeof bankConnections.$inferSelect;

/**
 * Where a transaction downloaded from a bank by this version came from: the
 * bank and its country, the intermediary, the start of the download that
 * brought it first, and the state of the connection now, with the moment it
 * was deleted. Never an ID of the intermediary or of the entry.
 */
export type BankSourceTrace = {
  bankName: BankConnection["aspspName"];
  bankCountry: BankConnection["aspspCountry"];
  provider: BankConnection["provider"];
  firstSyncedAt: Date;
  connectionStatus: BankConnection["status"];
  connectionDeletedAt: Date | null;
};

export type TransactionDetails = Omit<
  TransactionListItem,
  "parts" | "hasComment" | "categorySuggestion" | "quickApproval"
> &
  Pick<
    Transaction,
    "accountId" | "operationDate" | "personOverrideId" | "comment" | "origin" | "counterpartyName"
  > & {
    accountReportingScope: Account["reportingScope"];
    /** The person of the transaction: `personOverrideId` when set, else the person of its account. */
    personId: PersonId;
    personName: string;
    /** The name of the person of the account, which the transaction takes without its own. */
    accountPersonName: string;
    /** Null for a transaction without a trace of the old version. */
    sourceKind: LegacySourceKind | null;
    /** Null exactly when `sourceKind` is null. */
    sourceTrace: SourceTrace | null;
    /** Null for a transaction not downloaded from a bank by this version. */
    bankSource: BankSourceTrace | null;
    /** In the order of the part IDs. */
    parts: TransactionPartDetails[];
    /** By booking date, then by ID. */
    possibleDuplicates: PossibleDuplicate[];
    /**
     * The version of the transaction (`transactionVersion`): `updated_at` in
     * microseconds since the epoch, as text. The approval form sends it back,
     * and a write refuses any other.
     */
    version: string;
    /** The current suggestion of a category with where it comes from, or null without one. */
    categorySuggestion: CategorySuggestionDetails | null;
  };

const parentCategories = alias(categories, "parent_categories");
const accountPersons = alias(persons, "account_persons");

/** The columns of a part that the list and the details both show. */
const partColumns = {
  id: transactionParts.id,
  transactionId: transactionParts.transactionId,
  categoryId: transactionParts.categoryId,
  categoryName: categories.name,
  parentCategoryName: parentCategories.name,
  amountMinor: transactionParts.amountMinor,
  label: transactionParts.label,
  reportingClass: transactionParts.reportingClass,
  approved: transactionParts.approved,
};

/** The parts of the given transactions with their categories, by part ID. */
async function readParts(db: NodePgDatabase, ids: readonly TransactionId[]) {
  if (ids.length === 0) {
    return [];
  }
  return db
    .select(partColumns)
    .from(transactionParts)
    .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(inArray(transactionParts.transactionId, [...ids]))
    .orderBy(asc(transactionParts.id));
}

/**
 * The parts of one transaction as `readParts` gives them, with what only the
 * approval form of the details needs: the category, its type and kind and
 * whether it can take a part.
 */
async function readPartDetails(db: NodePgDatabase, id: TransactionId) {
  return db
    .select({
      ...partColumns,
      categoryType: categories.type,
      categoryKind: categories.kind,
      categoryParentId: categories.parentId,
      categoryHasChildren,
    })
    .from(transactionParts)
    .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(eq(transactionParts.transactionId, id))
    .orderBy(asc(transactionParts.id));
}

/** The pairs that contain any of the given transactions, on either side. */
async function readPairs(db: NodePgDatabase, ids: readonly TransactionId[]) {
  if (ids.length === 0) {
    return [];
  }
  return db
    .select({
      firstTransactionId: possibleDuplicates.firstTransactionId,
      secondTransactionId: possibleDuplicates.secondTransactionId,
    })
    .from(possibleDuplicates)
    .where(
      or(
        inArray(possibleDuplicates.firstTransactionId, [...ids]),
        inArray(possibleDuplicates.secondTransactionId, [...ids]),
      ),
    );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** The parts of the transaction of the enclosing query. */
const ownPart = eq(transactionParts.transactionId, transactions.id);

/** The category of the part is the category or one of its subcategories. */
function inCategoryTree(category: CategoryId): SQL {
  return sql`(${categories.id} = ${category} OR ${categories.parentId} = ${category})`;
}

/** A part in the category or in one of its subcategories; one part is enough. */
function hasPartInCategory(category: CategoryId): SQL {
  return exists(
    new QueryBuilder()
      .select({ one: sql`1` })
      .from(transactionParts)
      .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
      .where(and(ownPart, inCategoryTree(category))),
  );
}

/**
 * A part with the label, whatever its case, as the category matrix counts it
 * (`countedPartLabel`: only in a labeled category, a part without a label under
 * the unlabeled one), so a row of the matrix leads to its transactions; with a
 * category, the same part is in it or in one of its subcategories.
 */
function hasPartWithLabel(label: string, category: CategoryId | undefined): SQL {
  return exists(
    new QueryBuilder()
      .select({ one: sql`1` })
      .from(transactionParts)
      .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
      .where(
        and(
          ownPart,
          sql`${labelKeySql(countedPartLabel)} = ${labelKeySql(sql`${label}::text`)}`,
          category === undefined ? undefined : inCategoryTree(category),
        ),
      ),
  );
}

/** At least one of the tags; several of them still give one transaction. */
function hasAnyTag(tags: readonly TagId[]): SQL {
  return exists(
    new QueryBuilder()
      .select({ one: sql`1` })
      .from(transactionTags)
      .where(
        and(eq(transactionTags.transactionId, transactions.id), uuidIn(transactionTags.tagId, tags)),
      ),
  );
}

/** A part with the reporting class; a transaction without parts never has one. */
function hasPartOfClass(reportingClass: ReportingClass): SQL {
  return exists(
    new QueryBuilder()
      .select({ one: sql`1` })
      .from(transactionParts)
      .where(and(ownPart, eq(transactionParts.reportingClass, reportingClass))),
  );
}

/**
 * A part of a positive amount in a category of the kind `expense`, whatever
 * the direction of the transaction: an inflow booked as expense, such as a
 * refund before the refunds had their own category.
 */
const hasIncomeInExpense: SQL = exists(
  new QueryBuilder()
    .select({ one: sql`1` })
    .from(transactionParts)
    .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
    .where(
      and(ownPart, sql`${transactionParts.amountMinor} > 0`, eq(categories.kind, "expense")),
    ),
);

/**
 * The conditions of the filters, all of which must hold. The query must join
 * `accounts` and `classificationStates`.
 */
function filterConditions(filters: TransactionFilters): SQL | undefined {
  const conditions: SQL[] = [];
  if (filters.q !== undefined) {
    // The description, the comment or the name of the other party; both sides
    // without diacritics, and ILIKE ignores case. A missing one never matches.
    // `\`, `%` and `_` are made literal after unaccent(), which turns their
    // fullwidth forms (such as "％") into the ASCII pattern characters.
    const pattern = sql`('%' || replace(replace(replace(unaccent(${filters.q}::text),
          '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%')`;
    conditions.push(
      sql`(unaccent(${transactions.description}) ILIKE ${pattern} ESCAPE '\\'
        OR unaccent(${transactions.comment}) ILIKE ${pattern} ESCAPE '\\'
        OR unaccent(${transactions.counterpartyName}) ILIKE ${pattern} ESCAPE '\\')`,
    );
  }
  if (filters.from !== undefined) {
    conditions.push(gte(transactions.bookingDate, filters.from));
  }
  if (filters.to !== undefined) {
    conditions.push(lte(transactions.bookingDate, filters.to));
  }
  if (filters.account !== undefined) {
    conditions.push(eq(transactions.accountId, filters.account));
  }
  if (filters.person !== undefined) {
    conditions.push(sql`${effectivePerson} = ${filters.person}`);
  }
  if (filters.category !== undefined) {
    conditions.push(hasPartInCategory(filters.category));
  }
  if (filters.label !== undefined) {
    conditions.push(hasPartWithLabel(filters.label, filters.category));
  }
  if (filters.tags !== undefined) {
    conditions.push(hasAnyTag(filters.tags));
  }
  if (filters.direction === "income") {
    conditions.push(sql`${transactions.amountMinor} > 0`);
  } else if (filters.direction === "expense") {
    conditions.push(sql`${transactions.amountMinor} < 0`);
  }
  if (filters.reportingClass !== undefined) {
    conditions.push(hasPartOfClass(filters.reportingClass));
  }
  if (filters.currency !== undefined) {
    conditions.push(eq(accounts.currency, filters.currency));
  }
  if (filters.scope !== undefined) {
    conditions.push(inView(sql`${filters.scope}::text`));
  }
  if (filters.duplicates === true) {
    conditions.push(hasPossibleDuplicate);
  }
  if (filters.attention === "income-in-expense") {
    conditions.push(hasIncomeInExpense);
  }
  if (filters.state !== undefined) {
    conditions.push(sql`${classificationStateColumn} = ${filters.state}`);
  }
  if (filters.suggestion !== undefined) {
    conditions.push(hasCurrentSuggestion(filters.suggestion));
  }
  return and(...conditions);
}

/**
 * The IDs of the transactions that match the filters, as a subquery with the
 * joins `filterConditions` needs. The count and the sums of the list, the
 * confirmation of a move and the move itself take the set of a filter from
 * here, so all of them see the same transactions.
 */
export function filteredTransactionIds(filters: TransactionFilters) {
  return new QueryBuilder()
    .select({ id: transactions.id })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(classificationStates, eq(classificationStates.transactionId, transactions.id))
    .where(filterConditions(filters));
}

/**
 * What a quick approval of a row needs, or null when none is offered: only an
 * `unclassified` transaction, or one `needs_review` with exactly one part,
 * can be approved from the list. A row without parts takes the target of the
 * occurrence it paid as its hint.
 */
function quickApprovalRow(
  state: ClassificationState,
  parts: readonly Target[],
  fixedPlanHint: FixedPlanHint | null,
): QuickApprovalRow | null {
  if (state === "unclassified") {
    // Unclassified means without parts.
    return { part: null, fixedPlanHint };
  }
  if (state === "needs_review" && parts.length === 1) {
    const [{ categoryId, label, reportingClass }] = parts;
    return { part: { categoryId, label, reportingClass }, fixedPlanHint: null };
  }
  return null;
}

/** The sum of the amounts for which `condition` holds, zero for none, never as a number. */
function amountSum(condition: SQL): SQL<bigint> {
  return sql`coalesce(sum(${transactions.amountMinor}) FILTER (WHERE ${condition}), 0)::text`.mapWith(
    BigInt,
  );
}

/**
 * The number of the transactions that match the filters and their sums in each
 * currency, counted together over the set of `filteredTransactionIds`.
 */
function countAndSums(db: NodePgDatabase, filters: TransactionFilters) {
  const filtered = filteredTransactionIds(filters).as("filtered");
  return db
    .select({
      currency: accounts.currency,
      count: count(),
      inflowMinor: amountSum(sql`${transactions.amountMinor} > 0`),
      outflowMinor: amountSum(sql`${transactions.amountMinor} < 0`),
    })
    .from(filtered)
    .innerJoin(transactions, eq(transactions.id, filtered.id))
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .groupBy(accounts.currency)
    .orderBy(asc(accounts.currency));
}

/**
 * One page of the transactions that match the filters, newest booking date
 * first and, within a date, the later in the source first (IDs are UUIDv7
 * given in source order). A page outside `1…pageCount` gives the nearest one.
 *
 * The count comes with the sums of the list in one query (`countAndSums`), so
 * they always agree. On 20 000 made-up rows without a filter the medians of
 * three runs of EXPLAIN ANALYZE were about 38 ms with the sums and 27 ms for
 * the count alone.
 */
export async function listTransactions(
  db: NodePgDatabase,
  filters: TransactionFilters,
  page: number,
): Promise<TransactionList> {
  const where = filterConditions(filters);
  const byCurrency = await countAndSums(db, filters);
  const total = byCurrency.reduce((sum, row) => sum + row.count, 0);
  const sums = byCurrency.map(
    ({ currency, inflowMinor, outflowMinor }): TransactionListSum => ({
      currency,
      inflowMinor,
      outflowMinor,
      totalMinor: inflowMinor + outflowMinor,
    }),
  );
  const pageCount = Math.max(1, Math.ceil(total / TRANSACTIONS_PAGE_SIZE));
  const shown = clamp(Number.isInteger(page) ? page : 1, 1, pageCount);

  const rows = await db
    .select({
      id: transactions.id,
      bookingDate: transactions.bookingDate,
      description: transactions.description,
      accountName: accounts.name,
      currency: accounts.currency,
      amountMinor: transactions.amountMinor,
      reportingScopeOverride: transactions.reportingScopeOverride,
      hasComment: sql<boolean>`(${transactions.comment} is not null)`,
      state: classificationStateColumn,
      version: transactionVersion,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(classificationStates, eq(classificationStates.transactionId, transactions.id))
    .where(where)
    // NULLS LAST matches transactions_booking_date_id_idx. The joined state subquery
    // aggregates every transaction, so PostgreSQL sorts the result for the page (a
    // top-N sort, EXPLAIN on 20 000 made-up rows: about 25 ms) instead of reading the index.
    .orderBy(
      sql`${transactions.bookingDate} DESC NULLS LAST`,
      sql`${transactions.id} DESC NULLS LAST`,
    )
    .limit(TRANSACTIONS_PAGE_SIZE)
    .offset((shown - 1) * TRANSACTIONS_PAGE_SIZE);

  const ids = rows.map((row) => row.id);
  const [parts, pairs, suggestions, fixedPlanHints, tags] = await Promise.all([
    readParts(db, ids),
    readPairs(db, ids),
    readSuggestionMarks(db, ids),
    readFixedPlanHints(db, ids),
    readTransactionTags(db, ids),
  ]);

  const partsByTransaction = new Map<TransactionId, typeof parts>();
  for (const part of parts) {
    const list = partsByTransaction.get(part.transactionId) ?? [];
    list.push(part);
    partsByTransaction.set(part.transactionId, list);
  }
  const paired = new Set<TransactionId>();
  for (const pair of pairs) {
    paired.add(pair.firstTransactionId);
    paired.add(pair.secondTransactionId);
  }

  const items = rows.map((row): TransactionListItem => {
    const own = partsByTransaction.get(row.id) ?? [];
    return {
      ...row,
      parts: own.map(({ categoryName, parentCategoryName }) => ({
        categoryName,
        parentCategoryName,
      })),
      hasPossibleDuplicate: paired.has(row.id),
      categorySuggestion: suggestions.get(row.id) ?? null,
      quickApproval: quickApprovalRow(row.state, own, fixedPlanHints.get(row.id) ?? null),
      tags: tags.get(row.id) ?? [],
    };
  });

  return { items, total, sums, page: shown, pageCount };
}

/**
 * The transactions of a move's selection, grouped by what decides what the
 * move changes (`moveImpact`): the account with its currency, scope and
 * person, a scope and a person set by hand, and the approval. Chosen IDs that
 * no transaction has are left out; the set of filters is the set of the list
 * (`filteredTransactionIds`).
 */
export async function listMoveGroups(
  db: NodePgDatabase,
  selection: MoveSelection,
): Promise<MoveGroup[]> {
  if ("ids" in selection && selection.ids.length === 0) {
    return [];
  }
  const ownScope = sql<boolean>`(${transactions.reportingScopeOverride} is not null)`;
  const ownPerson = sql<boolean>`(${transactions.personOverrideId} is not null)`;
  const approved = sql<boolean>`(${classificationStateColumn} = 'approved')`;
  return db
    .select({
      accountId: transactions.accountId,
      currency: accounts.currency,
      accountScope: accounts.reportingScope,
      accountPersonId: accounts.personId,
      ownScope,
      ownPerson,
      approved,
      count: count(),
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(classificationStates, eq(classificationStates.transactionId, transactions.id))
    .where(
      "ids" in selection
        ? inArray(transactions.id, [...selection.ids])
        : inArray(transactions.id, filteredTransactionIds(selection.filters)),
    )
    .groupBy(
      transactions.accountId,
      accounts.currency,
      accounts.reportingScope,
      accounts.personId,
      ownScope,
      ownPerson,
      approved,
    )
    .orderBy(asc(transactions.accountId), ownScope, ownPerson, approved);
}

/** The details of one transaction, or null when there is none with this ID. */
export async function getTransaction(
  db: NodePgDatabase,
  id: TransactionId,
): Promise<TransactionDetails | null> {
  const [row] = await db
    .select({
      id: transactions.id,
      bookingDate: transactions.bookingDate,
      operationDate: transactions.operationDate,
      description: transactions.description,
      amountMinor: transactions.amountMinor,
      reportingScopeOverride: transactions.reportingScopeOverride,
      personOverrideId: transactions.personOverrideId,
      comment: transactions.comment,
      origin: transactions.origin,
      counterpartyName: transactions.counterpartyName,
      accountId: transactions.accountId,
      accountName: accounts.name,
      currency: accounts.currency,
      accountReportingScope: accounts.reportingScope,
      personId: persons.id,
      personName: persons.name,
      accountPersonName: accountPersons.name,
      sourceKind: legacyTransactionSources.sourceKind,
      sourceFileName: legacyTransactionSources.sourceFileName,
      sourceSheet: legacyTransactionSources.sourceSheet,
      sourceCell: legacyTransactionSources.sourceCell,
      sourceRecordIndex: legacyTransactionSources.sourceRecordIndex,
      rawSourceValue: legacyTransactionSources.rawSourceValue,
      importerType: legacyTransactionSources.importerType,
      importerVersion: legacyTransactionSources.importerVersion,
      bankName: legacyTransactionSources.bankName,
      bankProvider: legacyTransactionSources.bankProvider,
      bankCountry: legacyTransactionSources.bankCountry,
      bankSyncStartedAt: legacyTransactionSources.bankSyncStartedAt,
      downloadedFrom: bankConnections.aspspName,
      downloadedFromCountry: bankConnections.aspspCountry,
      downloadProvider: bankConnections.provider,
      firstSyncedAt: bankSyncRuns.startedAt,
      connectionStatus: bankConnections.status,
      connectionDeletedAt: bankConnections.deletedAt,
      state: classificationStateColumn,
      version: transactionVersion,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(accountPersons, eq(accountPersons.id, accounts.personId))
    .innerJoin(persons, eq(persons.id, effectivePerson))
    .innerJoin(classificationStates, eq(classificationStates.transactionId, transactions.id))
    .leftJoin(legacyTransactionSources, eq(legacyTransactionSources.transactionId, transactions.id))
    .leftJoin(transactionBankSources, eq(transactionBankSources.transactionId, transactions.id))
    .leftJoin(bankConnections, eq(bankConnections.id, transactionBankSources.connectionId))
    .leftJoin(bankSyncRuns, eq(bankSyncRuns.id, transactionBankSources.firstSyncRunId))
    .where(eq(transactions.id, id));
  if (row === undefined) {
    return null;
  }

  const [parts, pairs, categorySuggestion, tags] = await Promise.all([
    readPartDetails(db, id),
    readPairs(db, [id]),
    getCurrentCategorySuggestion(db, id),
    readTransactionTags(db, [id]),
  ]);
  const otherIds = pairs.map((pair) =>
    pair.firstTransactionId === id ? pair.secondTransactionId : pair.firstTransactionId,
  );
  const others =
    otherIds.length === 0
      ? []
      : await db
          .select({
            id: transactions.id,
            bookingDate: transactions.bookingDate,
            amountMinor: transactions.amountMinor,
            description: transactions.description,
            origin: transactions.origin,
            currency: accounts.currency,
            sourceKind: legacyTransactionSources.sourceKind,
          })
          .from(transactions)
          .innerJoin(accounts, eq(accounts.id, transactions.accountId))
          .leftJoin(
            legacyTransactionSources,
            eq(legacyTransactionSources.transactionId, transactions.id),
          )
          .where(inArray(transactions.id, otherIds))
          .orderBy(asc(transactions.bookingDate), asc(transactions.id));

  const {
    sourceFileName,
    sourceSheet,
    sourceCell,
    sourceRecordIndex,
    rawSourceValue,
    importerType,
    importerVersion,
    bankName,
    bankProvider,
    bankCountry,
    bankSyncStartedAt,
    downloadedFrom,
    downloadedFromCountry,
    downloadProvider,
    firstSyncedAt,
    connectionStatus,
    connectionDeletedAt,
    ...transaction
  } = row;
  return {
    ...transaction,
    sourceTrace:
      row.sourceKind === null
        ? null
        : {
            sourceFileName,
            sourceSheet,
            sourceCell,
            sourceRecordIndex,
            rawSourceValue,
            importerType,
            importerVersion,
            bankName,
            bankProvider,
            bankCountry,
            bankSyncStartedAt,
          },
    bankSource:
      downloadedFrom === null ||
      downloadedFromCountry === null ||
      downloadProvider === null ||
      firstSyncedAt === null ||
      connectionStatus === null
        ? null
        : {
            bankName: downloadedFrom,
            bankCountry: downloadedFromCountry,
            provider: downloadProvider,
            firstSyncedAt,
            connectionStatus,
            connectionDeletedAt,
          },
    parts: parts.map(
      (part): TransactionPartDetails => ({
        id: part.id,
        categoryId: part.categoryId,
        categoryName: part.categoryName,
        parentCategoryName: part.parentCategoryName,
        categoryType: part.categoryType,
        categoryKind: part.categoryKind,
        categorySelectable: isSelectableCategory({
          parentId: part.categoryParentId,
          hasChildren: part.categoryHasChildren,
        }),
        amountMinor: part.amountMinor,
        label: part.label,
        reportingClass: part.reportingClass,
        approved: part.approved,
      }),
    ),
    hasPossibleDuplicate: others.length > 0,
    possibleDuplicates: others,
    categorySuggestion,
    tags: tags.get(id) ?? [],
  };
}

/**
 * Whether a rule can be made from the transaction ("Zapamiętaj jako regułę"):
 * it is approved, with exactly one part, and its description is not blank
 * once normalised, so the rule "opis jest równy" has a text to compare.
 */
export function canRememberAsRule(transaction: {
  state: ClassificationState;
  description: string | null;
  parts: readonly unknown[];
}): boolean {
  return (
    transaction.state === "approved" &&
    transaction.parts.length === 1 &&
    transaction.description !== null &&
    normalizeText(transaction.description) !== ""
  );
}

/**
 * The labels that have the business tax class in an approved part, each as
 * the key of its category and label (`taxLabelKey`), without repeats: labels
 * that differ only in letter case or in spaces at their ends give one key.
 * The key is made here rather than in SQL, by the same function the form
 * matches a typed label with. Sorted, so the same data gives the same list.
 */
export async function listTaxLabels(db: NodePgDatabase): Promise<string[]> {
  const rows = await db
    .selectDistinct({ categoryId: transactionParts.categoryId, label: transactionParts.label })
    .from(transactionParts)
    .where(
      and(
        eq(transactionParts.approved, true),
        eq(transactionParts.reportingClass, "business_tax"),
        isNotNull(transactionParts.label),
      ),
    );
  const keys = new Set(
    rows.flatMap(({ categoryId, label }) =>
      label === null ? [] : [taxLabelKey(categoryId, label)],
    ),
  );
  return [...keys].sort();
}
