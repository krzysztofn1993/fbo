// The reads of the model pass of the suggestions: the transactions the model
// is asked about (without parts, without a current suggestion or a conflict,
// with no answer of the model that still holds and no rejected suggestion of
// the model, with an amount some category
// could be offered for, the newest first), the
// categories it may be offered, and the state of the model for the rules
// page (when it last answered and how many transactions wait for it). The
// candidates may be narrowed to given transactions and leave some out, for
// the questions the app asks right after a write (`model-now.ts`).
//
// Takes the database handle as a parameter and is loaded by plain `node`
// (the scheduler) and the database tests, so it imports only packages and
// relative `.ts` paths.

import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  lt,
  max,
  not,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

import {
  accounts,
  categories,
  categorySuggestions,
  modelSuggestionAttempts,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import { uuidIn, uuidNotIn } from "../db/uuid-any.ts";
import type { TransactionId } from "../ids.ts";
import { categoryHasChildren, transactionVersion } from "../transactions/approval-sql.ts";
import { isSelectableCategory } from "../transactions/classification-approval.ts";
import {
  askableAmounts,
  type ModelCategoryOption,
  type ModelQuestionTransaction,
  type OfferedCategoriesKeys,
  offeredCategoriesKeys,
} from "./model.ts";
import { CURRENT_STATUSES } from "./suggestion-sql.ts";

/**
 * Whether an answer of the model holds for the transaction of the enclosing
 * query: any answer, with a suggestion or without, only while the model would
 * be offered the same categories for it (the key of the list it was offered is
 * the key for its kind of amount now, `offeredCategoriesKeys`). A suggestion
 * still shown keeps the transaction out anyway (no current suggestion), so
 * only one that ended without an approval (withdrawn once its category no
 * longer took it, say) lets the model be asked again.
 */
function answerHolds(keys: OfferedCategoriesKeys): SQL {
  return eq(
    modelSuggestionAttempts.offeredCategoriesKey,
    sql`CASE WHEN ${transactions.amountMinor} > 0 THEN ${keys.income}
      WHEN ${transactions.amountMinor} < 0 THEN ${keys.expense}
      ELSE ${keys.zero} END`,
  );
}

/**
 * Whether the user rejected a suggestion of the model for the transaction
 * `transactionId` stands for: the model is then not asked about it again,
 * whatever the categories.
 */
function modelSuggestionRejected(transactionId: typeof transactions.id): SQL {
  return exists(
    new QueryBuilder()
      .select({ one: sql`1` })
      .from(categorySuggestions)
      .where(
        and(
          eq(categorySuggestions.transactionId, transactionId),
          eq(categorySuggestions.source, "model"),
          eq(categorySuggestions.status, "rejected"),
        ),
      ),
  );
}

/**
 * Whether the transaction of the enclosing query is one the model is asked
 * about, with the categories `keys` stand for.
 */
const awaitsModel = (keys: OfferedCategoriesKeys) => and(
  not(
    exists(
      new QueryBuilder()
        .select({ one: sql`1` })
        .from(transactionParts)
        .where(eq(transactionParts.transactionId, transactions.id)),
    ),
  ),
  not(
    exists(
      new QueryBuilder()
        .select({ one: sql`1` })
        .from(categorySuggestions)
        .where(
          and(
            eq(categorySuggestions.transactionId, transactions.id),
            inArray(categorySuggestions.status, [...CURRENT_STATUSES]),
          ),
        ),
    ),
  ),
  not(
    exists(
      new QueryBuilder()
        .select({ one: sql`1` })
        .from(modelSuggestionAttempts)
        .where(and(eq(modelSuggestionAttempts.transactionId, transactions.id), answerHolds(keys))),
    ),
  ),
  not(modelSuggestionRejected(transactions.id)),
);

/** A transaction the model is asked about, with the version it is asked at. */
export type ModelPassCandidate = ModelQuestionTransaction & {
  id: TransactionId;
  version: string;
};

/**
 * Whether the amount of the transaction of the enclosing query is one some
 * of `categories` could be offered for (`askableAmounts`); false for none.
 */
function askable(categories: readonly ModelCategoryOption[]): SQL {
  const amounts = askableAmounts(categories);
  const conditions = [
    amounts.income ? gt(transactions.amountMinor, 0n) : undefined,
    amounts.expense ? lt(transactions.amountMinor, 0n) : undefined,
    amounts.zero ? eq(transactions.amountMinor, 0n) : undefined,
  ].filter((condition) => condition !== undefined);
  return conditions.length === 0 ? sql`false` : (or(...conditions) ?? sql`false`);
}

/** Which transactions a read of the waiting ones looks at. */
export type ModelCandidateScope = {
  /** Only these transactions; none at all when empty. */
  ids?: readonly TransactionId[];
  /** Leaves these transactions out (those already pending in the app, say). */
  exclude?: readonly TransactionId[];
};

/**
 * The condition of `scope` on the transaction of the enclosing query, or
 * undefined when it limits nothing. An empty `ids` is the caller's to handle
 * (no query at all).
 */
function scopeCondition(scope: ModelCandidateScope): SQL | undefined {
  // Each list as one array parameter: a download may give more IDs than a
  // statement takes parameters.
  return and(
    scope.ids === undefined ? undefined : uuidIn(transactions.id, scope.ids),
    scope.exclude === undefined || scope.exclude.length === 0
      ? undefined
      : uuidNotIn(transactions.id, scope.exclude),
  );
}

/**
 * The transactions the model is asked about with `categories` (from
 * `readModelCategories`), the newest first (by booking date, then ID), at
 * most `limit`; only among `scope.ids` when given (none for an empty list,
 * without a query), without `scope.exclude`.
 */
export async function readModelPassCandidates(
  db: NodePgDatabase,
  limit: number,
  categories: readonly ModelCategoryOption[],
  scope: ModelCandidateScope = {},
): Promise<ModelPassCandidate[]> {
  if (scope.ids?.length === 0) {
    return [];
  }
  return db
    .select({
      id: transactions.id,
      version: transactionVersion,
      description: transactions.description,
      counterpartyName: transactions.counterpartyName,
      amountMinor: transactions.amountMinor,
      currency: accounts.currency,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(awaitsModel(offeredCategoriesKeys(categories)), askable(categories), scopeCondition(scope)),
    )
    .orderBy(desc(transactions.bookingDate), desc(transactions.id))
    .limit(limit);
}

const parentCategories = alias(categories, "parent_categories");

/** Every category, with what decides whether the model is offered it, in the order of the tree. */
export async function readModelCategories(db: NodePgDatabase): Promise<ModelCategoryOption[]> {
  const rows = await db
    .select({
      id: categories.id,
      name: categories.name,
      parentId: categories.parentId,
      parentName: parentCategories.name,
      kind: categories.kind,
      type: categories.type,
      hasChildren: categoryHasChildren,
    })
    .from(categories)
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .orderBy(
      asc(sql`coalesce(${parentCategories.position}, ${categories.position})`),
      asc(sql`${categories.parentId} IS NOT NULL`),
      asc(categories.position),
    );
  return rows.map((row) => ({
    id: row.id,
    path: row.parentName === null ? row.name : `${row.parentName} / ${row.name}`,
    kind: row.kind,
    type: row.type,
    selectable: isSelectableCategory(row),
  }));
}

/** The state of the model pass for the rules page. */
export type ModelPassStatus = {
  /** When the model last answered about a transaction; null when it never did. */
  lastAnswerAt: Date | null;
  /**
   * How many transactions the next passes may ask about (some category could
   * be offered for each, and no answer of the model holds for it).
   */
  waiting: number;
};

/** The state of the model pass; `waiting` leaves out `options.exclude` (those already pending). */
export async function readModelPassStatus(
  db: NodePgDatabase,
  options: Pick<ModelCandidateScope, "exclude"> = {},
): Promise<ModelPassStatus> {
  const categories = await readModelCategories(db);
  const [[last], [waiting]] = await Promise.all([
    db.select({ at: max(modelSuggestionAttempts.attemptedAt) }).from(modelSuggestionAttempts),
    db
      .select({ count: count() })
      .from(transactions)
      .where(
        and(
          awaitsModel(offeredCategoriesKeys(categories)),
          askable(categories),
          scopeCondition({ exclude: options.exclude }),
        ),
      ),
  ]);
  return { lastAnswerAt: last?.at ?? null, waiting: waiting?.count ?? 0 };
}
