// A run of the suggestions of categories: the one write of suggestions for
// every trigger (the button "Zastosuj reguły", a rule added or deleted). It
// reads the rules, the references of the history and the transactions once,
// finds the candidate of each transaction without parts (`evaluateCascade`:
// the rules, then the same and a similar description in the approved
// history), decides what becomes of its current suggestion
// (`decideSuggestion`), and writes each transaction that changes in a short
// database transaction of its own, so a long run never holds the locks of many
// transactions.
//
// It never writes a part and never moves the version of a transaction, so
// the transaction stays unclassified, the month totals do not count it, and a
// pending proposal of the chat stays current. A suggestion is no decision
// about data: the run appends no history entry.
//
// Between the reads and the write of a transaction anything may change. The
// write locks the transaction `FOR NO KEY UPDATE` (one run waits for another,
// and for an approval or a rejection, but no foreign key waits for it) and
// skips it (`skippedChanged`) when it got parts, another version, or another
// current or rejected suggestion since; and it checks the category (`FOR KEY
// SHARE`) and the rules (`FOR UPDATE`, ascending ID) of a new suggestion under
// their locks. So the order of locks is that of every write of transactions:
// transactions → categories → rules → suggestions.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, exists, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  accounts,
  categories,
  categorySuggestionRules,
  categorySuggestions,
  classificationRules,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { CategorySuggestionId, ClassificationRuleId, TransactionId } from "../ids.ts";
import { labelKey } from "../catalog/labels.ts";
import { compilePattern } from "../rules/pattern.ts";
import { ruleProblem } from "../rules/rule-problem.ts";
import type { RuleDirection } from "../rules/rule-write.ts";
import { sameTarget, type Target } from "../rules/target.ts";
import { categoryHasChildren, transactionVersion } from "../transactions/approval-sql.ts";
import { lockPartCategories } from "../transactions/part-category.ts";
import {
  type Candidate,
  type CascadeRule,
  evaluateCascade,
  type RejectedSuggestion,
} from "./cascade.ts";
import { type CurrentSuggestion, decideSuggestion, type SuggestionDecision } from "./decide.ts";
import { historyReferencesFor, loadHistoryReferences } from "./history-references.ts";
import { ruleIdSet, type SuggestionSource } from "./sources.ts";
import { CURRENT_STATUSES } from "./suggestion-sql.ts";

/**
 * What started a run: the button "Zastosuj reguły", or a rule added or
 * deleted. Every trigger runs the same layers.
 */
export type SuggestionTrigger = "manual" | "rule_created" | "rule_deleted";

export type ApplySuggestionsInput = {
  /** Every transaction, or only these. */
  scope: "all" | readonly TransactionId[];
  trigger: SuggestionTrigger;
};

/**
 * What a run did, one count per transaction: a new pending suggestion where
 * none was current (`created`), a new conflict (`conflicts`), a current one
 * replaced by a new pending one (`replaced`), one ended without a new one
 * (`withdrawn`), one of a transaction that got parts otherwise ended
 * (`overridden`), one given the new version of its transaction
 * (`refreshed`), one left as it was (`unchanged`), and the transactions
 * changed between the reads and the write, left for the next run
 * (`skippedChanged`).
 */
export type ApplySuggestionsSummary = {
  created: number;
  replaced: number;
  withdrawn: number;
  overridden: number;
  refreshed: number;
  unchanged: number;
  conflicts: number;
  skippedChanged: number;
};

/** The sources a run evaluates: the layers of the rules it knows and of the history. */
const EVALUATED_SOURCES: readonly SuggestionSource[] = [
  "counterparty_rule",
  "description_rule",
  "exact_history",
  "similar_history",
];

/** The rules not deleted, compiled once, with whether their target still fits their category. */
async function readRules(db: NodePgDatabase): Promise<CascadeRule[]> {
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

/** A suggestion of a transaction as a run reads it: current or rejected. */
type StoredSuggestion = {
  id: CategorySuggestionId;
  status: "pending" | "conflict" | "rejected";
  source: SuggestionSource;
  transactionVersion: string;
  target: Target | null;
  ruleIds: ClassificationRuleId[];
};

/**
 * The current and rejected suggestions of the transactions of `where` (on
 * `category_suggestions`), by transaction, each with its rules.
 */
async function readSuggestions(
  handle: NodePgDatabase | DbTransaction,
  where: SQL,
): Promise<Map<TransactionId, StoredSuggestion[]>> {
  const rows = await handle
    .select({
      id: categorySuggestions.id,
      transactionId: categorySuggestions.transactionId,
      status: categorySuggestions.status,
      source: categorySuggestions.source,
      transactionVersion: categorySuggestions.transactionVersion,
      categoryId: categorySuggestions.categoryId,
      label: categorySuggestions.label,
      reportingClass: categorySuggestions.reportingClass,
    })
    .from(categorySuggestions)
    .where(
      and(where, inArray(categorySuggestions.status, [...CURRENT_STATUSES, "rejected"])),
    )
    .orderBy(asc(categorySuggestions.id));
  const ids = rows.map((row) => row.id);
  const links =
    ids.length === 0
      ? []
      : await handle
          .select({
            suggestionId: categorySuggestionRules.suggestionId,
            ruleId: categorySuggestionRules.ruleId,
          })
          .from(categorySuggestionRules)
          .innerJoin(categorySuggestions, eq(categorySuggestions.id, categorySuggestionRules.suggestionId))
          .where(
            and(where, inArray(categorySuggestions.status, [...CURRENT_STATUSES, "rejected"])),
          );
  const rulesOf = new Map<CategorySuggestionId, ClassificationRuleId[]>();
  for (const link of links) {
    rulesOf.set(link.suggestionId, [...(rulesOf.get(link.suggestionId) ?? []), link.ruleId]);
  }
  const result = new Map<TransactionId, StoredSuggestion[]>();
  for (const row of rows) {
    if (row.status !== "pending" && row.status !== "conflict" && row.status !== "rejected") {
      continue;
    }
    const list = result.get(row.transactionId) ?? [];
    list.push({
      id: row.id,
      status: row.status,
      source: row.source,
      transactionVersion: row.transactionVersion,
      target:
        row.categoryId === null || row.reportingClass === null
          ? null
          : { categoryId: row.categoryId, label: row.label, reportingClass: row.reportingClass },
      ruleIds: ruleIdSet(rulesOf.get(row.id) ?? []),
    });
    result.set(row.transactionId, list);
  }
  return result;
}

/**
 * The suggestions of a transaction as text that is equal exactly when the
 * run would decide the same about them: which is current, at what version,
 * with what target and rules, and which are rejected.
 */
function suggestionsKey(suggestions: readonly StoredSuggestion[]): string {
  return JSON.stringify(
    suggestions.map((suggestion) => [
      suggestion.id,
      suggestion.status,
      suggestion.transactionVersion,
      suggestion.target === null
        ? null
        : [
            suggestion.target.categoryId,
            suggestion.target.label === null ? null : labelKey(suggestion.target.label),
            suggestion.target.reportingClass,
          ],
      suggestion.ruleIds,
    ]),
  );
}

/** The current suggestion among the stored ones, as the decision compares it. */
function currentOf(
  suggestions: readonly StoredSuggestion[],
  version: string,
): { stored: StoredSuggestion; current: CurrentSuggestion } | null {
  const stored = suggestions.find((suggestion) => suggestion.status !== "rejected");
  if (stored === undefined || stored.status === "rejected") {
    return null;
  }
  return {
    stored,
    current: {
      source: stored.source,
      status: stored.status,
      target: stored.target,
      ruleIds: stored.ruleIds,
      fresh: stored.transactionVersion === version,
    },
  };
}

function rejectedOf(suggestions: readonly StoredSuggestion[]): RejectedSuggestion[] {
  return suggestions.flatMap((suggestion) =>
    suggestion.status === "rejected" && suggestion.target !== null
      ? [{ source: suggestion.source, target: suggestion.target, ruleIds: suggestion.ruleIds }]
      : [],
  );
}

/** The direction of an amount: money in above zero, money out below; zero has none. */
function directionOf(amountMinor: bigint): RuleDirection | null {
  return amountMinor > 0n ? "income" : amountMinor < 0n ? "expense" : null;
}

/** What the run plans for one transaction, from the reads. */
type Plan = {
  transactionId: TransactionId;
  version: string;
  /** The transaction had parts: its current suggestion is to be ended as `overridden`. */
  hasParts: boolean;
  key: string;
  candidate: Candidate;
  decision: SuggestionDecision | { action: "override" };
};

type Outcome = keyof ApplySuggestionsSummary;

/** The parts of the transaction of the enclosing query. */
const hasPartsSql = exists(
  new QueryBuilder()
    .select({ one: sql`1` })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, transactions.id)),
);

/**
 * Runs the suggestions for the transactions of `scope` without parts, and
 * ends the current suggestion of those that got parts meanwhile. Gives what
 * it did, as counts.
 */
export async function applyCategorySuggestions(
  db: NodePgDatabase,
  input: ApplySuggestionsInput,
): Promise<ApplySuggestionsSummary> {
  const summary: ApplySuggestionsSummary = {
    created: 0,
    replaced: 0,
    withdrawn: 0,
    overridden: 0,
    refreshed: 0,
    unchanged: 0,
    conflicts: 0,
    skippedChanged: 0,
  };
  if (input.scope !== "all" && input.scope.length === 0) {
    return summary;
  }

  // 1. The reads: the rules, the references of the history, the transactions
  // without parts or with a current suggestion, and their suggestions.
  const rules = await readRules(db);
  const references = await loadHistoryReferences(db);
  const hasCurrent = exists(
    new QueryBuilder()
      .select({ one: sql`1` })
      .from(categorySuggestions)
      .where(
        and(
          eq(categorySuggestions.transactionId, transactions.id),
          inArray(categorySuggestions.status, [...CURRENT_STATUSES]),
        ),
      ),
  );
  const rows = await db
    .select({
      id: transactions.id,
      description: transactions.description,
      counterpartyName: transactions.counterpartyName,
      amountMinor: transactions.amountMinor,
      accountId: transactions.accountId,
      currency: accounts.currency,
      version: transactionVersion,
      hasParts: sql<boolean>`${hasPartsSql}`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        input.scope === "all" ? undefined : inArray(transactions.id, [...input.scope]),
        or(sql`NOT ${hasPartsSql}`, hasCurrent),
      ),
    )
    .orderBy(asc(transactions.id));
  const suggestions = await readSuggestions(
    db,
    input.scope === "all"
      ? sql`true`
      : inArray(categorySuggestions.transactionId, [...input.scope]),
  );

  // 2. The decisions.
  const plans: Plan[] = [];
  for (const row of rows) {
    const stored = suggestions.get(row.id) ?? [];
    const current = currentOf(stored, row.version);
    const key = suggestionsKey(stored);
    if (row.hasParts) {
      if (current !== null) {
        plans.push({
          transactionId: row.id,
          version: row.version,
          hasParts: true,
          key,
          candidate: { kind: "none" },
          decision: { action: "override" },
        });
      }
      continue;
    }
    const rejected = rejectedOf(stored);
    const direction = directionOf(row.amountMinor);
    const candidate = evaluateCascade(
      {
        description: row.description,
        counterpartyName: row.counterpartyName,
        direction,
        accountId: row.accountId,
      },
      rules,
      historyReferencesFor(references, row.currency, direction),
      rejected,
    );
    const decision = decideSuggestion(
      current?.current ?? null,
      candidate,
      rejected,
      EVALUATED_SOURCES,
    );
    if (decision.action === "keep") {
      summary.unchanged += 1;
    } else if (decision.action !== "none") {
      plans.push({ transactionId: row.id, version: row.version, hasParts: false, key, candidate, decision });
    }
  }

  // 3. The writes, one short database transaction per transaction.
  for (const plan of plans) {
    summary[await writePlan(db, plan)] += 1;
  }
  return summary;
}

/** Writes what the run decided for one transaction, after checking that nothing changed. */
async function writePlan(db: NodePgDatabase, plan: Plan): Promise<Outcome> {
  return db.transaction(async (tx): Promise<Outcome> => {
    // The transaction, locked; read again in statements of their own, which
    // see what was committed while the lock was awaited.
    const [locked] = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.id, plan.transactionId))
      .for("no key update");
    if (locked === undefined) {
      return "skippedChanged";
    }
    const [state] = await tx
      .select({ version: transactionVersion, hasParts: sql<boolean>`${hasPartsSql}` })
      .from(transactions)
      .where(eq(transactions.id, plan.transactionId));
    if (
      plan.hasParts ? !state.hasParts : state.hasParts || state.version !== plan.version
    ) {
      return "skippedChanged";
    }
    const stored =
      (await readSuggestions(tx, eq(categorySuggestions.transactionId, plan.transactionId))).get(
        plan.transactionId,
      ) ?? [];
    if (suggestionsKey(stored) !== plan.key) {
      return "skippedChanged";
    }
    const current = currentOf(stored, plan.version);

    if (plan.decision.action === "override") {
      if (current === null) {
        return "skippedChanged";
      }
      await lockSuggestion(tx, current.stored.id);
      await endSuggestion(tx, current.stored.id, "overridden");
      return "overridden";
    }

    // The same decision on the state read under the lock.
    const decision = decideSuggestion(
      current?.current ?? null,
      plan.candidate,
      rejectedOf(stored),
      EVALUATED_SOURCES,
    );
    if (decision.action !== plan.decision.action) {
      return "skippedChanged";
    }

    const creates = decision.action === "create" || decision.action === "replace";
    if (creates && !(await candidateHolds(tx, plan.candidate))) {
      return "skippedChanged";
    }
    if (current !== null) {
      await lockSuggestion(tx, current.stored.id);
    }

    switch (decision.action) {
      case "none":
      case "keep":
        return "unchanged";
      case "refresh":
        if (current === null) {
          return "skippedChanged";
        }
        await tx
          .update(categorySuggestions)
          .set({ transactionVersion: plan.version })
          .where(eq(categorySuggestions.id, current.stored.id));
        return "refreshed";
      case "withdraw":
        if (current === null) {
          return "skippedChanged";
        }
        await endSuggestion(tx, current.stored.id, "withdrawn");
        return "withdrawn";
      case "create":
      case "replace": {
        if (decision.action === "replace" && current !== null) {
          await endSuggestion(tx, current.stored.id, decision.oldStatus);
        }
        await insertSuggestion(tx, plan.transactionId, plan.version, plan.candidate);
        if (plan.candidate.kind === "conflict") {
          return "conflicts";
        }
        return decision.action === "create" ? "created" : "replaced";
      }
    }
  });
}

/**
 * Whether the candidate still holds under the locks of its category and its
 * rules: the category still takes its target, and every rule is still there,
 * not deleted, with the same target. Locks the category `FOR KEY SHARE` and
 * the rules `FOR UPDATE` by ascending ID, in that order.
 */
async function candidateHolds(tx: DbTransaction, candidate: Candidate): Promise<boolean> {
  if (candidate.kind === "none") {
    return false;
  }
  if (candidate.kind === "target") {
    const { categoryId } = candidate.target;
    await lockPartCategories(tx, [categoryId]);
    const [category] = await tx
      .select({
        parentId: categories.parentId,
        type: categories.type,
        hasChildren: categoryHasChildren,
      })
      .from(categories)
      .where(eq(categories.id, categoryId));
    if (category === undefined || ruleProblem(candidate.target, category) !== null) {
      return false;
    }
  }
  if (candidate.ruleIds.length === 0) {
    return true;
  }
  const rules = await tx
    .select({
      id: classificationRules.id,
      deletedAt: classificationRules.deletedAt,
      categoryId: classificationRules.categoryId,
      label: classificationRules.label,
      reportingClass: classificationRules.reportingClass,
    })
    .from(classificationRules)
    .where(inArray(classificationRules.id, [...candidate.ruleIds]))
    .orderBy(asc(classificationRules.id))
    .for("update");
  return (
    rules.length === candidate.ruleIds.length &&
    rules.every(
      (rule) =>
        rule.deletedAt === null &&
        (candidate.kind !== "target" || sameTarget(rule, candidate.target)),
    )
  );
}

/** Locks the suggestion row, the last lock of the write. */
async function lockSuggestion(tx: DbTransaction, id: CategorySuggestionId): Promise<void> {
  await tx
    .select({ id: categorySuggestions.id })
    .from(categorySuggestions)
    .where(eq(categorySuggestions.id, id))
    .for("update");
}

/** Ends a current suggestion with `status`. */
async function endSuggestion(
  tx: DbTransaction,
  id: CategorySuggestionId,
  status: "overridden" | "superseded" | "withdrawn",
): Promise<void> {
  await tx
    .update(categorySuggestions)
    .set({ status, decidedAt: sql`now()` })
    .where(eq(categorySuggestions.id, id));
}

/**
 * Writes the candidate as the current suggestion of the transaction at
 * `version`, with its rules; a pending suggestion counts one use of each of
 * its rules (a conflict uses none).
 */
async function insertSuggestion(
  tx: DbTransaction,
  transactionId: TransactionId,
  version: string,
  candidate: Candidate,
): Promise<void> {
  if (candidate.kind === "none") {
    return;
  }
  const [row] = await tx
    .insert(categorySuggestions)
    .values(
      candidate.kind === "target"
        ? {
            transactionId,
            transactionVersion: version,
            source: candidate.source,
            status: "pending",
            categoryId: candidate.target.categoryId,
            label: candidate.target.label,
            reportingClass: candidate.target.reportingClass,
            confidenceBps: candidate.confidenceBps,
            reason: candidate.reason,
          }
        : {
            transactionId,
            transactionVersion: version,
            source: candidate.source,
            status: "conflict",
          },
    )
    .returning({ id: categorySuggestions.id });
  if (candidate.ruleIds.length === 0) {
    return;
  }
  await tx
    .insert(categorySuggestionRules)
    .values(candidate.ruleIds.map((ruleId) => ({ suggestionId: row.id, ruleId })));
  if (candidate.kind === "target") {
    await tx
      .update(classificationRules)
      .set({ usageCount: sql`${classificationRules.usageCount} + 1`, lastUsedAt: sql`now()` })
      .where(inArray(classificationRules.id, [...candidate.ruleIds]));
  }
}
