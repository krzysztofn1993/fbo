// Gives every label of a labeled category one spelling. A label is one by its
// key (`labelKey`, any case), and parts written today take the spelling the
// category already uses (`canonicalLabel`), but parts written before, by the
// old version or before that rule, may spell one label in several ways or with
// a small first letter. For each category and each key whose parts do not
// spell it one way with a capital first letter, the spelling `chooseLabelSpelling`
// picks goes to the parts, to the old classification results of that category,
// to the labels of the old categories mapped to it and to the other columns
// that hold labels of the category (`LABEL_REFERENCES`); the version of every
// transaction whose parts changed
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
// Renames a label of a labeled category, too (`renameLabel`): its spelling or
// its text, in every part of the category with its key, in the old
// classification results of the category, in the labels of the old categories
// mapped to it and in the columns of other areas
// that hold labels of the category (`LABEL_REFERENCES`), all in one database
// transaction with one `label_renamed` entry. A new name that is the name of
// another label of the category (by key, any case) joins the two: the parts of
// both take the new spelling. A label only the other columns use (an item of
// a budget planned but never spent, say) is renamed and joined the same way,
// with no parts. The form shows how many parts and rows of the other columns
// each label has, and the rename refuses with `stale` when those numbers
// changed. The locks
// follow the same order as above: the transactions with parts of either label
// first, then the category (`FOR NO KEY UPDATE`, the lock `canonicalLabel`
// takes), so a part written meanwhile with a label new to the category waits
// for the rename, or the rename for it, and neither ends in a deadlock.
//
// Takes the database handle as a parameter and is loaded by the database tests
// and a plain `node` script, so it imports only packages and relative `.ts`
// paths.

import { and, asc, count, eq, getTableName, inArray, isNotNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  categories,
  legacyCategoryMap,
  legacyClassificationResults,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { uuidIn } from "../db/uuid-any.ts";
import type { LabelRenamedDetails, NewHistoryEntry } from "../history/entries.ts";
import { appendHistoryEntries, appendHistoryEntry } from "../history/write.ts";
import { type CategoryId, type HistoryBatchId, HistoryBatchIdSchema, type TransactionId } from "../ids.ts";
import { type LabelProblem, normalizeLabel } from "../transactions/classification-approval.ts";
import { NEXT_VERSION } from "../transactions/transaction-version-write.ts";
import { labelKeySql } from "./label-sql.ts";
import { chooseLabelSpelling } from "./label-spelling.ts";
import { capitalizeLabel, labelKey } from "./labels.ts";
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
          uuidIn(transactionParts.transactionId, locked),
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
    await tx
      .update(legacyCategoryMap)
      .set({ label: unification.to })
      .where(
        and(
          eq(legacyCategoryMap.categoryId, unification.categoryId),
          eq(labelKeySql(legacyCategoryMap.label), unification.key),
          sql`${legacyCategoryMap.label} <> ${unification.to}`,
        ),
      );
    for (const reference of LABEL_REFERENCES) {
      await tx.execute(
        sql`UPDATE ${reference.table} SET ${sql.identifier(reference.column.name)} = ${unification.to}
          WHERE ${reference.categoryColumn} = ${unification.categoryId}
            AND ${labelKeySql(reference.column)} = ${unification.key}
            AND ${reference.column} <> ${unification.to}`,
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
    .where(uuidIn(transactions.id, touched));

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

/** The rename of a label as the form sends it. */
export type RenameLabelInput = {
  categoryId: CategoryId;
  /** The key (`labelKey`) of the label renamed, as the list of labels gives it. */
  fromKey: string;
  /** The new name as typed. */
  to: string;
  /** The parts of the label renamed, as the form showed them. */
  expectedParts: number;
  /** The parts of the other label the new name joins, as the form showed them; 0 for none. */
  expectedJoinedParts: number;
  /** The rows of the label renamed in the columns of `LABEL_REFERENCES`, as the form showed them. */
  expectedPlanRows: number;
  /** The rows of the other label the new name joins in those columns; 0 for none. */
  expectedJoinedPlanRows: number;
};

/**
 * Why a label is not renamed: the category is gone or has no labels, the
 * category has no label with the key (in its parts nor in the columns of
 * other areas), the new name is empty or too long (`normalizeLabel`), it is
 * the very same spelling (nothing to write), or the numbers of parts and rows
 * the form showed no longer hold.
 */
export type RenameLabelProblem =
  | "not-found"
  | "category-not-labeled"
  | "label-not-found"
  | LabelProblem
  | "unchanged"
  | "stale";

export type RenameLabelResult =
  | { ok: true; parts: number; joinedParts: number }
  | { ok: false; reason: RenameLabelProblem };

/** The labels of the rows of the category with the keys `keys` in the columns of `LABEL_REFERENCES`. */
async function referenceLabels(
  tx: DbTransaction,
  categoryId: CategoryId,
  keys: readonly string[],
): Promise<{ key: string; label: string }[]> {
  const labels: { key: string; label: string }[] = [];
  for (const reference of LABEL_REFERENCES) {
    const key = labelKeySql(reference.column);
    const rows = await tx
      .select({ key, label: reference.column })
      .from(reference.table)
      .where(and(eq(reference.categoryColumn, categoryId), inArray(key, [...keys])));
    for (const row of rows) {
      if (typeof row.label === "string") {
        labels.push({ key: row.key, label: row.label });
      }
    }
  }
  return labels;
}

/** The spelling a group of parts of one label has: its one spelling, or the one the rule picks. */
function groupSpelling(rows: readonly { label: string }[]): string {
  const spellings = new Map<string, number>();
  for (const { label } of rows) {
    spellings.set(label, (spellings.get(label) ?? 0) + 1);
  }
  return spellings.size === 1
    ? [...spellings.keys()][0]
    : chooseLabelSpelling([...spellings].map(([label, parts]) => ({ label, parts })));
}

/**
 * Renames the label `fromKey` of the category `categoryId` to `to` (trimmed,
 * with a capital first letter) everywhere the category holds it, joining it
 * with the label the new name already names in the category, if any; records
 * one `label_renamed` entry.
 */
export async function renameLabel(
  db: NodePgDatabase,
  input: RenameLabelInput,
): Promise<RenameLabelResult> {
  const normalized = normalizeLabel("labeled", input.to);
  if (!normalized.ok) {
    return normalized;
  }
  if (normalized.label === null) {
    return { ok: false, reason: "label-required" };
  }
  const to = normalized.label;
  const toKey = labelKey(to);
  const keys = [...new Set([input.fromKey, toKey])];
  const { categoryId } = input;

  return db.transaction(async (tx): Promise<RenameLabelResult> => {
    const inLabels = and(
      eq(transactionParts.categoryId, categoryId),
      inArray(labelKeySql(transactionParts.label), keys),
    );
    // The locks: the transactions whose parts may change, then the category.
    const lockedRows = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        inArray(
          transactions.id,
          tx
            .select({ id: transactionParts.transactionId })
            .from(transactionParts)
            .where(inLabels),
        ),
      )
      .orderBy(asc(transactions.id))
      .for("update");
    const locked = new Set<TransactionId>(lockedRows.map((row) => row.id));
    const [category] = await tx
      .select({ type: categories.type })
      .from(categories)
      .where(eq(categories.id, categoryId))
      .for("no key update");
    if (category === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (category.type !== "labeled") {
      return { ok: false, reason: "category-not-labeled" };
    }

    // The parts of both labels again, now that no other write changes them.
    const rows = await tx
      .select({
        transactionId: transactionParts.transactionId,
        key: labelKeySql(transactionParts.label),
        label: transactionParts.label,
      })
      .from(transactionParts)
      .where(inLabels);
    const parts = rows.flatMap((row) => (row.label === null ? [] : [{ ...row, label: row.label }]));
    const fromParts = parts.filter((part) => part.key === input.fromKey);
    const joinedParts = toKey === input.fromKey ? [] : parts.filter((part) => part.key === toKey);
    // The rows of both labels in the columns of other areas, read under the
    // lock of the category, which their writes of a label take too
    // (`canonicalLabel`).
    const planRows = await referenceLabels(tx, categoryId, keys);
    const fromPlan = planRows.filter((row) => row.key === input.fromKey);
    const joinedPlan = toKey === input.fromKey ? [] : planRows.filter((row) => row.key === toKey);
    if (fromParts.length === 0 && fromPlan.length === 0) {
      return { ok: false, reason: "label-not-found" };
    }
    if (
      joinedParts.length === 0 &&
      joinedPlan.length === 0 &&
      [...fromParts, ...fromPlan].every((row) => row.label === to)
    ) {
      return { ok: false, reason: "unchanged" };
    }
    if (
      fromParts.length !== input.expectedParts ||
      joinedParts.length !== input.expectedJoinedParts ||
      fromPlan.length !== input.expectedPlanRows ||
      joinedPlan.length !== input.expectedJoinedPlanRows ||
      parts.some((part) => !locked.has(part.transactionId))
    ) {
      return { ok: false, reason: "stale" };
    }

    const changed = await tx
      .update(transactionParts)
      .set({ label: to, updatedAt: sql`now()` })
      .where(and(inLabels, sql`${transactionParts.label} <> ${to}`))
      .returning({ transactionId: transactionParts.transactionId });
    const touched = [...new Set(changed.map((row) => row.transactionId))];
    if (touched.length > 0) {
      await tx
        .update(transactions)
        .set({ updatedAt: NEXT_VERSION })
        .where(uuidIn(transactions.id, touched));
    }
    await tx
      .update(legacyClassificationResults)
      .set({ label: to })
      .where(
        and(
          eq(legacyClassificationResults.categoryId, categoryId),
          inArray(labelKeySql(legacyClassificationResults.label), keys),
          sql`${legacyClassificationResults.label} <> ${to}`,
        ),
      );
    await tx
      .update(legacyCategoryMap)
      .set({ label: to })
      .where(
        and(
          eq(legacyCategoryMap.categoryId, categoryId),
          inArray(labelKeySql(legacyCategoryMap.label), keys),
          sql`${legacyCategoryMap.label} <> ${to}`,
        ),
      );

    const references: LabelRenamedDetails["references"] = [];
    for (const reference of LABEL_REFERENCES) {
      const table = getTableName(reference.table);
      if (reference.join !== undefined) {
        const joined = await reference.join(tx, { categoryId, key: input.fromKey, to });
        references.push({ table, ...joined });
        continue;
      }
      const result = await tx.execute(
        sql`UPDATE ${reference.table} SET ${sql.identifier(reference.column.name)} = ${to}
          WHERE ${reference.categoryColumn} = ${categoryId}
            AND ${labelKeySql(reference.column)} IN (${sql.join(
              keys.map((key) => sql`${key}`),
              sql`, `,
            )})
            AND ${reference.column} <> ${to}`,
      );
      references.push({ table, updated: result.rowCount ?? 0, merged: 0 });
    }

    await appendHistoryEntry(tx, {
      kind: "label_renamed",
      source: "manual",
      transactionId: null,
      details: {
        categoryId,
        // The spelling of the parts, or of the other columns for a label only they use.
        from: groupSpelling(fromParts.length > 0 ? fromParts : fromPlan),
        to,
        parts: fromParts.length,
        joined:
          joinedParts.length === 0 && joinedPlan.length === 0
            ? null
            : {
                label: groupSpelling(joinedParts.length > 0 ? joinedParts : joinedPlan),
                parts: joinedParts.length,
              },
        references,
      },
    });
    return { ok: true, parts: fromParts.length, joinedParts: joinedParts.length };
  });
}
