// The rules as the cascade of the suggestions tries them (`CascadeRule`): the
// rules not deleted, each pattern compiled once, with whether its target still
// fits its category (`ruleProblem`). Read by a run of the suggestions and by
// the proposals of rules out of the history, which leave out what the rules
// already suggest.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { asc, eq, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { categories, classificationRules } from "../db/schema.ts";
import { compilePattern } from "../rules/pattern.ts";
import { ruleProblem } from "../rules/rule-problem.ts";
import { categoryHasChildren } from "../transactions/approval-sql.ts";
import type { CascadeRule } from "./cascade.ts";

/** The rules not deleted, compiled once, with whether their target still fits their category. */
export async function readCascadeRules(db: NodePgDatabase): Promise<CascadeRule[]> {
  const rows = await db
    .select({
      id: classificationRules.id,
      kind: classificationRules.kind,
      pattern: classificationRules.pattern,
      counterpartyName: classificationRules.counterpartyName,
      categoryId: classificationRules.categoryId,
      label: classificationRules.label,
      reportingClass: classificationRules.reportingClass,
      priority: classificationRules.priority,
      direction: classificationRules.direction,
      accountId: classificationRules.accountId,
      parentId: categories.parentId,
      type: categories.type,
      hasChildren: categoryHasChildren,
    })
    .from(classificationRules)
    .innerJoin(categories, eq(categories.id, classificationRules.categoryId))
    .where(isNull(classificationRules.deletedAt))
    .orderBy(asc(classificationRules.id));
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    pattern: compiled(row.pattern),
    counterpartyName: row.counterpartyName,
    target: { categoryId: row.categoryId, label: row.label, reportingClass: row.reportingClass },
    priority: row.priority,
    direction: row.direction,
    accountId: row.accountId,
    deleted: false,
    problem: ruleProblem(row, row),
  }));
}

/** The pattern compiled, or null for none or one that does not compile (kept from elsewhere). */
function compiled(pattern: string | null): RegExp | null {
  if (pattern === null) {
    return null;
  }
  try {
    return compilePattern(pattern);
  } catch {
    return null;
  }
}
