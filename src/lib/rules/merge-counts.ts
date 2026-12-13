// What a merge of one account or one category into another does to the
// classification rules that point at the record that goes away (the source),
// for the preview of the merge page and for the merge itself, which counts
// the same number again under its locks (`accountMergeCounts` and
// `categoryMergePlan` in `src/lib/catalog/merge-queries.ts`). Every rule of
// the source moves to the target, deleted ones too (`repoint` for the
// account, `repoint-label` for the category, which gives the rule the label a
// part with its label gets); the number shown and recorded is that of the
// rules not deleted, which are the ones that suggest anything.
//
// Reads only. Takes the database handle, or an open transaction, as a
// parameter and is loaded by the database tests, so it imports only packages
// and relative `.ts` paths.

import { and, count, eq, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { classificationRules } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { AccountId, CategoryId } from "../ids.ts";

export type RuleMergeCounts = {
  /** The rules not deleted that point at the source and move to the target. */
  classificationRules: number;
};

/**
 * The rules not deleted whose `column` (the account they are narrowed to, or
 * the category they suggest) points at `sourceId`. Takes an open transaction
 * too, so the merge counts under its own locks.
 */
export async function ruleMergeCounts(
  db: NodePgDatabase | DbTransaction,
  merge:
    | { column: "accountId"; sourceId: AccountId }
    | { column: "categoryId"; sourceId: CategoryId },
): Promise<RuleMergeCounts> {
  const column =
    merge.column === "accountId" ? classificationRules.accountId : classificationRules.categoryId;
  const [row] = await db
    .select({ rules: count() })
    .from(classificationRules)
    .where(and(eq(column, merge.sourceId), isNull(classificationRules.deletedAt)));
  return { classificationRules: row?.rules ?? 0 };
}
