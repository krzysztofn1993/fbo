// Made-up suggestions of categories for the kitchen sink: a suggestion of one
// rule, of a rule deleted since, of two rules with one target, of the same
// and of a similar description in the history, of the local model, and a conflict of two rules
// of one priority; the rows of the list with a suggestion and a
// conflict; the answers of "Zastosuj reguły"; and the targets of a
// decision about many suggestions with its refusals. Descriptions, names and
// amounts are made up.

import { categorySuggestionErrors } from "@/i18n/pl";
import type { SuggestionGroup } from "@/lib/category-suggestions/bulk-queries";
import type { CategorySuggestionDetails, SuggestionRule } from "@/lib/category-suggestions/queries";
import {
  applyRulesErrorState,
  applyRulesSummaryState,
  bulkSuggestionErrorState,
  type SuggestionActionState,
} from "@/lib/category-suggestions/suggestion-action-state";
import {
  CategoryIdSchema,
  CategorySuggestionIdSchema,
  ClassificationRuleIdSchema,
  TransactionIdSchema,
} from "@/lib/ids";
import type { TransactionDetails, TransactionListItem } from "@/lib/transactions/queries";

import { sampleBareTransactionDetails } from "./transaction-details-samples";

const suggestionId = (n: number) =>
  CategorySuggestionIdSchema.parse(`01900000-0000-7000-8000-0000000f10${String(n).padStart(2, "0")}`);
const ruleId = (n: number) =>
  ClassificationRuleIdSchema.parse(`01900000-0000-7000-8000-0000000f20${String(n).padStart(2, "0")}`);
const transactionId = (n: number) =>
  TransactionIdSchema.parse(`01900000-0000-7000-8000-0000000f30${String(n).padStart(2, "0")}`);
const CATEGORY = CategoryIdSchema.parse("01900000-0000-7000-8000-0000000f4001");

const RULE: SuggestionRule = {
  id: ruleId(1),
  match: { mode: "contains", text: "sklep 1" },
  priority: 100,
  categoryPath: "Kategoria B / Podkategoria 1",
  label: null,
  reportingClass: "standard",
  deleted: false,
};

const TARGET = {
  categoryId: CATEGORY,
  categoryPath: "Kategoria B / Podkategoria 1",
  label: null,
  reportingClass: "standard",
} as const;

/** A suggestion of one rule of the description. */
export const sampleRuleSuggestion: CategorySuggestionDetails = {
  id: suggestionId(1),
  status: "pending",
  source: "description_rule",
  target: TARGET,
  confidenceBps: null,
  reason: null,
  historyShare: null,
  rules: [RULE],
};

/** A suggestion of a rule deleted since, until the next run withdraws it. */
export const sampleDeletedRuleSuggestion: CategorySuggestionDetails = {
  ...sampleRuleSuggestion,
  id: suggestionId(2),
  rules: [{ ...RULE, match: { mode: "regex", text: "^sklep [0-9]+$" }, deleted: true }],
};

/** A suggestion of two rules of one priority with one target, a label and another class. */
export const sampleTwoRulesSuggestion: CategorySuggestionDetails = {
  ...sampleRuleSuggestion,
  id: suggestionId(3),
  target: {
    ...TARGET,
    categoryPath: "Kategoria C",
    label: "Etykieta 1",
    reportingClass: "business_expense",
  },
  rules: [
    { ...RULE, categoryPath: "Kategoria C", label: "Etykieta 1", reportingClass: "business_expense" },
    {
      ...RULE,
      id: ruleId(2),
      match: { mode: "equals", text: "Sklep 1 zakupy" },
      categoryPath: "Kategoria C",
      label: "etykieta 1",
      reportingClass: "business_expense",
    },
  ],
};

/** The same description in the history: three approved transactions, all with one target. */
export const sampleExactHistorySuggestion: CategorySuggestionDetails = {
  id: suggestionId(5),
  status: "pending",
  source: "exact_history",
  target: { ...TARGET, categoryPath: "Kategoria C", label: "Etykieta 1" },
  confidenceBps: 10000,
  reason: "3/3",
  historyShare: { agreeing: 3, total: 3 },
  rules: [],
};

/** A similar description in the history, scored 88 %. */
export const sampleSimilarHistorySuggestion: CategorySuggestionDetails = {
  id: suggestionId(6),
  status: "pending",
  source: "similar_history",
  target: TARGET,
  confidenceBps: 8823,
  reason: null,
  historyShare: null,
  rules: [],
};

/** A suggestion of the local model, sure at 82 %, with its reason. */
export const sampleModelSuggestion: CategorySuggestionDetails = {
  id: suggestionId(7),
  status: "pending",
  source: "model",
  target: { ...TARGET, categoryPath: "Kategoria A" },
  confidenceBps: 8240,
  reason: "Opis wskazuje na opłatę za usługę testową",
  historyShare: null,
  rules: [],
};

/** Two rules of one priority with different targets. */
export const sampleConflictSuggestion: CategorySuggestionDetails = {
  id: suggestionId(4),
  status: "conflict",
  source: "description_rule",
  target: null,
  confidenceBps: null,
  reason: null,
  historyShare: null,
  rules: [
    RULE,
    {
      ...RULE,
      id: ruleId(3),
      match: { mode: "contains", text: "zakupy" },
      categoryPath: "Kategoria A",
    },
  ],
};

/** A transaction without parts with the suggestion of one rule. */
export const sampleSuggestedTransactionDetails: TransactionDetails = {
  ...sampleBareTransactionDetails,
  id: transactionId(1),
  description: "Sklep 1 zakupy",
  amountMinor: -4590n,
  accountName: "bank 1",
  accountReportingScope: "personal",
  currency: "PLN",
  categorySuggestion: sampleRuleSuggestion,
};

/** The refusal of an approval from a page shown before the transaction changed. */
export const sampleStaleSuggestionState: SuggestionActionState = {
  status: "error",
  message: categorySuggestionErrors.stale,
};

/** Rows of the list: a suggestion with a label, a conflict. */
export const sampleSuggestionItems: TransactionListItem[] = [
  {
    id: transactionId(2),
    bookingDate: "2026-03-12",
    description: "Sklep 1 zakupy",
    amountMinor: -4590n,
    accountName: "bank 1",
    currency: "PLN",
    state: "unclassified",
    parts: [],
    hasPossibleDuplicate: false,
    reportingScopeOverride: null,
    hasComment: false,
    version: "1773300000000002",
    quickApproval: { part: null, fixedPlanHint: null },
    categorySuggestion: {
      status: "pending",
      id: suggestionId(20),
      source: "description_rule",
      categoryId: CATEGORY,
      categoryPath: "Kategoria C",
      label: "Etykieta 1",
      reportingClass: "standard",
    },
  },
  {
    id: transactionId(3),
    bookingDate: "2026-03-11",
    description: "Sklep 1 i zakupy w jednym",
    amountMinor: -1250n,
    accountName: "bank 1",
    currency: "PLN",
    state: "unclassified",
    parts: [],
    hasPossibleDuplicate: true,
    reportingScopeOverride: null,
    hasComment: false,
    version: "1773300000000003",
    quickApproval: { part: null, fixedPlanHint: null },
    categorySuggestion: { status: "conflict", source: "description_rule" },
  },
];

/** What a run of "Zastosuj reguły" did, and its failure. */
export const sampleApplyRulesSummary = applyRulesSummaryState({
  created: 3,
  replaced: 1,
  withdrawn: 1,
  overridden: 0,
  refreshed: 0,
  unchanged: 12,
  conflicts: 1,
  skippedChanged: 0,
});

export const sampleApplyRulesNothing = applyRulesSummaryState({
  created: 0,
  replaced: 0,
  withdrawn: 0,
  overridden: 0,
  refreshed: 0,
  unchanged: 0,
  conflicts: 0,
  skippedChanged: 0,
});

export const sampleApplyRulesFailed = applyRulesErrorState("write-failed");

/**
 * The targets of a decision about many suggestions: one root with a label and
 * another class, one subcategory in two currencies, one root in PLN.
 */
export const sampleSuggestionGroups: SuggestionGroup[] = [
  {
    categoryId: CATEGORY,
    categoryPath: "Kategoria B / Podkategoria 1",
    label: null,
    reportingClass: "standard",
    count: 12,
    totals: [
      { currency: "EUR", amountMinor: -4200n },
      { currency: "PLN", amountMinor: -123456n },
    ],
  },
  {
    categoryId: CategoryIdSchema.parse("01900000-0000-7000-8000-0000000f4002"),
    categoryPath: "Kategoria C",
    label: "Etykieta 1",
    reportingClass: "business_expense",
    count: 3,
    totals: [{ currency: "PLN", amountMinor: -9870n }],
  },
  {
    categoryId: CategoryIdSchema.parse("01900000-0000-7000-8000-0000000f4003"),
    categoryPath: "Zwroty",
    label: null,
    reportingClass: "standard",
    count: 1,
    totals: [{ currency: "PLN", amountMinor: 2500n }],
  },
];

/** The refusal of a decision about a set that changed since its page was shown. */
export const sampleBulkCountChangedState = bulkSuggestionErrorState("count-changed");

/** The refusal of an approval of many whose targets no longer fit their categories. */
export const sampleBulkCategoryChangedState = bulkSuggestionErrorState({
  reason: "category-changed",
  count: 2,
});
