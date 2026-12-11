// Made-up classification rules for the kitchen sink: the list with a rule on
// the other party moved over from the old version and a rule of each way of
// writing a pattern (one with a label, a class and narrowed to a
// direction and an account, one used, one to fix for each reason), the
// accounts of the form, a preview with matches in every state and one with
// none, the refusals of the form (a syntax error, an unsafe pattern, a
// missing label), and a rule made from a transaction: the form filled from it
// with others approved with another target, the form filled from a
// transaction with the name of its other party ("kontrahent jest równy"), and
// its result after the save; and the proposals of rules out of the history,
// one with a label and a class, one income, one with a long description.
// Descriptions, names and amounts are made up.

import type { RuleAccountOption, RuleFormSource } from "@/components/rules/rule-form";
import type { RuleRow } from "@/components/rules/rule-list";
import { AccountIdSchema, CategoryIdSchema, ClassificationRuleIdSchema, TransactionIdSchema } from "@/lib/ids";
import type { RulePreview } from "@/lib/rules/preview";
import type { RuleProposal } from "@/lib/rules/proposals";
import {
  EMPTY_RULE_FORM_VALUES,
  type RuleActionState,
  ruleErrorState,
} from "@/lib/rules/rule-action-state";

const ruleId = (n: number) =>
  ClassificationRuleIdSchema.parse(`01900000-0000-7000-8000-0000000e10${String(n).padStart(2, "0")}`);
const categoryId = (n: number) =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000e20${String(n).padStart(2, "0")}`);
const accountId = (n: number) =>
  AccountIdSchema.parse(`01900000-0000-7000-8000-0000000e30${String(n).padStart(2, "0")}`);
const transactionId = (n: number) =>
  TransactionIdSchema.parse(`01900000-0000-7000-8000-0000000e40${String(n).padStart(2, "0")}`);

export const sampleRuleAccounts: RuleAccountOption[] = [
  { id: accountId(1), name: "bank 1" },
  { id: accountId(2), name: "Konto testowe" },
];

const BASE: Omit<RuleRow, "id" | "match"> = {
  kind: "description_pattern",
  categoryId: categoryId(1),
  categoryPath: "Kategoria B / Podkategoria 1",
  label: null,
  reportingClass: "standard",
  priority: 100,
  direction: null,
  accountId: null,
  accountName: null,
  origin: "manual",
  usageCount: 0,
  lastUsedOn: null,
  problem: null,
};

/** The rules in the order they are tried: those on the other party first, then the lower priority first. */
export const sampleRules: RuleRow[] = [
  {
    ...BASE,
    id: ruleId(7),
    kind: "counterparty_exact",
    match: { mode: "counterparty", text: "SKLEP 1" },
    categoryId: categoryId(3),
    categoryPath: "Kategoria B / Podkategoria 2",
    origin: "legacy",
    usageCount: 7,
    lastUsedOn: "2026-03-02",
  },
  {
    ...BASE,
    id: ruleId(1),
    match: { mode: "contains", text: "Sklep 1" },
    categoryId: categoryId(2),
    categoryPath: "Kategoria A",
    label: "Etykieta 1",
    reportingClass: "business_expense",
    priority: 50,
    direction: "expense",
    accountId: accountId(1),
    accountName: "bank 1",
    usageCount: 12,
    lastUsedOn: "2026-03-14",
  },
  {
    ...BASE,
    id: ruleId(2),
    match: { mode: "equals", text: "Sklep (test). 1" },
    usageCount: 3,
    lastUsedOn: "2026-02-28",
  },
  {
    ...BASE,
    id: ruleId(3),
    match: { mode: "regex", text: "^przelew .* czynsz$" },
    categoryPath: "Kategoria C / Podkategoria 3",
    direction: "income",
  },
];

/** The rules marked "Do poprawy", one for each reason. */
export const sampleProblemRules: RuleRow[] = [
  {
    ...BASE,
    id: ruleId(4),
    match: { mode: "contains", text: "Usługa 2" },
    categoryPath: "Kategoria B",
    problem: "category-not-selectable",
  },
  {
    ...BASE,
    id: ruleId(5),
    match: { mode: "contains", text: "Stacja 3" },
    categoryPath: "Kategoria A",
    problem: "label-missing",
  },
  {
    ...BASE,
    id: ruleId(6),
    match: {
      mode: "contains",
      text: "Bardzo długi opis sklepu, który musi się zawinąć w wąskiej kolumnie listy reguł",
    },
    label: "Etykieta 2",
    problem: "label-not-allowed",
  },
];

/** A preview with matches in every state, the target of the form chosen. */
export const sampleRulePreview: RulePreview = {
  ok: true,
  matched: 14,
  unclassified: 5,
  needsReview: 2,
  approvedSameTarget: 6,
  approvedOtherTarget: 1,
  others: null,
  sample: [
    {
      id: transactionId(1),
      bookingDate: "2026-03-14",
      description: "Sklep 1 zakupy",
      amountMinor: "-12345",
      currency: "PLN",
      state: "unclassified",
      category: null,
      parts: 0,
    },
    {
      id: transactionId(2),
      bookingDate: "2026-03-10",
      description: "SKLEP 1 płatność kartą",
      amountMinor: "-4599",
      currency: "PLN",
      state: "needs_review",
      category: { path: "Kategoria B / Podkategoria 2", label: null },
      parts: 1,
    },
    {
      id: transactionId(3),
      bookingDate: "2026-02-27",
      description: "Sklep 1 zwrot",
      amountMinor: "2500",
      currency: "EUR",
      state: "approved",
      category: { path: "Kategoria A", label: "Etykieta 1" },
      parts: 1,
    },
    {
      id: transactionId(4),
      bookingDate: "2026-02-20",
      description: "Sklep 1 i Stacja 3",
      amountMinor: "-30000",
      currency: "PLN",
      state: "approved",
      category: null,
      parts: 2,
    },
  ],
};

/** A preview that matched nothing. */
export const sampleEmptyRulePreview: RulePreview = {
  ok: true,
  matched: 0,
  unclassified: 0,
  needsReview: 0,
  approvedSameTarget: null,
  approvedOtherTarget: 0,
  others: null,
  sample: [],
};

/** The preview of a rule made from a transaction: two others, one approved with another target. */
const sampleRuleSourcePreview: RulePreview = {
  ok: true,
  matched: 3,
  unclassified: 1,
  needsReview: 0,
  approvedSameTarget: 1,
  approvedOtherTarget: 1,
  others: { matched: 2, unclassified: 1, approvedOtherTarget: 1 },
  sample: [
    {
      id: transactionId(5),
      bookingDate: "2026-03-18",
      description: "Sklep 1 zakupy",
      amountMinor: "-8999",
      currency: "PLN",
      state: "unclassified",
      category: null,
      parts: 0,
    },
    {
      id: transactionId(6),
      bookingDate: "2026-03-11",
      description: "Sklep 1 zakupy",
      amountMinor: "-4250",
      currency: "PLN",
      state: "approved",
      category: { path: "Kategoria B", label: "Etykieta 1" },
      parts: 1,
    },
    {
      id: transactionId(7),
      bookingDate: "2026-02-25",
      description: "SKLEP 1 ZAKUPY",
      amountMinor: "-1500",
      currency: "PLN",
      state: "approved",
      category: { path: "Kategoria B / Podkategoria 1", label: null },
      parts: 1,
    },
  ],
};

/** The form filled from the approved transaction `transactionId(6)`, in the labeled category given. */
export function sampleRuleSource(categoryIdOfLabeled: string): RuleFormSource {
  return {
    transactionId: transactionId(6),
    values: {
      ...EMPTY_RULE_FORM_VALUES,
      mode: "equals",
      text: "Sklep 1 zakupy",
      categoryId: categoryIdOfLabeled,
      label: "Etykieta 1",
      direction: "expense",
    },
    preview: sampleRuleSourcePreview,
  };
}

/** The preview of a rule on the other party made from a transaction: one other without parts. */
const sampleCounterpartyRulePreview: RulePreview = {
  ok: true,
  matched: 2,
  unclassified: 1,
  needsReview: 0,
  approvedSameTarget: 1,
  approvedOtherTarget: 0,
  others: { matched: 1, unclassified: 1, approvedOtherTarget: 0 },
  sample: [
    {
      id: transactionId(8),
      bookingDate: "2026-03-20",
      description: "Płatność kartą 2",
      amountMinor: "-3199",
      currency: "PLN",
      state: "unclassified",
      category: null,
      parts: 0,
    },
    {
      id: transactionId(9),
      bookingDate: "2026-03-12",
      description: "Płatność kartą 1",
      amountMinor: "-2750",
      currency: "PLN",
      state: "approved",
      category: { path: "Kategoria B", label: "Etykieta 1" },
      parts: 1,
    },
  ],
};

/**
 * The form filled from the approved transaction `transactionId(9)`, which has
 * the name of its other party: "kontrahent jest równy" that name.
 */
export function sampleCounterpartyRuleSource(categoryIdOfLabeled: string): RuleFormSource {
  return {
    transactionId: transactionId(9),
    values: {
      ...EMPTY_RULE_FORM_VALUES,
      mode: "counterparty",
      text: "SKLEP 1",
      categoryId: categoryIdOfLabeled,
      label: "Etykieta 1",
      direction: "expense",
    },
    preview: sampleCounterpartyRulePreview,
  };
}

/** A rule made from a transaction, saved, with the suggestions it gave. */
export const sampleRuleSaved: RuleActionState = {
  status: "saved",
  transactionId: transactionId(6),
  text: "Sklep 1 zakupy",
  created: 1,
  conflicts: 0,
};

/** A rule made from a transaction, saved, whose suggestions could not be counted. */
export const sampleRuleSavedFailed: RuleActionState = { ...sampleRuleSaved, created: null };

/** The refusal of an expression that does not compile. */
export const sampleRuleSyntaxError: RuleActionState = ruleErrorState(["invalid"], {
  ...EMPTY_RULE_FORM_VALUES,
  mode: "regex",
  text: "sklep (1",
});

/** The refusal of an expression that could take too long to check. */
export const sampleRuleUnsafeError: RuleActionState = ruleErrorState(["unsafe"], {
  ...EMPTY_RULE_FORM_VALUES,
  mode: "regex",
  text: "(a+)+b",
});

/** A labeled category chosen without a label. */
export function sampleRuleLabelError(categoryIdOfLabeled: string): RuleActionState {
  return ruleErrorState(["label-required"], {
    ...EMPTY_RULE_FORM_VALUES,
    text: "Sklep 1",
    categoryId: categoryIdOfLabeled,
  });
}

/** The proposals of rules out of the history, the most approved first. */
export const sampleRuleProposals: RuleProposal[] = [
  {
    key: { normalizedDescription: "SKLEP 4", direction: "expense" },
    description: "Sklep 4",
    target: { categoryId: categoryId(2), label: "Etykieta 1", reportingClass: "business_expense" },
    categoryPath: "Kategoria A",
    approved: 5,
    unclassified: 2,
  },
  {
    key: { normalizedDescription: "PRZELEW PRZYCHODZĄCY 1", direction: "income" },
    description: "Przelew przychodzący 1",
    target: { categoryId: categoryId(3), label: null, reportingClass: "standard" },
    categoryPath: "Kategoria C / Podkategoria 3",
    approved: 3,
    unclassified: 0,
  },
  {
    key: {
      normalizedDescription:
        "BARDZO DŁUGI OPIS PŁATNOŚCI KARTĄ W SKLEPIE, KTÓRY MUSI SIĘ ZAWINĄĆ W WĄSKIEJ KOLUMNIE",
      direction: "expense",
    },
    description:
      "Bardzo długi opis płatności kartą w sklepie, który musi się zawinąć w wąskiej kolumnie",
    target: { categoryId: categoryId(1), label: null, reportingClass: "standard" },
    categoryPath: "Kategoria B / Podkategoria 1",
    approved: 2,
    unclassified: 1,
  },
];
