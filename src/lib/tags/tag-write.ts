// Writes the tags themselves: makes one where it is first put on a
// transaction, renames, recolours and deletes one. Each decision runs in one
// database transaction with its entry in the history (`tag_created`,
// `tag_renamed`, `tag_recolored`, `tag_deleted`, about the tag), so a change
// without its entry, or an entry without its change, cannot be committed. A
// refusal is given as a value and writes nothing, and so does a change that
// leaves the tag as it is.
//
// A name follows `checkTagName` (`tag-name.ts`), and two tags cannot have
// names that differ only in case or Polish diacritics. A new tag takes the
// first free colour of the palette, or the least used one once all are taken
// (`nextTagColor`); a tag is given another colour only among the free ones,
// unless none is free. Deleting a tag takes it off all its transactions
// (`ON DELETE CASCADE`), under the number of them the user was shown, with one
// entry that keeps its name and that number.
//
// Locks, in the order every write of the tags keeps: the transactions first
// (`transaction-tag-write.ts`), then the advisory lock of the catalogue of tags
// (`lockTagCatalogue`), only where a name or a colour is chosen, so two
// tags made at once take one name once and two colours, then the rows of the
// tags by ascending ID (`FOR UPDATE` to change or delete one, `FOR KEY SHARE`
// to put it on a transaction or take it off), before any row of
// `transaction_tags`. Whoever holds the advisory lock never waits for a
// transaction. The unique index on `name_key` stays the last guard.
//
// No write here changes a transaction or moves its version.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, count, eq, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { tags, transactionTags } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { TagId } from "../ids.ts";
import { nextTagColor, TAG_COLORS, type TagColor } from "./colors.ts";
import type { TagSummary } from "./queries.ts";
import { checkTagName, tagNameKey, type TagNameProblem } from "./tag-name.ts";

/** `changed: false` for the name or colour the tag has already: nothing written, no entry. */
type TagChanged = {
  ok: true;
  changed: boolean;
  /** The tag as it is after the write. */
  tag: TagSummary;
};

export type RenameTagResult =
  | TagChanged
  | { ok: false; reason: TagNameProblem | "name-taken" | "not-found" };

export type RecolorTagResult = TagChanged | { ok: false; reason: "color-taken" | "not-found" };

export type DeleteTagResult =
  | {
      ok: true;
      /** The name the tag had. */
      removedName: string;
      /** The number of transactions it was taken off. */
      transactions: number;
    }
  | { ok: false; reason: "count-changed" | "not-found" };

/** The key of the advisory lock of the catalogue of tags: "TAGS" in ASCII. */
const TAG_CATALOGUE_LOCK_KEY = 0x54414753;

const tagSummary = { id: tags.id, name: tags.name, color: tags.color };

/**
 * Waits for every other write that chooses the name or the colour of a tag,
 * until the end of the database transaction. The statements after it see what
 * those writes committed. Part of the writes of the tags, before the lock of
 * any row of a tag.
 */
export async function lockTagCatalogue(tx: DbTransaction): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${TAG_CATALOGUE_LOCK_KEY}::bigint)`);
}

/** How many tags have each colour; a colour no tag has is not in the map. */
async function colorUsage(tx: DbTransaction): Promise<Map<TagColor, number>> {
  const rows = await tx
    .select({ color: tags.color, count: count() })
    .from(tags)
    .groupBy(tags.color);
  return new Map(rows.map((row) => [row.color, row.count]));
}

/** The tag `id`, locked for a change or a deletion, or null when it is gone. */
async function lockTag(tx: DbTransaction, id: TagId): Promise<TagSummary | null> {
  const [row] = await tx.select(tagSummary).from(tags).where(eq(tags.id, id)).for("update");
  return row ?? null;
}

/**
 * Gives the tag of the name `name`, regardless of case and Polish diacritics,
 * locked `FOR KEY SHARE`, or makes it with the next colour and its entry
 * (`tag_created`, in no batch). `name` is one `checkTagName` gave. Runs inside
 * the write that puts the tag on a transaction, after that write has locked its
 * transactions.
 */
export async function ensureTagInTx(tx: DbTransaction, name: string): Promise<TagSummary> {
  await lockTagCatalogue(tx);
  const nameKey = tagNameKey(name);
  // A tag being deleted holds this back, and is not found once it is gone.
  const [existing] = await tx
    .select(tagSummary)
    .from(tags)
    .where(eq(tags.nameKey, nameKey))
    .for("key share");
  if (existing !== undefined) {
    return existing;
  }
  const color = nextTagColor(await colorUsage(tx));
  const [created] = await tx.insert(tags).values({ name, nameKey, color }).returning(tagSummary);
  await appendHistoryEntry(tx, {
    kind: "tag_created",
    source: "manual",
    transactionId: null,
    details: { tagId: created.id, color },
  });
  return created;
}

/**
 * Gives the tag `id` the name `name` (normalised). A change of case or
 * diacritics only is a change; the very same name writes nothing. Refuses the
 * name of another tag (`name-taken`): two tags are never joined.
 */
export async function renameTag(
  db: NodePgDatabase,
  input: { id: TagId; name: string },
): Promise<RenameTagResult> {
  const checked = checkTagName(input.name);
  if (!checked.ok) {
    return checked;
  }
  const { name } = checked;
  const nameKey = tagNameKey(name);
  return db.transaction(async (tx): Promise<RenameTagResult> => {
    await lockTagCatalogue(tx);
    const tag = await lockTag(tx, input.id);
    if (tag === null) {
      return { ok: false, reason: "not-found" };
    }
    if (tag.name === name) {
      return { ok: true, changed: false, tag };
    }
    const [taken] = await tx
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.nameKey, nameKey), ne(tags.id, input.id)));
    if (taken !== undefined) {
      return { ok: false, reason: "name-taken" };
    }
    await tx
      .update(tags)
      .set({ name, nameKey, updatedAt: sql`now()` })
      .where(eq(tags.id, input.id));
    await appendHistoryEntry(tx, {
      kind: "tag_renamed",
      source: "manual",
      transactionId: null,
      details: { tagId: input.id },
    });
    return { ok: true, changed: true, tag: { ...tag, name } };
  });
}

/**
 * Gives the tag `id` the colour `color`. Refuses a colour another tag has
 * (`color-taken`) while a colour no tag has is left; once none is, any colour
 * may be chosen. The colour the tag has already writes nothing.
 */
export async function recolorTag(
  db: NodePgDatabase,
  input: { id: TagId; color: TagColor },
): Promise<RecolorTagResult> {
  const { color } = input;
  return db.transaction(async (tx): Promise<RecolorTagResult> => {
    await lockTagCatalogue(tx);
    const tag = await lockTag(tx, input.id);
    if (tag === null) {
      return { ok: false, reason: "not-found" };
    }
    if (tag.color === color) {
      return { ok: true, changed: false, tag };
    }
    const usage = await colorUsage(tx);
    if (usage.has(color) && TAG_COLORS.some((each) => !usage.has(each))) {
      return { ok: false, reason: "color-taken" };
    }
    await tx
      .update(tags)
      .set({ color, updatedAt: sql`now()` })
      .where(eq(tags.id, input.id));
    await appendHistoryEntry(tx, {
      kind: "tag_recolored",
      source: "manual",
      transactionId: null,
      details: { tagId: input.id, before: tag.color, after: color },
    });
    return { ok: true, changed: true, tag: { ...tag, color } };
  });
}

/**
 * Deletes the tag `id` and takes it off all its transactions, when there are
 * exactly `expectedCount` of them, the number the question showed; another
 * number is refused as `count-changed`. One entry with the name and the
 * number, none for each transaction.
 */
export async function deleteTag(
  db: NodePgDatabase,
  input: { id: TagId; expectedCount: number },
): Promise<DeleteTagResult> {
  return db.transaction(async (tx): Promise<DeleteTagResult> => {
    const tag = await lockTag(tx, input.id);
    if (tag === null) {
      return { ok: false, reason: "not-found" };
    }
    // Under the lock no write puts the tag on a transaction or takes it off.
    const [links] = await tx
      .select({ count: count() })
      .from(transactionTags)
      .where(eq(transactionTags.tagId, input.id));
    if (links.count !== input.expectedCount) {
      return { ok: false, reason: "count-changed" };
    }
    await tx.delete(tags).where(eq(tags.id, input.id));
    await appendHistoryEntry(tx, {
      kind: "tag_deleted",
      source: "manual",
      transactionId: null,
      details: { tagId: input.id, removedName: tag.name, transactions: links.count },
    });
    return { ok: true, removedName: tag.name, transactions: links.count };
  });
}
