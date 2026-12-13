// The reads of the suggestions of categories decided many at once: which
// transactions of a selection of the list (chosen on its page, or every one of
// its filters, as a move takes them: `MoveSelection`) have a current pending
// suggestion, the targets of those suggestions with their counts and sums for
// the confirmation page, and the count of "Podpowiedzi do decyzji" of the
// month overview. The confirmation page and the write (`bulk-write.ts`) take
// the set from the same condition (`pendingInSelection`), and the month
// overview counts the set of the list itself (`filteredTransactionIds` with
// the filter `suggestion=pending`), so each shows as many as the other.
//
// Apart from `queries.ts`, which the transaction list loads: these read the
// set of the list, so they load it in turn.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, count, eq, inArray, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { labelKeySql } from "../catalog/label-sql.ts";
import { accounts, categories, categorySuggestions, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { uuidIn } from "../db/uuid-any.ts";
import type { CategoryId, TransactionId } from "../ids.ts";
import { type Month, monthBounds, monthLastDay } from "../reporting/month.ts";
import type { ReportingView } from "../reporting/month-totals.ts";
import type { ReportingClass, TransactionFilters } from "../transactions/filters.ts";
import type { MoveSelection } from "../transactions/move-selection.ts";
import { filteredTransactionIds } from "../transactions/queries.ts";
import { hasCurrentSuggestion, isCurrentSuggestion } from "./suggestion-sql.ts";

/** Whether the transaction of the enclosing query is one of the selection. */
function inSelection(selection: MoveSelection): SQL {
  return "ids" in selection
    ? uuidIn(transactions.id, selection.ids)
    : inArray(transactions.id, filteredTransactionIds(selection.filters));
}

/**
 * Whether the transaction of the enclosing query is one of the selection and
 * has a current pending suggestion: the set a decision about many suggestions
 * takes. A conflict of rules has no target, so it is never in it.
 */
export function pendingInSelection(selection: MoveSelection): SQL {
  return and(inSelection(selection), hasCurrentSuggestion("pending")) as SQL;
}

/**
 * The IDs of the transactions of the selection with a current pending
 * suggestion, ascending. Locks nothing.
 */
export async function pendingSuggestionTransactionIds(
  db: NodePgDatabase | DbTransaction,
  selection: MoveSelection,
): Promise<TransactionId[]> {
  if ("ids" in selection && selection.ids.length === 0) {
    return [];
  }
  const rows = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(pendingInSelection(selection))
    .orderBy(asc(transactions.id));
  return rows.map((row) => row.id);
}

/** The sum of the amounts of one currency, in its smallest unit. */
export type CurrencyTotal = { currency: string; amountMinor: bigint };

/**
 * The suggestions of a selection with one target (`sameTarget`: the same
 * category, label key and class), as the confirmation page shows them.
 */
export type SuggestionGroup = {
  categoryId: CategoryId;
  /** "Root / Subcategory", or the name of a root. */
  categoryPath: string;
  /** In the spelling of the category, which every row of it shares. */
  label: string | null;
  reportingClass: ReportingClass;
  /** The transactions with this target. */
  count: number;
  /** Their amounts summed in each currency, by currency. */
  totals: CurrencyTotal[];
};

const parentCategories = alias(categories, "parent_categories");

/**
 * The current pending suggestions of the transactions of the selection,
 * grouped by target, by category path, then label, then class; each group
 * with its count and its sum in each currency. The counts add up to the
 * number of transactions the decision takes.
 */
export async function listSuggestionGroups(
  db: NodePgDatabase,
  selection: MoveSelection,
): Promise<SuggestionGroup[]> {
  if ("ids" in selection && selection.ids.length === 0) {
    return [];
  }
  const labelKey = labelKeySql(categorySuggestions.label);
  const rows = await db
    .select({
      categoryId: categories.id,
      categoryName: categories.name,
      parentName: parentCategories.name,
      labelKey,
      label: sql<string | null>`min(${categorySuggestions.label})`,
      reportingClass: categorySuggestions.reportingClass,
      currency: accounts.currency,
      count: count(),
      // A sum of bigints is a numeric, which the driver gives as text: read
      // as a bigint, never as a number.
      sumMinor: sql<string>`sum(${transactions.amountMinor})::text`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(
      categorySuggestions,
      and(isCurrentSuggestion, eq(categorySuggestions.status, "pending")),
    )
    .innerJoin(categories, eq(categories.id, categorySuggestions.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(inSelection(selection))
    .groupBy(
      categories.id,
      categories.name,
      parentCategories.name,
      labelKey,
      categorySuggestions.reportingClass,
      accounts.currency,
    )
    .orderBy(asc(accounts.currency));

  const groups = new Map<string, SuggestionGroup>();
  for (const row of rows) {
    if (row.reportingClass === null) {
      // A pending suggestion always has a target (`category_suggestions_target_check`).
      throw new Error("A pending suggestion has no reporting class.");
    }
    const key = `${row.categoryId}\u0000${row.labelKey ?? ""}\u0000${row.reportingClass}`;
    const group = groups.get(key) ?? {
      categoryId: row.categoryId,
      categoryPath:
        row.parentName === null ? row.categoryName : `${row.parentName} / ${row.categoryName}`,
      label: row.label,
      reportingClass: row.reportingClass,
      count: 0,
      totals: [],
    };
    group.count += row.count;
    group.totals.push({ currency: row.currency, amountMinor: BigInt(row.sumMinor) });
    groups.set(key, group);
  }
  const collator = new Intl.Collator("pl");
  return [...groups.values()].sort(
    (a, b) =>
      collator.compare(a.categoryPath, b.categoryPath) ||
      collator.compare(a.label ?? "", b.label ?? "") ||
      collator.compare(a.reportingClass, b.reportingClass),
  );
}

/** The number of transactions the groups hold. */
export function suggestionGroupTotal(groups: readonly SuggestionGroup[]): number {
  return groups.reduce((sum, group) => sum + group.count, 0);
}

export type PendingSuggestionsSelection = {
  month: Month;
  currency: string;
  view: ReportingView;
};

/**
 * The filters of the list that shows the transactions with a current pending
 * suggestion booked in the month, in the currency and view.
 */
function pendingSuggestionsFilters({
  month,
  currency,
  view,
}: PendingSuggestionsSelection): TransactionFilters {
  return {
    from: monthBounds(month).from,
    to: monthLastDay(month),
    currency,
    scope: view,
    suggestion: "pending",
  };
}

/**
 * The transactions booked in the month, in the currency and view, with a
 * current pending suggestion: the rows of the list with the filter
 * `suggestion=pending` for that selection.
 */
export async function countPendingSuggestions(
  db: NodePgDatabase,
  selection: PendingSuggestionsSelection,
): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(filteredTransactionIds(pendingSuggestionsFilters(selection)).as("pending_suggestions"));
  return row.count;
}
