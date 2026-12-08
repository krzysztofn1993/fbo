// How a part counts in the reports, in SQL, shared by the month totals and the
// category totals so the expense of a month is the sum of its column in the
// category matrix:
// - A part adds by the kind of its own category, never by the kind of the
//   root: `income` adds its amount to income, `expense` adds minus its amount
//   to expense, `transfer` adds nothing.
// - Only the parts of an approved transaction add (`classification-state-sql.ts`).
// - A part counts under a label only in a `labeled` category, and there always
//   under one: a part without a label, which the writes no longer leave, under
//   `UNLABELED_PART_LABEL`, as the parts that had none got when labels were
//   turned on. The category matrix groups by it and the label filter of the
//   transaction list matches it, so a row of the matrix and its list agree.
//
// The kind and type conditions reference `categories`, the label also
// `transaction_parts`, and `approvedTransaction` the joined
// `classificationStates`, so the query must join them. Imports only packages
// and relative `.ts` paths.

import { type SQL, sql } from "drizzle-orm";

import { UNLABELED_PART_LABEL } from "../catalog/labels.ts";
import { labelKeySql } from "../catalog/label-sql.ts";
import { categories, transactionParts } from "../db/schema.ts";
import { classificationStateColumn } from "../transactions/classification-state-sql.ts";

/** The part adds its amount to income. */
export const countsAsIncome: SQL = sql`${categories.kind} = 'income'`;

/** The part adds minus its amount to expense. */
export const countsAsExpense: SQL = sql`${categories.kind} = 'expense'`;

/** The transaction of the part is approved, so its parts add to the amounts. */
export const approvedTransaction: SQL = sql`${classificationStateColumn} = 'approved'`;

/**
 * The label the part counts under: in a `labeled` category its label, or
 * `UNLABELED_PART_LABEL` when it has none (null, or only spaces); null in any
 * other category.
 */
export const countedPartLabel: SQL<string | null> = sql<string | null>`CASE
  WHEN ${categories.type} <> 'labeled' THEN NULL
  WHEN coalesce(${labelKeySql(transactionParts.label)}, '') = '' THEN ${UNLABELED_PART_LABEL}::text
  ELSE ${transactionParts.label}
END`;
