// The writes of the proposals of the chat. A proposal is one category, with a
// label in a labeled category, for a group of transactions, each with the
// reporting class the model suggested; storing, rejecting, refreshing or
// deleting it changes no financial data and records no decision (B14). Only
// an applied proposal is a decision: it approves every item in one database
// transaction, or none, each through the core of the manual approval
// (`approveCategoryInTx`), with a history entry of the source `chat`.
//
// An apply takes its locks in the order of every write that touches
// transactions and the catalog (the rename of a label, the merge of
// categories): first it reads the proposal and its items without a lock, then
// locks the items' transactions `FOR UPDATE` by ascending ID and checks each
// (its version, at most one part, no item row missing), then checks the
// category and the label (`partCategoryLabel`, which locks the category), and
// only then locks the proposal row and reads it again: a proposal decided
// meanwhile is `already-decided`, and one whose category or label a merge or
// a rename changed meanwhile is `changed`. Every item is checked before the
// first write; should an approval still refuse, the error rolls back
// everything. Two applies of one proposal meet on the transaction locks, and
// the second then finds it decided.
//
// A refresh takes the same order for the category and the proposal row. A
// reject and a delete lock the proposal row only.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";
import { z } from "zod";

import { labelKey } from "../catalog/labels.ts";
import {
  chatProposalItems,
  chatProposals,
  reportingClass,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { classificationEntryKind } from "../history/classification-change.ts";
import type { PartSnapshot } from "../history/entries.ts";
import { newHistoryBatchId } from "../history/write.ts";
import {
  type CategoryId,
  type ChatProposalId,
  type HistoryBatchId,
  type TransactionId,
  TransactionIdSchema,
} from "../ids.ts";
import { transactionVersion } from "../transactions/approval-sql.ts";
import { approveCategoryInTx } from "../transactions/classification-write.ts";
import { classificationState } from "../transactions/classification-state.ts";
import type { ReportingClass } from "../transactions/filters.ts";
import { partCategoryLabel } from "../transactions/part-category.ts";
import { readProposalFreshness } from "./proposal-queries.ts";
import { type ChatQueryOutcome, runChatQuery } from "./sql-runner.ts";

/** The most transactions one proposal may hold. */
const PROPOSAL_MAX_ITEMS = 500;

/** Item rows in one insert: five parameters each. */
const ITEM_BATCH_SIZE = 1000;

/** The owner database with its pool, through which the runner cancels a chat query. */
type OwnerDb = NodePgDatabase & { $client: pg.Pool };

export type CreateProposalInput = {
  /** A query of the model on the views of `chat`, with the columns `id` and `reporting_class`. */
  transactionsQuery: string;
  categoryId: CategoryId;
  /** Required for a labeled category, dropped for a standard one. */
  label: string | null;
  modelName: string;
};

/** What a new proposal holds, and what was left out of it. */
export type ProposalCreated = {
  ok: true;
  id: ChatProposalId;
  itemCount: number;
  /** The items that were approved already. */
  approvedCount: number;
  /** Transactions with more than one part, left out. */
  skippedSplit: number;
  /** Transactions approved in that category, label and class already, left out. */
  skippedUnchanged: number;
};

/**
 * Why a proposal was not stored, with an English `message` for the model,
 * which can correct its query or its choice from it.
 */
export type CreateProposalFailure = {
  ok: false;
  reason:
    | "query-failed"
    | "columns-missing"
    | "invalid-id"
    | "class-missing"
    | "class-conflict"
    | "no-rows"
    | "too-many"
    | "transactions-not-found"
    | "category-unavailable"
    | "nothing-left";
  message: string;
};

export type CreateProposalResult = ProposalCreated | CreateProposalFailure;

function refused(reason: CreateProposalFailure["reason"], message: string): CreateProposalFailure {
  return { ok: false, reason, message };
}

const ReportingClassSchema = z.enum(reportingClass.enumValues);

/** A candidate item: a transaction with the class suggested for it. */
type Candidate = { transactionId: TransactionId; reportingClass: ReportingClass };

/**
 * Reads the candidates from the rows of the model's query: each row with a
 * transaction ID in `id` and a class in `reporting_class`, any other column
 * ignored. A transaction listed twice must have one class.
 */
function candidatesFromRows(
  columns: readonly string[],
  rows: readonly (readonly unknown[])[],
): Candidate[] | CreateProposalFailure {
  const idColumn = columns.indexOf("id");
  const classColumn = columns.indexOf("reporting_class");
  if (idColumn === -1) {
    return refused(
      "columns-missing",
      "The query must return the transaction ID in a column named id.",
    );
  }
  if (rows.length === 0) {
    return refused("no-rows", "The query returned no transactions; nothing was proposed.");
  }

  let invalidIds = 0;
  let missingClasses = 0;
  const candidates = new Map<TransactionId, ReportingClass>();
  let conflicts = 0;
  for (const row of rows) {
    const id = TransactionIdSchema.safeParse(row[idColumn]);
    const reportingClassValue = ReportingClassSchema.safeParse(
      classColumn === -1 ? undefined : row[classColumn],
    );
    if (!id.success) {
      invalidIds += 1;
      continue;
    }
    if (!reportingClassValue.success) {
      missingClasses += 1;
      continue;
    }
    const known = candidates.get(id.data);
    if (known !== undefined && known !== reportingClassValue.data) {
      conflicts += 1;
    }
    candidates.set(id.data, reportingClassValue.data);
  }
  if (invalidIds > 0) {
    return refused(
      "invalid-id",
      `${invalidIds} rows have no valid transaction ID in the column id; nothing was proposed.`,
    );
  }
  if (missingClasses > 0) {
    return refused(
      "class-missing",
      `${missingClasses} rows have no valid reporting_class (one of ${reportingClass.enumValues.join(", ")}); every row needs one, and nothing was proposed.`,
    );
  }
  if (conflicts > 0) {
    return refused(
      "class-conflict",
      `${conflicts} transactions are listed more than once with different reporting classes; give each transaction one class.`,
    );
  }
  return [...candidates].map(([transactionId, reportingClassValue]) => ({
    transactionId,
    reportingClass: reportingClassValue,
  }));
}

/** The message of a category that cannot take the proposal. */
function categoryUnavailableMessage(reason: string): string {
  switch (reason) {
    case "category-not-found":
      return "The category does not exist; take category_id from chat.categories.";
    case "category-not-selectable":
      return "The category has subcategories and cannot take a transaction; choose a category with selectable = true.";
    case "label-required":
      return "The category is labeled, so the proposal needs a label.";
    case "label-too-long":
      return "The label is too long; use at most 200 characters.";
    default:
      return "The category cannot take this proposal.";
  }
}

/** An item to store, with what the apply checks it against. */
type ProposalItemValues = {
  transactionId: TransactionId;
  transactionVersion: string;
  reportingClass: ReportingClass;
  wasApproved: boolean;
};

type BuiltItems = {
  items: ProposalItemValues[];
  /** Candidates whose transaction is not there. */
  missing: number;
  skippedSplit: number;
  skippedUnchanged: number;
};

/**
 * Reads the transactions of the candidates, at their current versions, and
 * keeps those the proposal would change: a transaction with more than one
 * part is left out (`skippedSplit`), and so is one approved already in the
 * category with the same label key and the same class (`skippedUnchanged`).
 * `label` is the proposal's label in the spelling of the category.
 */
async function buildItems(
  tx: DbTransaction,
  candidates: readonly Candidate[],
  categoryId: CategoryId,
  label: string | null,
): Promise<BuiltItems> {
  const ids = candidates.map((candidate) => candidate.transactionId);
  const rows = await tx
    .select({ id: transactions.id, amountMinor: transactions.amountMinor, version: transactionVersion })
    .from(transactions)
    .where(inArray(transactions.id, ids));
  const transactionOf = new Map(rows.map((row) => [row.id, row]));
  const partRows = await tx
    .select({
      transactionId: transactionParts.transactionId,
      categoryId: transactionParts.categoryId,
      amountMinor: transactionParts.amountMinor,
      label: transactionParts.label,
      reportingClass: transactionParts.reportingClass,
      approved: transactionParts.approved,
    })
    .from(transactionParts)
    .where(inArray(transactionParts.transactionId, ids));
  const partsOf = new Map<TransactionId, typeof partRows>();
  for (const part of partRows) {
    const list = partsOf.get(part.transactionId) ?? [];
    list.push(part);
    partsOf.set(part.transactionId, list);
  }

  const key = label === null ? null : labelKey(label);
  const result: BuiltItems = { items: [], missing: 0, skippedSplit: 0, skippedUnchanged: 0 };
  for (const candidate of [...candidates].sort((a, b) => compareIds(a.transactionId, b.transactionId))) {
    const transaction = transactionOf.get(candidate.transactionId);
    if (transaction === undefined) {
      result.missing += 1;
      continue;
    }
    const parts = partsOf.get(candidate.transactionId) ?? [];
    if (parts.length > 1) {
      result.skippedSplit += 1;
      continue;
    }
    const approved = classificationState(transaction.amountMinor, parts) === "approved";
    const [part] = parts;
    if (
      approved &&
      part.categoryId === categoryId &&
      (part.label === null ? null : labelKey(part.label)) === key &&
      part.reportingClass === candidate.reportingClass
    ) {
      result.skippedUnchanged += 1;
      continue;
    }
    result.items.push({
      transactionId: candidate.transactionId,
      transactionVersion: transaction.version,
      reportingClass: candidate.reportingClass,
      wasApproved: approved,
    });
  }
  return result;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Inserts a pending proposal with its items and gives its ID. */
async function insertProposal(
  tx: DbTransaction,
  values: { categoryId: CategoryId; label: string | null; modelName: string },
  items: readonly ProposalItemValues[],
): Promise<ChatProposalId> {
  const [row] = await tx
    .insert(chatProposals)
    .values({ ...values, itemCount: items.length })
    .returning({ id: chatProposals.id });
  for (let start = 0; start < items.length; start += ITEM_BATCH_SIZE) {
    await tx
      .insert(chatProposalItems)
      .values(items.slice(start, start + ITEM_BATCH_SIZE).map((item) => ({ proposalId: row.id, ...item })));
  }
  return row.id;
}

/**
 * Stores a proposal of the category `categoryId`, with `label` in a labeled
 * category, for the transactions the model's query returns, each with the
 * class of its row. Runs the query through the chat role (`runChatQuery`),
 * then in one owner transaction checks the category and the label
 * (`partCategoryLabel`) and reads every transaction: one with more than one
 * part, or approved already in that category with the same label key and
 * class, is left out. Refuses, storing nothing, a row without a valid class
 * (`class-missing`), more than `PROPOSAL_MAX_ITEMS` transactions
 * (`too-many`), a category that cannot take the proposal
 * (`category-unavailable`) and a proposal with nothing left (`nothing-left`).
 * `onQuery` hears the outcome of the query as soon as it ran, so the chat
 * shows it with the other queries of the answer.
 */
export async function createProposal(
  db: OwnerDb,
  chatPool: pg.Pool,
  input: CreateProposalInput,
  {
    signal,
    onQuery,
  }: { signal?: AbortSignal; onQuery?: (outcome: ChatQueryOutcome) => void } = {},
): Promise<CreateProposalResult> {
  const outcome = await runChatQuery(chatPool, db.$client, input.transactionsQuery, { signal });
  onQuery?.(outcome);
  if ("error" in outcome) {
    return refused("query-failed", `The query failed: ${outcome.error}`);
  }
  const candidates = candidatesFromRows(outcome.columns, outcome.rows);
  if (!Array.isArray(candidates)) {
    return candidates;
  }
  if (outcome.truncated || candidates.length > PROPOSAL_MAX_ITEMS) {
    return refused(
      "too-many",
      `The query returned ${outcome.truncated ? "more than " : ""}${candidates.length} transactions; a proposal takes at most ${PROPOSAL_MAX_ITEMS}. Narrow the selection.`,
    );
  }

  return db.transaction(async (tx): Promise<CreateProposalResult> => {
    const category = await partCategoryLabel(tx, input.categoryId, input.label);
    if (!category.ok) {
      return refused("category-unavailable", categoryUnavailableMessage(category.reason));
    }
    const built = await buildItems(tx, candidates, input.categoryId, category.label);
    if (built.missing > 0) {
      return refused(
        "transactions-not-found",
        `${built.missing} IDs are not transactions; take the IDs from chat.transactions.`,
      );
    }
    if (built.items.length === 0) {
      return refused(
        "nothing-left",
        `Nothing to propose: ${built.skippedSplit} transactions are split into several parts and ${built.skippedUnchanged} are approved in this category, label and class already.`,
      );
    }
    const id = await insertProposal(
      tx,
      { categoryId: input.categoryId, label: category.label, modelName: input.modelName },
      built.items,
    );
    return {
      ok: true,
      id,
      itemCount: built.items.length,
      approvedCount: built.items.filter((item) => item.wasApproved).length,
      skippedSplit: built.skippedSplit,
      skippedUnchanged: built.skippedUnchanged,
    };
  });
}

export type ApplyProposalFailure =
  | { ok: false; reason: "not-found" | "already-decided" | "approved-not-confirmed" | "changed" }
  | { ok: false; reason: "category-unavailable" }
  /** The transactions that changed since the proposal; empty when only an item row is missing. */
  | { ok: false; reason: "stale"; transactionIds: TransactionId[] };

export type ApplyProposalResult =
  | { ok: true; appliedCount: number; batchId: HistoryBatchId | null }
  | ApplyProposalFailure;

/** A proposal as it is read before and under its lock. */
type ProposalRow = {
  status: (typeof chatProposals.$inferSelect)["status"];
  categoryId: CategoryId;
  label: string | null;
  itemCount: number;
  modelName: string;
};

async function readProposal(
  tx: DbTransaction,
  id: ChatProposalId,
  lock: boolean,
): Promise<ProposalRow | undefined> {
  const query = tx
    .select({
      status: chatProposals.status,
      categoryId: chatProposals.categoryId,
      label: chatProposals.label,
      itemCount: chatProposals.itemCount,
      modelName: chatProposals.modelName,
    })
    .from(chatProposals)
    .where(eq(chatProposals.id, id));
  const [row] = lock ? await query.for("update") : await query;
  return row === undefined || row.status === "deleted" ? undefined : row;
}

/** The status of a proposal read again in a statement of its own, which sees a commit it waited for. */
async function currentStatus(tx: DbTransaction, id: ChatProposalId) {
  const [row] = await tx
    .select({ status: chatProposals.status })
    .from(chatProposals)
    .where(eq(chatProposals.id, id));
  return row?.status;
}

/** Whether the proposal under the lock still has the category and label it was read with. */
function sameTarget(before: ProposalRow, now: ProposalRow): boolean {
  return before.categoryId === now.categoryId && before.label === now.label;
}

/**
 * Checks the category and the label of a proposal under the category's lock:
 * the label in the spelling of the category, or null when the category no
 * longer accepts the proposal (`partCategoryLabel` refuses, or labels turned
 * off would drop the proposal's label).
 */
async function proposalLabel(
  tx: DbTransaction,
  proposal: ProposalRow,
): Promise<{ label: string | null } | null> {
  const category = await partCategoryLabel(tx, proposal.categoryId, proposal.label);
  if (!category.ok || (proposal.label !== null && category.label === null)) {
    return null;
  }
  return { label: category.label };
}

/**
 * Applies a pending proposal: approves every item in the proposal's category
 * and label with its suggested class, all in one database transaction or
 * none, in the lock order at the top of this file. Each approval appends its
 * history entry with the source `chat`, and with a batch when two or more
 * transactions change, stored as `applied_batch_id`. Refused, writing nothing:
 * `already-decided`, `approved-not-confirmed` (an item was approved when
 * proposed and `confirmApproved` is not set), `stale` (an item's version
 * changed, it has more than one part, or an item row is missing),
 * `category-unavailable` and `changed` (a merge or a rename changed the
 * proposal's category or label meanwhile).
 */
export async function applyProposal(
  db: NodePgDatabase,
  id: ChatProposalId,
  { confirmApproved }: { confirmApproved: boolean },
): Promise<ApplyProposalResult> {
  return db.transaction(async (tx): Promise<ApplyProposalResult> => {
    // 1. The proposal and its items, without a lock.
    const proposal = await readProposal(tx, id, false);
    if (proposal === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (proposal.status !== "pending") {
      return { ok: false, reason: "already-decided" };
    }
    const items = await tx
      .select({
        transactionId: chatProposalItems.transactionId,
        transactionVersion: chatProposalItems.transactionVersion,
        reportingClass: chatProposalItems.reportingClass,
        wasApproved: chatProposalItems.wasApproved,
      })
      .from(chatProposalItems)
      .where(eq(chatProposalItems.proposalId, id))
      .orderBy(asc(chatProposalItems.transactionId));
    if (!confirmApproved && items.some((item) => item.wasApproved)) {
      return { ok: false, reason: "approved-not-confirmed" };
    }

    // 2. The item transactions, locked by ascending ID.
    const ids = items.map((item) => item.transactionId);
    const locked =
      ids.length === 0
        ? []
        : await tx
            .select({
              id: transactions.id,
              amountMinor: transactions.amountMinor,
              version: transactionVersion,
            })
            .from(transactions)
            .where(inArray(transactions.id, ids))
            .orderBy(asc(transactions.id))
            .for("update");
    // A concurrent apply of the same proposal held these locks until it
    // committed; this statement sees its commit.
    if ((await currentStatus(tx, id)) !== "pending") {
      return { ok: false, reason: "already-decided" };
    }

    // 3. Every item against its locked transaction.
    const parts =
      ids.length === 0
        ? []
        : await tx
            .select({
              transactionId: transactionParts.transactionId,
              categoryId: transactionParts.categoryId,
              amountMinor: transactionParts.amountMinor,
              label: transactionParts.label,
              reportingClass: transactionParts.reportingClass,
              approved: transactionParts.approved,
            })
            .from(transactionParts)
            .where(inArray(transactionParts.transactionId, ids))
            .orderBy(asc(transactionParts.id));
    const partsOf = new Map<TransactionId, PartSnapshot[]>();
    for (const { transactionId, ...part } of parts) {
      const list = partsOf.get(transactionId) ?? [];
      list.push(part);
      partsOf.set(transactionId, list);
    }
    const lockedOf = new Map(locked.map((row) => [row.id, row]));
    const staleIds = items
      .filter((item) => {
        const transaction = lockedOf.get(item.transactionId);
        return (
          transaction === undefined ||
          transaction.version !== item.transactionVersion ||
          (partsOf.get(item.transactionId) ?? []).length > 1
        );
      })
      .map((item) => item.transactionId);
    if (staleIds.length > 0 || items.length !== proposal.itemCount) {
      return { ok: false, reason: "stale", transactionIds: staleIds };
    }

    // 4. The category and the label, under the category's lock.
    const target = await proposalLabel(tx, proposal);
    if (target === null) {
      return { ok: false, reason: "category-unavailable" };
    }

    // 5. The proposal row, locked and read again.
    const again = await readProposal(tx, id, true);
    if (again === undefined || again.status !== "pending") {
      return { ok: false, reason: "already-decided" };
    }
    if (!sameTarget(proposal, again)) {
      return { ok: false, reason: "changed" };
    }

    // The batch must exist before the first write, so the change of each item
    // is decided here on its locked part, as the approval will decide it.
    const changing = items.filter((item) => {
      const transaction = lockedOf.get(item.transactionId);
      if (transaction === undefined) {
        return false;
      }
      const after: PartSnapshot = {
        categoryId: proposal.categoryId,
        amountMinor: transaction.amountMinor,
        label: target.label,
        reportingClass: item.reportingClass,
        approved: true,
      };
      return classificationEntryKind(partsOf.get(item.transactionId) ?? [], [after]) !== null;
    });
    const batchId = changing.length >= 2 ? await newHistoryBatchId(tx) : null;

    // 6. The writes, in ascending transaction ID.
    for (const item of changing) {
      const result = await approveCategoryInTx(
        tx,
        {
          transactionId: item.transactionId,
          version: item.transactionVersion,
          categoryId: proposal.categoryId,
          label: proposal.label,
          reportingClass: item.reportingClass,
        },
        { source: "chat", batchId },
      );
      if (!result.ok) {
        // Checked above under the same locks, so this is a bug: roll back.
        throw new Error(`An item of the chat proposal was refused on apply: ${result.reason}.`);
      }
    }

    await tx
      .update(chatProposals)
      .set({ status: "applied", decidedAt: sql`now()`, appliedBatchId: batchId })
      .where(eq(chatProposals.id, id));
    return { ok: true, appliedCount: changing.length, batchId };
  });
}

export type DecideProposalResult =
  | { ok: true }
  | { ok: false; reason: "not-found" | "already-decided" | "not-stale" };

/**
 * Rejects a pending proposal, current or stale: it becomes `rejected`, with
 * the time of the decision, and nothing else changes.
 */
export async function rejectProposal(
  db: NodePgDatabase,
  id: ChatProposalId,
): Promise<DecideProposalResult> {
  return db.transaction(async (tx): Promise<DecideProposalResult> => {
    const proposal = await readProposal(tx, id, true);
    if (proposal === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (proposal.status !== "pending") {
      return { ok: false, reason: "already-decided" };
    }
    await tx
      .update(chatProposals)
      .set({ status: "rejected", decidedAt: sql`now()` })
      .where(eq(chatProposals.id, id));
    return { ok: true };
  });
}

/**
 * Deletes a stale pending proposal: it becomes `deleted`, never shown again.
 * A current proposal is refused (`not-stale`); it can be rejected instead.
 */
export async function deleteProposal(
  db: NodePgDatabase,
  id: ChatProposalId,
): Promise<DecideProposalResult> {
  return db.transaction(async (tx): Promise<DecideProposalResult> => {
    const proposal = await readProposal(tx, id, true);
    if (proposal === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (proposal.status !== "pending") {
      return { ok: false, reason: "already-decided" };
    }
    const freshness = await readProposalFreshness(tx, [{ id, ...proposal }]);
    if (freshness.get(id)?.stale !== true) {
      return { ok: false, reason: "not-stale" };
    }
    await tx
      .update(chatProposals)
      .set({ status: "deleted", decidedAt: sql`now()` })
      .where(eq(chatProposals.id, id));
    return { ok: true };
  });
}

export type RefreshProposalResult =
  | (Omit<ProposalCreated, "ok"> & { ok: true })
  | {
      ok: false;
      reason:
        | "not-found"
        | "already-decided"
        | "not-stale"
        | "category-unavailable"
        | "changed"
        | "nothing-to-refresh";
    };

/**
 * Replaces a proposal that is stale because of its items with a new pending
 * one: the same category, label and model name, the items that remain with
 * their old suggested classes at their current versions, split and unchanged
 * ones left out as when a proposal is made, and `was_approved` read again.
 * The old proposal becomes `superseded`, pointing at the new one, in the same
 * database transaction. Runs no model and no chat query. Refused, writing
 * nothing: a current proposal (`not-stale`), one whose category no longer
 * accepts it (`category-unavailable`, since a refresh keeps the category and
 * label), and one with nothing left (`nothing-to-refresh`), which stays as it
 * is.
 */
export async function refreshProposal(
  db: NodePgDatabase,
  id: ChatProposalId,
): Promise<RefreshProposalResult> {
  return db.transaction(async (tx): Promise<RefreshProposalResult> => {
    const proposal = await readProposal(tx, id, false);
    if (proposal === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (proposal.status !== "pending") {
      return { ok: false, reason: "already-decided" };
    }
    const freshness = (await readProposalFreshness(tx, [{ id, ...proposal }])).get(id);
    if (freshness?.stale !== true) {
      return { ok: false, reason: "not-stale" };
    }
    if (freshness.staleReason === "category") {
      return { ok: false, reason: "category-unavailable" };
    }

    // The category before the proposal row, as in an apply.
    const target = await proposalLabel(tx, proposal);
    if (target === null) {
      return { ok: false, reason: "category-unavailable" };
    }
    const again = await readProposal(tx, id, true);
    if (again === undefined || again.status !== "pending") {
      return { ok: false, reason: "already-decided" };
    }
    if (!sameTarget(proposal, again)) {
      return { ok: false, reason: "changed" };
    }

    const candidates = await tx
      .select({
        transactionId: chatProposalItems.transactionId,
        reportingClass: chatProposalItems.reportingClass,
      })
      .from(chatProposalItems)
      .where(eq(chatProposalItems.proposalId, id));
    const built =
      candidates.length === 0
        ? { items: [], missing: 0, skippedSplit: 0, skippedUnchanged: 0 }
        : await buildItems(tx, candidates, proposal.categoryId, target.label);
    if (built.items.length === 0) {
      return { ok: false, reason: "nothing-to-refresh" };
    }

    const newId = await insertProposal(
      tx,
      { categoryId: proposal.categoryId, label: proposal.label, modelName: proposal.modelName },
      built.items,
    );
    await tx
      .update(chatProposals)
      .set({ status: "superseded", decidedAt: sql`now()`, supersededById: newId })
      .where(and(eq(chatProposals.id, id), eq(chatProposals.status, "pending")));
    return {
      ok: true,
      id: newId,
      itemCount: built.items.length,
      approvedCount: built.items.filter((item) => item.wasApproved).length,
      skippedSplit: built.skippedSplit,
      skippedUnchanged: built.skippedUnchanged,
    };
  });
}
