// The preview of a rule before it is saved: which transactions its pattern
// matches, by the same functions the suggestions will use (`compilePattern`,
// `matchesDescription` on the normalised description), or, for a rule on the
// other party, whose name of the other party is its name regardless of case
// (`counterpartyKey`), narrowed to its direction and account, how many
// of them are unclassified, to review, or approved with the target of the
// rule or with another, and the newest of them. A rule made from an approved
// transaction ("Zapamiętaj jako regułę", `ruleFromTransaction`) starts as
// "kontrahent jest równy" the name of its other party when it has one, else
// as "opis jest równy" its description, with the target of its one part and
// the direction of its amount, and its preview also counts the other
// transactions apart from that one. Reads only: it writes nothing and counts
// no use of any rule.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { asc, desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { accounts, categories, transactionParts, transactions } from "../db/schema.ts";
import type { AccountId, CategoryId, TransactionId } from "../ids.ts";
import {
  type ClassificationState,
  classificationState,
} from "../transactions/classification-state.ts";
import type { ReportingClass } from "../transactions/filters.ts";
import { canRememberAsRule } from "../transactions/queries.ts";
import {
  checkCounterpartyName,
  type CounterpartyNameProblem,
  counterpartyKey,
  normalizeCounterparty,
  normalizeText,
} from "./normalize.ts";
import {
  checkPattern,
  compilePattern,
  equalsPattern,
  matchesDescription,
  type PatternProblem,
} from "./pattern.ts";
import type { RuleDirection, RuleMatchInput } from "./rule-write.ts";
import { sameTarget, type Target } from "./target.ts";

/** The most matched transactions the preview shows, the newest first. */
export const PREVIEW_SAMPLE_SIZE = 10;

/** Transactions whose parts are read in one query. */
const PARTS_BATCH_SIZE = 1000;

/** A rule not saved yet, as the form gives it: a pattern of the description or a name of the other party. */
export type RuleDraft = RuleMatchInput & {
  /** The target to compare approved transactions with; null when no category is chosen yet. */
  target: Target | null;
  /** Null for any direction. */
  direction: RuleDirection | null;
  /** Null for any account. */
  accountId: AccountId | null;
  /** The transaction the rule is made from, counted apart (`others`); absent or null for none. */
  sourceTransactionId?: TransactionId | null;
};

/** A matched transaction as the preview shows it. */
export type PreviewSampleItem = {
  id: TransactionId;
  bookingDate: string;
  description: string | null;
  /** The amount in minor units as digit text, so the state of a form can carry it. */
  amountMinor: string;
  currency: string;
  state: ClassificationState;
  /** The category of its one part with its label, or null without parts or for a split. */
  category: { path: string; label: string | null } | null;
  /** The number of its parts: 2 or more is a split. */
  parts: number;
};

export type RulePreview = {
  ok: true;
  /** Every transaction the rule matches. */
  matched: number;
  unclassified: number;
  needsReview: number;
  /** Approved, every part with the target of the rule; null when no target is given. */
  approvedSameTarget: number | null;
  /** Approved otherwise (all the approved ones when no target is given). */
  approvedOtherTarget: number;
  /**
   * For a rule made from a transaction, the counts without that transaction:
   * what the rule adds to the decision taken there. Null for any other rule.
   */
  others: { matched: number; unclassified: number; approvedOtherTarget: number } | null;
  sample: PreviewSampleItem[];
};

export type RulePreviewResult =
  | RulePreview
  | { ok: false; reason: PatternProblem | CounterpartyNameProblem };

/** The direction of an amount: money in above zero, money out below; zero has none. */
function directionOf(amountMinor: bigint): RuleDirection | null {
  return amountMinor > 0n ? "income" : amountMinor < 0n ? "expense" : null;
}

const parentCategories = alias(categories, "parent_categories");

/**
 * Whether a transaction matches what the draft matches, or why the draft is
 * refused: its pattern, or its name of the other party.
 */
function draftMatcher(
  draft: RuleMatchInput,
):
  | { ok: true; matches: (row: { description: string | null; counterpartyName: string | null }) => boolean }
  | { ok: false; reason: PatternProblem | CounterpartyNameProblem } {
  if (draft.kind === "counterparty_exact") {
    const checked = checkCounterpartyName(draft.counterpartyName);
    if (!checked.ok) {
      return checked;
    }
    return {
      ok: true,
      matches: (row) =>
        row.counterpartyName !== null &&
        counterpartyKey(row.counterpartyName) === counterpartyKey(checked.name),
    };
  }
  const checked = checkPattern(draft.pattern);
  if (!checked.ok) {
    return checked;
  }
  const compiled = compilePattern(draft.pattern);
  return { ok: true, matches: (row) => matchesDescription(compiled, row.description) };
}

/**
 * What the rule `draft` would match among all the transactions, or why its
 * pattern or name is refused. The descriptions and names are read once and
 * matched here, so the preview takes the same path as the suggestions; the
 * parts are read for the matched transactions only.
 */
export async function previewRule(
  db: NodePgDatabase,
  draft: RuleDraft,
): Promise<RulePreviewResult> {
  const matcher = draftMatcher(draft);
  if (!matcher.ok) {
    return matcher;
  }
  const rows = await db
    .select({
      id: transactions.id,
      bookingDate: transactions.bookingDate,
      description: transactions.description,
      counterpartyName: transactions.counterpartyName,
      amountMinor: transactions.amountMinor,
      accountId: transactions.accountId,
      currency: accounts.currency,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .orderBy(desc(transactions.bookingDate), desc(transactions.id));
  const matched = rows.filter(
    (row) =>
      (draft.direction === null || directionOf(row.amountMinor) === draft.direction) &&
      (draft.accountId === null || row.accountId === draft.accountId) &&
      matcher.matches(row),
  );

  type PreviewPart = {
    transactionId: TransactionId;
    categoryId: CategoryId;
    path: string;
    label: string | null;
    reportingClass: ReportingClass;
    amountMinor: bigint;
    approved: boolean;
  };
  const partsOf = new Map<TransactionId, PreviewPart[]>();
  for (let start = 0; start < matched.length; start += PARTS_BATCH_SIZE) {
    const ids = matched.slice(start, start + PARTS_BATCH_SIZE).map((row) => row.id);
    const parts = await db
      .select({
        transactionId: transactionParts.transactionId,
        categoryId: transactionParts.categoryId,
        name: categories.name,
        parentName: parentCategories.name,
        label: transactionParts.label,
        reportingClass: transactionParts.reportingClass,
        amountMinor: transactionParts.amountMinor,
        approved: transactionParts.approved,
      })
      .from(transactionParts)
      .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
      .leftJoin(parentCategories, eq(parentCategories.id, categories.parentId))
      .where(inArray(transactionParts.transactionId, ids))
      .orderBy(asc(transactionParts.id));
    for (const part of parts) {
      const list = partsOf.get(part.transactionId) ?? [];
      list.push({
        ...part,
        path: part.parentName === null ? part.name : `${part.parentName} / ${part.name}`,
      });
      partsOf.set(part.transactionId, list);
    }
  }

  const preview: RulePreview = {
    ok: true,
    matched: matched.length,
    unclassified: 0,
    needsReview: 0,
    approvedSameTarget: draft.target === null ? null : 0,
    approvedOtherTarget: 0,
    others:
      draft.sourceTransactionId === undefined || draft.sourceTransactionId === null
        ? null
        : { matched: 0, unclassified: 0, approvedOtherTarget: 0 },
    sample: [],
  };
  for (const row of matched) {
    const parts = partsOf.get(row.id) ?? [];
    const state = classificationState(row.amountMinor, parts);
    const other = row.id === draft.sourceTransactionId ? null : preview.others;
    if (other !== null) {
      other.matched += 1;
    }
    if (state === "unclassified") {
      preview.unclassified += 1;
      if (other !== null) {
        other.unclassified += 1;
      }
    } else if (state === "needs_review") {
      preview.needsReview += 1;
    } else if (
      draft.target !== null &&
      preview.approvedSameTarget !== null &&
      parts.every((part) => sameTarget(part, draft.target as Target))
    ) {
      preview.approvedSameTarget += 1;
    } else {
      preview.approvedOtherTarget += 1;
      if (other !== null) {
        other.approvedOtherTarget += 1;
      }
    }
    if (preview.sample.length < PREVIEW_SAMPLE_SIZE) {
      const [only] = parts;
      preview.sample.push({
        id: row.id,
        bookingDate: row.bookingDate,
        description: row.description,
        amountMinor: row.amountMinor.toString(),
        currency: row.currency,
        state,
        category: parts.length === 1 ? { path: only.path, label: only.label } : null,
        parts: parts.length,
      });
    }
  }
  return preview;
}

/** A rule as the form starts it from an approved transaction. */
export type RuleFromTransaction = {
  transactionId: TransactionId;
  /** The normalised description, which the rule "opis jest równy" compares. */
  text: string;
  /**
   * The normalised name of the other party, which the rule "kontrahent jest
   * równy" compares, and which the form starts with when the transaction has
   * one; null without one.
   */
  counterpartyName: string | null;
  /** The category, label and class of the one part of the transaction. */
  target: Target;
  /** The direction of its amount; null for a zero amount. */
  direction: RuleDirection | null;
  /**
   * What the rule the form starts with would match, or null when its pattern
   * or name is refused (too long).
   */
  preview: RulePreview | null;
};

/**
 * The rule "kontrahent jest równy" the name of the other party of the
 * transaction `id` when it has one, else "opis jest równy" its description,
 * with the target of its one part, the direction of its amount and any
 * account, with its preview; null when there is no such transaction or no
 * rule can be made from it (`canRememberAsRule`).
 */
export async function ruleFromTransaction(
  db: NodePgDatabase,
  id: TransactionId,
): Promise<RuleFromTransaction | null> {
  const [transaction] = await db
    .select({
      description: transactions.description,
      counterpartyName: transactions.counterpartyName,
      amountMinor: transactions.amountMinor,
    })
    .from(transactions)
    .where(eq(transactions.id, id));
  if (transaction === undefined) {
    return null;
  }
  const parts = await db
    .select({
      categoryId: transactionParts.categoryId,
      label: transactionParts.label,
      reportingClass: transactionParts.reportingClass,
      amountMinor: transactionParts.amountMinor,
      approved: transactionParts.approved,
    })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, id));
  const state = classificationState(transaction.amountMinor, parts);
  const { description } = transaction;
  if (description === null || !canRememberAsRule({ state, description, parts })) {
    return null;
  }
  const [part] = parts;
  const text = normalizeText(description);
  const target: Target = {
    categoryId: part.categoryId,
    label: part.label,
    reportingClass: part.reportingClass,
  };
  const direction = directionOf(transaction.amountMinor);
  const counterpartyName =
    transaction.counterpartyName === null ||
    normalizeCounterparty(transaction.counterpartyName) === ""
      ? null
      : normalizeCounterparty(transaction.counterpartyName);
  const match: RuleMatchInput =
    counterpartyName === null
      ? { pattern: equalsPattern(text) }
      : { kind: "counterparty_exact", counterpartyName };
  const preview = await previewRule(db, {
    ...match,
    target,
    direction,
    accountId: null,
    sourceTransactionId: id,
  });
  return {
    transactionId: id,
    text,
    counterpartyName,
    target,
    direction,
    preview: preview.ok ? preview : null,
  };
}
