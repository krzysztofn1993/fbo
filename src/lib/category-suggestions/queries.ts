// The reads of the suggestions of categories: the mark of the current
// suggestion of each transaction of a page of the list, and the current
// suggestion of one transaction for its details, with where it comes from
// (the rules, with what each matches in words, its priority, its target and
// whether it is deleted; or the share of the history that agrees, or its
// score). A suggestion that is stale or decided is never read
// here (`isCurrentSuggestion`).
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  categories,
  categorySuggestionRules,
  categorySuggestions,
  classificationRules,
  transactions,
} from "../db/schema.ts";
import type {
  CategoryId,
  CategorySuggestionId,
  ClassificationRuleId,
  TransactionId,
} from "../ids.ts";
import { describeRule, type RuleMatch } from "../rules/pattern.ts";
import type { ReportingClass } from "../transactions/filters.ts";
import { parseExactHistoryReason } from "./history.ts";
import type { SuggestionSource } from "./sources.ts";
import { isCurrentSuggestion } from "./suggestion-sql.ts";

const parentCategories = alias(categories, "parent_categories");

function categoryPath(name: string, parentName: string | null): string {
  return parentName === null ? name : `${parentName} / ${name}`;
}

/** The current suggestion of a transaction as a row of the list marks it. */
export type CategorySuggestionMark =
  | {
      status: "pending";
      /** The suggestion, which a quick approval of the list approves. */
      id: CategorySuggestionId;
      source: SuggestionSource;
      categoryId: CategoryId;
      /** "Root / Subcategory", or the name of a root. */
      categoryPath: string;
      label: string | null;
      reportingClass: ReportingClass;
    }
  | { status: "conflict"; source: SuggestionSource };

/** The marks of the current suggestions of the transactions `ids`, by transaction. */
export async function readSuggestionMarks(
  db: NodePgDatabase,
  ids: readonly TransactionId[],
): Promise<Map<TransactionId, CategorySuggestionMark>> {
  const marks = new Map<TransactionId, CategorySuggestionMark>();
  if (ids.length === 0) {
    return marks;
  }
  const rows = await db
    .select({
      id: categorySuggestions.id,
      transactionId: categorySuggestions.transactionId,
      status: categorySuggestions.status,
      source: categorySuggestions.source,
      categoryId: categorySuggestions.categoryId,
      label: categorySuggestions.label,
      reportingClass: categorySuggestions.reportingClass,
      categoryName: categories.name,
      parentName: parentCategories.name,
    })
    .from(categorySuggestions)
    .innerJoin(transactions, eq(transactions.id, categorySuggestions.transactionId))
    .leftJoin(categories, eq(categories.id, categorySuggestions.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(and(inArray(categorySuggestions.transactionId, [...ids]), isCurrentSuggestion));
  for (const row of rows) {
    marks.set(
      row.transactionId,
      row.status === "pending" &&
        row.categoryId !== null &&
        row.reportingClass !== null &&
        row.categoryName !== null
        ? {
            status: "pending",
            id: row.id,
            source: row.source,
            categoryId: row.categoryId,
            categoryPath: categoryPath(row.categoryName, row.parentName),
            label: row.label,
            reportingClass: row.reportingClass,
          }
        : { status: "conflict", source: row.source },
    );
  }
  return marks;
}

/** A rule a suggestion came from, as its details show it. */
export type SuggestionRule = {
  id: ClassificationRuleId;
  match: RuleMatch;
  priority: number;
  categoryPath: string;
  label: string | null;
  reportingClass: ReportingClass;
  /** Deleted (hidden) since; it no longer suggests. */
  deleted: boolean;
};

/** The current suggestion of one transaction, for its details. */
export type CategorySuggestionDetails = {
  id: CategorySuggestionId;
  status: "pending" | "conflict";
  source: SuggestionSource;
  /** Null for a conflict. */
  target: {
    categoryId: CategoryId;
    categoryPath: string;
    label: string | null;
    reportingClass: ReportingClass;
  } | null;
  /** How well it fits, in basis points: a score, never a probability; null when the source gives none. */
  confidenceBps: number | null;
  reason: string | null;
  /**
   * For the same description in the history: how many of the approved
   * transactions with that description have the target, of how many.
   */
  historyShare: { agreeing: number; total: number } | null;
  /**
   * The rules it came from, by priority; empty for a source that is not a
   * rule, and for rules deleted for good since (with their category).
   */
  rules: SuggestionRule[];
};

/** The current suggestion of the transaction `transactionId`, or null when it has none. */
export async function getCurrentCategorySuggestion(
  db: NodePgDatabase,
  transactionId: TransactionId,
): Promise<CategorySuggestionDetails | null> {
  const [row] = await db
    .select({
      id: categorySuggestions.id,
      status: categorySuggestions.status,
      source: categorySuggestions.source,
      categoryId: categorySuggestions.categoryId,
      label: categorySuggestions.label,
      reportingClass: categorySuggestions.reportingClass,
      confidenceBps: categorySuggestions.confidenceBps,
      reason: categorySuggestions.reason,
      categoryName: categories.name,
      parentName: parentCategories.name,
    })
    .from(categorySuggestions)
    .innerJoin(transactions, eq(transactions.id, categorySuggestions.transactionId))
    .leftJoin(categories, eq(categories.id, categorySuggestions.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(and(eq(categorySuggestions.transactionId, transactionId), isCurrentSuggestion));
  if (row === undefined || (row.status !== "pending" && row.status !== "conflict")) {
    return null;
  }

  const rules = await db
    .select({
      id: classificationRules.id,
      pattern: classificationRules.pattern,
      counterpartyName: classificationRules.counterpartyName,
      priority: classificationRules.priority,
      label: classificationRules.label,
      reportingClass: classificationRules.reportingClass,
      deletedAt: classificationRules.deletedAt,
      categoryName: categories.name,
      parentName: parentCategories.name,
    })
    .from(categorySuggestionRules)
    .innerJoin(classificationRules, eq(classificationRules.id, categorySuggestionRules.ruleId))
    .innerJoin(categories, eq(categories.id, classificationRules.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(eq(categorySuggestionRules.suggestionId, row.id))
    .orderBy(asc(classificationRules.priority), asc(classificationRules.id));

  return {
    id: row.id,
    status: row.status,
    source: row.source,
    target:
      row.categoryId === null || row.reportingClass === null || row.categoryName === null
        ? null
        : {
            categoryId: row.categoryId,
            categoryPath: categoryPath(row.categoryName, row.parentName),
            label: row.label,
            reportingClass: row.reportingClass,
          },
    confidenceBps: row.confidenceBps,
    reason: row.reason,
    historyShare: row.source === "exact_history" ? parseExactHistoryReason(row.reason) : null,
    rules: rules.map((rule) => ({
      id: rule.id,
      match: describeRule(rule),
      priority: rule.priority,
      categoryPath: categoryPath(rule.categoryName, rule.parentName),
      label: rule.label,
      reportingClass: rule.reportingClass,
      deleted: rule.deletedAt !== null,
    })),
  };
}
