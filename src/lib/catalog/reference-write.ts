// Moves the rows that point at a record to another record, by the rules of the
// registry in `references.ts`: the part of a merge (of accounts or categories) that
// takes every reference of the record that goes away over to the record that
// stays, so the record can be deleted next. It records no decision itself:
// the merge that calls it appends one entry for the whole merge, with the
// numbers this gives.
//
// Takes an open database transaction and is loaded by the database tests, so
// it imports only packages and relative `.ts` paths.

import { and, count, eq, getTableColumns, getTableName, isNull } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import type { DbTransaction } from "../db/transaction.ts";
import type { MergedRecords, MergeRelabel, RecordReference } from "./references.ts";

/** A column of the registry and how many of its rows a merge moved. */
export type RepointedReference = { column: AnyPgColumn; rows: number };

/** The column as "table.column", for a problem that names it. */
function columnName(column: AnyPgColumn): string {
  return `${getTableName(column.table)}.${column.name}`;
}

/** The key of `column` in its table, which an update sets. */
function columnKey(column: AnyPgColumn): string {
  const entry = Object.entries(getTableColumns(column.table)).find(
    ([, candidate]) => candidate === column,
  );
  if (entry === undefined) {
    throw new Error(`The column ${columnName(column)} is not a column of its table.`);
  }
  return entry[0];
}

/**
 * The labels the rows of the source in a `repoint-label` column take: those
 * of `records.relabels`, or with `labels: "like-parts"` the label
 * `records.labelOf` gives each label the rows of the source have.
 */
async function relabelsOf(
  tx: DbTransaction,
  reference: Extract<RecordReference, { rule: "repoint-label" }>,
  records: MergedRecords,
): Promise<readonly MergeRelabel[]> {
  const { labelOf } = records;
  if (reference.labels !== "like-parts" || labelOf === undefined) {
    return records.relabels ?? [];
  }
  const rows = await tx
    .selectDistinct({ label: reference.labelColumn })
    .from(reference.column.table)
    .where(eq(reference.column, records.sourceId));
  return rows.flatMap(({ label }) => {
    const from = typeof label === "string" ? label : null;
    const to = labelOf(from);
    return to === null || to === from ? [] : [{ from, to }];
  });
}

/**
 * Moves every row of the columns of `references` (a list of `references.ts`)
 * that points at `sourceId` to `targetId`, inside the open database
 * transaction `tx`, and gives how many rows of each column it moved, in the
 * order of the list. A `repoint` column is updated in place; a `repoint-label`
 * one too, after its rows of the source take the labels of
 * `records.relabels` (or of `records.labelOf`, `labels: "like-parts"`); a
 * `custom` one is merged by its own function. A `block-delete` column is never moved, so a row
 * of one that points at the source stops the merge with an `Error` that names
 * the column, and the transaction, rolled back by the throw, keeps nothing.
 */
export async function repointReferences(
  tx: DbTransaction,
  references: readonly RecordReference[],
  records: MergedRecords,
): Promise<RepointedReference[]> {
  const repointed: RepointedReference[] = [];
  for (const reference of references) {
    const { column } = reference;
    switch (reference.rule) {
      case "block-delete": {
        const [row] = await tx
          .select({ rows: count() })
          .from(column.table)
          .where(eq(column, records.sourceId));
        if ((row?.rows ?? 0) > 0) {
          throw new Error(
            `Rows of ${columnName(column)} point at the record and are not moved by a merge.`,
          );
        }
        repointed.push({ column, rows: 0 });
        break;
      }
      case "repoint": {
        const result = await tx
          .update(column.table)
          .set({ [columnKey(column)]: records.targetId })
          .where(eq(column, records.sourceId));
        repointed.push({ column, rows: result.rowCount ?? 0 });
        break;
      }
      case "repoint-label": {
        const label = reference.labelColumn;
        for (const { from, to } of await relabelsOf(tx, reference, records)) {
          await tx
            .update(column.table)
            .set({ [columnKey(label)]: to })
            .where(
              and(eq(column, records.sourceId), from === null ? isNull(label) : eq(label, from)),
            );
        }
        const result = await tx
          .update(column.table)
          .set({ [columnKey(column)]: records.targetId })
          .where(eq(column, records.sourceId));
        repointed.push({ column, rows: result.rowCount ?? 0 });
        break;
      }
      case "custom":
        repointed.push({ column, rows: await reference.merge(tx, records) });
        break;
    }
  }
  return repointed;
}
