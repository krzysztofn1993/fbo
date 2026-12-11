import { describe, expect, it } from "vitest";

import {
  LegacyAccountIdSchema,
  LegacyCategoryIdSchema,
  LegacyClassificationRuleIdSchema,
  LegacyMerchantIdSchema,
  LegacyTransactionIdSchema,
} from "@/lib/ids";
import type {
  MigrationPlan,
  NewAccount,
  NewCategory,
  PlannedBuiltin,
} from "@/lib/legacy/accounts-categories";
import {
  type LegacyClassificationRuleRow,
  type LegacyMerchantRow,
  type RuleTranslationInput,
  translateRules,
} from "@/lib/legacy/rules";

function day(n: number): Date {
  return new Date(Date.UTC(2024, 0, n, 12));
}

const LABELED = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000001");
const EXPENSE = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000002");
const INCOME = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000003");
const TRANSFER = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000004");
const SUB = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000011");
/** Merged into SUB. */
const SUB_MERGED = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000012");
/** Gathered into the refunds as "Podatek". */
const TAX_REFUND = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000032");
const NOT_MIGRATED = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000099");

const BANK_PLN = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000001");
/** Merged into BANK_PLN. */
const BANK_PLN_OLD = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000002");
const NOT_MIGRATED_ACCOUNT = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000099");

const MERCHANT_1 = LegacyMerchantIdSchema.parse("f5000000-0000-4000-8000-000000000001");
const MERCHANT_BLANK = LegacyMerchantIdSchema.parse("f5000000-0000-4000-8000-000000000002");
const MERCHANT_LONG = LegacyMerchantIdSchema.parse("f5000000-0000-4000-8000-000000000003");
const MERCHANT_MISSING = LegacyMerchantIdSchema.parse("f5000000-0000-4000-8000-000000000099");

const ruleId = (n: number) =>
  LegacyClassificationRuleIdSchema.parse(`f6000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
const transactionId = (n: number) =>
  LegacyTransactionIdSchema.parse(`d0000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

function category(
  key: typeof EXPENSE,
  legacyIds: (typeof EXPENSE)[],
  kind: NewCategory["kind"],
  type: NewCategory["type"],
  position: number,
): NewCategory {
  return {
    key,
    legacyIds,
    name: `Kategoria ${position}`,
    kind,
    type,
    position,
    createdAt: day(1),
    updatedAt: day(1),
  };
}

function account(key: typeof BANK_PLN, legacyIds: (typeof BANK_PLN)[]): NewAccount {
  return {
    key,
    legacyIds,
    name: "bank 1",
    type: "bank",
    currency: "PLN",
    reportingScope: "personal",
    person: null,
    createdAt: day(1),
    updatedAt: day(1),
  };
}

const BUILTIN: PlannedBuiltin = {
  role: "refunds",
  position: 5,
  name: null,
  gathered: [{ legacyIds: [TAX_REFUND], name: "zwrot podatku", kind: "income", label: "Podatek" }],
};

const PLAN: RuleTranslationInput["plan"] = {
  accounts: [account(BANK_PLN, [BANK_PLN, BANK_PLN_OLD])],
  rootCategories: [
    category(LABELED, [LABELED], "expense", "labeled", 0),
    category(EXPENSE, [EXPENSE], "expense", "standard", 1),
    category(INCOME, [INCOME], "income", "standard", 2),
    category(TRANSFER, [TRANSFER], "transfer", "standard", 3),
  ],
  subcategories: [
    { ...category(SUB, [SUB, SUB_MERGED], "expense", "standard", 0), parentKey: EXPENSE },
  ],
  builtin: BUILTIN,
} satisfies Pick<MigrationPlan, "accounts" | "rootCategories" | "subcategories" | "builtin">;

const MERCHANTS: LegacyMerchantRow[] = [
  { id: MERCHANT_1, name: "  sprzedawca   1 ", normalizedName: "SPRZEDAWCA 1", isActive: true },
  { id: MERCHANT_BLANK, name: "   ", normalizedName: "", isActive: true },
  { id: MERCHANT_LONG, name: "s".repeat(250), normalizedName: "S", isActive: false },
];

function rule(n: number, values: Partial<LegacyClassificationRuleRow> = {}): LegacyClassificationRuleRow {
  return {
    id: ruleId(n),
    type: "regex",
    priority: 100,
    merchantId: null,
    pattern: "^opis \\d+$",
    targetCategoryId: SUB,
    targetLabel: null,
    reportingClass: "standard",
    accountId: null,
    reportingScope: null,
    isActive: true,
    isApproved: true,
    usageCount: 0,
    lastUsedAt: null,
    createdAt: day(n),
    updatedAt: day(n + 1),
    matchMerchantName: false,
    historicalProposalId: null,
    currency: null,
    direction: null,
    ...values,
  };
}

function translate(
  rules: LegacyClassificationRuleRow[],
  transactions: RuleTranslationInput["snapshot"]["transactions"] = [],
) {
  return translateRules({
    snapshot: { classificationRules: rules, merchants: MERCHANTS, transactions },
    plan: PLAN,
  });
}

describe("translateRules", () => {
  it("moves a rule on a merchant and one on a pattern with their target, narrowing and counters", () => {
    const result = translate([
      rule(2, {
        type: "merchant_exact",
        merchantId: MERCHANT_1,
        pattern: null,
        targetCategoryId: SUB_MERGED,
        reportingClass: "business_expense",
        priority: 50,
        accountId: BANK_PLN_OLD,
        direction: "expense",
        usageCount: 7,
        lastUsedAt: day(20),
      }),
      rule(1, { targetCategoryId: LABELED, targetLabel: " etykieta 1 " }),
    ]);

    expect(result).toEqual({
      ok: true,
      // In the order of their creation.
      rules: [
        {
          legacyId: ruleId(1),
          kind: "description_pattern",
          pattern: "^opis \\d+$",
          counterpartyName: null,
          categoryKey: LABELED,
          label: "Etykieta 1",
          reportingClass: "standard",
          priority: 100,
          direction: null,
          accountKey: null,
          usageCount: 0,
          lastUsedAt: null,
          deletedAt: null,
          createdAt: day(1),
          updatedAt: day(2),
        },
        {
          legacyId: ruleId(2),
          kind: "counterparty_exact",
          pattern: null,
          // Normalised as a rule on the other party stores it, in the case of the merchant's name.
          counterpartyName: "sprzedawca 1",
          categoryKey: SUB,
          label: null,
          reportingClass: "business_expense",
          priority: 50,
          direction: "expense",
          accountKey: BANK_PLN,
          usageCount: 7,
          lastUsedAt: day(20),
          deletedAt: null,
          createdAt: day(2),
          updatedAt: day(3),
        },
      ],
      counterparties: new Map(),
      report: {
        rules: 2,
        active: 2,
        deleted: 0,
        counterpartyRules: 1,
        labeled: 1,
        labelsDropped: 0,
        counterparties: 0,
      },
    });
  });

  it("moves a rule that is not active or not approved as deleted at its last change", () => {
    const result = translate([rule(1, { isActive: false }), rule(3, { isApproved: false })]);
    expect(result.ok && result.rules.map((r) => r.deletedAt)).toEqual([day(2), day(4)]);
    expect(result.ok && result.report).toMatchObject({ rules: 2, active: 0, deleted: 2 });
  });

  it("drops a label outside a labeled category and gives a gathered subcategory its label", () => {
    const result = translate([
      rule(1, { targetLabel: "etykieta 1" }),
      rule(2, { targetLabel: "  " }),
      rule(3, { targetCategoryId: TAX_REFUND, targetLabel: "zwrot 1" }),
    ]);
    expect(result.ok && result.rules.map((r) => [r.categoryKey, r.label])).toEqual([
      [SUB, null],
      [SUB, null],
      ["refunds", "Podatek"],
    ]);
    // A blank label is no label to drop.
    expect(result.ok && result.report).toMatchObject({ labeled: 1, labelsDropped: 1 });
  });

  it("gives a transaction the name of its merchant, trimmed and cut at 200 characters", () => {
    const result = translate(
      [],
      [
        { id: transactionId(2), merchantId: MERCHANT_1 },
        { id: transactionId(1), merchantId: MERCHANT_LONG },
        { id: transactionId(3), merchantId: null },
      ],
    );
    expect(result.ok && result.counterparties).toEqual(
      new Map([
        [transactionId(1), "s".repeat(200)],
        [transactionId(2), "sprzedawca   1"],
      ]),
    );
    expect(result.ok && result.report.counterparties).toBe(2);
  });

  it("cuts the name of a rule on a long merchant like the name of the transaction", () => {
    const result = translate([
      rule(1, { type: "merchant_exact", merchantId: MERCHANT_LONG, pattern: null }),
    ]);
    expect(result.ok && result.rules[0].counterpartyName).toBe("s".repeat(200));
  });

  it("collects every problem, naming the rule, the field and the category, never a pattern or a name", () => {
    const result = translate(
      [
        rule(1, { type: "merchant_exact", merchantId: MERCHANT_MISSING, pattern: null }),
        rule(2, { type: "merchant_exact", merchantId: MERCHANT_BLANK, pattern: null }),
        rule(3, { type: "merchant_exact", merchantId: null, pattern: null }),
        rule(4, { pattern: "(sklep" }),
        rule(5, { pattern: "^(a+)+$" }),
        rule(6, { type: "fuzzy" }),
        rule(7, { targetCategoryId: NOT_MIGRATED }),
        rule(8, { targetCategoryId: EXPENSE }),
        rule(9, { targetCategoryId: TRANSFER }),
        rule(10, { targetCategoryId: LABELED, targetLabel: null }),
        rule(11, { accountId: NOT_MIGRATED_ACCOUNT }),
        rule(12, { reportingScope: "business" }),
        rule(13, { currency: "PLN" }),
        rule(14, { matchMerchantName: true }),
        rule(15, { direction: "both" }),
        rule(16, { reportingClass: "luxury" }),
        rule(17, { priority: 10001 }),
        rule(18, { usageCount: -1 }),
        rule(19, { pattern: null }),
      ],
      [
        { id: transactionId(1), merchantId: MERCHANT_MISSING },
        { id: transactionId(2), merchantId: MERCHANT_BLANK },
      ],
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    const problems = result.problems;
    const expected: [string, string][] = [
      [`Transaction (old ID ${transactionId(1)}), field "merchant_id"`, "does not exist"],
      [`Transaction (old ID ${transactionId(2)}), field "merchant_id"`, "blank name"],
      [`rule (old ID ${ruleId(1)}), field "merchant_id"`, "does not exist"],
      [`rule (old ID ${ruleId(2)}), field "merchant_id"`, "blank name"],
      [`rule (old ID ${ruleId(3)}), field "merchant_id"`, "names no merchant"],
      [`rule (old ID ${ruleId(4)}), field "pattern"`, "(invalid)"],
      [`rule (old ID ${ruleId(5)}), field "pattern"`, "(unsafe)"],
      [`rule (old ID ${ruleId(6)}), field "type"`, "unknown value"],
      [`rule (old ID ${ruleId(7)}), field "target_category_id"`, "is not migrated"],
      [`rule (old ID ${ruleId(8)}), field "target_category_id"`, "has subcategories"],
      [`rule (old ID ${ruleId(9)}), field "target_category_id"`, "is a transfer"],
      [`rule (old ID ${ruleId(10)}), field "target_label"`, 'labeled category "Kategoria 0"'],
      [`rule (old ID ${ruleId(11)}), field "account_id"`, "is not migrated"],
      [`rule (old ID ${ruleId(12)}), field "reporting_scope"`, "reporting scope"],
      [`rule (old ID ${ruleId(13)}), field "currency"`, "currency"],
      [`rule (old ID ${ruleId(14)}), field "match_merchant_name"`, "name of the merchant"],
      [`rule (old ID ${ruleId(15)}), field "direction"`, "unknown value"],
      [`rule (old ID ${ruleId(16)}), field "reporting_class"`, "unknown value"],
      [`rule (old ID ${ruleId(17)}), field "priority"`, "from 0 to 10000"],
      [`rule (old ID ${ruleId(18)}), field "usage_count"`, "negative"],
      [`rule (old ID ${ruleId(19)}), field "pattern"`, "has no pattern"],
    ];
    expect(problems).toHaveLength(expected.length);
    expected.forEach(([where, what], index) => {
      expect(problems[index]).toContain(where);
      expect(problems[index]).toContain(what);
    });
    for (const secret of ["(sklep", "^(a+)+$", "sprzedawca"]) {
      expect(problems.join("\n")).not.toContain(secret);
    }
  });
});
