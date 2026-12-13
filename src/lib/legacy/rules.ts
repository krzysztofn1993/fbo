// Translates the classification rules of the old version into the rules of
// the new one, and the merchants of its transactions into the names of their
// other party. A pure function, like the translations it follows: it needs the
// plan of the accounts and categories, moves a rule of an old category to the
// same place as a part of that category (`legacyCategoryTarget`), and collects
// every problem instead of stopping at the first.
//
// The rules:
// - A rule on a merchant (`merchant_exact`) becomes a rule on the other party
//   (`counterparty_exact`) with the name of its merchant, trimmed, cut at 200
//   characters and normalised as such a rule stores it, in the case of the
//   name (`normalizeCounterparty`; the rule compares it regardless of case); a rule without a merchant, or with one the old
//   database lacks or with a blank name, is a problem. A rule on a pattern
//   (`regex`) keeps its pattern as it is, which must pass `checkPattern`.
// - Its category is one the plan migrates, that a part could be put in (a
//   subcategory, or a root without subcategories), and not a transfer.
// - In a labeled category a rule has a label, trimmed and with a capital first
//   letter; a missing one is a problem that names the rule and the category.
//   A rule of an old subcategory gathered into the built-in refunds takes the
//   label the layout file gives that subcategory. Outside a labeled category a
//   label is dropped and counted. The write gives the label the spelling of its
//   category (`canonicalLabel`).
// - Its account, if any, is a migrated one; its direction, if any, is income
//   or expense; its reporting class and priority are values of the new schema.
//   The old narrowing to a reporting scope or a currency, and the match on the
//   name of the merchant of a pattern, have no place in the new rules: a rule
//   that sets one is a problem.
// - A rule that is not active or not approved is moved over as deleted
//   (hidden), at the moment of its last change. Its counters and dates stay.
// - The rules keep the order of their creation.
// - A transaction with a merchant gets the name of that merchant as the name
//   of its other party, trimmed and cut at 200 characters, as a bank gives
//   it; a merchant the old database lacks, or one with a blank name, is a
//   problem.
//
// The old pending suggestions are not translated: they stay parts to review
// with their old classification results. Problems name a rule, a merchant or a
// transaction by its old ID and the field, never by a pattern or a name, and
// the report holds counts only.
//
// The rows arrive with their shape already checked (see `read.ts`).
//
// Loaded by the `legacy:migrate` script under plain `node`, so it imports only
// packages and relative `.ts` paths and uses only erasable syntax.

import { z } from "zod";

import { reportingClass } from "../db/schema.ts";
import type {
  LegacyAccountId,
  LegacyCategoryId,
  LegacyClassificationRuleId,
  LegacyHistoricalProposalId,
  LegacyMerchantId,
  LegacyTransactionId,
} from "../ids.ts";
import { COUNTERPARTY_NAME_MAX_LENGTH, normalizeCounterparty } from "../rules/normalize.ts";
import { checkPattern } from "../rules/pattern.ts";
import { isRulePriority } from "../rules/priority.ts";
import { normalizeLabel } from "../transactions/classification-approval.ts";
import {
  legacyCategoryTarget,
  type MigrationPlan,
  type PlanCategoryKey,
} from "./accounts-categories.ts";

const ReportingClassSchema = z.enum(reportingClass.enumValues);
const DirectionSchema = z.enum(["income", "expense"]);

export type RuleReportingClass = z.infer<typeof ReportingClassSchema>;
export type RuleDirection = z.infer<typeof DirectionSchema>;

/** A row of the old `classification_rules` table; enum columns are text. */
export type LegacyClassificationRuleRow = {
  id: LegacyClassificationRuleId;
  /** `merchant_exact` or `regex`. */
  type: string;
  priority: number;
  merchantId: LegacyMerchantId | null;
  pattern: string | null;
  targetCategoryId: LegacyCategoryId;
  targetLabel: string | null;
  reportingClass: string;
  accountId: LegacyAccountId | null;
  reportingScope: string | null;
  isActive: boolean;
  isApproved: boolean;
  usageCount: number;
  lastUsedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  matchMerchantName: boolean;
  historicalProposalId: LegacyHistoricalProposalId | null;
  currency: string | null;
  direction: string | null;
};

/** A row of the old `merchants` table. */
export type LegacyMerchantRow = {
  id: LegacyMerchantId;
  name: string;
  normalizedName: string;
  isActive: boolean;
};

export type RuleTranslationInput = {
  snapshot: {
    classificationRules: readonly LegacyClassificationRuleRow[];
    merchants: readonly LegacyMerchantRow[];
    /** The old transactions, for the merchants they point at. */
    transactions: readonly { id: LegacyTransactionId; merchantId: LegacyMerchantId | null }[];
  };
  /** The translated accounts and categories the rules refer to. */
  plan: Pick<MigrationPlan, "accounts" | "rootCategories" | "subcategories" | "builtin">;
};

export type NewClassificationRule = {
  legacyId: LegacyClassificationRuleId;
  kind: "description_pattern" | "counterparty_exact";
  /** Set exactly for `description_pattern`. */
  pattern: string | null;
  /** Set exactly for `counterparty_exact`, normalised. */
  counterpartyName: string | null;
  /** Key of the category in the plan; the built-in refunds by their role. */
  categoryKey: PlanCategoryKey;
  /** Only in a `labeled` category; the write gives it the spelling of the category. */
  label: string | null;
  reportingClass: RuleReportingClass;
  priority: number;
  /** Null for both directions. */
  direction: RuleDirection | null;
  /** Key of the account in the plan; null for every account. */
  accountKey: LegacyAccountId | null;
  usageCount: number;
  lastUsedAt: Date | null;
  /** The old `updated_at` of a rule that was not active or not approved; null otherwise. */
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type RuleReport = {
  rules: number;
  /** Rules moved over as they were, active and approved. */
  active: number;
  /** Rules moved over as deleted: not active or not approved in the old version. */
  deleted: number;
  /** Rules on the name of the other party. */
  counterpartyRules: number;
  /** Rules with a label. */
  labeled: number;
  /** Labels on rules outside a `labeled` category, which the new model does not allow. */
  labelsDropped: number;
  /** Transactions given the name of their old merchant as the name of their other party. */
  counterparties: number;
};

export type RuleTranslationResult =
  | {
      ok: true;
      /** In the order of their creation. */
      rules: NewClassificationRule[];
      /** Old transaction ID → the name of its other party. */
      counterparties: Map<LegacyTransactionId, string>;
      report: RuleReport;
    }
  | { ok: false; problems: string[] };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Oldest first; the old ID breaks ties so the result never depends on input order. */
function byCreation(a: { createdAt: Date; id: string }, b: { createdAt: Date; id: string }) {
  return a.createdAt.getTime() - b.createdAt.getTime() || compareText(a.id, b.id);
}

/** The name of a merchant as the name of the other party: trimmed and cut, as a bank gives it; null when blank. */
function counterpartyNameOf(merchant: LegacyMerchantRow): string | null {
  const trimmed = merchant.name.trim();
  return trimmed === ""
    ? null
    : Array.from(trimmed).slice(0, COUNTERPARTY_NAME_MAX_LENGTH).join("");
}

export function translateRules(input: RuleTranslationInput): RuleTranslationResult {
  const problems: string[] = [];
  const targetOf = legacyCategoryTarget(input.plan);
  const merchants = new Map(input.snapshot.merchants.map((merchant) => [merchant.id, merchant]));

  // Old account ID → account of the plan; merged old accounts share one.
  const accountOf = new Map<LegacyAccountId, LegacyAccountId>();
  for (const account of input.plan.accounts) {
    for (const legacyId of account.legacyIds) {
      accountOf.set(legacyId, account.key);
    }
  }
  // Key of a category of the plan → its name, a subcategory with its root.
  const nameOf = new Map<PlanCategoryKey, string>();
  for (const root of input.plan.rootCategories) {
    nameOf.set(root.key, root.name);
  }
  for (const subcategory of input.plan.subcategories) {
    nameOf.set(subcategory.key, `${nameOf.get(subcategory.parentKey) ?? ""} / ${subcategory.name}`);
  }

  // The names of the other party of the transactions.
  const counterparties = new Map<LegacyTransactionId, string>();
  const transactions = [...input.snapshot.transactions].sort((a, b) => compareText(a.id, b.id));
  for (const transaction of transactions) {
    if (transaction.merchantId === null) {
      continue;
    }
    const merchant = merchants.get(transaction.merchantId);
    const name = merchant === undefined ? null : counterpartyNameOf(merchant);
    if (merchant === undefined) {
      problems.push(
        `Transaction (old ID ${transaction.id}), field "merchant_id": merchant ` +
          `${transaction.merchantId} does not exist.`,
      );
    } else if (name === null) {
      problems.push(
        `Transaction (old ID ${transaction.id}), field "merchant_id": merchant ` +
          `${transaction.merchantId} has a blank name.`,
      );
    } else {
      counterparties.set(transaction.id, name);
    }
  }

  let labelsDropped = 0;
  const rules: NewClassificationRule[] = [];
  for (const row of [...input.snapshot.classificationRules].sort(byCreation)) {
    const rule = `Classification rule (old ID ${row.id})`;
    const before = problems.length;

    let kind: NewClassificationRule["kind"] | undefined;
    let pattern: string | null = null;
    let counterpartyName: string | null = null;
    if (row.type === "merchant_exact") {
      kind = "counterparty_exact";
      const merchant = row.merchantId === null ? undefined : merchants.get(row.merchantId);
      const name = merchant === undefined ? null : counterpartyNameOf(merchant);
      if (row.merchantId === null) {
        problems.push(`${rule}, field "merchant_id": a rule on a merchant names no merchant.`);
      } else if (merchant === undefined) {
        problems.push(`${rule}, field "merchant_id": merchant ${row.merchantId} does not exist.`);
      } else if (name === null) {
        problems.push(`${rule}, field "merchant_id": merchant ${row.merchantId} has a blank name.`);
      } else {
        counterpartyName = Array.from(normalizeCounterparty(name))
          .slice(0, COUNTERPARTY_NAME_MAX_LENGTH)
          .join("");
      }
    } else if (row.type === "regex") {
      kind = "description_pattern";
      if (row.pattern === null) {
        problems.push(`${rule}, field "pattern": a rule on a pattern has no pattern.`);
      } else {
        const checked = checkPattern(row.pattern);
        if (checked.ok) {
          pattern = row.pattern;
        } else {
          problems.push(
            `${rule}, field "pattern": the pattern is refused (${checked.reason}); ` +
              "fix it in the old database.",
          );
        }
      }
    } else {
      problems.push(`${rule}, field "type": unknown value "${row.type}".`);
    }

    const target = targetOf.get(row.targetCategoryId);
    let label: string | null = null;
    let dropped = false;
    if (target === undefined) {
      problems.push(
        `${rule}, field "target_category_id": category ${row.targetCategoryId} is not migrated.`,
      );
    } else {
      if (target.kind === "transfer") {
        problems.push(
          `${rule}, field "target_category_id": category ${row.targetCategoryId} is a transfer, ` +
            "which a rule does not suggest.",
        );
      } else if (!target.selectable) {
        problems.push(
          `${rule}, field "target_category_id": category ${row.targetCategoryId} has ` +
            "subcategories, so no part can be put in it.",
        );
      }
      if (target.gathered !== undefined) {
        label = target.gathered.label;
      } else if (target.type === "labeled") {
        const normalized = normalizeLabel("labeled", row.targetLabel);
        if (normalized.ok) {
          label = normalized.label;
        } else if (normalized.reason === "label-required") {
          problems.push(
            `${rule}, field "target_label": it is in the labeled category ` +
              `"${nameOf.get(target.key) ?? target.key}" but has no label; give it one in the ` +
              "old database.",
          );
        } else {
          problems.push(`${rule}, field "target_label": it is longer than a label can be.`);
        }
      } else {
        dropped = row.targetLabel !== null && row.targetLabel.trim() !== "";
      }
    }

    const reportingClassValue = ReportingClassSchema.safeParse(row.reportingClass);
    if (!reportingClassValue.success) {
      problems.push(`${rule}, field "reporting_class": unknown value "${row.reportingClass}".`);
    }
    if (!isRulePriority(row.priority)) {
      problems.push(`${rule}, field "priority": ${row.priority} is not from 0 to 10000.`);
    }
    const direction = row.direction === null ? null : DirectionSchema.safeParse(row.direction);
    if (direction !== null && !direction.success) {
      problems.push(`${rule}, field "direction": unknown value "${row.direction}".`);
    }
    const accountKey = row.accountId === null ? null : accountOf.get(row.accountId);
    if (accountKey === undefined) {
      problems.push(`${rule}, field "account_id": account ${row.accountId} is not migrated.`);
    }
    if (row.reportingScope !== null) {
      problems.push(
        `${rule}, field "reporting_scope": a rule of the new version is not narrowed to a ` +
          "reporting scope.",
      );
    }
    if (row.currency !== null) {
      problems.push(
        `${rule}, field "currency": a rule of the new version is not narrowed to a currency.`,
      );
    }
    if (row.matchMerchantName) {
      problems.push(
        `${rule}, field "match_merchant_name": a rule of the new version does not match a ` +
          "pattern on the name of the merchant.",
      );
    }
    if (row.usageCount < 0) {
      problems.push(`${rule}, field "usage_count": it is negative.`);
    }

    if (
      problems.length > before ||
      kind === undefined ||
      target === undefined ||
      accountKey === undefined ||
      !reportingClassValue.success ||
      (direction !== null && !direction.success)
    ) {
      continue;
    }
    if (dropped) {
      labelsDropped += 1;
    }
    rules.push({
      legacyId: row.id,
      kind,
      pattern,
      counterpartyName,
      categoryKey: target.key,
      label,
      reportingClass: reportingClassValue.data,
      priority: row.priority,
      direction: direction === null ? null : direction.data,
      accountKey,
      usageCount: row.usageCount,
      lastUsedAt: row.lastUsedAt,
      deletedAt: row.isActive && row.isApproved ? null : row.updatedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }

  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const deleted = rules.filter((rule) => rule.deletedAt !== null).length;
  return {
    ok: true,
    rules,
    counterparties,
    report: {
      rules: rules.length,
      active: rules.length - deleted,
      deleted,
      counterpartyRules: rules.filter((rule) => rule.kind === "counterparty_exact").length,
      labeled: rules.filter((rule) => rule.label !== null).length,
      labelsDropped,
      counterparties: counterparties.size,
    },
  };
}
