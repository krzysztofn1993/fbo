// The spelling a label gets in its category when a part is written: a label
// is one by its key (`labelKey`, any case), and a category spells each label
// one way. A write takes the spelling already used in the category, in the
// parts of every state or, when no part uses the label, in the other columns
// that hold labels (`LABEL_REFERENCES`); a label new to the category stays as
// typed, with the capital first letter `normalizeLabel` gave it. Where the
// category still spells the label in more ways than one (before
// `unifyLabelSpellings` runs), `chooseLabelSpelling` picks the one.
//
// Reads only, and locks the row of the category (`FOR NO KEY UPDATE`), so two
// writes of a label new to the category spell it the same: the second waits
// for the first and then reads its spelling. A write calls it after it has
// locked its transaction rows, which keeps the order of locks of every write
// that touches transactions and a catalog record.
//
// Loaded by the database tests, so it imports only packages and relative
// `.ts` paths.

import { and, count, eq, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";

import { categories, transactionParts } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { CategoryId } from "../ids.ts";
import { labelKeySql } from "./label-sql.ts";
import { chooseLabelSpelling, type LabelSpelling } from "./label-spelling.ts";
import { labelKey } from "./labels.ts";
import { LABEL_REFERENCES } from "./references.ts";

/** A label of a part in a category, after `normalizeLabel`. */
export type CategoryLabel = { categoryId: CategoryId; label: string };

/** The spellings of the label `key` in the column `label` of rows of the category. */
async function spellingsIn(
  tx: DbTransaction,
  label: AnyPgColumn,
  category: AnyPgColumn,
  categoryId: CategoryId,
  key: string,
): Promise<LabelSpelling[]> {
  const where: SQL | undefined = and(eq(category, categoryId), eq(labelKeySql(label), key));
  const rows = await tx
    .select({ label: label, parts: count() })
    .from(label.table as PgTable)
    .where(where)
    .groupBy(label);
  return rows.flatMap((row) =>
    typeof row.label === "string" ? [{ label: row.label, parts: row.parts }] : [],
  );
}

/**
 * The spelling of `label` in the category `categoryId`: the one already used
 * there, or `label` itself when the category does not use it yet. Locks the
 * row of the category until the end of the database transaction.
 */
export async function canonicalLabel(
  tx: DbTransaction,
  { categoryId, label }: CategoryLabel,
): Promise<string> {
  await tx
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.id, categoryId))
    .for("no key update");
  const key = labelKey(label);
  let spellings = await spellingsIn(
    tx,
    transactionParts.label,
    transactionParts.categoryId,
    categoryId,
    key,
  );
  for (const reference of LABEL_REFERENCES) {
    if (spellings.length > 0) {
      break;
    }
    spellings = await spellingsIn(
      tx,
      reference.column,
      reference.categoryColumn,
      categoryId,
      key,
    );
  }
  return spellings.length === 0 ? label : chooseLabelSpelling(spellings);
}

/**
 * The labels of the parts of a split, each in the spelling of its category:
 * parts that spell one label of one category in different ways first agree
 * among themselves (`chooseLabelSpelling`, a part each), then take the
 * spelling of the category (`canonicalLabel`). The categories are locked in
 * ascending order of ID. A part without a label keeps none.
 */
export async function canonicalSplitLabels(
  tx: DbTransaction,
  parts: readonly { categoryId: CategoryId; label: string | null }[],
): Promise<(string | null)[]> {
  const groups = new Map<string, { categoryId: CategoryId; spellings: LabelSpelling[] }>();
  const groupOf = (categoryId: CategoryId, label: string) =>
    `${categoryId}\u0000${labelKey(label)}`;
  for (const { categoryId, label } of parts) {
    if (label === null) {
      continue;
    }
    const id = groupOf(categoryId, label);
    const group = groups.get(id) ?? { categoryId, spellings: [] };
    group.spellings.push({ label, parts: 1 });
    groups.set(id, group);
  }

  const spelled = new Map<string, string>();
  const ordered = [...groups].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [id, { categoryId, spellings }] of ordered) {
    const label = chooseLabelSpelling(spellings);
    spelled.set(id, await canonicalLabel(tx, { categoryId, label }));
  }
  return parts.map(({ categoryId, label }) =>
    label === null ? null : (spelled.get(groupOf(categoryId, label)) ?? label),
  );
}
