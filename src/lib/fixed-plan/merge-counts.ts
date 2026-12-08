// What a merge of one account or one category into another does to the terms
// of fixed items of the plan that point at the record that goes away (the
// source), for the preview of the merge page and for the merge itself, which
// counts the same number again under its locks (`accountMergeCounts` and
// `categoryMergePlan` in `src/lib/catalog/merge-queries.ts`). The rule is that
// of the registry of references (`src/lib/catalog/references.ts`): every term
// of the source moves to the target (`repoint`, or `repoint-label` for the
// category, which gives the term the label a part with its label gets), so
// the number is that of the terms of the source.
//
// Reads only. Takes the database handle, or an open transaction, as a
// parameter and is loaded by the database tests, so it imports only packages
// and relative `.ts` paths.

import { count, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { fixedPlanItemTerms } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { AccountId, CategoryId } from "../ids.ts";

export type FixedPlanTermMergeCounts = {
  /** The terms of fixed items that point at the source, all of which move to the target. */
  fixedPlanTerms: number;
};

/**
 * The terms of fixed items whose `column` (their account or their category)
 * points at `sourceId`. Takes an open transaction too, so the merge counts
 * under its own locks.
 */
export async function fixedPlanTermMergeCounts(
  db: NodePgDatabase | DbTransaction,
  merge:
    | { column: "accountId"; sourceId: AccountId }
    | { column: "categoryId"; sourceId: CategoryId },
): Promise<FixedPlanTermMergeCounts> {
  const column =
    merge.column === "accountId" ? fixedPlanItemTerms.accountId : fixedPlanItemTerms.categoryId;
  const [row] = await db
    .select({ terms: count() })
    .from(fixedPlanItemTerms)
    .where(eq(column, merge.sourceId));
  return { fixedPlanTerms: row?.terms ?? 0 };
}
