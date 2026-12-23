// The tags of a selection of the list (chosen on its page, or every one of its
// filters, as a move takes them: `MoveSelection`), for the confirmation of a
// change of the tags of many transactions.
//
// Apart from `queries.ts`, which the transaction list loads: this reads the
// set of the list, so it loads the list in turn.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { type AnyColumn, count, inArray, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { transactions, transactionTags } from "../db/schema.ts";
import type { TagId } from "../ids.ts";
import type { MoveSelection } from "../transactions/move-selection.ts";
import { filteredTransactionIds } from "../transactions/queries.ts";

export type SelectionTagCounts = {
  /** The transactions of the selection that are there. */
  total: number;
  /** How many of them have each tag; a tag none of them has is not here. */
  byTag: Map<TagId, number>;
};

/** Whether the transaction in `column` is one of the selection. */
function inSelection(column: AnyColumn, selection: MoveSelection): SQL {
  return "ids" in selection
    ? inArray(column, [...selection.ids])
    : inArray(column, filteredTransactionIds(selection.filters));
}

/** The number of the transactions of the selection, and of those with each tag. */
export async function readSelectionTagCounts(
  db: NodePgDatabase,
  selection: MoveSelection,
): Promise<SelectionTagCounts> {
  if ("ids" in selection && selection.ids.length === 0) {
    return { total: 0, byTag: new Map() };
  }
  const [[all], rows] = await Promise.all([
    db.select({ total: count() }).from(transactions).where(inSelection(transactions.id, selection)),
    db
      .select({ tagId: transactionTags.tagId, count: count() })
      .from(transactionTags)
      .where(inSelection(transactionTags.transactionId, selection))
      .groupBy(transactionTags.tagId),
  ]);
  return { total: all.total, byTag: new Map(rows.map((row) => [row.tagId, row.count])) };
}
