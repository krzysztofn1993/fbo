// The reads of the classification rules: the list of the rules page, with what
// each matches in words, its target with the path of its category, what it is
// narrowed to, its counters and whether its target still fits its category
// (`ruleProblem`), and the number of rules to fix.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, isNotNull, isNull, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { accounts, categories, classificationRules } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { AccountId, CategoryId, ClassificationRuleId } from "../ids.ts";
import { categoryHasChildren } from "../transactions/approval-sql.ts";
import type { ReportingClass } from "../transactions/filters.ts";
import { describeRule, type RuleMatch } from "./pattern.ts";
import { type RuleProblem, ruleProblem } from "./rule-problem.ts";

type ClassificationRule = typeof classificationRules.$inferSelect;

/** A rule as the rules page lists it. */
export type RuleListItem = {
  id: ClassificationRuleId;
  kind: ClassificationRule["kind"];
  /** What the rule matches, in words. */
  match: RuleMatch;
  categoryId: CategoryId;
  /** "Root / Subcategory", or the name of a root. */
  categoryPath: string;
  label: string | null;
  reportingClass: ReportingClass;
  priority: number;
  direction: ClassificationRule["direction"];
  accountId: AccountId | null;
  accountName: string | null;
  origin: ClassificationRule["origin"];
  usageCount: number;
  lastUsedAt: Date | null;
  createdAt: Date;
  deletedAt: Date | null;
  /** Why its target no longer fits its category, or null when it does. */
  problem: RuleProblem | null;
};

export type ListRulesOptions = {
  /** The deleted (hidden) rules instead of the others. */
  deleted: boolean;
  /** Only the rules that suggest this category. */
  categoryId?: CategoryId;
  /** Only the rules marked "Do poprawy". */
  problemOnly?: boolean;
};

const parentCategories = alias(categories, "parent_categories");

/**
 * The rules, the deleted ones or the others, in the order they are tried:
 * the rules of the other party before those of a pattern, then by priority,
 * then the older first.
 */
export async function listRules(
  db: NodePgDatabase,
  options: ListRulesOptions,
): Promise<RuleListItem[]> {
  const conditions: SQL[] = [
    options.deleted
      ? isNotNull(classificationRules.deletedAt)
      : isNull(classificationRules.deletedAt),
  ];
  if (options.categoryId !== undefined) {
    conditions.push(eq(classificationRules.categoryId, options.categoryId));
  }
  const rows = await db
    .select({
      id: classificationRules.id,
      kind: classificationRules.kind,
      pattern: classificationRules.pattern,
      counterpartyName: classificationRules.counterpartyName,
      categoryId: classificationRules.categoryId,
      categoryName: categories.name,
      categoryType: categories.type,
      parentId: categories.parentId,
      parentName: parentCategories.name,
      hasChildren: categoryHasChildren,
      label: classificationRules.label,
      reportingClass: classificationRules.reportingClass,
      priority: classificationRules.priority,
      direction: classificationRules.direction,
      accountId: classificationRules.accountId,
      accountName: accounts.name,
      origin: classificationRules.origin,
      usageCount: classificationRules.usageCount,
      lastUsedAt: classificationRules.lastUsedAt,
      createdAt: classificationRules.createdAt,
      deletedAt: classificationRules.deletedAt,
    })
    .from(classificationRules)
    .innerJoin(categories, eq(categories.id, classificationRules.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .leftJoin(accounts, eq(accounts.id, classificationRules.accountId))
    .where(and(...conditions))
    .orderBy(
      sql`case ${classificationRules.kind} when 'counterparty_exact' then 0 else 1 end`,
      asc(classificationRules.priority),
      asc(classificationRules.createdAt),
      asc(classificationRules.id),
    );
  const items = rows.map(
    (row): RuleListItem => ({
      id: row.id,
      kind: row.kind,
      match: describeRule(row),
      categoryId: row.categoryId,
      categoryPath:
        row.parentName === null ? row.categoryName : `${row.parentName} / ${row.categoryName}`,
      label: row.label,
      reportingClass: row.reportingClass,
      priority: row.priority,
      direction: row.direction,
      accountId: row.accountId,
      accountName: row.accountName,
      origin: row.origin,
      usageCount: row.usageCount,
      lastUsedAt: row.lastUsedAt,
      createdAt: row.createdAt,
      deletedAt: row.deletedAt,
      problem: ruleProblem(row, {
        parentId: row.parentId,
        hasChildren: row.hasChildren,
        type: row.categoryType,
      }),
    }),
  );
  return options.problemOnly === true ? items.filter((item) => item.problem !== null) : items;
}

/** The number of rules not deleted whose target no longer fits their category ("Do poprawy"). */
export async function countRuleProblems(db: NodePgDatabase): Promise<number> {
  return (await listRules(db, { deleted: false, problemOnly: true })).length;
}

/** The number of rules not deleted that suggest the category `categoryId`. */
export async function countCategoryRules(
  db: NodePgDatabase | DbTransaction,
  categoryId: CategoryId,
): Promise<number> {
  const [row] = await db
    .select({ rules: sql<number>`count(*)::int` })
    .from(classificationRules)
    .where(
      and(eq(classificationRules.categoryId, categoryId), isNull(classificationRules.deletedAt)),
    );
  return row?.rules ?? 0;
}
