// The proposals of rules out of the approved history: a description the user
// approved at least twice with one target, and never with another, becomes a
// proposal of a rule "opis jest równy" that description, narrowed to the
// direction of those transactions. They are worked out from the data on every
// read, so they are always current; only a dismissal is stored
// (`rule_proposal_dismissals`).
//
// The transactions are grouped by their description as the history compares
// it (`historyText`: normalised, in capitals) and the direction of their
// amount, whatever their currency or account. A group counts as approved only
// the references of the history layers (one approved part of the whole
// amount, not from a sheet of the old version, with a target that still fits
// its category, as `loadHistoryReferences` reads them, but without its limit
// per currency and direction). It gives a proposal when:
// - it has two references or more, all with one target (`sameTarget`, so a
//   label in another case is the same target);
// - no approved transaction of the group has another target, a split one or
//   one from a sheet included;
// - the active rules give no candidate (a target or a conflict) for any
//   transaction of the group (`evaluateRules`, as the cascade tries them);
// - it was not dismissed;
// - its rule can be saved (`checkPattern` of `equalsPattern`, so a very long
//   description gives none).
// Each proposal says how many transactions without parts its rule would
// cover. The description of the rule is that of the newest reference.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, desc, eq, exists, isNotNull, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

import { evaluateRules } from "../category-suggestions/cascade.ts";
import { readCascadeRules } from "../category-suggestions/cascade-rules.ts";
import { historyText } from "../category-suggestions/history.ts";
import {
  categories,
  legacyTransactionSources,
  ruleProposalDismissals,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import type { AccountId, TransactionId } from "../ids.ts";
import { categoryHasChildren } from "../transactions/approval-sql.ts";
import { classificationState } from "../transactions/classification-state.ts";
import { normalizeText } from "./normalize.ts";
import { checkPattern, equalsPattern } from "./pattern.ts";
import { ruleProblem } from "./rule-problem.ts";
import type { RuleDirection } from "./rule-write.ts";
import { sameTarget, type Target } from "./target.ts";

/** The least number of approved references of one description that gives a proposal. */
export const RULE_PROPOSAL_MIN_APPROVED = 2;

/** What names a proposal, and a dismissal: the description as the history compares it, and the direction. */
export type RuleProposalKey = {
  /** As `historyText` gives it: normalised, in capitals. */
  normalizedDescription: string;
  direction: RuleDirection;
};

/** A proposal of a rule "opis jest równy" out of the approved history. */
export type RuleProposal = {
  key: RuleProposalKey;
  /** The normalised description of the newest reference, which the rule is equal to. */
  description: string;
  target: Target;
  /** "Root / Subcategory", or the name of a root. */
  categoryPath: string;
  /** How many references approved the description with the target. */
  approved: number;
  /** How many transactions without parts the rule would cover. */
  unclassified: number;
};

/** Whether two keys name the same proposal. */
export function sameProposalKey(a: RuleProposalKey, b: RuleProposalKey): boolean {
  return a.normalizedDescription === b.normalizedDescription && a.direction === b.direction;
}

/** The direction of an amount: money in above zero, money out below; zero has none. */
function directionOf(amountMinor: bigint): RuleDirection | null {
  return amountMinor > 0n ? "income" : amountMinor < 0n ? "expense" : null;
}

function groupKey(key: RuleProposalKey): string {
  return `${key.direction}:${key.normalizedDescription}`;
}

/** A part of a transaction of a group, with what decides whether its target fits its category. */
type MemberPart = Target & {
  amountMinor: bigint;
  approved: boolean;
  path: string;
  problem: boolean;
};

/** A transaction of a group, as the proposal reads it. */
type Member = {
  id: TransactionId;
  description: string;
  counterpartyName: string | null;
  accountId: AccountId;
  direction: RuleDirection;
  amountMinor: bigint;
  sheet: boolean;
  parts: MemberPart[];
};

const parentCategories = alias(categories, "parent_categories");

/** The transactions with a description and an amount, newest first, each with its parts. */
async function readMembers(db: NodePgDatabase): Promise<Map<string, Member[]>> {
  const sheet = exists(
    new QueryBuilder()
      .select({ one: sql`1` })
      .from(legacyTransactionSources)
      .where(
        and(
          eq(legacyTransactionSources.transactionId, transactions.id),
          eq(legacyTransactionSources.sourceKind, "legacy_excel"),
        ),
      ),
  );
  const withDescription = and(
    isNotNull(transactions.description),
    sql`btrim(${transactions.description}) <> ''`,
    ne(transactions.amountMinor, 0n),
  );
  const rows = await db
    .select({
      id: transactions.id,
      description: transactions.description,
      counterpartyName: transactions.counterpartyName,
      accountId: transactions.accountId,
      amountMinor: transactions.amountMinor,
      sheet: sql<boolean>`${sheet}`,
    })
    .from(transactions)
    .where(withDescription)
    .orderBy(desc(transactions.bookingDate), desc(transactions.id));
  const parts = await db
    .select({
      transactionId: transactionParts.transactionId,
      categoryId: transactionParts.categoryId,
      label: transactionParts.label,
      reportingClass: transactionParts.reportingClass,
      amountMinor: transactionParts.amountMinor,
      approved: transactionParts.approved,
      name: categories.name,
      parentName: parentCategories.name,
      parentId: categories.parentId,
      type: categories.type,
      hasChildren: categoryHasChildren,
    })
    .from(transactionParts)
    .innerJoin(transactions, eq(transactions.id, transactionParts.transactionId))
    .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
    .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
    .where(withDescription)
    .orderBy(asc(transactionParts.id));
  const partsOf = new Map<TransactionId, MemberPart[]>();
  for (const part of parts) {
    const list = partsOf.get(part.transactionId) ?? [];
    list.push({
      categoryId: part.categoryId,
      label: part.label,
      reportingClass: part.reportingClass,
      amountMinor: part.amountMinor,
      approved: part.approved,
      path: part.parentName === null ? part.name : `${part.parentName} / ${part.name}`,
      problem: ruleProblem(part, part) !== null,
    });
    partsOf.set(part.transactionId, list);
  }

  const groups = new Map<string, Member[]>();
  for (const row of rows) {
    const text = historyText(row.description);
    const direction = directionOf(row.amountMinor);
    if (text === null || direction === null || row.description === null) {
      continue;
    }
    const key = groupKey({ normalizedDescription: text, direction });
    const list = groups.get(key) ?? [];
    list.push({
      id: row.id,
      description: row.description,
      counterpartyName: row.counterpartyName,
      accountId: row.accountId,
      direction,
      amountMinor: row.amountMinor,
      sheet: row.sheet,
      parts: partsOf.get(row.id) ?? [],
    });
    groups.set(key, list);
  }
  return groups;
}

/** The keys of the proposals the user dismissed. */
async function readDismissals(db: NodePgDatabase): Promise<Set<string>> {
  const rows = await db
    .select({
      normalizedDescription: ruleProposalDismissals.normalizedDescription,
      direction: ruleProposalDismissals.direction,
    })
    .from(ruleProposalDismissals);
  return new Set(rows.map(groupKey));
}

/** Whether the transaction teaches the history: one approved part of its whole amount, not from a sheet, that fits its category. */
function isReference(member: Member): boolean {
  if (member.sheet || member.parts.length !== 1) {
    return false;
  }
  const [part] = member.parts;
  return part.approved && part.amountMinor === member.amountMinor && !part.problem;
}

function isApproved(member: Member): boolean {
  return classificationState(member.amountMinor, member.parts) === "approved";
}

/**
 * The proposals of rules out of the approved history, the most approved
 * first, then by description.
 */
export async function listRuleProposals(db: NodePgDatabase): Promise<RuleProposal[]> {
  const [groups, dismissed, rules] = await Promise.all([
    readMembers(db),
    readDismissals(db),
    readCascadeRules(db),
  ]);
  const proposals: RuleProposal[] = [];
  for (const [key, members] of groups) {
    if (dismissed.has(key)) {
      continue;
    }
    const references = members.filter(isReference);
    if (references.length < RULE_PROPOSAL_MIN_APPROVED) {
      continue;
    }
    // The newest reference gives the target, its spelling and the description.
    const [newest] = references;
    const [part] = newest.parts;
    const target: Target = {
      categoryId: part.categoryId,
      label: part.label,
      reportingClass: part.reportingClass,
    };
    const agrees = members.every(
      (member) =>
        !isApproved(member) || member.parts.every((memberPart) => sameTarget(memberPart, target)),
    );
    if (!agrees) {
      continue;
    }
    const description = normalizeText(newest.description);
    if (!checkPattern(equalsPattern(description)).ok) {
      continue;
    }
    const covered = members.some(
      (member) => evaluateRules(member, rules, []).kind !== "none",
    );
    if (covered) {
      continue;
    }
    const text = historyText(newest.description);
    if (text === null) {
      continue;
    }
    proposals.push({
      key: { normalizedDescription: text, direction: newest.direction },
      description,
      target,
      categoryPath: part.path,
      approved: references.length,
      unclassified: members.filter((member) => member.parts.length === 0).length,
    });
  }
  return proposals.sort(
    (a, b) => b.approved - a.approved || a.description.localeCompare(b.description, "pl"),
  );
}

/** The proposal with this key, or null when there is none (any more). */
export async function findRuleProposal(
  db: NodePgDatabase,
  key: RuleProposalKey,
): Promise<RuleProposal | null> {
  return (await listRuleProposals(db)).find((proposal) => sameProposalKey(proposal.key, key)) ?? null;
}
