// The writes of the classification rules: a rule added on the rules page (a
// pattern of the description, or the exact name of the other party) and a
// rule deleted, each recorded in the history in one database transaction.
// A rule is added only with a target a part could be approved with: its
// category and label are checked by the same path as an approval
// (`partCategoryLabel`, which locks the category `FOR KEY SHARE` and gives the
// label the spelling of the category), and the account it is narrowed to is
// locked `FOR KEY SHARE` too, so neither is deleted or merged away under it.
// A rule made from an approved transaction ("Zapamiętaj jako regułę") has the
// origin `transaction` and points at it; that transaction is locked
// `FOR KEY SHARE` first, before the category, in the order of the writes
// (transactions, categories, rules).
// A deleted rule is hidden (`deleted_at`), not removed by this write: the
// history and the suggestions of the past keep pointing at it. It is removed
// only with the category or the account it points at, whose deletion it does
// not block (`inUseWhen` of `references.ts`); its links to suggestions and
// its row of the old-version map go with it, and its entries then name it as
// a rule that is gone.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { accounts, classificationRules, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { RuleDetails } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { AccountId, CategoryId, ClassificationRuleId, TransactionId } from "../ids.ts";
import type { ReportingClass } from "../transactions/filters.ts";
import { type PartCategoryProblem, partCategoryLabel } from "../transactions/part-category.ts";
import { checkCounterpartyName, type CounterpartyNameProblem } from "./normalize.ts";
import { checkPattern, type PatternProblem } from "./pattern.ts";
import { isRulePriority } from "./priority.ts";

/** The direction a rule may be narrowed to, as `fixed_plan_direction` has it. */
export type RuleDirection = "income" | "expense";

/**
 * What a new rule matches: a pattern of the description (`description_pattern`,
 * the kind when none is given), or the name of the other party
 * (`counterparty_exact`).
 */
export type RuleMatchInput =
  | {
      kind?: "description_pattern";
      /** The regular expression, already written from the mode of the form (`patternFor`). */
      pattern: string;
    }
  | {
      kind: "counterparty_exact";
      /**
       * The name of the other party as typed; the rule stores it normalised in
       * the case it was typed in (`normalizeCounterparty`) and compares it
       * regardless of case (`counterpartyKey`).
       */
      counterpartyName: string;
    };

/** A new rule, as the form gives it. */
export type CreateRuleInput = RuleMatchInput & {
  categoryId: CategoryId;
  /** Required for a labeled category, dropped for a standard one. */
  label: string | null;
  reportingClass: ReportingClass;
  priority: number;
  /** Null for any direction. */
  direction: RuleDirection | null;
  /** Null for any account. */
  accountId: AccountId | null;
  /**
   * The approved transaction the rule is made from (origin `transaction`);
   * absent or null for a rule added on the rules page (origin `manual`).
   */
  sourceTransactionId?: TransactionId | null;
  /**
   * `history_proposal` for a rule made from a proposal out of the approved
   * history (`acceptRuleProposal`); absent for the others, whose origin is
   * `transaction` with a source transaction and `manual` without.
   */
  origin?: "history_proposal";
};

/** Why a rule was not added. */
export type CreateRuleProblem =
  | PatternProblem
  | CounterpartyNameProblem
  | PartCategoryProblem
  | "account-not-found"
  | "priority-out-of-range";

export type CreateRuleResult =
  | { ok: true; id: ClassificationRuleId }
  | { ok: false; reason: CreateRuleProblem };

/**
 * The columns of what the rule matches, or why it is refused: a pattern
 * `checkPattern` refuses, or a name of the other party `checkCounterpartyName`
 * refuses.
 */
function ruleMatchColumns(
  input: RuleMatchInput,
):
  | {
      ok: true;
      kind: "description_pattern" | "counterparty_exact";
      pattern: string | null;
      counterpartyName: string | null;
    }
  | { ok: false; reason: PatternProblem | CounterpartyNameProblem } {
  if (input.kind === "counterparty_exact") {
    const name = checkCounterpartyName(input.counterpartyName);
    return name.ok
      ? { ok: true, kind: "counterparty_exact", pattern: null, counterpartyName: name.name }
      : name;
  }
  const pattern = checkPattern(input.pattern);
  return pattern.ok
    ? { ok: true, kind: "description_pattern", pattern: input.pattern, counterpartyName: null }
    : pattern;
}

/**
 * Adds a rule from the rules page, from a transaction with
 * `sourceTransactionId`, or from a proposal of the history with `origin`,
 * with the entry `rule_created` of the source `manual`. Refused for a priority out of range, a pattern `checkPattern`
 * refuses, a name of the other party `checkCounterpartyName` refuses (blank or
 * too long), a category a part cannot go into, a label that does
 * not fit the type of the category, or an account that is not there; a
 * refusal writes nothing. A source transaction deleted in the meantime leaves
 * the rule its origin `transaction` without the link, as its deletion would
 * have done later (`ON DELETE SET NULL`).
 */
export async function createRule(
  db: NodePgDatabase,
  input: CreateRuleInput,
): Promise<CreateRuleResult> {
  return db.transaction((tx) => createRuleInTx(tx, input));
}

/**
 * `createRule` inside the transaction `tx` of a caller that locks or checks
 * something of its own first (`acceptRuleProposal`), with the same refusals.
 */
export async function createRuleInTx(
  tx: DbTransaction,
  input: CreateRuleInput,
): Promise<CreateRuleResult> {
  if (!isRulePriority(input.priority)) {
    return { ok: false, reason: "priority-out-of-range" };
  }
  const match = ruleMatchColumns(input);
  if (!match.ok) {
    return match;
  }
  const sourceId = input.sourceTransactionId ?? null;
  const origin = sourceId !== null ? "transaction" : (input.origin ?? "manual");
  let sourceTransactionId: TransactionId | null = null;
  if (sourceId !== null) {
    const [source] = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.id, sourceId))
      .for("key share");
    sourceTransactionId = source?.id ?? null;
  }
  const target = await partCategoryLabel(tx, input.categoryId, input.label);
  if (!target.ok) {
    return target;
  }
  if (input.accountId !== null) {
    const [account] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.id, input.accountId))
      .for("key share");
    if (account === undefined) {
      return { ok: false, reason: "account-not-found" };
    }
  }
  const [rule] = await tx
    .insert(classificationRules)
    .values({
      kind: match.kind,
      pattern: match.pattern,
      counterpartyName: match.counterpartyName,
      categoryId: input.categoryId,
      label: target.label,
      reportingClass: input.reportingClass,
      priority: input.priority,
      direction: input.direction,
      accountId: input.accountId,
      origin,
      sourceTransactionId,
    })
    .returning({ id: classificationRules.id });
  await appendHistoryEntry(tx, {
    kind: "rule_created",
    source: "manual",
    transactionId: null,
    details: {
      ruleId: rule.id,
      kind: match.kind,
      categoryId: input.categoryId,
      label: target.label,
      reportingClass: input.reportingClass,
      priority: input.priority,
      direction: input.direction,
      accountId: input.accountId,
      origin,
    },
  });
  return { ok: true, id: rule.id };
}

export type DeleteRuleResult =
  | { ok: true; deleted: boolean }
  | { ok: false; reason: "not-found" };

/**
 * Deletes (hides) the rule `id`, with the entry `rule_deleted` of the source
 * `manual` and the target the rule had then. A rule deleted already stays as
 * it was, with no entry (`deleted: false`).
 */
export async function deleteRule(
  db: NodePgDatabase,
  { id }: { id: ClassificationRuleId },
): Promise<DeleteRuleResult> {
  return db.transaction(async (tx): Promise<DeleteRuleResult> => {
    const [rule] = await tx
      .select({
        kind: classificationRules.kind,
        categoryId: classificationRules.categoryId,
        label: classificationRules.label,
        reportingClass: classificationRules.reportingClass,
        priority: classificationRules.priority,
        direction: classificationRules.direction,
        accountId: classificationRules.accountId,
        origin: classificationRules.origin,
        deletedAt: classificationRules.deletedAt,
      })
      .from(classificationRules)
      .where(eq(classificationRules.id, id))
      .for("update");
    if (rule === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (rule.deletedAt !== null) {
      return { ok: true, deleted: false };
    }
    await tx
      .update(classificationRules)
      .set({ deletedAt: sql`now()`, updatedAt: sql`now()` })
      .where(eq(classificationRules.id, id));
    const details: RuleDetails = {
      ruleId: id,
      kind: rule.kind,
      categoryId: rule.categoryId,
      label: rule.label,
      reportingClass: rule.reportingClass,
      priority: rule.priority,
      direction: rule.direction,
      accountId: rule.accountId,
      origin: rule.origin,
    };
    await appendHistoryEntry(tx, {
      kind: "rule_deleted",
      source: "manual",
      transactionId: null,
      details,
    });
    return { ok: true, deleted: true };
  });
}
