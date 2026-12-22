// Puts tags on transactions and takes them off: one tag on one transaction
// (the card of its page, the panel of a row of the list), or one or more tags
// on many chosen transactions at once. Each decision runs in one database
// transaction and leaves one entry per transaction whose tags changed
// (`transaction_tags_changed`, about the transaction and the tags), listing
// only the tags really added or removed; a change of several transactions gives
// their entries one batch ID, from the database. A tag that is new is made
// first, with an entry of its own (`ensureTagInTx`). Putting on a tag that is
// there, or taking off one that is not, writes nothing, and a refusal, given
// as a value, writes nothing either.
//
// The version of a transaction stays as it was: a tag changes nothing a form,
// a proposal of the chat or a suggestion was read with (the exception named in
// `src/lib/transactions/transaction-version-write.ts`). So no write here
// calls `touchTransaction` or runs the suggestions of categories.
//
// Locks, in the order of `tag-write.ts`: the transactions (`FOR NO KEY
// UPDATE`, by ascending ID), the advisory lock of the catalogue of tags when a
// new name is given, then the tags (`FOR KEY SHARE`, by ascending ID), before
// any row of `transaction_tags`, also to take a tag off, so that this and the
// deletion of the tag wait for each other in one order.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { tags, transactions, transactionTags } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { uuidIn } from "../db/uuid-any.ts";
import type { HistoryDetails, NewHistoryEntry } from "../history/entries.ts";
import { appendHistoryEntries, appendHistoryEntry, newHistoryBatchId } from "../history/write.ts";
import type { TagId, TransactionId } from "../ids.ts";
import { lockSelection } from "../transactions/lock-selection.ts";
import type { MoveSelection } from "../transactions/move-selection.ts";
import { lockTagsOfTransaction, readTransactionTags, type TagSummary } from "./queries.ts";
import { checkTagName, tagNameKey, type TagNameProblem } from "./tag-name.ts";
import { ensureTagInTx, lockTagCatalogue } from "./tag-write.ts";

/** The most tags of one change of many transactions, the new ones among them. */
export const TAG_CHANGE_LIMIT = 20;

export type TransactionTagResult<Refusal extends string = never> =
  | {
      ok: true;
      changed: boolean;
      /** The tags of the transaction after the write, in Polish order. */
      tags: TagSummary[];
    }
  | { ok: false; reason: "transaction-not-found" | "tag-not-found" | Refusal };

export type AddTransactionTagInput = {
  transactionId: TransactionId;
  /** A tag that is there, or a name: that of a tag, or of a new one. */
  tag: { id: TagId } | { name: string };
};

export type AddTransactionTagResult = TransactionTagResult<TagNameProblem>;
export type RemoveTransactionTagResult = TransactionTagResult;

/** Locks the transaction without its key, or gives false when it is not there. */
async function lockTransactionRow(tx: DbTransaction, id: TransactionId): Promise<boolean> {
  const rows = await tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.id, id))
    .for("no key update");
  return rows.length > 0;
}

/** Locks the tags `ids` by ascending ID and gives those that are there. */
async function lockTags(tx: DbTransaction, ids: readonly TagId[]): Promise<TagId[]> {
  const rows = await tx
    .select({ id: tags.id })
    .from(tags)
    .where(uuidIn(tags.id, ids))
    .orderBy(asc(tags.id))
    .for("key share");
  return rows.map((row) => row.id);
}

/** Appends the entry of one transaction and gives its tags after the write. */
async function recordOne(
  tx: DbTransaction,
  transactionId: TransactionId,
  details: HistoryDetails<"transaction_tags_changed">,
): Promise<Extract<TransactionTagResult, { ok: true }>> {
  const changed = details.added.length + details.removed.length > 0;
  if (changed) {
    await appendHistoryEntry(tx, {
      kind: "transaction_tags_changed",
      source: "manual",
      transactionId,
      details,
    });
  }
  const after = await readTransactionTags(tx, [transactionId]);
  return { ok: true, changed, tags: after.get(transactionId) ?? [] };
}

/**
 * Puts a tag on the transaction `transactionId`: the tag of an ID, or the one
 * of a name, made when no tag has it. Refuses a transaction or a tag that is
 * not there and a name `checkTagName` refuses.
 */
export async function addTransactionTag(
  db: NodePgDatabase,
  { transactionId, tag }: AddTransactionTagInput,
): Promise<AddTransactionTagResult> {
  const chosen = "id" in tag ? tag : checkTagName(tag.name);
  if ("ok" in chosen && !chosen.ok) {
    return chosen;
  }
  return db.transaction(async (tx): Promise<AddTransactionTagResult> => {
    if (!(await lockTransactionRow(tx, transactionId))) {
      return { ok: false, reason: "transaction-not-found" };
    }
    let tagId: TagId;
    if ("id" in chosen) {
      if ((await lockTags(tx, [chosen.id])).length === 0) {
        return { ok: false, reason: "tag-not-found" };
      }
      tagId = chosen.id;
    } else {
      tagId = (await ensureTagInTx(tx, chosen.name)).id;
    }
    const added = await tx
      .insert(transactionTags)
      .values({ transactionId, tagId })
      .onConflictDoNothing()
      .returning({ tagId: transactionTags.tagId });
    return recordOne(tx, transactionId, { added: added.map((row) => row.tagId), removed: [] });
  });
}

/**
 * Takes the tag `tagId` off the transaction `transactionId`; the tag itself
 * stays, also on no transaction. Refuses a transaction or a tag that is not
 * there.
 */
export async function removeTransactionTag(
  db: NodePgDatabase,
  { transactionId, tagId }: { transactionId: TransactionId; tagId: TagId },
): Promise<RemoveTransactionTagResult> {
  return db.transaction(async (tx): Promise<RemoveTransactionTagResult> => {
    if (!(await lockTransactionRow(tx, transactionId))) {
      return { ok: false, reason: "transaction-not-found" };
    }
    if ((await lockTags(tx, [tagId])).length === 0) {
      return { ok: false, reason: "tag-not-found" };
    }
    const removed = await tx
      .delete(transactionTags)
      .where(
        and(eq(transactionTags.transactionId, transactionId), eq(transactionTags.tagId, tagId)),
      )
      .returning({ tagId: transactionTags.tagId });
    return recordOne(tx, transactionId, { added: [], removed: removed.map((row) => row.tagId) });
  });
}

export type ChangeTagsInput = {
  selection: MoveSelection;
  change: "add" | "remove";
  tagIds: readonly TagId[];
  /** Names of tags to make, only for `add`: a removal leaves them out. */
  newNames: readonly string[];
  /** The number of transactions the confirmation showed. */
  expectedCount: number;
};

export type ChangeTagsResult =
  | {
      ok: true;
      /** The transactions whose tags changed. */
      changed: number;
      /** The other transactions of the selection. */
      unchanged: number;
    }
  | {
      ok: false;
      reason:
        | "nothing-selected"
        | "count-changed"
        | "no-tags"
        | "too-many-tags"
        | "tag-not-found"
        | TagNameProblem;
    };

/** The names normalised, one for each key, or why one of them is no name. */
function readNewNames(
  names: readonly string[],
): { ok: true; names: string[] } | { ok: false; reason: TagNameProblem } {
  const byKey = new Map<string, string>();
  for (const text of names) {
    const checked = checkTagName(text);
    if (!checked.ok) {
      return checked;
    }
    const key = tagNameKey(checked.name);
    if (!byKey.has(key)) {
      byKey.set(key, checked.name);
    }
  }
  return { ok: true, names: [...byKey.values()] };
}

/**
 * The tags to put on or take off, locked by ascending ID: those of `tagIds`
 * and those of the new names, a name some tag has by now being that tag and
 * the others made here. Null when one of `tagIds` is not there; nothing is
 * written then.
 */
async function lockChosenTags(
  tx: DbTransaction,
  tagIds: readonly TagId[],
  names: readonly string[],
): Promise<TagId[] | null> {
  let known: readonly TagId[] = tagIds;
  if (names.length > 0) {
    // The advisory lock comes before the row of any tag, and the tags the names
    // stand for are locked together with the chosen ones, in one order.
    await lockTagCatalogue(tx);
    const named = await tx
      .select({ id: tags.id })
      .from(tags)
      .where(inArray(tags.nameKey, names.map(tagNameKey)));
    known = [...new Set([...tagIds, ...named.map((row) => row.id)])];
  }
  const locked = new Set(await lockTags(tx, known));
  if (!tagIds.every((id) => locked.has(id))) {
    return null;
  }
  const chosen = new Set(tagIds);
  for (const name of names) {
    chosen.add((await ensureTagInTx(tx, name)).id);
  }
  return [...chosen].sort();
}

/** Puts every tag of `tagIds` on every transaction of `ids` and gives the links that were not there. */
async function insertLinks(
  tx: DbTransaction,
  ids: readonly TransactionId[],
  tagIds: readonly TagId[],
): Promise<{ transactionId: TransactionId; tagId: TagId }[]> {
  // Two parameters however many links there are: `values` would send two for each.
  return tx
    .insert(transactionTags)
    .select(
      sql`SELECT chosen.id, tag.id, now()
        FROM unnest(${sql.param([...ids])}::uuid[]) AS chosen (id)
        CROSS JOIN unnest(${sql.param([...tagIds])}::uuid[]) AS tag (id)`,
    )
    .onConflictDoNothing()
    .returning({ transactionId: transactionTags.transactionId, tagId: transactionTags.tagId });
}

/** Takes every tag of `tagIds` off every transaction of `ids` and gives the links that were there. */
async function deleteLinks(
  tx: DbTransaction,
  ids: readonly TransactionId[],
  tagIds: readonly TagId[],
): Promise<{ transactionId: TransactionId; tagId: TagId }[]> {
  return tx
    .delete(transactionTags)
    .where(and(uuidIn(transactionTags.transactionId, ids), uuidIn(transactionTags.tagId, tagIds)))
    .returning({ transactionId: transactionTags.transactionId, tagId: transactionTags.tagId });
}

/**
 * Puts one or more tags on every transaction of the selection, chosen by ID or
 * every one of the filters, or takes them off, when there are exactly
 * `expectedCount` transactions. Refuses, writing nothing, an empty selection
 * (`nothing-selected`), a set of another size (`count-changed`), no tag, more
 * than `TAG_CHANGE_LIMIT`, a tag that is not there and a new name that is no
 * name.
 */
export async function changeTagsOfTransactions(
  db: NodePgDatabase,
  input: ChangeTagsInput,
): Promise<ChangeTagsResult> {
  const { selection, change } = input;
  if ("ids" in selection && selection.ids.length === 0) {
    return { ok: false, reason: "nothing-selected" };
  }
  const tagIds = [...new Set(input.tagIds)];
  const newNames = readNewNames(change === "add" ? input.newNames : []);
  if (!newNames.ok) {
    return newNames;
  }
  const chosenCount = tagIds.length + newNames.names.length;
  if (chosenCount === 0) {
    return { ok: false, reason: "no-tags" };
  }
  if (chosenCount > TAG_CHANGE_LIMIT) {
    return { ok: false, reason: "too-many-tags" };
  }
  return db.transaction(async (tx): Promise<ChangeTagsResult> => {
    const ids = await lockSelection(tx, selection, "no key update");
    if (ids === null || ids.length !== input.expectedCount) {
      return { ok: false, reason: "count-changed" };
    }
    if (ids.length === 0) {
      return { ok: false, reason: "nothing-selected" };
    }
    const chosen = await lockChosenTags(tx, tagIds, newNames.names);
    if (chosen === null) {
      return { ok: false, reason: "tag-not-found" };
    }

    const links =
      change === "add" ? await insertLinks(tx, ids, chosen) : await deleteLinks(tx, ids, chosen);
    const byTransaction = new Map<TransactionId, TagId[]>();
    for (const { transactionId, tagId } of links) {
      byTransaction.set(transactionId, [...(byTransaction.get(transactionId) ?? []), tagId]);
    }
    const changedIds = ids.filter((id) => byTransaction.has(id));
    const batchId = changedIds.length > 1 ? await newHistoryBatchId(tx) : null;
    await appendHistoryEntries(
      tx,
      changedIds.map((transactionId): NewHistoryEntry => {
        const own = (byTransaction.get(transactionId) ?? []).sort();
        return {
          kind: "transaction_tags_changed",
          source: "manual",
          transactionId,
          batchId,
          details: change === "add" ? { added: own, removed: [] } : { added: [], removed: own },
        };
      }),
    );
    return { ok: true, changed: changedIds.length, unchanged: ids.length - changedIds.length };
  });
}

/**
 * Moves the tags of the transaction `fromId` to the transaction `toId`, inside
 * the write that replaces a transaction added by hand with its copy from the
 * bank (`toId` new, so it has none of its own) and has locked `fromId`. Gives
 * the tags it moved by ascending ID, for the entry of that write.
 */
export async function moveTransactionTags(
  tx: DbTransaction,
  { fromId, toId }: { fromId: TransactionId; toId: TransactionId },
): Promise<TagId[]> {
  const moving = await lockTagsOfTransaction(tx, fromId);
  if (moving.length > 0) {
    await tx
      .update(transactionTags)
      .set({ transactionId: toId })
      .where(eq(transactionTags.transactionId, fromId));
  }
  return moving;
}
