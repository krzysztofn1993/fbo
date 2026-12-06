// Gives every label of a labeled category one spelling. A label is one by its
// key (`labelKey`, any case), and parts written today take the spelling the
// category already uses (`canonicalLabel`), but parts written before, by the
// old version or before that rule, may spell one label in several ways or with
// a small first letter. For each category and each key whose parts do not
// spell it one way with a capital first letter, the spelling `chooseLabelSpelling`
// picks goes to the parts, to the old classification results of that category
// and to the other columns that hold labels of the category
// (`LABEL_REFERENCES`); the version of every transaction whose parts changed
// moves on. Nothing to unify changes nothing, so a second run does nothing.
//
// The history is the caller's choice: one `label_spellings_unified` entry for
// each category that changed, sharing a batch ID the database gives when
// there are several (`npm run catalog:unify-labels`, once on a database with
// data), or no entries at all, when the migration from the old version runs
// it inside its own write and counts the labels in its own entry.
//
// Locks are taken in the order of every write that touches transactions and a
// catalog record: the rows of the transactions whose parts change first
// (`FOR UPDATE`, by ascending ID), then the rows of their categories (`FOR NO
// KEY UPDATE`, by ascending ID, as `canonicalLabel` takes them); the spellings
// are then read again under the locks. A part another write adds meanwhile
// already takes the spelling of its category.
//
// Takes the database handle as a parameter and is loaded by the database tests
// and a plain `node` script, so it imports only packages and relative `.ts`
// paths.

import { and, asc, count, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  categories,
  legacyClassificationResults,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { NewHistoryEntry } from "../history/entries.ts";
import { appendHistoryEntries } from "../history/write.ts";
import { type CategoryId, type HistoryBatchId, HistoryBatchIdSchema, type TransactionId } from "../ids.ts";
import { NEXT_VERSION } from "../transactions/transaction-version-write.ts";
import { labelKeySql } from "./label-sql.ts";
import { chooseLabelSpelling } from "./label-spelling.ts";
import { capitalizeLabel } from "./labels.ts";
import { LABEL_REFERENCES } from "./references.ts";

/**
 * What the unification records: an entry for each category that changed
 * (`entries`), or nothing (`none`), for a caller that records it itself.
 */
export type UnifyLabelsHistory = { kind: "entries" } | { kind: "none" };

/** How many categories, labels (a category and a key each) and parts changed. */
export type UnifyLabelsResult = { categories: number; labels: number; parts: number };

/** A label of a category whose parts need one spelling. */
type Unification = {
  categoryId: CategoryId;
  key: string;
  /** The spellings the parts have now, with their number of parts. */
  spellings: Map<string, number>;
  to: string;
};

/** The spellings of every label of every labeled category in its parts. */
async function labelSpellings(
  tx: DbTransaction,
  categoryIds?: readonly CategoryId[],
): Promise<Map<string, Unification>> {
  const key = labelKeySql(transactionParts.label);
  const rows = await tx
    .select({
      categoryId: transactionParts.categoryId,
      key,
      label: transactionParts.label,
      parts: count(),
    })
    .from(transactionParts)
    .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
    .where(
      and(
        eq(categories.type, "labeled"),
        isNotNull(transactionParts.label),
        categoryIds === undefined ? undefined : inArray(transactionParts.categoryId, [...categoryIds]),
      ),
    )
    .groupBy(transactionParts.categoryId, key, transactionParts.label);

  const labels = new Map<string, Unification>();
  for (const row of rows) {
    if (row.label === null) {
      continue;
    }
    const id = `${row.categoryId}\u0000${row.key}`;
    const unification = labels.get(id) ?? {
      categoryId: row.categoryId,
      key: row.key,
      spellings: new Map<string, number>(),
      to: "",
    };
    unification.spellings.set(row.label, row.parts);
    labels.set(id, unification);
  }
  return labels;
}

/** The labels that need one spelling: several spellings, or one with a small first letter. */
function toUnify(labels: Map<string, Unification>): Unification[] {
  const pending: Unification[] = [];
  for (const unification of labels.values()) {
    const spellings = [...unification.spellings.keys()];
    if (spellings.length === 1 && capitalizeLabel(spellings[0]) === spellings[0]) {
      continue;
    }
    unification.to = chooseLabelSpelling(
      [...unification.spellings].map(([label, parts]) => ({ label, parts })),
    );
    pending.push(unification);
  }
  return pending.sort((a, b) =>
    a.categoryId === b.categoryId ? (a.key < b.key ? -1 : 1) : a.categoryId < b.categoryId ? -1 : 1,
  );
}

/** Whether a row of a column with a label belongs to the label being unified. */
function sameLabel(unification: Unification) {
  return and(
    eq(transactionParts.categoryId, unification.categoryId),
    eq(labelKeySql(transactionParts.label), unification.key),
  );
}

/**
 * Gives every label of every labeled category one spelling with a capital
 * first letter, inside the open database transaction `tx`, and records it as
 * `history` says. Gives how many categories, labels and parts changed; all
 * zero when every label already has one spelling.
 */
export async function unifyLabelSpellings(
  tx: DbTransaction,
  { history }: { history: UnifyLabelsHistory },
): Promise<UnifyLabelsResult> {
  const candidates = toUnify(await labelSpellings(tx));
  if (candidates.length === 0) {
    return { categories: 0, labels: 0, parts: 0 };
  }

  // The locks: the transactions whose parts may change, then their categories.
  const lockedRows = await tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      inArray(
        transactions.id,
        tx
          .select({ id: transactionParts.transactionId })
          .from(transactionParts)
          .where(sql.join(candidates.map((candidate) => sql`(${sameLabel(candidate)})`), sql` OR `)),
      ),
    )
    .orderBy(asc(transactions.id))
    .for("update");
  const locked: TransactionId[] = lockedRows.map((row) => row.id);
  const categoryIds = [...new Set(candidates.map((candidate) => candidate.categoryId))].sort();
  await tx
    .select({ id: categories.id })
    .from(categories)
    .where(inArray(categories.id, categoryIds))
    .orderBy(asc(categories.id))
    .for("no key update");

  // The spellings again, now that no other write changes them.
  const pending = toUnify(await labelSpellings(tx, categoryIds));
  if (pending.length === 0 || locked.length === 0) {
    return { categories: 0, labels: 0, parts: 0 };
  }

  const changed = new Map<CategoryId, { from: string[]; to: string; parts: number }[]>();
  const touched = new Set<TransactionId>();
  let parts = 0;
  for (const unification of pending) {
    const updated = await tx
      .update(transactionParts)
      .set({ label: unification.to })
      .where(
        and(
          sameLabel(unification),
          sql`${transactionParts.label} <> ${unification.to}`,
          inArray(transactionParts.transactionId, locked),
        ),
      )
      .returning({ transactionId: transactionParts.transactionId });
    if (updated.length === 0) {
      continue;
    }
    for (const row of updated) {
      touched.add(row.transactionId);
    }
    parts += updated.length;

    await tx
      .update(legacyClassificationResults)
      .set({ label: unification.to })
      .where(
        and(
          eq(legacyClassificationResults.categoryId, unification.categoryId),
          eq(labelKeySql(legacyClassificationResults.label), unification.key),
          sql`${legacyClassificationResults.label} <> ${unification.to}`,
        ),
      );
    for (const reference of LABEL_REFERENCES) {
      await tx.execute(
        sql`UPDATE ${reference.label.table} SET ${sql.identifier(reference.label.name)} = ${unification.to}
          WHERE ${reference.category} = ${unification.categoryId}
            AND ${labelKeySql(reference.label)} = ${unification.key}
            AND ${reference.label} <> ${unification.to}`,
      );
    }

    const from = [...unification.spellings.keys()]
      .filter((label) => label !== unification.to)
      .sort();
    const labels = changed.get(unification.categoryId) ?? [];
    labels.push({ from, to: unification.to, parts: updated.length });
    changed.set(unification.categoryId, labels);
  }
  if (parts === 0) {
    return { categories: 0, labels: 0, parts: 0 };
  }

  await tx
    .update(transactions)
    .set({ updatedAt: NEXT_VERSION })
    .where(inArray(transactions.id, [...touched]));

  if (history.kind === "entries") {
    const batchId = changed.size > 1 ? await newBatchId(tx) : null;
    const entries: NewHistoryEntry[] = [...changed].map(([categoryId, labels]) => ({
      kind: "label_spellings_unified",
      source: "migration",
      transactionId: null,
      batchId,
      details: { categoryId, labels },
    }));
    await appendHistoryEntries(tx, entries);
  }

  const labels = [...changed.values()].reduce((sum, list) => sum + list.length, 0);
  return { categories: changed.size, labels, parts };
}

/** A new batch ID, from the database as every new ID. */
async function newBatchId(tx: DbTransaction): Promise<HistoryBatchId> {
  const result = await tx.execute<{ id: string }>(sql`SELECT uuidv7()::text AS id`);
  return HistoryBatchIdSchema.parse(result.rows[0].id);
}

/**
 * Gives every label of every labeled category one spelling in a database
 * transaction of its own, with an entry for each category that changed; what
 * `npm run catalog:unify-labels` runs.
 */
export async function unifyAllLabelSpellings(db: NodePgDatabase): Promise<UnifyLabelsResult> {
  return db.transaction((tx) => unifyLabelSpellings(tx, { history: { kind: "entries" } }));
}
