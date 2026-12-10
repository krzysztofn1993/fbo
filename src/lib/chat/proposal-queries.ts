// The reads of the proposals of the chat: the list of the proposals page, one
// proposal with its items, the number of open proposals for the menu, and the
// applied proposal a transaction's latest classification decision came from.
//
// Whether a pending proposal is stale is derived on every read, never stored
// (`readProposalFreshness`), without locks or writes:
// - `items`: an item's transaction has another version than the one it was
//   proposed at, or more than one part, or fewer item rows remain than the
//   proposal had (an item row goes with its deleted transaction);
// - `category`: the category no longer accepts the proposal: it is gone or has
//   a subcategory, or the proposal's label no longer fits its type (labels
//   turned on for a proposal without a label, or off for one with a label),
//   by the rules of `partCategoryLabel` (`isSelectableCategory`,
//   `normalizeLabel`).
// A proposal stale for both reasons is reported as `category`, which a
// refresh cannot mend.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { alias } from "drizzle-orm/pg-core";

import {
  accounts,
  categories,
  chatProposalItems,
  chatProposals,
  historyEntries,
  historyEntryKind,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { historyKinds } from "../history/kinds.ts";
import type { CategoryId, ChatProposalId, HistoryBatchId, TransactionId } from "../ids.ts";
import { categoryHasChildren, transactionVersion } from "../transactions/approval-sql.ts";
import {
  type CategoryType,
  isSelectableCategory,
  normalizeLabel,
} from "../transactions/classification-approval.ts";
import { type ClassificationState, classificationState } from "../transactions/classification-state.ts";
import type { ReportingClass } from "../transactions/filters.ts";

/** A plain database handle or an open transaction. */
type DbHandle = NodePgDatabase | DbTransaction;

export type ChatProposalStatus = (typeof chatProposals.$inferSelect)["status"];

/** Why a pending proposal is stale: its items changed, or its category no longer accepts it. */
export type ProposalStaleReason = "items" | "category";

export type ProposalFreshness =
  | { stale: false; staleReason: null }
  | { stale: true; staleReason: ProposalStaleReason };

/** What the freshness of a proposal is read from. */
export type ProposalHead = {
  id: ChatProposalId;
  categoryId: CategoryId;
  label: string | null;
  itemCount: number;
};

/** What `proposalCategoryAccepts` needs of the category; undefined when it is gone. */
export type ProposalCategory = {
  parentId: CategoryId | null;
  type: CategoryType;
  hasChildren: boolean;
};

/**
 * Whether a part can still go into the proposal's category with the
 * proposal's label: the category exists and is selectable, a labeled one gets
 * a label that `normalizeLabel` accepts, and a standard one gets none (a label
 * would be dropped, so labels turned off make the proposal stale).
 */
export function proposalCategoryAccepts(
  category: ProposalCategory | undefined,
  label: string | null,
): boolean {
  if (category === undefined || !isSelectableCategory(category)) {
    return false;
  }
  if (category.type === "standard") {
    return label === null;
  }
  return normalizeLabel(category.type, label).ok;
}

/** An item with what its freshness is read from. */
type ItemState = {
  proposalId: ChatProposalId;
  transactionId: TransactionId;
  storedVersion: string;
  currentVersion: string;
  partCount: number;
};

async function readItemStates(
  db: DbHandle,
  proposalIds: readonly ChatProposalId[],
): Promise<ItemState[]> {
  if (proposalIds.length === 0) {
    return [];
  }
  const partCount = sql<number>`(select count(*)::int from ${transactionParts}
    where ${transactionParts.transactionId} = ${transactions.id})`;
  return db
    .select({
      proposalId: chatProposalItems.proposalId,
      transactionId: chatProposalItems.transactionId,
      storedVersion: chatProposalItems.transactionVersion,
      currentVersion: transactionVersion,
      partCount,
    })
    .from(chatProposalItems)
    .innerJoin(transactions, eq(transactions.id, chatProposalItems.transactionId))
    .where(inArray(chatProposalItems.proposalId, [...proposalIds]))
    .orderBy(asc(chatProposalItems.proposalId), asc(chatProposalItems.transactionId));
}

/** The items whose transaction changed since the proposal: another version or more than one part. */
function changedItem(item: ItemState): boolean {
  return item.storedVersion !== item.currentVersion || item.partCount > 1;
}

/**
 * Whether each pending proposal of `proposals` is stale, and why, by the
 * rules at the top of this file. Reads only, without locks.
 */
export async function readProposalFreshness(
  db: DbHandle,
  proposals: readonly ProposalHead[],
): Promise<Map<ChatProposalId, ProposalFreshness>> {
  const result = new Map<ChatProposalId, ProposalFreshness>();
  if (proposals.length === 0) {
    return result;
  }
  const categoryIds = [...new Set(proposals.map((proposal) => proposal.categoryId))];
  const categoryRows = await db
    .select({
      id: categories.id,
      parentId: categories.parentId,
      type: categories.type,
      hasChildren: categoryHasChildren,
    })
    .from(categories)
    .where(inArray(categories.id, categoryIds));
  const categoryOf = new Map(categoryRows.map((row) => [row.id, row]));

  const items = await readItemStates(
    db,
    proposals.map((proposal) => proposal.id),
  );
  const itemsOf = new Map<ChatProposalId, ItemState[]>();
  for (const item of items) {
    const list = itemsOf.get(item.proposalId) ?? [];
    list.push(item);
    itemsOf.set(item.proposalId, list);
  }

  for (const proposal of proposals) {
    const own = itemsOf.get(proposal.id) ?? [];
    if (!proposalCategoryAccepts(categoryOf.get(proposal.categoryId), proposal.label)) {
      result.set(proposal.id, { stale: true, staleReason: "category" });
    } else if (own.length !== proposal.itemCount || own.some(changedItem)) {
      result.set(proposal.id, { stale: true, staleReason: "items" });
    } else {
      result.set(proposal.id, { stale: false, staleReason: null });
    }
  }
  return result;
}

/** The freshness of a proposal: derived for a pending one, never stale once decided. */
function freshnessOf(
  status: ChatProposalStatus,
  id: ChatProposalId,
  freshness: Map<ChatProposalId, ProposalFreshness>,
): ProposalFreshness {
  return status === "pending"
    ? (freshness.get(id) ?? { stale: false, staleReason: null })
    : { stale: false, staleReason: null };
}

/** The sum of the amounts of the items of a proposal in one currency. */
export type ProposalTotal = { currency: string; amountMinor: bigint };

export type ProposalListItem = {
  id: ChatProposalId;
  status: ChatProposalStatus;
  categoryId: CategoryId;
  categoryName: string;
  parentCategoryName: string | null;
  label: string | null;
  modelName: string;
  /** The item rows that remain. */
  itemCount: number;
  /** The items that were approved when the proposal was made. */
  approvedCount: number;
  /** One sum per currency, never summed across currencies. */
  totals: ProposalTotal[];
  createdAt: Date;
  decidedAt: Date | null;
} & ProposalFreshness;

const parentCategories = alias(categories, "parent_categories");

const FINISHED_STATUSES: ChatProposalStatus[] = ["applied", "rejected", "superseded"];

/**
 * How many finished proposals the list shows: they pile up over the years,
 * while the open ones are few and always shown in full.
 */
export const FINISHED_PROPOSALS_SHOWN = 100;

/**
 * The pending proposals (stale ones included), or with `finished` the
 * applied, rejected and superseded ones, newest first, at most `limit` of
 * them when given; a deleted proposal is never listed.
 */
export async function listProposals(
  db: NodePgDatabase,
  { finished, limit }: { finished: boolean; limit?: number },
): Promise<ProposalListItem[]> {
  const rows = await db
    .select({
      id: chatProposals.id,
      status: chatProposals.status,
      categoryId: chatProposals.categoryId,
      categoryName: categories.name,
      parentCategoryName: parentCategories.name,
      label: chatProposals.label,
      modelName: chatProposals.modelName,
      storedItemCount: chatProposals.itemCount,
      createdAt: chatProposals.createdAt,
      decidedAt: chatProposals.decidedAt,
    })
    .from(chatProposals)
    .innerJoin(categories, eq(categories.id, chatProposals.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(
      finished
        ? inArray(chatProposals.status, FINISHED_STATUSES)
        : eq(chatProposals.status, "pending"),
    )
    .orderBy(desc(chatProposals.createdAt), desc(chatProposals.id))
    .limit(limit ?? Number.MAX_SAFE_INTEGER);
  if (rows.length === 0) {
    return [];
  }

  const ids = rows.map((row) => row.id);
  const sums = await db
    .select({
      proposalId: chatProposalItems.proposalId,
      currency: accounts.currency,
      items: count(),
      approved: sql<number>`count(*) filter (where ${chatProposalItems.wasApproved})::int`,
      amountMinor: sql<string>`sum(${transactions.amountMinor})::text`,
    })
    .from(chatProposalItems)
    .innerJoin(transactions, eq(transactions.id, chatProposalItems.transactionId))
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(inArray(chatProposalItems.proposalId, ids))
    .groupBy(chatProposalItems.proposalId, accounts.currency)
    .orderBy(asc(accounts.currency));
  const sumsOf = new Map<ChatProposalId, typeof sums>();
  for (const sum of sums) {
    const list = sumsOf.get(sum.proposalId) ?? [];
    list.push(sum);
    sumsOf.set(sum.proposalId, list);
  }

  const freshness = await readProposalFreshness(
    db,
    rows
      .filter((row) => row.status === "pending")
      .map((row) => ({
        id: row.id,
        categoryId: row.categoryId,
        label: row.label,
        itemCount: row.storedItemCount,
      })),
  );

  return rows.map((row) => {
    const own = sumsOf.get(row.id) ?? [];
    return {
      id: row.id,
      status: row.status,
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      parentCategoryName: row.parentCategoryName,
      label: row.label,
      modelName: row.modelName,
      createdAt: row.createdAt,
      decidedAt: row.decidedAt,
      itemCount: own.reduce((total, sum) => total + sum.items, 0),
      approvedCount: own.reduce((total, sum) => total + sum.approved, 0),
      totals: own.map((sum) => ({ currency: sum.currency, amountMinor: BigInt(sum.amountMinor) })),
      ...freshnessOf(row.status, row.id, freshness),
    };
  });
}

/** The current classification of an item's transaction: its one part, or the number of parts. */
export type ProposalItemCurrent =
  | { kind: "none" }
  | {
      kind: "part";
      categoryId: CategoryId;
      categoryName: string;
      parentCategoryName: string | null;
      label: string | null;
      reportingClass: ReportingClass;
    }
  | { kind: "split"; partCount: number };

export type ProposalItem = {
  transactionId: TransactionId;
  description: string | null;
  bookingDate: string;
  amountMinor: bigint;
  currency: string;
  accountName: string;
  state: ClassificationState;
  current: ProposalItemCurrent;
  /** The reporting class the model suggested. */
  proposedReportingClass: ReportingClass;
  wasApproved: boolean;
  /** The transaction changed since the proposal: another version or more than one part. */
  changed: boolean;
};

export type ProposalDetails = ProposalListItem & {
  /** The number of items the proposal had when it was made. */
  proposedItemCount: number;
  supersededById: ChatProposalId | null;
  /** The batch of the history entries of an applied proposal; null for one item or another status. */
  appliedBatchId: HistoryBatchId | null;
  items: ProposalItem[];
};

/**
 * One proposal with its items in the order of their transactions' booking
 * date and ID, or null when there is none or it was deleted.
 */
export async function getProposal(
  db: NodePgDatabase,
  id: ChatProposalId,
): Promise<ProposalDetails | null> {
  const [proposal] = await db
    .select({
      id: chatProposals.id,
      status: chatProposals.status,
      categoryId: chatProposals.categoryId,
      categoryName: categories.name,
      parentCategoryName: parentCategories.name,
      label: chatProposals.label,
      modelName: chatProposals.modelName,
      proposedItemCount: chatProposals.itemCount,
      createdAt: chatProposals.createdAt,
      decidedAt: chatProposals.decidedAt,
      supersededById: chatProposals.supersededById,
      appliedBatchId: chatProposals.appliedBatchId,
    })
    .from(chatProposals)
    .innerJoin(categories, eq(categories.id, chatProposals.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(and(eq(chatProposals.id, id), sql`${chatProposals.status} <> 'deleted'`));
  if (proposal === undefined) {
    return null;
  }

  const itemRows = await db
    .select({
      transactionId: chatProposalItems.transactionId,
      storedVersion: chatProposalItems.transactionVersion,
      proposedReportingClass: chatProposalItems.reportingClass,
      wasApproved: chatProposalItems.wasApproved,
      currentVersion: transactionVersion,
      description: transactions.description,
      bookingDate: transactions.bookingDate,
      amountMinor: transactions.amountMinor,
      currency: accounts.currency,
      accountName: accounts.name,
    })
    .from(chatProposalItems)
    .innerJoin(transactions, eq(transactions.id, chatProposalItems.transactionId))
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(eq(chatProposalItems.proposalId, id))
    .orderBy(asc(transactions.bookingDate), asc(transactions.id));

  const transactionIds = itemRows.map((row) => row.transactionId);
  const partRows =
    transactionIds.length === 0
      ? []
      : await db
          .select({
            transactionId: transactionParts.transactionId,
            amountMinor: transactionParts.amountMinor,
            approved: transactionParts.approved,
            categoryId: transactionParts.categoryId,
            categoryName: categories.name,
            parentCategoryName: parentCategories.name,
            label: transactionParts.label,
            reportingClass: transactionParts.reportingClass,
          })
          .from(transactionParts)
          .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
          .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
          .where(inArray(transactionParts.transactionId, transactionIds))
          .orderBy(asc(transactionParts.id));
  const partsOf = new Map<TransactionId, typeof partRows>();
  for (const part of partRows) {
    const list = partsOf.get(part.transactionId) ?? [];
    list.push(part);
    partsOf.set(part.transactionId, list);
  }

  const items = itemRows.map((row): ProposalItem => {
    const parts = partsOf.get(row.transactionId) ?? [];
    const [part] = parts;
    const current: ProposalItemCurrent =
      part === undefined
        ? { kind: "none" }
        : parts.length > 1
          ? { kind: "split", partCount: parts.length }
          : {
              kind: "part",
              categoryId: part.categoryId,
              categoryName: part.categoryName,
              parentCategoryName: part.parentCategoryName,
              label: part.label,
              reportingClass: part.reportingClass,
            };
    return {
      transactionId: row.transactionId,
      description: row.description,
      bookingDate: row.bookingDate,
      amountMinor: row.amountMinor,
      currency: row.currency,
      accountName: row.accountName,
      state: classificationState(row.amountMinor, parts),
      current,
      proposedReportingClass: row.proposedReportingClass,
      wasApproved: row.wasApproved,
      changed: row.storedVersion !== row.currentVersion || parts.length > 1,
    };
  });

  const totals = new Map<string, bigint>();
  for (const item of items) {
    totals.set(item.currency, (totals.get(item.currency) ?? 0n) + item.amountMinor);
  }
  const freshness = await readProposalFreshness(
    db,
    proposal.status === "pending"
      ? [
          {
            id: proposal.id,
            categoryId: proposal.categoryId,
            label: proposal.label,
            itemCount: proposal.proposedItemCount,
          },
        ]
      : [],
  );

  return {
    ...proposal,
    itemCount: items.length,
    approvedCount: items.filter((item) => item.wasApproved).length,
    totals: [...totals]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([currency, amountMinor]) => ({ currency, amountMinor })),
    items,
    ...freshnessOf(proposal.status, proposal.id, freshness),
  };
}

/** The number of pending proposals, stale ones included, for the menu. */
export async function countOpenProposals(db: NodePgDatabase): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(chatProposals)
    .where(eq(chatProposals.status, "pending"));
  return row.count;
}

/** The kinds of the area of the classification, by the registry. */
const CLASSIFICATION_KINDS = historyEntryKind.enumValues.filter(
  (kind) => historyKinds[kind].area === "classification",
);

export type ChatApproval = { proposalId: ChatProposalId; decidedAt: Date };

/**
 * The applied proposal the latest classification decision of the
 * transaction came from: given only when the latest history entry of the
 * transaction in the area of the classification has the source `chat`, as
 * the applied proposal containing the transaction with the latest
 * `decided_at`; otherwise null.
 */
export async function latestChatApproval(
  db: NodePgDatabase,
  transactionId: TransactionId,
): Promise<ChatApproval | null> {
  const [latest] = await db
    .select({ source: historyEntries.source })
    .from(historyEntries)
    .where(
      and(
        eq(historyEntries.transactionId, transactionId),
        inArray(historyEntries.kind, CLASSIFICATION_KINDS),
      ),
    )
    .orderBy(desc(historyEntries.recordedAt), desc(historyEntries.id))
    .limit(1);
  if (latest?.source !== "chat") {
    return null;
  }
  const [proposal] = await db
    .select({ proposalId: chatProposals.id, decidedAt: chatProposals.decidedAt })
    .from(chatProposals)
    .innerJoin(chatProposalItems, eq(chatProposalItems.proposalId, chatProposals.id))
    .where(
      and(
        eq(chatProposalItems.transactionId, transactionId),
        eq(chatProposals.status, "applied"),
      ),
    )
    .orderBy(desc(chatProposals.decidedAt), desc(chatProposals.id))
    .limit(1);
  if (proposal === undefined || proposal.decidedAt === null) {
    return null;
  }
  return { proposalId: proposal.proposalId, decidedAt: proposal.decidedAt };
}

/** What the chat shows of a proposal it just stored: the path of its category and its label. */
export type ProposalTarget = {
  /** "Root / Subcategory", or the name of a root. */
  categoryPath: string;
  label: string | null;
};

/** The category path and the label of the proposal `id`, or null when there is none. */
export async function proposalTarget(
  db: NodePgDatabase,
  id: ChatProposalId,
): Promise<ProposalTarget | null> {
  const [row] = await db
    .select({
      label: chatProposals.label,
      categoryName: categories.name,
      parentCategoryName: parentCategories.name,
    })
    .from(chatProposals)
    .innerJoin(categories, eq(categories.id, chatProposals.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(eq(chatProposals.id, id));
  if (row === undefined) {
    return null;
  }
  return {
    categoryPath:
      row.parentCategoryName === null
        ? row.categoryName
        : `${row.parentCategoryName} / ${row.categoryName}`,
    label: row.label,
  };
}
