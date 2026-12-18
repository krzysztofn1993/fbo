// The kitchen sink: the shared components and the views built from them in
// every state side by side, with made-up data only. It reads no session and
// no database (Proxy still requires a session) and is not in the menu. The
// visual gate in e2e/visual.spec.ts screenshots it; hover and keyboard focus
// are shown there by interacting with it.

import {
  Calculator,
  CircleDashed,
  History,
  type LucideIcon,
  Pencil,
  RotateCw,
  Search,
} from "lucide-react";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { LoginFormPreview } from "@/app/login/login-form";
import { EditAccountFormsPreview, NewAccountFormPreview } from "@/components/accounts/account-form";
import { AccountFormSkeleton } from "@/components/accounts/account-form-skeleton";
import { AccountList, AccountListSkeleton } from "@/components/accounts/account-list";
import {
  AccountMappingFormPreview,
  type MappingAccount,
} from "@/components/banking/account-mapping-form";
import { BankConnectionSkeleton, ConnectionSummary } from "@/components/banking/bank-connection";
import {
  AuthorizationErrorAlert,
  BankConnectionList,
  BankConnectionsSkeleton,
  BankListError,
  DeletedBankConnections,
  NoBankConnections,
  ProviderNotConfigured,
} from "@/components/banking/bank-connection-list";
import { ConnectBankFormPreview } from "@/components/banking/connect-bank-form";
import { DisconnectCardPreview } from "@/components/banking/disconnect-card";
import { HeldRecordsPreview } from "@/components/banking/held-records";
import { ReconnectFormPreview } from "@/components/banking/reconnect-form";
import { SyncNowFormPreview } from "@/components/banking/sync-now-form";
import { SyncRunList } from "@/components/banking/sync-run-list";
import {
  AccountMergeFormPreview,
  AccountMergeSkeleton,
  NoMergeTargets,
} from "@/components/accounts/account-merge";
import { NoPeople, PeopleList, PeopleListSkeleton } from "@/components/people/people-list";
import { AddPersonFormPreview, EditPersonFormsPreview } from "@/components/people/person-forms";
import { Amount } from "@/components/amount";
import { NavLinks } from "@/components/app-shell/nav-links";
import { OpenProposalsBadge } from "@/components/app-shell/open-proposals-count";
import { PageHeader } from "@/components/app-shell/page-header";
import {
  CategoryTree,
  CategoryTreeSkeleton,
  NoCategories,
} from "@/components/categories/category-tree";
import {
  CategoryFormSkeleton,
  EditCategoryFormsPreview,
  NewCategoryFormPreview,
} from "@/components/categories/category-form";
import {
  CategoryLabelsPreview,
  CategoryLabelsSkeleton,
  CategoryWithoutLabels,
} from "@/components/categories/category-labels";
import {
  CategoryMergeFormPreview,
  CategoryNotMergeable,
  CategoryPlaceSkeleton,
} from "@/components/categories/category-merge";
import {
  CategoryMoveFormPreview,
  CategoryMoveListPreview,
  CategoryNotMovable,
} from "@/components/categories/category-move";
import { CategoryOrderButtonsPreview } from "@/components/categories/category-row-actions";
import { CategorySuggestionsNoticeView } from "@/components/categories/category-suggestions-notice";
import { ChatNotConfigured, ChatProblem } from "@/components/chat/chat-states";
import { ChatViewPreview } from "@/components/chat/chat-view";
import { ProposalDecisionPreview } from "@/components/proposals/proposal-decision";
import {
  ProposalDetailsSkeleton,
  ProposalDetailsView,
} from "@/components/proposals/proposal-details";
import { ProposalListSkeleton, ProposalListView } from "@/components/proposals/proposal-list";
import { ApplyRulesFormPreview } from "@/components/rules/apply-rules-form";
import { ModelStatusLine } from "@/components/rules/model-status";
import { RuleFormSkeleton, RuleFormView } from "@/components/rules/rule-form";
import { RuleList, RulesSkeleton } from "@/components/rules/rule-list";
import { RuleProposalList, RuleProposalsSkeleton } from "@/components/rules/rule-proposals";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import {
  HistoryFilterCards,
  HistoryFiltersView,
  type HistoryLookups,
  HistoryOperationListPreview,
} from "@/components/history/history-filters";
import {
  HistoryList,
  HistoryListSkeleton,
  NoHistoryEntries,
  NoMatchingHistoryEntries,
  NoSubjectHistory,
  NoTransactionHistory,
  UnknownBatchHistory,
  UnknownSubjectHistory,
  UnknownTransactionHistory,
} from "@/components/history/history-list";
import { AnnualReportSkeleton, AnnualReportView } from "@/components/annual-report/annual-report";
import { BudgetSkeleton, BudgetView } from "@/components/budget/budget-view";
import { FixedItemSkeleton } from "@/components/fixed-plan/fixed-item-details";
import { FixedItemView } from "@/components/fixed-plan/fixed-item-view";
import { MatchedItemCardPreview } from "@/components/fixed-plan/matched-item-card";
import { CandidateListPreview } from "@/components/fixed-plan/occurrence-match";
import { FixedItemsSkeleton, FixedItemsView } from "@/components/fixed-plan/fixed-items-view";
import { CategoryMatrixView } from "@/components/annual-report/category-matrix";
import { MonthOverviewSkeleton, MonthOverviewView } from "@/components/month-overview/month-overview";
import { MonthPlan } from "@/components/month-overview/month-plan";
import { NoAccounts } from "@/components/no-accounts";
import { PageError } from "@/components/page-error";
import { PossibleDuplicateBadge, StateBadge } from "@/components/transactions/badges";
import { CategorySuggestionCardPreview } from "@/components/transactions/category-suggestion-card";
import { ClassificationFormPreview } from "@/components/transactions/classification-form";
import {
  DeleteTransactionCardPreview,
  NewTransactionFormPreview,
  NoAccountsForTransaction,
} from "@/components/transactions/manual-transaction-form";
import { TransactionSettingsFormPreview } from "@/components/transactions/transaction-settings-form";
import { SplitEditorPreview } from "@/components/transactions/split-editor";
import {
  TransactionDetailsSkeleton,
  TransactionDetailsView,
} from "@/components/transactions/transaction-details";
import { LabelInputPreview } from "@/components/transactions/label-input";
import { TransactionFiltersView } from "@/components/transactions/transaction-filters";
import {
  QuickApprovalPanel,
  QuickApprovalProvider,
  type QuickApprovalTransaction,
} from "@/components/transactions/quick-approval";
import {
  MixedCurrencies,
  MoveConfirmationSkeleton,
  MoveTransactionsFormPreview,
  NothingToMove,
} from "@/components/transactions/move-confirmation";
import {
  NothingToDecide,
  SuggestionConfirmationSkeleton,
  SuggestionDecisionFormPreview,
  SuggestionsDecidedNotice,
} from "@/components/transactions/suggestion-confirm";
import {
  MovedNotice,
  NoMatchingTransactions,
  NoTransactions,
  TransactionList,
  TransactionListSkeleton,
} from "@/components/transactions/transaction-list";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Term,
  TermBadge,
  type TermBadgeVariant,
  TermPanel,
  TermSentence,
} from "@/components/ui/term";
import {
  bankSyncResultParts,
  categoryMatrixTexts,
  categorySuggestionErrors,
  openingBalanceStatusNames,
  parentHasPlanItemsText,
  quickApprovalTexts,
  type TermKey,
} from "@/i18n/pl";
import { CHAT_ERROR_CODES } from "@/lib/chat/events";
import {
  APPLY_PROPOSAL_PROBLEMS,
  proposalErrorState,
} from "@/lib/chat/proposal-action-state";
import type {
  OpeningBalanceStatus,
  OpeningBalancesSummary,
} from "@/lib/balances/opening-balances";
import {
  type BankBalanceWarningItem,
  type BankSyncResultCounts,
  disconnectErrorState,
  connectErrorState,
  heldDecidedState,
  heldDecisionErrorState,
  mappingErrorState,
  mappingSavedState,
  syncErrorState,
} from "@/lib/banking/action-state";
import type { BankAttention } from "@/lib/banking/attention";
import type {
  BankConnectionDetails,
  BankConnectionListItem,
  BankSyncRunItem,
  DeletedBankConnectionItem,
  HeldRecordItem,
  MappingTarget,
} from "@/lib/banking/queries";
import { accountErrorState } from "@/lib/catalog/account-action-state";
import {
  CATEGORY_NOT_FOUND_MESSAGE,
  CATEGORY_PARENT_HAS_PARTS_MESSAGE,
  categoryErrorState,
  categoryMergeErrorState,
  categoryMoveErrorState,
  renameLabelErrorState,
} from "@/lib/catalog/category-action-state";
import { mergeErrorState } from "@/lib/catalog/merge-action-state";
import type { AccountMergePreview, CategoryMergePreview } from "@/lib/catalog/merge-queries";
import {
  initialPersonActionState,
  personCreatedState,
  personErrorState,
} from "@/lib/catalog/person-action-state";
import type {
  AccountEditImpact,
  AccountListItem,
  CategoryDetails,
  CategoryEditImpact,
  CategoryLabelGroup,
  CategoryTreeRoot,
  PersonListItem,
} from "@/lib/catalog/queries";
import type { HistoryFilters } from "@/lib/history/filters";
import type { HistoryTransactionLookup } from "@/lib/history/queries";
import {
  AccountIdSchema,
  BankConnectionAccountIdSchema,
  BankConnectionIdSchema,
  BankHeldRecordIdSchema,
  BankSyncRunIdSchema,
  CategoryIdSchema,
  PersonIdSchema,
  TransactionIdSchema,
} from "@/lib/ids";
import { buildAnnualReport } from "@/lib/reporting/annual";
import type { Month } from "@/lib/reporting/month";
import { emptyMonthTotals, type MonthTotals } from "@/lib/reporting/month-totals";
import {
  approvalErrorState,
  approvalSavedState,
  withdrawalSavedState,
} from "@/lib/transactions/approval-action-state";
import { formatDate } from "@/lib/dates/format";
import type { TransactionFilters } from "@/lib/transactions/filters";
import {
  deleteTransactionErrorState,
  newTransactionErrorState,
} from "@/lib/transactions/manual-action-state";
import { moveErrorState } from "@/lib/transactions/move-action-state";
import type { MoveGroup } from "@/lib/transactions/move-impact";
import type { TransactionListItem } from "@/lib/transactions/queries";
import { settingsErrorState, settingsSavedState } from "@/lib/transactions/settings-action-state";
import { splitProblemsState, splitSavedState } from "@/lib/transactions/split-action-state";
import { rootFoldKey } from "@/lib/budget/folds";
import { plannableCategoryOptions } from "@/lib/budget/plan-rules";

import {
  sampleAccountEntryHistoryItems,
  sampleAccountHistoryItem,
  sampleBankHistoryItems,
  sampleBankRemovedHistoryItems,
  sampleBankRenewedHistoryItems,
  sampleBankResolvedHistoryItems,
  sampleBatchHistoryItems,
  sampleBudgetSavedHistoryItems,
  sampleFixedItemHistoryItems,
  sampleHistoryAccount,
  sampleHistoryBatch,
  sampleHistoryCategory,
  sampleHistoryCategoryPaths,
  sampleHistoryFixedItem,
  sampleHistoryItems,
  sampleHistoryPerson,
  sampleHistoryRule,
  sampleHistoryRuleName,
  sampleHistoryTransaction,
  samplePersonHistoryItems,
  sampleSubjectHistoryItems,
  sampleTransactionHistoryItems,
  sampleLabelSpellingsHistoryItems,
  sampleCategoryHistoryItems,
  sampleCategoryPlaceHistoryItems,
  sampleManualTransactionHistoryItems,
  sampleOpeningBalanceHistoryItems,
  sampleRuleHistoryItems,
  sampleSuggestionHistoryItems,
  sampleTransactionSettingsHistoryItems,
} from "./history-samples";
import { sampleMatrices, sampleRefund } from "./annual-matrix-samples";
import {
  sampleChatAmountMismatch,
  sampleChatAnswered,
  sampleChatBusy,
  sampleChatChecking,
  sampleChatCorrected,
  sampleChatFailed,
  sampleChatInProgress,
  sampleChatQueued,
  sampleChatRange,
  sampleChatSessionExpired,
  sampleChatTruncated,
} from "./chat-samples";
import {
  sampleAppliedProposal,
  sampleChatApproval,
  sampleChatProposalTurn,
  sampleCurrentProposal,
  sampleFinishedProposals,
  sampleOpenProposals,
  sampleProposalWithApproved,
  sampleStaleCategoryProposal,
  sampleStaleItemsProposal,
} from "./proposal-samples";
import {
  sampleCounterpartyRuleSource,
  sampleEmptyRulePreview,
  sampleProblemRules,
  sampleRuleAccounts,
  sampleRuleLabelError,
  sampleRulePreview,
  sampleRuleProposals,
  sampleRules,
  sampleRuleSaved,
  sampleRuleSavedFailed,
  sampleRuleSource,
  sampleRuleSyntaxError,
  sampleRuleUnsafeError,
} from "./rule-samples";
import {
  sampleApplyRulesFailed,
  sampleApplyRulesNothing,
  sampleApplyRulesSummary,
  sampleBulkCategoryChangedState,
  sampleBulkCountChangedState,
  sampleConflictSuggestion,
  sampleDeletedRuleSuggestion,
  sampleExactHistorySuggestion,
  sampleModelSuggestion,
  sampleRuleSuggestion,
  sampleSimilarHistorySuggestion,
  sampleStaleSuggestionState,
  sampleSuggestedTransactionDetails,
  sampleSuggestionGroups,
  sampleSuggestionItems,
  sampleTwoRulesSuggestion,
} from "./suggestion-samples";
import {
  sampleMonthPlan,
  sampleNoMonthPlan,
  sampleQuietMonthPlan,
  sampleSharedMonthPlan,
} from "./month-plan-samples";
import {
  sampleAppliedDraft,
  sampleAppliedReport,
  sampleBudget,
  sampleBudgetEmpty,
  sampleBudgetHistory,
  sampleBudgetLabels,
  sampleBudgetNothingPending,
  sampleBudgetPending,
  sampleBudgetUnclassified,
  sampleBudgetWithFixed,
  sampleBudgetWithoutPlan,
  samplePoolBalances,
  samplePoolEditorBalances,
  samplePoolFormBalances,
  samplePoolFormPreviews,
  samplePoolMissingBalances,
  samplePoolNegativeBalances,
  samplePoolNoAccounts,
  samplePoolUnresolvedBalances,
  sampleRefusedDraft,
  sampleRefusedDraftState,
  sampleStaleState,
} from "./budget-samples";
import {
  SAMPLE_FIXED_TODAY,
  sampleFixedItem,
  sampleFixedItemLists,
  sampleFixedItemRefused,
  sampleFixedItemSaved,
  sampleFixedItemStale,
  sampleFixedItemToFix,
  sampleItemOccurrences,
  sampleMatchRefused,
  sampleMonthOccurrences,
  sampleNewFixedItem,
  sampleNoFixedItems,
  sampleOccurrenceRefused,
  sampleOverdueOccurrences,
  sampleRentOccurrence,
  sampleTransactionFixedPlanMatch,
} from "./fixed-item-samples";
import {
  sampleAddedByHandTransactionDetails,
  sampleApprovalOptions,
  sampleApprovedSplitClassification,
  sampleApprovedTransactionDetails,
  sampleBankTransactionDetails,
  sampleDeletedConnectionTransactionDetails,
  sampleBareTransactionDetails,
  sampleLabeledClassification,
  sampleLongLabelClassification,
  sampleManualTransactionDetails,
  sampleMatchedTransactionDetails,
  sampleMatchedTransactionSuggestion,
  sampleMergedClassification,
  sampleNeedsReviewClassification,
  sampleSplitClassification,
  sampleSplitInflowClassification,
  sampleSplitRows,
  sampleTaxLabelClassification,
  sampleTaxLabels,
  sampleTransactionDetails,
  sampleUnapprovableSplitClassification,
  sampleUnwithdrawableClassification,
} from "./transaction-details-samples";

/** The date the form of a new transaction starts with: a fixed "today". */
const SAMPLE_TODAY = "2026-03-14";

/** The labeled category of `sampleApprovalOptions`. */
const SAMPLE_LABELED_CATEGORY = sampleApprovalOptions.find((option) => option.type === "labeled")!.id;

export const metadata: Metadata = { title: "Stany komponentów — FBO" };

/** A state inside a section that shows several, under its own heading. */
function State({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-base font-medium">{title}</h3>
      {children}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <h2 className="font-heading text-lg font-medium">{title}</h2>
      {children}
    </section>
  );
}

// The badges of where an opening balance comes from, as the month overview
// draws them, each the trigger of its explanation.
const sampleBalanceStatusBadges: ReadonlyArray<{
  status: OpeningBalanceStatus;
  variant: TermBadgeVariant;
  icon: LucideIcon;
}> = [
  { status: "migrated", variant: "balanceMigrated", icon: History },
  { status: "manual", variant: "balanceManual", icon: Pencil },
  { status: "computed", variant: "balanceComputed", icon: Calculator },
  { status: "missing", variant: "balanceMissing", icon: CircleDashed },
];

// A made-up sentence with three terms of the app, each its own trigger.
const sampleTermSentence: ReadonlyArray<{ text: string; term?: TermKey }> = [
  { text: "Nad planem miesiąca stoi " },
  { text: "Pula", term: "budgetPool" },
  { text: " z kwotą " },
  { text: "Do rozdzielenia", term: "budgetToAllocate" },
  { text: ", a operacje z banku, których aplikacja nie dodała sama, czekają w " },
  { text: "Do decyzji", term: "heldRecords" },
  { text: "." },
];

/**
 * The result line of "Pobierz teraz" in the section of terms: "Pobrano: 3
 * nowe, 2 już były, 1 do decyzji, 2 pominięte", each name of a number a term.
 */
const sampleTermSyncCounts: BankSyncResultCounts = {
  inserted: 3,
  alreadyPresent: 2,
  alreadyDecided: 0,
  held: 1,
  skipped: {
    pending: 2,
    no_reference: 0,
    no_date: 0,
    currency: 0,
    zero_amount: 0,
    before_start: 0,
  },
};

const id = (n: number) => TransactionIdSchema.parse(`01900000-0000-7000-8000-00000000000${n}`);

// Made-up rows covering every state, a possible duplicate, a split, a missing
// category and description, income, expense, another currency, a comment and
// a reporting scope set by hand.
const sampleItems: TransactionListItem[] = [
  {
    id: id(1),
    bookingDate: "2026-03-14",
    description: "Przychód firmowy",
    amountMinor: 100000n,
    accountName: "bank 1",
    currency: "PLN",
    state: "approved",
    version: "1773500000000001",
    quickApproval: null,
    parts: [{ categoryName: "Podkategoria 3", parentCategoryName: "Kategoria C" }],
    hasPossibleDuplicate: false,
    categorySuggestion: null,
    reportingScopeOverride: null,
    hasComment: true,
  },
  {
    id: id(2),
    bookingDate: "2026-03-06",
    description: "Do sprawdzenia, z bardzo długim opisem, który musi się zawinąć w wąskiej kolumnie",
    amountMinor: -250000n,
    accountName: "Oszczędności i inwestycje osoby A",
    currency: "PLN",
    state: "needs_review",
    version: "1773500000000002",
    quickApproval: null,
    parts: [
      { categoryName: "Podkategoria 1", parentCategoryName: "Kategoria B" },
      { categoryName: "Kategoria A", parentCategoryName: null },
    ],
    hasPossibleDuplicate: true,
    categorySuggestion: null,
    reportingScopeOverride: "business",
    hasComment: false,
  },
  {
    id: id(3),
    bookingDate: "2026-03-05",
    description: null,
    amountMinor: -4200n,
    accountName: "Ćwiczebne konto",
    currency: "EUR",
    state: "unclassified",
    version: "1773500000000003",
    quickApproval: { part: null, fixedPlanHint: null },
    parts: [],
    hasPossibleDuplicate: false,
    categorySuggestion: null,
    reportingScopeOverride: null,
    hasComment: false,
  },
  {
    id: id(4),
    bookingDate: "2026-03-01",
    description: "Przelew bez zmiany salda",
    amountMinor: 0n,
    accountName: "bank 1",
    currency: "PLN",
    state: "approved",
    version: "1773500000000004",
    quickApproval: null,
    parts: [{ categoryName: "Kategoria A", parentCategoryName: null }],
    hasPossibleDuplicate: false,
    categorySuggestion: null,
    reportingScopeOverride: null,
    hasComment: false,
  },
];

// Rows for the approval of a suggestion from the list: a pending suggestion
// (the button), a conflict and a split in review (neither has one).
const sampleQuickApprovalItems: TransactionListItem[] = [
  sampleSuggestionItems[0],
  sampleSuggestionItems[1],
  sampleItems[1],
];

// The content of the sheet of a manual approval from the list: an
// unclassified row with a pending suggestion (an empty form), a row in review
// (the form at its part), a row that paid an occurrence of a fixed item (at
// what it plans, with the note), and a refused empty label in a labeled
// category.
function quickPanelTransaction(item: TransactionListItem): QuickApprovalTransaction {
  return {
    id: item.id,
    description: item.description,
    bookingDate: item.bookingDate,
    accountName: item.accountName,
    amountMinor: item.amountMinor,
    currency: item.currency,
    version: item.version,
    approval: item.quickApproval ?? { part: null, fixedPlanHint: null },
    suggestion: item.categorySuggestion?.status === "pending" ? item.categorySuggestion : null,
  };
}

const sampleQuickPanelSuggested = quickPanelTransaction(sampleSuggestionItems[0]);

const sampleQuickPanelReview: QuickApprovalTransaction = {
  ...quickPanelTransaction(sampleItems[2]),
  description: "Do sprawdzenia",
  amountMinor: -4500n,
  currency: "PLN",
  approval: {
    part: {
      categoryId: sampleNeedsReviewClassification.parts[0].categoryId,
      label: null,
      reportingClass: "standard",
    },
    fixedPlanHint: null,
  },
};

const sampleQuickPanelFixed: QuickApprovalTransaction = {
  ...quickPanelTransaction(sampleItems[2]),
  description: "Abonament 1",
  amountMinor: -12000n,
  currency: "PLN",
  approval: {
    part: null,
    fixedPlanHint: {
      categoryId: SAMPLE_LABELED_CATEGORY,
      label: "Etykieta 1",
      reportingClass: "standard",
    },
  },
};

const sampleQuickPanelLabelError: QuickApprovalTransaction = {
  ...sampleQuickPanelReview,
  description: "Do sprawdzenia, bez etykiety",
  approval: {
    part: { categoryId: SAMPLE_LABELED_CATEGORY, label: null, reportingClass: "standard" },
    fixedPlanHint: null,
  },
};

/** The panel of the sheet inline, framed at the width of the sheet. */
function QuickPanelSample({
  transaction,
  initialState,
}: Pick<Parameters<typeof QuickApprovalPanel>[0], "transaction" | "initialState">) {
  return (
    <div className="max-w-md rounded-lg border bg-popover p-4 text-popover-foreground">
      <QuickApprovalProvider rows={[]} options={sampleApprovalOptions} taxLabels={sampleTaxLabels}>
        <QuickApprovalPanel
          transaction={transaction}
          index={0}
          rowKey={transaction.id}
          rowName={quickApprovalTexts.rowName(
            transaction.description,
            formatDate(transaction.bookingDate),
          )}
          initialState={initialState}
        />
      </QuickApprovalProvider>
    </div>
  );
}

// Made-up month totals with work left and a negative result.
const sampleMonthTotals: MonthTotals = {
  view: "all",
  month: "2026-03",
  currency: "PLN",
  income: 480000n,
  incomeRefunds: 15000n,
  expense: 512345n,
  businessTax: 50000n,
  savingsInvestment: 100000n,
  expenseWithoutBusinessTax: 462345n,
  expenseWithoutBusinessTaxAndSavings: 362345n,
  net: -32345n,
  pendingAmountMinor: -61000n,
  transactionCount: 13,
  approvedCount: 8,
  needsReviewCount: 3,
  unclassifiedCount: 2,
  approvedBps: 6153,
};

const sampleCurrencies = ["EUR", "PLN", "USD"];

/**
 * Made-up month totals in PLN for all views: income and expense with their
 * parts, and how many transactions are approved.
 */
function sampleAnnualRow(
  month: Month,
  income: bigint,
  expense: bigint,
  businessTax: bigint,
  savingsInvestment: bigint,
  counts: { transactions: number; approved: number; needsReview?: number; unclassified?: number },
): MonthTotals {
  const expenseWithoutBusinessTax = expense - businessTax;
  return {
    ...emptyMonthTotals("all", month, "PLN"),
    income,
    incomeRefunds: sampleRefund(month),
    expense,
    businessTax,
    savingsInvestment,
    expenseWithoutBusinessTax,
    expenseWithoutBusinessTaxAndSavings: expenseWithoutBusinessTax - savingsInvestment,
    net: income - expense,
    transactionCount: counts.transactions,
    approvedCount: counts.approved,
    needsReviewCount: counts.needsReview ?? 0,
    unclassifiedCount: counts.unclassified ?? 0,
    approvedBps: Math.floor((counts.approved * 10_000) / counts.transactions),
  };
}

// A past year: every month but August, one month with a negative result, and
// transactions still waiting in December.
const sampleAnnualPastRows: MonthTotals[] = [
  sampleAnnualRow("2025-01", 820000n, 512345n, 50000n, 100000n, { transactions: 41, approved: 41 }),
  sampleAnnualRow("2025-02", 790000n, 488010n, 50000n, 100000n, { transactions: 38, approved: 38 }),
  sampleAnnualRow("2025-03", 805000n, 931200n, 50000n, 0n, { transactions: 45, approved: 45 }),
  sampleAnnualRow("2025-04", 812500n, 476540n, 52000n, 100000n, { transactions: 40, approved: 40 }),
  sampleAnnualRow("2025-05", 812500n, 501990n, 52000n, 100000n, { transactions: 43, approved: 43 }),
  sampleAnnualRow("2025-06", 1012500n, 620030n, 52000n, 150000n, { transactions: 47, approved: 47 }),
  sampleAnnualRow("2025-07", 812500n, 702110n, 52000n, 100000n, { transactions: 52, approved: 52 }),
  sampleAnnualRow("2025-09", 830000n, 455000n, 54000n, 100000n, { transactions: 39, approved: 39 }),
  sampleAnnualRow("2025-10", 830000n, 498760n, 54000n, 100000n, { transactions: 44, approved: 44 }),
  sampleAnnualRow("2025-11", 830000n, 533120n, 54000n, 100000n, { transactions: 42, approved: 42 }),
  sampleAnnualRow("2025-12", 1230000n, 890450n, 54000n, 200000n, {
    transactions: 48,
    approved: 43,
    needsReview: 3,
    unclassified: 2,
  }),
];

const sampleAnnualPast = buildAnnualReport({
  year: "2025",
  currency: "PLN",
  view: "all",
  rows: sampleAnnualPastRows,
  now: "2026-03",
});

// The current year in March: April to December are still to come.
const sampleAnnualCurrentRows: MonthTotals[] = [
  sampleAnnualRow("2026-01", 840000n, 530100n, 55000n, 100000n, { transactions: 40, approved: 40 }),
  sampleAnnualRow("2026-02", 840000n, 497300n, 55000n, 100000n, {
    transactions: 36,
    approved: 35,
    needsReview: 1,
  }),
  sampleAnnualRow("2026-03", 480000n, 212345n, 0n, 0n, {
    transactions: 13,
    approved: 8,
    needsReview: 3,
    unclassified: 2,
  }),
];

const sampleAnnualCurrent = buildAnnualReport({
  year: "2026",
  currency: "PLN",
  view: "all",
  rows: sampleAnnualCurrentRows,
  now: "2026-03",
});

const sampleMatricesPast = sampleMatrices("2025", sampleAnnualPastRows);
const sampleMatricesCurrent = sampleMatrices("2026", sampleAnnualCurrentRows);
const sampleMatricesFuture = sampleMatrices("2027", []);
const sampleMatricesEmpty = sampleMatrices("2024", []);

const sampleAnnualFuture = buildAnnualReport({
  year: "2027",
  currency: "PLN",
  view: "all",
  rows: [],
  now: "2026-03",
});

const sampleAnnualEmpty = buildAnnualReport({
  year: "2024",
  currency: "EUR",
  view: "business",
  rows: [],
  now: "2026-03",
});

const accountId = (n: number) => AccountIdSchema.parse(`01900000-0000-7000-8000-00000000010${n}`);

// Made-up accounts covering every reporting scope, several types, another
// currency and a name long enough to wrap.
const personId = (n: number) => PersonIdSchema.parse(`01900000-0000-7000-8000-00000000020${n}`);

// Made-up people: the starter one, two with accounts (one of them also set by
// hand on transactions), one without, and a name long enough to wrap.
const samplePeople: PersonListItem[] = [
  { id: personId(1), name: "osoba A", accountCount: 2, overrideCount: 0 },
  { id: personId(2), name: "osoba B", accountCount: 1, overrideCount: 3 },
  {
    id: personId(3),
    name: "Osoba C z bardzo długą nazwą, która na telefonie musi się zawinąć w karcie",
    accountCount: 0,
    overrideCount: 0,
  },
  { id: personId(4), name: "Wspólne", accountCount: 5, overrideCount: 0 },
];

const sampleAccounts: AccountListItem[] = [
  {
    id: accountId(1),
    name: "bank 1",
    type: "bank",
    currency: "PLN",
    reportingScope: "personal",
    personId: personId(1),
    personName: "osoba A",
  },
  {
    id: accountId(2),
    name: "Ćwiczebne konto firmowe osoby A z bardzo długą nazwą, która musi się zawinąć",
    type: "investment",
    currency: "EUR",
    reportingScope: "business",
    personId: personId(1),
    personName: "osoba A",
  },
  {
    id: accountId(3),
    name: "Cyfrowe konto",
    type: "liability",
    currency: "PLN",
    reportingScope: "business",
    personId: personId(2),
    personName: "osoba B",
  },
  {
    id: accountId(4),
    name: "Dom",
    type: "cash",
    currency: "PLN",
    reportingScope: "personal",
    personId: personId(4),
    personName: "Wspólne",
  },
];

// Made-up opening balances on 1 March 2026 in PLN, one account in each state:
// moved over with a kept difference, entered by hand with a difference that
// waits for a decision, computed with possible duplicates in its period,
// entered by hand without an earlier balance (negative, a debt), and none.
const sampleOpeningBalances: OpeningBalancesSummary = {
  accounts: [
    {
      accountId: accountId(1),
      accountName: "bank 1",
      status: "migrated",
      amountMinor: 975000n,
      computed: { amountMinor: 971710n, fromMonth: "2026-01" },
      difference: 3290n,
      differenceKept: true,
      possibleDuplicateCount: 0,
    },
    {
      accountId: accountId(4),
      accountName: "Dom",
      status: "computed",
      amountMinor: 122940n,
      computed: { amountMinor: 122940n, fromMonth: "2025-01" },
      difference: null,
      differenceKept: false,
      possibleDuplicateCount: 2,
    },
    {
      accountId: accountId(5),
      accountName: "Gotówka w portfelu",
      status: "missing",
      amountMinor: null,
      computed: null,
      difference: null,
      differenceKept: false,
      possibleDuplicateCount: 0,
    },
    {
      accountId: accountId(6),
      accountName: "Karta kredytowa",
      status: "manual",
      amountMinor: -125000n,
      computed: null,
      difference: null,
      differenceKept: false,
      possibleDuplicateCount: 0,
    },
    {
      accountId: accountId(7),
      accountName: "Oszczędności osoby A z długą nazwą, która na telefonie się zawija",
      status: "manual",
      amountMinor: 1200000n,
      computed: { amountMinor: 1150000n, fromMonth: "2026-02" },
      difference: 50000n,
      differenceKept: false,
      possibleDuplicateCount: 0,
    },
  ],
  total: 2172940n,
  missingCount: 1,
  computedCount: 1,
  unresolvedDifferenceCount: 1,
};

const emptyOpeningBalances: OpeningBalancesSummary = {
  accounts: [],
  total: 0n,
  missingCount: 0,
  computedCount: 0,
  unresolvedDifferenceCount: 0,
};

// Made-up groups of a move: transactions of "Dom" (approved, to review, one
// with its own scope and person) and of "bank 1", all in PLN; then the same
// with transactions in EUR, which cannot be moved together.
const sampleMoveGroups: MoveGroup[] = [
  {
    accountId: accountId(4),
    currency: "PLN",
    accountScope: "personal",
    accountPersonId: personId(4),
    ownScope: false,
    ownPerson: false,
    approved: true,
    count: 9,
  },
  {
    accountId: accountId(4),
    currency: "PLN",
    accountScope: "personal",
    accountPersonId: personId(4),
    ownScope: false,
    ownPerson: false,
    approved: false,
    count: 2,
  },
  {
    accountId: accountId(4),
    currency: "PLN",
    accountScope: "personal",
    accountPersonId: personId(4),
    ownScope: true,
    ownPerson: true,
    approved: true,
    count: 1,
  },
  {
    accountId: accountId(1),
    currency: "PLN",
    accountScope: "personal",
    accountPersonId: personId(1),
    ownScope: false,
    ownPerson: false,
    approved: true,
    count: 3,
  },
];
const sampleMixedMoveGroups: MoveGroup[] = [
  ...sampleMoveGroups,
  {
    accountId: accountId(2),
    currency: "EUR",
    accountScope: "business",
    accountPersonId: personId(1),
    ownScope: false,
    ownPerson: false,
    approved: true,
    count: 4,
  },
];
const sampleMoveTargets = sampleAccounts.filter((account) => account.currency === "PLN");

// Made-up merges of "Dom": the accounts it can go into (the other accounts in
// PLN), and previews of a merge into a business account of another person,
// which changes the totals, and into an account of the same scope where both
// accounts have opening balances: summed in two months, deleted in one.
const sampleMergeSource = sampleAccounts[3];
const sampleMergeTargets = sampleMoveTargets.filter(
  (account) => account.id !== sampleMergeSource.id,
);
const mergeSide = (account: AccountListItem) => ({
  id: account.id,
  name: account.name,
  currency: account.currency,
  reportingScope: account.reportingScope,
  personId: account.personId,
  personName: account.personName,
});
const sampleMergeIntoOtherScope: AccountMergePreview = {
  ok: true,
  source: mergeSide(sampleMergeSource),
  target: mergeSide(sampleAccounts[2]),
  counts: {
    transactions: 42,
    approved: 30,
    scopeChanges: 38,
    approvedScopeChanges: 27,
    personChanges: 40,
    openingBalancesSummed: 0,
    openingBalancesDropped: 0,
    fixedPlanTerms: 0,
    classificationRules: 0,
  },
};
const sampleMergeIntoSameScope: AccountMergePreview = {
  ok: true,
  source: mergeSide(sampleMergeSource),
  target: mergeSide(sampleAccounts[0]),
  counts: {
    transactions: 12,
    approved: 8,
    scopeChanges: 0,
    approvedScopeChanges: 0,
    personChanges: 11,
    openingBalancesSummed: 2,
    openingBalancesDropped: 1,
    fixedPlanTerms: 0,
    classificationRules: 0,
  },
};

// Made-up counts for the edit page: an account with transactions, two of them
// with their scope set by hand, and an account nothing points at.
const sampleUsedAccountImpact: AccountEditImpact = {
  transactions: 12,
  openingBalances: 0,
  fixedPlanTerms: 0,
  followingScope: 10,
  followingPerson: 12,
  references: 13,
};
const sampleEmptyAccountImpact: AccountEditImpact = {
  transactions: 0,
  openingBalances: 0,
  fixedPlanTerms: 0,
  followingScope: 0,
  followingPerson: 0,
  references: 0,
};

const categoryId = (n: number) =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`);

// Made-up categories: every kind, a labeled root, a root without
// subcategories, a long name that has to wrap, and the built-in refunds.
const sampleTree: CategoryTreeRoot[] = [
  {
    id: categoryId(1),
    name: "Kategoria A",
    kind: "expense",
    type: "standard",
    builtinRole: null,
    children: [
      { id: categoryId(2), name: "Podkategoria 1", kind: "expense", type: "standard" },
      {
        id: categoryId(3),
        name: "Podkategoria z bardzo długą nazwą, która musi się zawinąć w wąskiej kolumnie",
        kind: "transfer",
        type: "standard",
      },
    ],
  },
  {
    id: categoryId(4),
    name: "Kategoria B",
    kind: "expense",
    type: "labeled",
    builtinRole: null,
    children: [],
  },
  {
    id: categoryId(5),
    name: "Kategoria C",
    kind: "income",
    type: "standard",
    builtinRole: null,
    children: [{ id: categoryId(6), name: "Podkategoria 2", kind: "income", type: "standard" }],
  },
  {
    id: categoryId(7),
    name: "Zwroty",
    kind: "income",
    type: "labeled",
    builtinRole: "refunds",
    children: [],
  },
];

/** The accounts a fixed item can plan its money on. */
const sampleFixedAccounts = sampleAccounts.map(({ id, name, currency }) => ({ id, name, currency }));

/** The categories of `sampleTree` an item of a budget can plan, with their labels. */
const sampleBudgetOptions = plannableCategoryOptions(sampleTree, sampleBudgetLabels);

/** What the form of a new fixed item needs. */
const sampleFixedForm = {
  options: sampleBudgetOptions,
  accounts: sampleFixedAccounts,
  today: SAMPLE_FIXED_TODAY,
};

// A made-up root with subcategories and its edit page, a subcategory and the
// labels of a labeled category.
const sampleRootCategory: CategoryDetails = {
  id: categoryId(1),
  parentId: null,
  name: "Kategoria A",
  kind: "expense",
  type: "standard",
  builtinRole: null,
  parent: null,
};
const sampleSubcategory: CategoryDetails = {
  id: categoryId(2),
  parentId: categoryId(1),
  name: "Podkategoria 1",
  kind: "expense",
  type: "standard",
  builtinRole: null,
  parent: { id: categoryId(1), name: "Kategoria A", kind: "expense", type: "standard" },
};
const sampleCategoryParent = { id: categoryId(1), name: "Kategoria A", kind: "expense" } as const;
const sampleCategoryImpact: CategoryEditImpact = {
  parts: 14,
  approvedTransactions: 9,
  mixedSplits: { income: 2, transfer: 2 },
  unlabeledParts: 14,
  unlabeledLabelParts: 0,
  otherLabelParts: 0,
  unlabeledPlanRows: 0,
  unlabeledLabelPlanRows: 0,
  otherLabelPlanRows: 0,
  planItems: { budgetItems: 0, fixedItems: 0 },
  children: 0,
  rules: 0,
  references: 15,
};
const sampleEmptyCategoryImpact: CategoryEditImpact = {
  parts: 0,
  approvedTransactions: 0,
  mixedSplits: {},
  unlabeledParts: 0,
  unlabeledLabelParts: 0,
  otherLabelParts: 0,
  unlabeledPlanRows: 0,
  unlabeledLabelPlanRows: 0,
  otherLabelPlanRows: 0,
  planItems: { budgetItems: 0, fixedItems: 0 },
  children: 0,
  rules: 0,
  references: 0,
};
/** A category planned in budgets and fixed items: a new kind concerns them. */
const samplePlannedCategoryImpact: CategoryEditImpact = {
  ...sampleCategoryImpact,
  unlabeledPlanRows: 4,
  planItems: { budgetItems: 3, fixedItems: 1 },
  references: 19,
};
const sampleLabelCategory = { id: categoryId(4), name: "Kategoria B" };
/** The labels a labeled category uses, the most used first, as its label field suggests them. */
const sampleLabelSuggestions = ["Etykieta 1", "Paliwo", "Etykieta 2", "Subskrypcja 1", "Etykieta 3"];

const sampleLabelGroups: CategoryLabelGroup[] = [
  { key: "etykieta 1", label: "Etykieta 1", parts: 3, planRows: 2 },
  { key: "etykieta 2", label: "Etykieta 2", parts: 1, planRows: 0 },
  // Planned in a budget, never spent: a label of the plan only.
  { key: "etykieta 5", label: "Etykieta 5", parts: 0, planRows: 1 },
  {
    key: "etykieta z bardzo długą nazwą, która musi się zawinąć w wąskiej kolumnie",
    label: "Etykieta z bardzo długą nazwą, która musi się zawinąć w wąskiej kolumnie",
    parts: 12,
    planRows: 0,
  },
];

// Made-up moves of "Podkategoria 1": under "Kategoria C", the only root that
// takes subcategories, and to the level of the roots.
const sampleMoveCategory = {
  id: categoryId(2),
  name: "Podkategoria 1",
  parentId: categoryId(1),
  path: "Kategoria A / Podkategoria 1",
};
const sampleMoveParents = [{ id: categoryId(5), label: "Kategoria C", blockedBy: [] }];
// The list of places of "Podkategoria 1" open, in the order of the tree: the
// labeled "Kategoria B" with every reason, "Kategoria C", which takes it, and
// a made-up "Kategoria D" with items of the plan only.
const sampleMoveListParents = [
  {
    id: categoryId(4),
    label: "Kategoria B",
    blockedBy: ["labeled", "has-parts", "has-plan-items"],
  },
  { id: categoryId(5), label: "Kategoria C", blockedBy: [] },
  { id: categoryId(8), label: "Kategoria D", blockedBy: ["has-plan-items"] },
] as const;
const sampleMoveCategoryDetails = {
  id: categoryId(2),
  name: "Podkategoria 1",
  kind: "expense",
  type: "standard",
} as const;

// Made-up merges: "Podkategoria 1" into the labeled "Kategoria B", which
// changes nothing of the kind but gives labels, and into "Podkategoria 2",
// an income category, which changes the totals.
const sampleCategoryMergeSource = {
  id: categoryId(2),
  name: "Podkategoria 1",
  type: "standard",
  path: "Kategoria A / Podkategoria 1",
} as const;
const sampleCategoryMergeTargets = [
  {
    id: categoryId(3),
    label:
      "Kategoria A / Podkategoria z bardzo długą nazwą, która musi się zawinąć w wąskiej kolumnie",
  },
  { id: categoryId(4), label: "Kategoria B" },
  { id: categoryId(6), label: "Kategoria C / Podkategoria 2" },
];
const sampleCategoryMergeSide = {
  ...sampleCategoryMergeSource,
  kind: "expense",
} as const;
const sampleCategoryMergeIntoLabeled: CategoryMergePreview = {
  ok: true,
  source: sampleCategoryMergeSide,
  target: {
    id: categoryId(4),
    name: "Kategoria B",
    kind: "expense",
    type: "labeled",
    path: "Kategoria B",
  },
  counts: {
    parts: 14,
    approvedTransactions: 9,
    labelsAssigned: 12,
    labelsUnified: 0,
    legacyResults: 3,
    budgetItems: 4,
    budgetItemsJoined: 1,
    fixedPlanTerms: 2,
    fixedPlanMatches: 1,
    classificationRules: 0,
    sourceKind: "expense",
    targetKind: "expense",
  },
  kindChange: null,
  labels: [{ from: null, to: "Podkategoria 1", parts: 12 }],
};
const sampleCategoryMergeKindChange: CategoryMergePreview = {
  ok: true,
  source: sampleCategoryMergeSide,
  target: {
    id: categoryId(6),
    name: "Podkategoria 2",
    kind: "income",
    type: "standard",
    path: "Kategoria C / Podkategoria 2",
  },
  counts: {
    parts: 14,
    approvedTransactions: 9,
    labelsAssigned: 0,
    labelsUnified: 0,
    legacyResults: 0,
    budgetItems: 0,
    budgetItemsJoined: 0,
    fixedPlanTerms: 0,
    fixedPlanMatches: 0,
    classificationRules: 0,
    sourceKind: "expense",
    targetKind: "income",
  },
  kindChange: { before: "expense", after: "income" },
  labels: [],
};

// Made-up filters: several set, one of them behind "more filters", and the
// "needs review" state.
const sampleFilters: TransactionFilters = {
  q: "sprawdzenia",
  from: "2026-03-01",
  to: "2026-03-31",
  category: categoryId(2),
  direction: "expense",
  scope: "personal",
  state: "needs_review",
};

// Made-up filters of a link from the category matrix: a labeled category and
// one of its labels, which has no field and shows above the form.
const sampleLabelFilters: TransactionFilters = {
  from: "2026-03-01",
  to: "2026-03-31",
  category: categoryId(4),
  label: "Etykieta 1",
  state: "approved",
};

// Made-up filters that no transaction matches, two behind "more filters".
const sampleNoMatchFilters: TransactionFilters = {
  account: accountId(4),
  duplicates: true,
  attention: "income-in-expense",
};

/** The approval form alone, in a card like the parts card it belongs to. */
function ClassificationSample(props: Parameters<typeof ClassificationFormPreview>[0]) {
  return (
    <Card>
      <CardContent>
        <ClassificationFormPreview {...props} />
      </CardContent>
    </Card>
  );
}

/** The split editor alone, in a card like the parts card it opens in. */
function SplitEditorSample(props: Parameters<typeof SplitEditorPreview>[0]) {
  return (
    <Card>
      <CardContent>
        <SplitEditorPreview {...props} />
      </CardContent>
    </Card>
  );
}

/** The list page below its header: the filters, then the list or its empty state. */
function FilteredList({ filters, children }: { filters: TransactionFilters; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <TransactionFiltersView
        filters={filters}
        accounts={sampleAccounts}
        people={samplePeople}
        categories={sampleTree}
        currencies={sampleCurrencies}
      />
      {children}
    </div>
  );
}

// Made-up filters of the history: one transaction, and a kind with a period
// that no entry matches.
const sampleHistoryTransactionFilters: HistoryFilters = {
  transactionId: sampleHistoryTransaction.id,
};
const sampleHistoryTransactionFound: HistoryTransactionLookup = {
  status: "found",
  transaction: sampleHistoryTransaction,
};
const sampleHistoryNoMatchFilters: HistoryFilters = {
  kind: "classification_assigned",
  from: "2026-02-01",
  to: "2026-02-28",
};

// Made-up filters of the cards: a batch, an account and a category.
const sampleHistoryBatchFilters: HistoryFilters = { batchId: sampleHistoryBatch.id };
const sampleHistoryAccountFilters: HistoryFilters = { subject: sampleHistoryAccount };
const sampleHistoryCategoryFilters: HistoryFilters = { subject: sampleHistoryCategory };
const sampleHistoryPersonFilters: HistoryFilters = { subject: sampleHistoryPerson };
const sampleHistoryFixedItemFilters: HistoryFilters = { subject: sampleHistoryFixedItem };
const sampleHistoryRuleFilters: HistoryFilters = { subject: sampleHistoryRule };
// An area and a source chosen in the form.
const sampleHistoryAreaFilters: HistoryFilters = { area: "migration", source: "migration" };
// Only filters of the cards, which no entry matches together.
const sampleHistoryCardsNoMatchFilters: HistoryFilters = {
  batchId: sampleHistoryBatch.id,
  subject: sampleHistoryAccount,
};

/** The history page below its header: the filters, then the list or its empty state. */
function FilteredHistory({
  filters,
  children,
  ...lookups
}: HistoryLookups & {
  filters: HistoryFilters;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4">
      <HistoryFiltersView
        filters={filters}
        categoryPaths={sampleHistoryCategoryPaths}
        {...lookups}
      />
      {children}
    </div>
  );
}

/** The card of one filter alone, as the page shows it above the form. */
function FilterCardSample(props: HistoryLookups & { filters: HistoryFilters }) {
  return <HistoryFilterCards categoryPaths={sampleHistoryCategoryPaths} {...props} />;
}

export default function KitchenSinkPage() {
  return (
    <>
      <PageHeader
        title="Stany komponentów"
        description="Wspólne komponenty i wszystkie widoki na motywie we wszystkich stanach, na wymyślonych danych."
        actions={
          <>
            <Button variant="outline">Działanie drugorzędne</Button>
            <Button>
              <Search aria-hidden="true" data-icon="inline-start" />
              Działanie główne
            </Button>
          </>
        }
      />

      <Section title="Przyciski">
        <div className="flex flex-wrap gap-3">
          <Button>Główny</Button>
          <Button variant="outline">Obrys</Button>
          <Button variant="secondary">Drugorzędny</Button>
          <Button variant="ghost">Bez tła</Button>
          <Button variant="destructive">Usuń</Button>
          <Button variant="link">Odnośnik</Button>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button disabled>Główny</Button>
          <Button variant="outline" disabled>
            Obrys
          </Button>
          <Button variant="secondary" disabled>
            Drugorzędny
          </Button>
          <Button variant="ghost" disabled>
            Bez tła
          </Button>
          <Button variant="destructive" disabled>
            Usuń
          </Button>
        </div>
      </Section>

      <Section title="Plakietki i kwoty">
        <div className="flex flex-wrap items-center gap-3">
          <StateBadge state="unclassified" />
          <StateBadge state="needs_review" />
          <StateBadge state="approved" />
          <PossibleDuplicateBadge />
        </div>
        <div className="flex flex-wrap gap-6">
          <Amount amountMinor={123456n} currency="PLN" />
          <Amount amountMinor={-123456n} currency="PLN" />
          <Amount amountMinor={0n} currency="EUR" />
        </div>
      </Section>

      <Section title="Pulpit miesiąca">
        <MonthOverviewView
          month="2026-03"
          currency="PLN"
          view="all"
          currencies={sampleCurrencies}
          totals={sampleMonthTotals}
          duplicateTransactions={2}
          refundCandidates={3}
          openingBalances={sampleOpeningBalances}
          bank={NO_BANK_ATTENTION}
          pendingSuggestions={0}
          ruleProblems={0}
          plan={sampleMonthPlan}
        />
      </Section>

      <Section title="Pulpit miesiąca — plan wspólny w ujęciu prywatnym">
        <MonthPlan plan={sampleSharedMonthPlan} month="2026-03" currency="PLN" />
      </Section>

      <Section title="Pulpit miesiąca — miesiąc bez transakcji">
        <MonthOverviewView
          month="2026-04"
          currency="EUR"
          view="business"
          currencies={sampleCurrencies}
          totals={emptyMonthTotals("business", "2026-04", "EUR")}
          duplicateTransactions={0}
          refundCandidates={0}
          openingBalances={emptyOpeningBalances}
          bank={NO_BANK_ATTENTION}
          pendingSuggestions={0}
          ruleProblems={0}
          plan={sampleNoMonthPlan}
        />
      </Section>

      <Section title="Brak kont — pulpit miesiąca i konta">
        <NoAccounts />
      </Section>

      <Section title="Pulpit miesiąca — ładowanie">
        <MonthOverviewSkeleton />
      </Section>

      <Section title="Raport roczny — rok miniony">
        <AnnualReportView
          report={sampleAnnualPast}
          currencies={sampleCurrencies}
          matrices={sampleMatricesPast}
          refundCandidates={7}
        />
      </Section>

      <Section title="Raport roczny — macierze kategorii rozwinięte">
        <div className="flex flex-col gap-6">
          <CategoryMatrixView
            matrix={sampleMatricesPast.expense}
            title={categoryMatrixTexts.expense.title}
            linkBase={{ year: "2025", currency: "PLN", view: "all" }}
            defaultExpanded
          />
          <CategoryMatrixView
            matrix={sampleMatricesPast.income}
            title={categoryMatrixTexts.income.title}
            linkBase={{ year: "2025", currency: "PLN", view: "all" }}
            defaultExpanded
          />
        </div>
      </Section>

      <Section title="Raport roczny — rok bieżący z miesiącami przyszłymi">
        <AnnualReportView
          report={sampleAnnualCurrent}
          currencies={sampleCurrencies}
          matrices={sampleMatricesCurrent}
          refundCandidates={0}
        />
      </Section>

      <Section title="Raport roczny — rok przyszły">
        <AnnualReportView
          report={sampleAnnualFuture}
          currencies={sampleCurrencies}
          matrices={sampleMatricesFuture}
          refundCandidates={0}
        />
      </Section>

      <Section title="Raport roczny — rok bez transakcji">
        <AnnualReportView
          report={sampleAnnualEmpty}
          currencies={sampleCurrencies}
          matrices={sampleMatricesEmpty}
          refundCandidates={0}
        />
      </Section>

      <Section title="Raport roczny — ładowanie">
        <AnnualReportSkeleton />
      </Section>

      <Section title="Lista transakcji">
        <FilteredList filters={{}}>
          <TransactionList
            items={sampleItems}
            total={54}
            page={1}
            pageCount={2}
            filters={{}}
            approvalOptions={sampleApprovalOptions}
            taxLabels={sampleTaxLabels}
          />
        </FilteredList>
      </Section>

      <Section title="Lista transakcji — zaznaczone wiersze">
        <TransactionList
          approvalOptions={sampleApprovalOptions}
          taxLabels={sampleTaxLabels}
          items={sampleItems}
          total={54}
          page={1}
          pageCount={2}
          filters={{}}
          selection={[sampleItems[0].id, sampleItems[2].id]}
        />
      </Section>

      <Section title="Lista transakcji — wszystkie z filtra, po przeniesieniu">
        <div className="flex flex-col gap-4">
          <MovedNotice moved={12} alreadyThere={2} accountName="bank 1" />
          <TransactionList
            approvalOptions={sampleApprovalOptions}
            taxLabels={sampleTaxLabels}
            items={sampleItems.slice(0, 2)}
            total={54}
            page={1}
            pageCount={2}
            filters={{}}
            selection="filter"
          />
        </div>
      </Section>

      <Section title="Lista transakcji — zatwierdzenie podpowiedzi z wiersza">
        <TransactionList
          approvalOptions={sampleApprovalOptions}
          taxLabels={sampleTaxLabels}
          items={sampleQuickApprovalItems}
          total={sampleQuickApprovalItems.length}
          page={1}
          pageCount={1}
          filters={{}}
        />
      </Section>

      <Section title="Lista transakcji — po zatwierdzeniu podpowiedzi z wiersza">
        <TransactionList
          approvalOptions={sampleApprovalOptions}
          taxLabels={sampleTaxLabels}
          items={sampleQuickApprovalItems.slice(1)}
          total={2}
          page={1}
          pageCount={1}
          filters={{}}
          quickApprovalNotice={{
            kind: "approved",
            rowName: quickApprovalTexts.rowName("Sklep 1 zakupy", "12.03.2026"),
          }}
        />
      </Section>

      <Section title="Lista transakcji — podpowiedź zmieniła się, wiersz został">
        <TransactionList
          approvalOptions={sampleApprovalOptions}
          taxLabels={sampleTaxLabels}
          items={sampleQuickApprovalItems.slice(0, 1)}
          total={1}
          page={1}
          pageCount={1}
          filters={{}}
          quickApprovalErrors={{
            [sampleQuickApprovalItems[0].id]: {
              status: "error",
              message: categorySuggestionErrors.targetChanged,
            },
          }}
        />
      </Section>

      <Section title="Lista transakcji — odmowa, wiersza już nie ma na liście">
        <TransactionList
          approvalOptions={sampleApprovalOptions}
          taxLabels={sampleTaxLabels}
          items={sampleQuickApprovalItems.slice(1, 2)}
          total={1}
          page={1}
          pageCount={1}
          filters={{}}
          quickApprovalNotice={{ kind: "refused", message: categorySuggestionErrors.notPending }}
        />
      </Section>

      <Section title="Lista transakcji — arkusz zatwierdzenia z wiersza">
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <State title="Bez kategorii, z podpowiedzią">
            <QuickPanelSample transaction={sampleQuickPanelSuggested} />
          </State>
          <State title="Do sprawdzenia, formularz z części">
            <QuickPanelSample transaction={sampleQuickPanelReview} />
          </State>
          <State title="Ze stałej pozycji">
            <QuickPanelSample transaction={sampleQuickPanelFixed} />
          </State>
          <State title="Brak etykiety w kategorii z etykietami">
            <QuickPanelSample
              transaction={sampleQuickPanelLabelError}
              initialState={approvalErrorState("approve-category", "label-required", "")}
            />
          </State>
        </div>
      </Section>

      <Section title="Przeniesienie na inne konto — wybrane konto">
        <MoveTransactionsFormPreview
          groups={sampleMoveGroups}
          targets={sampleMoveTargets}
          initialTarget={accountId(3)}
        />
      </Section>

      <Section title="Przeniesienie na inne konto — liczba się zmieniła, konto nie wybrane">
        <MoveTransactionsFormPreview
          groups={sampleMoveGroups}
          targets={sampleMoveTargets}
          state={moveErrorState("count-changed")}
        />
      </Section>

      <Section title="Przeniesienie na inne konto — wszystkie już na koncie">
        <MoveTransactionsFormPreview
          groups={sampleMoveGroups.slice(0, 1)}
          targets={sampleMoveTargets}
          initialTarget={accountId(4)}
        />
      </Section>

      <Section title="Przeniesienie na inne konto — konto spoza listy">
        <MoveTransactionsFormPreview
          groups={sampleMoveGroups}
          targets={sampleMoveTargets}
          state={moveErrorState("account-missing")}
        />
      </Section>

      <Section title="Przeniesienie na inne konto — różne waluty">
        <MixedCurrencies groups={sampleMixedMoveGroups} filters={{}} />
      </Section>

      <Section title="Przeniesienie na inne konto — brak transakcji">
        <NothingToMove backHref="/transactions" />
      </Section>

      <Section title="Przeniesienie na inne konto — ładowanie">
        <MoveConfirmationSkeleton />
      </Section>

      <Section title="Lista transakcji — filtry">
        <FilteredList filters={sampleFilters}>
          <TransactionList
            approvalOptions={sampleApprovalOptions}
            taxLabels={sampleTaxLabels}
            items={sampleItems.slice(1, 2)}
            total={1}
            page={1}
            pageCount={1}
            filters={sampleFilters}
          />
        </FilteredList>
      </Section>

      <Section title="Lista transakcji — filtr etykiety">
        <FilteredList filters={sampleLabelFilters}>
          <TransactionList
            approvalOptions={sampleApprovalOptions}
            taxLabels={sampleTaxLabels}
            items={sampleItems.slice(0, 1)}
            total={1}
            page={1}
            pageCount={1}
            filters={sampleLabelFilters}
          />
        </FilteredList>
      </Section>

      <Section title="Lista transakcji — ostatnia strona">
        <FilteredList filters={{}}>
          <TransactionList
            approvalOptions={sampleApprovalOptions}
            taxLabels={sampleTaxLabels}
            items={sampleItems.slice(0, 1)}
            total={51}
            page={2}
            pageCount={2}
            filters={{}}
          />
        </FilteredList>
      </Section>

      <Section title="Lista transakcji — brak wyników filtrów">
        <FilteredList filters={sampleNoMatchFilters}>
          <NoMatchingTransactions />
        </FilteredList>
      </Section>

      <Section title="Pusta lista">
        <NoTransactions />
      </Section>

      <Section title="Błąd konfiguracji">
        <DatabaseNotConfigured />
      </Section>

      <Section title="Błąd wczytywania">
        <PageError
          action={
            <Button variant="outline">
              <RotateCw aria-hidden="true" data-icon="inline-start" />
              Spróbuj ponownie
            </Button>
          }
        />
      </Section>

      <Section title="Ładowanie">
        <TransactionListSkeleton />
      </Section>

      <Section title="Logowanie">
        <div className="grid items-start gap-6 lg:grid-cols-3">
          <Card>
            <CardContent>
              <LoginFormPreview state={{}} pending={false} />
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <LoginFormPreview
                state={{ error: "Nieprawidłowa nazwa użytkownika lub hasło.", username: "osoba-a" }}
                pending={false}
              />
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <LoginFormPreview state={{ username: "osoba-a" }} pending />
            </CardContent>
          </Card>
        </div>
      </Section>

      <Section title="Szczegóły transakcji">
        <TransactionDetailsView
          transaction={sampleTransactionDetails}
          sourceTraceOpen
          classification={
            <ClassificationFormPreview
              transaction={sampleTransactionDetails}
              options={sampleApprovalOptions}
            />
          }
          settings={
            <TransactionSettingsFormPreview
              transaction={sampleTransactionDetails}
              accounts={sampleAccounts}
              people={samplePeople}
            />
          }
        />
      </Section>

      <Section title="Szczegóły transakcji — zatwierdzona">
        <TransactionDetailsView
          transaction={sampleApprovedTransactionDetails}
          sourceTraceOpen
          classification={
            <ClassificationFormPreview
              transaction={sampleApprovedTransactionDetails}
              options={sampleApprovalOptions}
            />
          }
          settings={
            <TransactionSettingsFormPreview
              transaction={sampleApprovedTransactionDetails}
              accounts={sampleAccounts}
              people={samplePeople}
            />
          }
        />
      </Section>

      <Section title="Ustawienia transakcji — zapisane">
        <TransactionSettingsFormPreview
          transaction={sampleApprovedTransactionDetails}
          accounts={sampleAccounts}
          people={samplePeople}
          state={settingsSavedState(false)}
        />
      </Section>

      <Section title="Ustawienia transakcji — komentarz za długi">
        <TransactionSettingsFormPreview
          transaction={sampleApprovedTransactionDetails}
          accounts={sampleAccounts}
          people={samplePeople}
          state={settingsErrorState(
            "comment-too-long",
            "Komentarz, który przekroczył limit znaków i wraca do pola, by go skrócić.",
          )}
        />
      </Section>

      <Section title="Ustawienia transakcji — konto w innej walucie">
        <TransactionSettingsFormPreview
          transaction={sampleApprovedTransactionDetails}
          accounts={sampleAccounts}
          people={samplePeople}
          state={settingsErrorState("currency-mismatch", "")}
        />
      </Section>

      <Section title="Ustawienia transakcji — transakcja zmieniła się w międzyczasie">
        <TransactionSettingsFormPreview
          transaction={sampleTransactionDetails}
          accounts={sampleAccounts}
          people={samplePeople}
          state={settingsErrorState("stale", sampleTransactionDetails.comment ?? "")}
        />
      </Section>

      <Section title="Szczegóły transakcji — wpisana ręcznie, ślad bez pól">
        <TransactionDetailsView
          transaction={sampleManualTransactionDetails}
          sourceTraceOpen
          classification={
            <ClassificationFormPreview
              transaction={sampleManualTransactionDetails}
              options={sampleApprovalOptions}
            />
          }
        />
      </Section>

      <Section title="Nowa transakcja — pusty formularz">
        <NewTransactionFormPreview
          accounts={sampleAccounts}
          options={sampleApprovalOptions}
          taxLabels={sampleTaxLabels}
          today={SAMPLE_TODAY}
        />
      </Section>

      <Section title="Nowa transakcja — z błędem kwoty">
        <NewTransactionFormPreview
          accounts={sampleAccounts}
          options={sampleApprovalOptions}
          taxLabels={sampleTaxLabels}
          today={SAMPLE_TODAY}
          initial={{ accountId: sampleAccounts[3].id }}
          state={newTransactionErrorState(
            "amount-too-precise",
            {
              bookingDate: SAMPLE_TODAY,
              amount: "45,505",
              description: "Wydatek gotówką",
              comment: "",
              label: "",
            },
            "PLN",
          )}
        />
      </Section>

      <Section title="Nowa transakcja — z kategorią z etykietą, bez etykiety">
        <NewTransactionFormPreview
          accounts={sampleAccounts}
          options={sampleApprovalOptions}
          taxLabels={sampleTaxLabels}
          today={SAMPLE_TODAY}
          initial={{
            accountId: sampleAccounts[3].id,
            fields: { direction: "income" },
            categoryId: SAMPLE_LABELED_CATEGORY,
          }}
          state={newTransactionErrorState("label-required", {
            bookingDate: SAMPLE_TODAY,
            amount: "120,00",
            description: "Wpływ gotówką",
            comment: "Komentarz do wpływu.",
            label: "",
          })}
        />
      </Section>

      <Section title="Nowa transakcja — z kategorią z etykietą">
        <NewTransactionFormPreview
          accounts={sampleAccounts}
          options={sampleApprovalOptions}
          taxLabels={sampleTaxLabels}
          today={SAMPLE_TODAY}
          initial={{
            accountId: sampleAccounts[3].id,
            fields: { amount: "45,50", description: "Wydatek gotówką" },
            categoryId: SAMPLE_LABELED_CATEGORY,
            label: "etykieta 1",
          }}
        />
      </Section>

      <Section title="Pole etykiety — podpowiedzi">
        {/* The suggestions open in the page under the field: all of them, as
            the field opens empty, narrowed by a fragment with the option of
            the arrow keys marked, and none for a new label. */}
        <div className="flex flex-wrap items-start gap-4">
          <LabelInputPreview labels={sampleLabelSuggestions} />
          <LabelInputPreview labels={sampleLabelSuggestions} text="ety" active={1} />
          <LabelInputPreview labels={sampleLabelSuggestions} text="nowa etykieta" />
        </div>
      </Section>

      <Section title="Nowa transakcja — bez kont">
        <NoAccountsForTransaction />
      </Section>

      <Section title="Szczegóły transakcji — dodana ręcznie">
        <TransactionDetailsView
          transaction={sampleAddedByHandTransactionDetails}
          classification={
            <ClassificationFormPreview
              transaction={sampleAddedByHandTransactionDetails}
              options={sampleApprovalOptions}
            />
          }
          settings={
            <TransactionSettingsFormPreview
              transaction={sampleAddedByHandTransactionDetails}
              accounts={sampleAccounts}
              people={samplePeople}
            />
          }
          deletion={<DeleteTransactionCardPreview transaction={sampleAddedByHandTransactionDetails} />}
        />
      </Section>

      <Section title="Ustawienia transakcji dodanej ręcznie — nowa kwota podzielonej">
        <TransactionSettingsFormPreview
          transaction={sampleAddedByHandTransactionDetails}
          accounts={sampleAccounts}
          people={samplePeople}
          state={settingsErrorState("split-amount-changed", "", {
            values: { bookingDate: "2026-03-14", amount: "50,00", description: "Wydatek gotówką" },
          })}
        />
      </Section>

      <Section title="Usuwanie transakcji — pytanie i błąd">
        <DeleteTransactionCardPreview
          transaction={sampleAddedByHandTransactionDetails}
          confirming
          state={deleteTransactionErrorState("stale")}
        />
      </Section>

      <Section title="Szczegóły transakcji — bez części">
        <TransactionDetailsView
          transaction={sampleBareTransactionDetails}
          classification={
            <ClassificationFormPreview
              transaction={sampleBareTransactionDetails}
              options={sampleApprovalOptions}
            />
          }
        />
      </Section>

      <Section title="Zatwierdzanie — do przeglądu, jedna część">
        <ClassificationSample
          transaction={sampleNeedsReviewClassification}
          options={sampleApprovalOptions}
        />
      </Section>

      <Section title="Zatwierdzanie — kategoria z etykietami, brak etykiety">
        <ClassificationSample
          transaction={sampleLabeledClassification}
          options={sampleApprovalOptions}
          kind="approve-category"
          state={approvalErrorState("approve-category", "label-required", "")}
        />
      </Section>

      <Section title="Zatwierdzanie — etykieta ze starej wersji za długa">
        <ClassificationSample
          transaction={sampleLongLabelClassification}
          options={sampleApprovalOptions}
        />
      </Section>

      <Section title="Zatwierdzanie — transakcja zmieniła się w międzyczasie">
        <ClassificationSample
          transaction={sampleNeedsReviewClassification}
          options={sampleApprovalOptions}
          kind="approve-parts"
          state={approvalErrorState("approve-parts", "stale")}
        />
      </Section>

      <Section title="Zatwierdzanie — zapisano">
        <ClassificationSample
          transaction={sampleApprovedTransactionDetails}
          options={sampleApprovalOptions}
          kind="approve-parts"
          state={approvalSavedState()}
        />
      </Section>

      <Section title="Zatwierdzanie — wysyłanie">
        <ClassificationSample
          transaction={sampleNeedsReviewClassification}
          options={sampleApprovalOptions}
          kind="approve-parts"
          pending
        />
      </Section>

      <Section title="Zatwierdzanie — podział, którego nie można zatwierdzić">
        <ClassificationSample
          transaction={sampleUnapprovableSplitClassification}
          options={sampleApprovalOptions}
        />
      </Section>

      <Section title="Cofanie zatwierdzenia — zatwierdzony podział">
        <ClassificationSample
          transaction={sampleApprovedSplitClassification}
          options={sampleApprovalOptions}
        />
      </Section>

      <Section title="Cofanie zatwierdzenia — nie można cofnąć">
        <ClassificationSample
          transaction={sampleUnwithdrawableClassification}
          options={sampleApprovalOptions}
        />
      </Section>

      <Section title="Cofanie zatwierdzenia — transakcja zmieniła się w międzyczasie">
        <ClassificationSample
          transaction={sampleApprovedTransactionDetails}
          options={sampleApprovalOptions}
          kind="withdraw-approval"
          state={approvalErrorState("withdraw-approval", "stale")}
        />
      </Section>

      <Section title="Cofanie zatwierdzenia — cofnięto">
        <ClassificationSample
          transaction={sampleNeedsReviewClassification}
          options={sampleApprovalOptions}
          kind="withdraw-approval"
          state={withdrawalSavedState()}
        />
      </Section>

      <Section title="Cofanie zatwierdzenia — wysyłanie">
        <ClassificationSample
          transaction={sampleApprovedTransactionDetails}
          options={sampleApprovalOptions}
          kind="withdraw-approval"
          pending
        />
      </Section>

      <Section title="Zatwierdzanie — klasa podpowiedziana z etykiety">
        <ClassificationSample
          transaction={sampleTaxLabelClassification}
          options={sampleApprovalOptions}
          taxLabels={sampleTaxLabels}
        />
      </Section>

      <Section title="Podział — zostało do podziału">
        <SplitEditorSample
          transaction={sampleSplitClassification}
          options={sampleApprovalOptions}
          rows={sampleSplitRows.remaining}
        />
      </Section>

      <Section title="Podział — cała kwota podzielona">
        <SplitEditorSample
          transaction={sampleSplitClassification}
          options={sampleApprovalOptions}
          rows={sampleSplitRows.complete}
        />
      </Section>

      <Section title="Podział — suma przekracza kwotę">
        <SplitEditorSample
          transaction={sampleSplitClassification}
          options={sampleApprovalOptions}
          rows={sampleSplitRows.exceeded}
        />
      </Section>

      <Section title="Podział — błędy przy częściach">
        <SplitEditorSample
          transaction={sampleSplitClassification}
          options={sampleApprovalOptions}
          rows={sampleSplitRows.missing}
          state={splitProblemsState(
            [
              { part: 0, field: "categoryId", reason: "category-missing" },
              { part: 1, field: "label", reason: "label-required" },
            ],
            "PLN",
          )}
        />
      </Section>

      <Section title="Podział — przychód z wydatkiem albo transfer">
        <SplitEditorSample
          transaction={sampleSplitClassification}
          options={sampleApprovalOptions}
          rows={sampleSplitRows.kindsMixed}
          state={splitProblemsState([{ reason: "kinds-mixed" }], "PLN")}
        />
      </Section>

      <Section title="Podział — wpływ w kategorii wydatku">
        <SplitEditorSample
          transaction={sampleSplitInflowClassification}
          options={sampleApprovalOptions}
          rows={sampleSplitRows.refund}
        />
      </Section>

      <Section title="Podział — jednakowe części">
        <SplitEditorSample
          transaction={sampleSplitClassification}
          options={sampleApprovalOptions}
          rows={sampleSplitRows.duplicates}
        />
      </Section>

      <Section title="Podział — zapisywanie">
        <SplitEditorSample
          transaction={sampleSplitClassification}
          options={sampleApprovalOptions}
          rows={sampleSplitRows.complete}
          pending
        />
      </Section>

      <Section title="Podział — bez zmian">
        <ClassificationSample
          transaction={sampleApprovedSplitClassification}
          options={sampleApprovalOptions}
          kind="save-split"
          state={splitSavedState("unchanged")}
        />
      </Section>

      <Section title="Podział — połączono części">
        <ClassificationSample
          transaction={sampleMergedClassification}
          options={sampleApprovalOptions}
          kind="save-split"
          state={splitSavedState("parts-merged")}
        />
      </Section>

      <Section title="Ładowanie szczegółów">
        <TransactionDetailsSkeleton />
      </Section>

      <Section title="Historia zmian">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleHistoryItems}
            total={57}
            page={1}
            pageCount={2}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — filtr transakcji">
        <FilteredHistory
          filters={sampleHistoryTransactionFilters}
          transaction={sampleHistoryTransactionFound}
        >
          <HistoryList
            items={sampleTransactionHistoryItems}
            total={sampleTransactionHistoryItems.length}
            page={1}
            pageCount={1}
            filters={sampleHistoryTransactionFilters}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — ostatnia strona">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleHistoryItems.slice(-1)}
            total={51}
            page={2}
            pageCount={2}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — brak wyników filtrów">
        <FilteredHistory filters={sampleHistoryNoMatchFilters}>
          <NoMatchingHistoryEntries filters={sampleHistoryNoMatchFilters} />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — transakcja bez wpisów">
        <FilteredHistory
          filters={sampleHistoryTransactionFilters}
          transaction={sampleHistoryTransactionFound}
        >
          <NoTransactionHistory />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — nieznana transakcja">
        <FilteredHistory
          filters={sampleHistoryTransactionFilters}
          transaction={{ status: "unknown" }}
        >
          <UnknownTransactionHistory />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — konta, kategorie i partie">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleSubjectHistoryItems}
            total={sampleSubjectHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — osoby">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={samplePersonHistoryItems}
            total={samplePersonHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — konta">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleAccountEntryHistoryItems}
            total={sampleAccountEntryHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — ustawienia transakcji">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleTransactionSettingsHistoryItems}
            total={sampleTransactionSettingsHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — transakcje dodane ręcznie">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleManualTransactionHistoryItems}
            total={sampleManualTransactionHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — pisownia etykiet">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleLabelSpellingsHistoryItems}
            total={sampleLabelSpellingsHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — drzewo kategorii i nazwy etykiet">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleCategoryHistoryItems}
            total={sampleCategoryHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — przeniesienie i scalenie kategorii">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleCategoryPlaceHistoryItems}
            total={sampleCategoryPlaceHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — salda otwarcia">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleOpeningBalanceHistoryItems}
            total={sampleOpeningBalanceHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — filtr partii">
        <FilteredHistory
          filters={sampleHistoryBatchFilters}
          batch={{ status: "found", size: sampleHistoryBatch.size }}
        >
          <HistoryList
            items={sampleBatchHistoryItems}
            total={sampleBatchHistoryItems.length}
            page={1}
            pageCount={1}
            filters={sampleHistoryBatchFilters}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — filtr konta">
        <FilteredHistory
          filters={sampleHistoryAccountFilters}
          subject={{ kind: "account", status: "found", name: "bank 1" }}
        >
          <HistoryList
            items={[sampleAccountHistoryItem]}
            total={1}
            page={1}
            pageCount={1}
            filters={sampleHistoryAccountFilters}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — karty filtrów">
        <div className="flex flex-col gap-4">
          <FilterCardSample
            filters={sampleHistoryBatchFilters}
            batch={{ status: "found", size: 1 }}
          />
          <FilterCardSample
            filters={sampleHistoryBatchFilters}
            batch={{ status: "found", size: 3 }}
          />
          <FilterCardSample
            filters={sampleHistoryBatchFilters}
            batch={{ status: "found", size: 5 }}
          />
          <FilterCardSample filters={sampleHistoryBatchFilters} batch={{ status: "unknown" }} />
          <FilterCardSample
            filters={sampleHistoryAccountFilters}
            subject={{ kind: "account", status: "found", name: "bank 1" }}
          />
          <FilterCardSample
            filters={sampleHistoryAccountFilters}
            subject={{ kind: "account", status: "deleted" }}
          />
          <FilterCardSample
            filters={sampleHistoryAccountFilters}
            subject={{ kind: "account", status: "unknown" }}
          />
          <FilterCardSample
            filters={sampleHistoryCategoryFilters}
            subject={{ kind: "category", status: "found" }}
          />
          <FilterCardSample
            filters={sampleHistoryCategoryFilters}
            subject={{ kind: "category", status: "deleted" }}
          />
          <FilterCardSample
            filters={sampleHistoryCategoryFilters}
            subject={{ kind: "category", status: "unknown" }}
          />
          <FilterCardSample
            filters={sampleHistoryPersonFilters}
            subject={{ kind: "person", status: "found", name: "osoba A" }}
          />
          <FilterCardSample
            filters={sampleHistoryPersonFilters}
            subject={{ kind: "person", status: "deleted" }}
          />
          <FilterCardSample
            filters={sampleHistoryPersonFilters}
            subject={{ kind: "person", status: "unknown" }}
          />
        </div>
      </Section>

      <Section title="Historia zmian — obszar i źródło">
        <FilteredHistory filters={sampleHistoryAreaFilters}>
          <HistoryList
            items={sampleHistoryItems.filter((item) => item.kind === "legacy_data_migrated")}
            total={1}
            page={1}
            pageCount={1}
            filters={sampleHistoryAreaFilters}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — pole Operacja">
        {/* The list open under the field: as it opens on a chosen kind, after
            typing a fragment, and with nothing found. */}
        <div className="flex flex-wrap items-start gap-4">
          <HistoryOperationListPreview value={{ kind: "classification_approved" }} />
          <HistoryOperationListPreview search="twierdz" />
          <HistoryOperationListPreview search="saldo" />
        </div>
      </Section>

      <Section title="Historia zmian — konto bez wpisów">
        <FilteredHistory
          filters={sampleHistoryAccountFilters}
          subject={{ kind: "account", status: "found", name: "bank 1" }}
        >
          <NoSubjectHistory kind="account" />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — kategoria bez wpisów">
        <FilteredHistory
          filters={sampleHistoryCategoryFilters}
          subject={{ kind: "category", status: "found" }}
        >
          <NoSubjectHistory kind="category" />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — osoba bez wpisów">
        <FilteredHistory
          filters={sampleHistoryPersonFilters}
          subject={{ kind: "person", status: "found", name: "osoba A" }}
        >
          <NoSubjectHistory kind="person" />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — nieznana partia">
        <FilteredHistory filters={sampleHistoryBatchFilters} batch={{ status: "unknown" }}>
          <UnknownBatchHistory />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — nieznane konto">
        <FilteredHistory
          filters={sampleHistoryAccountFilters}
          subject={{ kind: "account", status: "unknown" }}
        >
          <UnknownSubjectHistory kind="account" />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — nieznana kategoria">
        <FilteredHistory
          filters={sampleHistoryCategoryFilters}
          subject={{ kind: "category", status: "unknown" }}
        >
          <UnknownSubjectHistory kind="category" />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — nieznana osoba">
        <FilteredHistory
          filters={sampleHistoryPersonFilters}
          subject={{ kind: "person", status: "unknown" }}
        >
          <UnknownSubjectHistory kind="person" />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — brak wyników przy filtrach z kart">
        <FilteredHistory
          filters={sampleHistoryCardsNoMatchFilters}
          batch={{ status: "found", size: sampleHistoryBatch.size }}
          subject={{ kind: "account", status: "found", name: "bank 1" }}
        >
          <NoMatchingHistoryEntries filters={sampleHistoryCardsNoMatchFilters} />
        </FilteredHistory>
      </Section>

      <Section title="Pusta historia">
        <NoHistoryEntries />
      </Section>

      <Section title="Historia zmian — ładowanie">
        <HistoryListSkeleton />
      </Section>

      <Section title="Osoby">
        <div className="flex flex-col gap-6">
          <AddPersonFormPreview state={initialPersonActionState} />
          <PeopleList people={samplePeople} />
        </div>
      </Section>

      <Section title="Dodawanie osoby — zapisano i błąd nazwy">
        <div className="flex flex-col gap-6">
          <AddPersonFormPreview state={personCreatedState("osoba D")} />
          <AddPersonFormPreview state={personErrorState("name-taken", "OSOBA A")} />
        </div>
      </Section>

      <Section title="Brak osób">
        <NoPeople />
      </Section>

      <Section title="Ładowanie osób">
        <PeopleListSkeleton />
      </Section>

      <Section title="Edycja osoby z kontami — usunięcie wyłączone">
        <EditPersonFormsPreview person={samplePeople[0]} />
      </Section>

      <Section title="Edycja osoby bez kont — błąd nazwy i odmowa usunięcia">
        <EditPersonFormsPreview
          person={samplePeople[2]}
          renameState={personErrorState("name-required", "")}
          deleteState={personErrorState("in-use")}
        />
      </Section>

      <Section title="Lista kont">
        <AccountList accounts={sampleAccounts} />
      </Section>

      <Section title="Ładowanie kont">
        <AccountListSkeleton />
      </Section>

      <Section title="Nowe konto">
        <NewAccountFormPreview people={samplePeople} />
      </Section>

      <Section title="Nowe konto — błąd waluty">
        <NewAccountFormPreview
          people={samplePeople}
          state={accountErrorState("currency-invalid", { name: "gotówka 2", currency: "ZL" })}
        />
      </Section>

      <Section title="Edycja konta z transakcjami — waluta zablokowana, usunięcie wyłączone">
        <EditAccountFormsPreview
          account={sampleAccounts[0]}
          impact={sampleUsedAccountImpact}
          people={samplePeople}
        />
      </Section>

      <Section title="Edycja konta bez transakcji — błąd nazwy i potwierdzenie usunięcia">
        <EditAccountFormsPreview
          account={sampleAccounts[3]}
          impact={sampleEmptyAccountImpact}
          people={samplePeople}
          editState={accountErrorState("name-required", { name: "", currency: "PLN" })}
          confirmingDelete
        />
      </Section>

      <Section title="Edycja konta — odmowa usunięcia">
        <EditAccountFormsPreview
          account={sampleAccounts[2]}
          impact={sampleEmptyAccountImpact}
          people={samplePeople}
          deleteState={accountErrorState("in-use")}
        />
      </Section>

      <Section title="Ładowanie konta">
        <AccountFormSkeleton withDelete />
      </Section>

      <Section title="Scalanie kont — wybór konta">
        <AccountMergeFormPreview
          source={sampleMergeSource}
          targets={sampleMergeTargets}
          chosenId={null}
          preview={null}
        />
      </Section>

      <Section title="Scalanie kont — podgląd, inny zakres i osoba">
        <AccountMergeFormPreview
          source={sampleMergeSource}
          targets={sampleMergeTargets}
          chosenId={sampleAccounts[2].id}
          preview={sampleMergeIntoOtherScope}
        />
      </Section>

      <Section title="Scalanie kont — salda otwarcia, liczby zmieniły się od podglądu">
        <AccountMergeFormPreview
          source={sampleMergeSource}
          targets={sampleMergeTargets}
          chosenId={sampleAccounts[0].id}
          preview={sampleMergeIntoSameScope}
          state={mergeErrorState("count-changed")}
        />
      </Section>

      <Section title="Scalanie kont — konto w innej walucie">
        <AccountMergeFormPreview
          source={sampleMergeSource}
          targets={sampleMergeTargets}
          chosenId={sampleAccounts[1].id}
          preview={{ ok: false, reason: "currency-mismatch" }}
        />
      </Section>

      <Section title="Scalanie kont — brak kont tej samej waluty">
        <NoMergeTargets source={sampleAccounts[1]} />
      </Section>

      <Section title="Scalanie kont — ładowanie">
        <AccountMergeSkeleton />
      </Section>

      <Section title="Drzewo kategorii">
        <CategoryTree tree={sampleTree} preview />
      </Section>

      <Section title="Drzewo kategorii — podpowiedzi po zmianie kategorii">
        <CategorySuggestionsNoticeView
          notice={{
            status: "counted",
            created: 2,
            replaced: 1,
            conflicts: 1,
            withdrawn: 3,
            modelQueued: 2,
          }}
          modelWaiting={3}
        />
        <CategorySuggestionsNoticeView
          notice={{
            status: "counted",
            created: 0,
            replaced: 0,
            conflicts: 2,
            withdrawn: 5,
            modelQueued: 0,
          }}
          modelWaiting={1}
        />
        <CategorySuggestionsNoticeView
          notice={{
            status: "counted",
            created: 0,
            replaced: 0,
            conflicts: 0,
            withdrawn: 0,
            modelQueued: 0,
          }}
          modelWaiting={null}
        />
        <CategorySuggestionsNoticeView notice={{ status: "failed" }} modelWaiting={null} />
      </Section>

      <Section title="Brak kategorii">
        <NoCategories />
      </Section>

      <Section title="Ładowanie kategorii">
        <CategoryTreeSkeleton />
      </Section>

      <Section title="Kolejność kategorii — jedyna w grupie, błąd">
        <div className="flex flex-wrap items-start gap-6">
          <CategoryOrderButtonsPreview id={categoryId(2)} name="Podkategoria 1" first last />
          <CategoryOrderButtonsPreview
            id={categoryId(3)}
            name="Podkategoria 2"
            first
            last={false}
            state={{ status: "error", message: CATEGORY_NOT_FOUND_MESSAGE }}
          />
        </div>
      </Section>

      <Section title="Nowa kategoria główna">
        <NewCategoryFormPreview parent={null} />
      </Section>

      <Section title="Nowa podkategoria — błąd nazwy">
        <NewCategoryFormPreview
          parent={{ ...sampleCategoryParent, problem: null }}
          state={categoryErrorState("name-taken", { name: "Podkategoria 1", labeled: false })}
        />
      </Section>

      <Section title="Nowa podkategoria — kategoria z transakcjami">
        <NewCategoryFormPreview
          parent={{ ...sampleCategoryParent, problem: CATEGORY_PARENT_HAS_PARTS_MESSAGE }}
        />
      </Section>

      <Section title="Nowa podkategoria — kategoria z pozycjami planu">
        <NewCategoryFormPreview
          parent={{
            ...sampleCategoryParent,
            problem: parentHasPlanItemsText({ budgetItems: 3, fixedItems: 1 }),
          }}
        />
      </Section>

      <Section title="Edycja kategorii głównej — skutki zmiany rodzaju i włączenia etykiet">
        <EditCategoryFormsPreview category={sampleRootCategory} impact={sampleCategoryImpact} />
      </Section>

      <Section title="Edycja kategorii z etykietami — wyłączenie zablokowane, odmowa usunięcia">
        <EditCategoryFormsPreview
          category={{ ...sampleRootCategory, type: "labeled" }}
          impact={{ ...sampleCategoryImpact, unlabeledParts: 0, otherLabelParts: 2 }}
          deleteState={categoryErrorState("in-use")}
        />
      </Section>

      <Section title="Edycja kategorii — zmiana rodzaju dotyczy pozycji planu">
        <EditCategoryFormsPreview
          category={sampleRootCategory}
          impact={samplePlannedCategoryImpact}
          chosenKind="transfer"
        />
      </Section>

      <Section title="Edycja kategorii z etykietami — odmowa wyłączenia przez pozycje planu">
        <EditCategoryFormsPreview
          category={{ ...sampleRootCategory, type: "labeled" }}
          impact={{
            ...samplePlannedCategoryImpact,
            unlabeledParts: 0,
            unlabeledPlanRows: 0,
            unlabeledLabelParts: 3,
            otherLabelPlanRows: 3,
          }}
          editState={categoryErrorState(
            {
              reason: "labels-in-use",
              parts: 0,
              references: [
                { table: "budget_items", rows: 2 },
                { table: "fixed_plan_item_terms", rows: 1 },
              ],
            },
            { name: "Kategoria A", labeled: false },
          )}
        />
      </Section>

      <Section title="Edycja kategorii wbudowanej">
        <EditCategoryFormsPreview
          category={{
            ...sampleRootCategory,
            name: "Zwroty",
            kind: "income",
            type: "labeled",
            builtinRole: "refunds",
          }}
          impact={{ ...sampleCategoryImpact, unlabeledParts: 0 }}
        />
      </Section>

      <Section title="Edycja podkategorii — błąd nazwy i potwierdzenie usunięcia">
        <EditCategoryFormsPreview
          category={sampleSubcategory}
          impact={sampleEmptyCategoryImpact}
          editState={categoryErrorState("name-required", { name: "", labeled: false })}
          confirmingDelete
        />
      </Section>

      <Section title="Edycja kategorii — odmowa etykiet">
        <EditCategoryFormsPreview
          category={sampleRootCategory}
          impact={sampleEmptyCategoryImpact}
          editState={categoryErrorState("labeled-has-children", {
            name: "Kategoria A",
            labeled: true,
          })}
        />
      </Section>

      <Section title="Ładowanie kategorii — formularz">
        <CategoryFormSkeleton withDelete />
      </Section>

      <Section title="Etykiety kategorii">
        <CategoryLabelsPreview
          category={sampleLabelCategory}
          labels={sampleLabelGroups}
          selectedKey={null}
          to={null}
          preview={null}
        />
      </Section>

      <Section title="Etykiety — zmiana nazwy, podgląd">
        <CategoryLabelsPreview
          category={sampleLabelCategory}
          labels={sampleLabelGroups}
          selectedKey="etykieta 1"
          to="Etykieta 4"
          preview={{
            ok: true,
            from: sampleLabelGroups[0],
            to: "Etykieta 4",
            joined: null,
            references: [
              { table: "budget_items", rows: 2 },
              { table: "fixed_plan_item_terms", rows: 0 },
              { table: "fixed_plan_matches", rows: 0 },
            ],
          }}
        />
      </Section>

      <Section title="Etykiety — połączenie z inną etykietą, lista się zmieniła">
        <CategoryLabelsPreview
          category={sampleLabelCategory}
          labels={sampleLabelGroups}
          selectedKey="etykieta 1"
          to="etykieta 2"
          preview={{
            ok: true,
            from: sampleLabelGroups[0],
            to: "Etykieta 2",
            joined: sampleLabelGroups[1],
            references: [],
          }}
          state={renameLabelErrorState("stale")}
        />
      </Section>

      <Section title="Etykiety — ta sama nazwa">
        <CategoryLabelsPreview
          category={sampleLabelCategory}
          labels={sampleLabelGroups}
          selectedKey="etykieta 2"
          to="Etykieta 2"
          preview={{ ok: false, reason: "unchanged" }}
        />
      </Section>

      <Section title="Etykiety — kategoria bez etykiet">
        <CategoryWithoutLabels category={sampleLabelCategory} />
      </Section>

      <Section title="Ładowanie etykiet">
        <CategoryLabelsSkeleton />
      </Section>

      <Section title="Przenoszenie kategorii — wybór miejsca">
        <CategoryMoveFormPreview
          source={sampleMoveCategory}
          parents={sampleMoveParents}
          chosen={null}
          preview={null}
        />
      </Section>

      <Section title="Przenoszenie kategorii — podgląd na poziom główny">
        <CategoryMoveFormPreview
          source={sampleMoveCategory}
          parents={sampleMoveParents}
          chosen=""
          preview={{
            ok: true,
            category: sampleMoveCategoryDetails,
            from: { id: categoryId(1), name: "Kategoria A" },
            to: null,
          }}
        />
      </Section>

      <Section title="Przenoszenie kategorii — podgląd pod kategorię, nazwa zajęta">
        <CategoryMoveFormPreview
          source={sampleMoveCategory}
          parents={sampleMoveParents}
          chosen={categoryId(5)}
          preview={{
            ok: true,
            category: sampleMoveCategoryDetails,
            from: { id: categoryId(1), name: "Kategoria A" },
            to: { id: categoryId(5), name: "Kategoria C" },
          }}
          state={categoryMoveErrorState("name-taken")}
        />
      </Section>

      <Section title="Przenoszenie kategorii — odmowa podglądu">
        <CategoryMoveFormPreview
          source={sampleMoveCategory}
          parents={sampleMoveParents}
          chosen={categoryId(5)}
          preview={{ ok: false, reason: "parent-has-parts" }}
        />
      </Section>

      <Section title="Przenoszenie kategorii — odmowa podglądu, pozycje planu">
        <CategoryMoveFormPreview
          source={sampleMoveCategory}
          parents={sampleMoveParents}
          chosen={categoryId(5)}
          preview={{ ok: false, reason: "parent-has-plan-items", budgetItems: 2, fixedItems: 0 }}
        />
      </Section>

      <Section title="Przenoszenie kategorii — lista miejsc z niedostępnymi">
        {/* The list open under the field of a subcategory: the roots that take
            no subcategory are listed muted, with their reasons, and never chosen. */}
        <CategoryMoveListPreview parents={sampleMoveListParents} />
      </Section>

      <Section title="Przenoszenie kategorii — nie można przenieść">
        <div className="flex flex-col gap-4">
          <CategoryNotMovable reason="builtin" />
          <CategoryNotMovable reason="has-children" />
          <CategoryNotMovable reason="no-places" />
        </div>
      </Section>

      <Section title="Przenoszenie kategorii — ładowanie">
        <CategoryPlaceSkeleton label="Ładowanie przenoszenia" />
      </Section>

      <Section title="Scalanie kategorii — wybór kategorii">
        <CategoryMergeFormPreview
          source={sampleCategoryMergeSource}
          targets={sampleCategoryMergeTargets}
          chosenId={null}
          preview={null}
        />
      </Section>

      <Section title="Scalanie kategorii — podgląd, etykiety z nazwy">
        <CategoryMergeFormPreview
          source={sampleCategoryMergeSource}
          targets={sampleCategoryMergeTargets}
          chosenId={categoryId(4)}
          preview={sampleCategoryMergeIntoLabeled}
        />
      </Section>

      <Section title="Scalanie kategorii — zmiana rodzaju, liczby zmieniły się od podglądu">
        <CategoryMergeFormPreview
          source={sampleCategoryMergeSource}
          targets={sampleCategoryMergeTargets}
          chosenId={categoryId(6)}
          preview={sampleCategoryMergeKindChange}
          state={categoryMergeErrorState("count-changed")}
        />
      </Section>

      <Section title="Scalanie kategorii — odmowa podglądu">
        <CategoryMergeFormPreview
          source={{ ...sampleCategoryMergeSource, type: "labeled" }}
          targets={sampleCategoryMergeTargets}
          chosenId={categoryId(6)}
          preview={{ ok: false, reason: "labeled-into-standard" }}
        />
      </Section>

      <Section title="Scalanie kategorii — nie można scalić">
        <div className="flex flex-col gap-4">
          <CategoryNotMergeable reason="has-children" />
          <CategoryNotMergeable reason="no-targets" />
        </div>
      </Section>

      <Section title="Scalanie kategorii — ładowanie">
        <CategoryPlaceSkeleton label="Ładowanie scalania" />
      </Section>

      <Section title="Banki — pośrednik nieskonfigurowany">
        <ProviderNotConfigured
          missing={["ENABLE_BANKING_APP_ID", "ENABLE_BANKING_KEY_FILE"]}
          invalid={["ENABLE_BANKING_REDIRECT_URL"]}
        />
      </Section>

      <Section title="Banki — brak połączeń">
        <div className="flex flex-col gap-6">
          <ConnectBankFormPreview banks={SAMPLE_BANKS} />
          <NoBankConnections />
        </div>
      </Section>

      <Section title="Banki — połączone banki, zgoda jednego wygasła">
        <div className="flex flex-col gap-6">
          <ConnectBankFormPreview banks={SAMPLE_BANKS.slice(2)} />
          <BankConnectionList
            connections={sampleBankConnections}
            now={SAMPLE_NOW}
            reconnectForm={reconnectPreview}
          />
        </div>
      </Section>

      <Section title="Banki — błąd listy banków">
        <div className="flex flex-col gap-6">
          <BankListError />
          <BankConnectionList
            connections={sampleBankConnections.slice(0, 1)}
            now={SAMPLE_NOW}
            reconnectForm={reconnectPreview}
          />
        </div>
      </Section>

      <Section title="Banki — bank nie potwierdził połączenia, bank już połączony">
        <div className="flex flex-col gap-6">
          <AuthorizationErrorAlert error="bank-denied" />
          <ConnectBankFormPreview
            banks={SAMPLE_BANKS.slice(2)}
            state={connectErrorState("bank-already-connected")}
          />
        </div>
      </Section>

      <Section title="Banki — łączenie w toku">
        <ConnectBankFormPreview banks={SAMPLE_BANKS} pending />
      </Section>

      <Section title="Banki — ładowanie">
        <BankConnectionsSkeleton />
      </Section>

      <Section title="Połączenie z bankiem — konta banku">
        <div className="flex flex-col gap-6">
          <ConnectionSummary connection={sampleBankConnection} now={SAMPLE_NOW} />
          <AccountMappingFormPreview accounts={sampleBankAccounts} targets={sampleMappingTargets} />
        </div>
      </Section>

      <Section title="Połączenie z bankiem — wymagane „Pobieraj od”">
        <AccountMappingFormPreview
          accounts={sampleBankAccounts.slice(1, 2)}
          targets={sampleMappingTargets}
          state={mappingErrorState("start-date-required", sampleBankAccounts[1].id, {
            [sampleBankAccounts[1].id]: { choice: MAPPING_DOM, fetchFrom: "" },
          })}
        />
      </Section>

      <Section title="Połączenie z bankiem — zapisano przypisanie, błąd zapisu, bank bez kont">
        <div className="flex flex-col gap-6">
          <AccountMappingFormPreview
            accounts={sampleBankAccounts.slice(0, 1)}
            targets={sampleMappingTargets}
            state={mappingSavedState(true)}
          />
          <AccountMappingFormPreview
            accounts={sampleBankAccounts.slice(0, 1)}
            targets={sampleMappingTargets}
            state={mappingErrorState("write-failed")}
          />
          <AccountMappingFormPreview accounts={[]} targets={sampleMappingTargets} />
        </div>
      </Section>

      <Section title="Połączenie z bankiem — ładowanie">
        <BankConnectionSkeleton />
      </Section>

      <Section title="Scalanie kont — oba konta pobierają operacje z banku">
        <AccountMergeFormPreview
          source={sampleMergeSource}
          targets={sampleMergeTargets}
          chosenId={sampleAccounts[2].id}
          preview={{ ok: false, reason: "bank-mapped-both" }}
        />
      </Section>

      <Section title="Scalanie kont — te same operacje z banku na obu kontach">
        <AccountMergeFormPreview
          source={sampleMergeSource}
          targets={sampleMergeTargets}
          chosenId={sampleAccounts[2].id}
          preview={{ ok: false, reason: "bank-entry-conflict" }}
        />
      </Section>

      <Section title="Historia zmian — połączenia z bankami">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleBankHistoryItems}
            total={sampleBankHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Banki — „Pobierz teraz” przy aktywnym połączeniu">
        <BankConnectionList
          connections={sampleBankConnections}
          now={SAMPLE_NOW}
          syncForm={(connection) => <SyncNowFormPreview bankName={connection.aspspName} />}
          reconnectForm={reconnectPreview}
        />
      </Section>

      <Section title="Banki — ostatnie pobranie, ostatni błąd i następne automatyczne pobranie">
        <BankConnectionList
          connections={sampleSyncStateConnections}
          now={SAMPLE_NOW}
          reconnectForm={reconnectPreview}
        />
      </Section>

      <Section title="Połączenie z bankiem — pobrano, z pominiętymi">
        <ConnectionSummary connection={sampleBankConnection} now={SAMPLE_NOW}>
          <SyncNowFormPreview
            bankName={sampleBankConnection.aspspName}
            state={{ status: "succeeded", counts: SAMPLE_SYNC_COUNTS, psuHeadersMissing: false }}
          />
        </ConnectionSummary>
      </Section>

      <Section title="Połączenie z bankiem — wyniki pobrania">
        <div className="flex flex-col gap-6">
          <SyncNowFormPreview
            bankName="bank 1"
            state={{ status: "succeeded", counts: SAMPLE_SYNC_COUNTS, psuHeadersMissing: true }}
          />
          <SyncNowFormPreview
            bankName="bank 1"
            state={{
              status: "succeeded",
              counts: { ...SAMPLE_SYNC_COUNTS, newSuggestions: null },
              psuHeadersMissing: false,
            }}
          />
          <SyncNowFormPreview
            bankName="bank 1"
            state={{
              status: "succeeded",
              counts: { ...SAMPLE_SYNC_COUNTS, inserted: 6, modelQueued: 3, modelMore: true },
              psuHeadersMissing: false,
            }}
          />
          <SyncNowFormPreview
            bankName="bank 1"
            state={{
              status: "succeeded",
              counts: { ...SAMPLE_SYNC_COUNTS, modelQueued: 1, modelMore: false },
              psuHeadersMissing: false,
            }}
          />
          <SyncNowFormPreview
            bankName="bank 1"
            state={{
              status: "rate_limited",
              nextAttemptAt: "2026-03-15T14:30:00.000Z",
              nextAttemptTomorrow: false,
            }}
          />
          <SyncNowFormPreview bankName="bank 1" state={{ status: "reconnect_required" }} />
          <SyncNowFormPreview bankName="bank 1" state={{ status: "running" }} />
          <SyncNowFormPreview
            bankName="bank 1"
            state={{ status: "conflict", accountName: "Konto osoby A" }}
          />
          <SyncNowFormPreview bankName="bank 1" state={{ status: "not_active" }} />
          <SyncNowFormPreview
            bankName="bank 1"
            state={{ status: "failed", errorCode: "service_unavailable" }}
          />
          <SyncNowFormPreview bankName="bank 1" state={syncErrorState("write-failed")} />
          <SyncNowFormPreview bankName="bank 1" pending />
        </div>
      </Section>

      <Section title="Połączenie z bankiem — ostatnie pobrania">
        <div className="flex flex-col gap-6">
          <SyncRunList runs={sampleSyncRuns} />
          <SyncRunList runs={[]} />
        </div>
      </Section>

      <Section title="Szczegóły transakcji — pobrana z banku">
        <TransactionDetailsView
          transaction={sampleBankTransactionDetails}
          sourceTraceOpen
          classification={
            <ClassificationFormPreview
              transaction={sampleBankTransactionDetails}
              options={sampleApprovalOptions}
            />
          }
        />
      </Section>

      <Section title="Połączenie z bankiem — operacje do decyzji">
        <div className="flex flex-col gap-6">
          <HeldRecordsPreview records={sampleHeldRecords} />
        </div>
      </Section>

      <Section title="Połączenie z bankiem — po decyzji i odmowy">
        <div className="flex flex-col gap-6">
          <HeldRecordsPreview
            records={[]}
            message={heldDecidedState("apply", { backToReview: true }).message}
          />
          <HeldRecordsPreview
            records={[]}
            message={
              heldDecidedState("apply", { monthChange: { from: "2026-02", to: "2026-03" } }).message
            }
          />
          <HeldRecordsPreview
            records={sampleHeldRecords.slice(1, 3)}
            message={heldDecidedState("replace", {}).message}
            states={{
              [sampleHeldRecords[2].id]: heldDecisionErrorState("stale"),
            }}
          />
          <HeldRecordsPreview
            records={[{ ...sampleHeldRecords[2], existing: null }]}
            states={{
              [sampleHeldRecords[2].id]: heldDecisionErrorState("manual-gone"),
            }}
          />
        </div>
      </Section>

      <Section title="Pulpit miesiąca — operacje z banku do decyzji">
        <MonthOverviewView
          month="2026-04"
          currency="PLN"
          view="all"
          currencies={sampleCurrencies}
          totals={emptyMonthTotals("all", "2026-04", "PLN")}
          duplicateTransactions={0}
          refundCandidates={0}
          openingBalances={emptyOpeningBalances}
          bank={{ heldRecords: 3, expiringConsents: 0, reconnectRequired: 0 }}
          pendingSuggestions={0}
          ruleProblems={0}
          plan={sampleQuietMonthPlan}
        />
      </Section>

      <Section title="Historia zmian — rozstrzygnięte operacje z banku">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleBankResolvedHistoryItems}
            total={sampleBankResolvedHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Połączenie z bankiem — usuwanie, pytanie w karcie">
        <div className="flex flex-col gap-6">
          <DisconnectCardPreview bankName="bank 1" status="active" />
          <DisconnectCardPreview bankName="bank 1" status="active" confirming />
          <DisconnectCardPreview
            bankName="bank 1"
            status="active"
            state={disconnectErrorState("running")}
          />
        </div>
      </Section>

      <Section title="Połączenie z bankiem — odwołanie zgody nie powiodło się">
        <div className="flex flex-col gap-6">
          <ConnectionSummary connection={sampleRevocationFailedConnection} now={SAMPLE_NOW} />
          <DisconnectCardPreview bankName="bank 1" status="revocation_failed" />
          <DisconnectCardPreview
            bankName="bank 1"
            status="revocation_failed"
            state={disconnectErrorState("revocation-failed-again")}
          />
          <DisconnectCardPreview bankName="bank 1" status="revocation_failed" pending />
        </div>
      </Section>

      <Section title="Banki — sekcja „Usunięte”">
        <div className="flex flex-col gap-6">
          <BankConnectionList
            connections={[
              {
                ...sampleBankConnections[1],
                status: "revocation_failed",
                lastErrorCode: "failed",
                nextSyncAt: null,
              },
            ]}
            now={SAMPLE_NOW}
            reconnectForm={reconnectPreview}
          />
          <DeletedBankConnections connections={sampleDeletedBankConnections} />
          <DeletedBankConnections connections={sampleDeletedBankConnections} open />
        </div>
      </Section>

      <Section title="Połączenie z bankiem — usunięte">
        <ConnectionSummary connection={sampleDeletedConnection} now={SAMPLE_NOW} />
      </Section>

      <Section title="Szczegóły transakcji — pobrana przez usunięte połączenie">
        <TransactionDetailsView
          transaction={sampleDeletedConnectionTransactionDetails}
          sourceTraceOpen
          classification={
            <ClassificationFormPreview
              transaction={sampleDeletedConnectionTransactionDetails}
              options={sampleApprovalOptions}
            />
          }
        />
      </Section>

      <Section title="Historia zmian — usunięte połączenia z bankami">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleBankRemovedHistoryItems}
            total={sampleBankRemovedHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Banki — zgoda wygasa wkrótce, połączenie wymaga ponownego połączenia">
        <div className="flex flex-col gap-6">
          <BankConnectionList
            connections={sampleConsentConnections}
            now={SAMPLE_NOW}
            syncForm={(connection) => <SyncNowFormPreview bankName={connection.aspspName} />}
            reconnectForm={reconnectPreview}
          />
          <BankConnectionList
            connections={sampleConsentConnections.slice(1)}
            now={SAMPLE_NOW}
            reconnectForm={(connection) => (
              <ReconnectFormPreview
                bankName={connection.aspspName}
                state={connectErrorState("connection-not-renewable")}
              />
            )}
          />
          <BankConnectionList
            connections={sampleConsentConnections.slice(1)}
            now={SAMPLE_NOW}
            reconnectForm={(connection) => (
              <ReconnectFormPreview bankName={connection.aspspName} pending />
            )}
          />
        </div>
      </Section>

      <Section title="Połączenie z bankiem — konto „Brak w banku” i nowe konto po ponownym połączeniu">
        <AccountMappingFormPreview
          accounts={[
            { ...sampleBankAccounts[1], missingInBank: true },
            { ...sampleBankAccounts[0], name: "konto 5", suggestion: null },
          ]}
          targets={sampleMappingTargets}
        />
      </Section>

      <Section title="Pulpit miesiąca — zgody banków">
        <MonthOverviewView
          month="2026-04"
          currency="PLN"
          view="all"
          currencies={sampleCurrencies}
          totals={emptyMonthTotals("all", "2026-04", "PLN")}
          duplicateTransactions={0}
          refundCandidates={0}
          openingBalances={emptyOpeningBalances}
          bank={{ heldRecords: 2, expiringConsents: 1, reconnectRequired: 1 }}
          pendingSuggestions={0}
          ruleProblems={0}
          plan={sampleQuietMonthPlan}
        />
      </Section>

      <Section title="Historia zmian — odnowiona zgoda banku">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleBankRenewedHistoryItems}
            total={sampleBankRenewedHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Połączenie z bankiem — saldo z banku, bez salda i saldo w innej walucie">
        <div className="flex flex-col gap-6">
          <ConnectionSummary connection={sampleBankConnection} now={SAMPLE_NOW}>
            <SyncNowFormPreview
              bankName={sampleBankConnection.aspspName}
              state={{
                status: "succeeded",
                counts: SAMPLE_BALANCE_SYNC_COUNTS,
                psuHeadersMissing: false,
                balanceWarnings: sampleBalanceWarnings,
              }}
            />
          </ConnectionSummary>
          <AccountMappingFormPreview
            accounts={sampleBalanceBankAccounts}
            targets={sampleMappingTargets}
          />
        </div>
      </Section>

      <Section title="Budżet — pula pełna, plan z wykonaniem, przekroczenie, poza planem i do poprawy">
        <BudgetView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          budget={sampleBudget}
          tree={sampleTree}
          pending={sampleBudgetPending}
          balances={samplePoolBalances}
          balancePreviews={{}}
        />
      </Section>

      <Section title="Budżet — pula zwinięta: tytuł, „Rozwiń” i „Do rozdzielenia” w nagłówku">
        <BudgetView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          budget={sampleBudget}
          tree={sampleTree}
          pending={sampleBudgetNothingPending}
          balances={samplePoolBalances}
          balancePreviews={{}}
          folds={{ folded: ["pool"], remember: false }}
        />
      </Section>

      <Section title="Budżet — salda kont w puli: bez salda, odmowa kwoty, zapisane, duplikaty, pytanie przed usunięciem i różnica do decyzji">
        <BudgetView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          budget={sampleBudget}
          tree={sampleTree}
          pending={sampleBudgetNothingPending}
          balances={samplePoolFormBalances}
          balancePreviews={samplePoolFormPreviews}
        />
      </Section>

      <Section title="Budżet — plan ze stałymi pozycjami: nad planem „Ukryj stałe pozycje pod wierszami”, pod wierszami ich wystąpienia, grupy kategorii głównych rozwinięte nazwą">
        <BudgetView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          budget={sampleBudgetWithFixed}
          tree={sampleTree}
          pending={sampleBudgetNothingPending}
          balances={samplePoolBalances}
          balancePreviews={{}}
        />
      </Section>

      <Section title="Budżet — grupa „Kategoria B” zwinięta z sumami w nagłówku, stałe pozycje pod wierszami ukryte („Pokaż stałe pozycje pod wierszami”), kwoty „Stałe” i „Ręcznie” zostają">
        <BudgetView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          budget={sampleBudgetWithFixed}
          tree={sampleTree}
          pending={sampleBudgetNothingPending}
          balances={samplePoolBalances}
          balancePreviews={{}}
          folds={{ folded: [rootFoldKey(categoryId(4)), "fixed"], remember: false }}
        />
      </Section>

      <Section title="Budżet — miesiąc bez planu z wykonaniem, wpływ na samej kategorii głównej (grupa bez nagłówka i bez zwijania), pula bez salda kont">
        <BudgetView
          month="2026-04"
          currency="PLN"
          currencies={sampleCurrencies}
          budget={sampleBudgetWithoutPlan}
          tree={sampleTree}
          pending={sampleBudgetNothingPending}
          balances={samplePoolMissingBalances}
          balancePreviews={{}}
        />
      </Section>

      <Section title="Budżet — miesiąc bez planu i bez wykonania, pula bez kont">
        <BudgetView
          month="2026-05"
          currency="EUR"
          currencies={sampleCurrencies}
          budget={sampleBudgetEmpty}
          tree={sampleTree}
          pending={sampleBudgetUnclassified}
          balances={samplePoolNoAccounts}
          balancePreviews={{}}
        />
      </Section>

      <Section title="Budżet — ładowanie">
        <BudgetSkeleton />
      </Section>

      <Section title="Budżet — edytor planu z podpowiedzią każdej pozycji (mediana z 12 miesięcy), także z etykietą i bez historii, pozycją z historii i pozycjami do poprawy, pula szkicu z polem salda konta bez salda">
        <BudgetView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          budget={sampleBudget}
          tree={sampleTree}
          pending={sampleBudgetNothingPending}
          balances={samplePoolEditorBalances}
          balancePreviews={{}}
          editor={{
            options: sampleBudgetOptions,
            previous: null,
            history: sampleBudgetHistory,
            preview: { editing: true },
          }}
        />
      </Section>

      <Section title="Budżet — edytor z pulą szkicu i podpowiedziami zwiniętymi: w nagłówku podpowiedzi metoda i okres, podpowiedzi pozycji zostają">
        <BudgetView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          budget={sampleBudget}
          tree={sampleTree}
          pending={sampleBudgetNothingPending}
          balances={samplePoolEditorBalances}
          balancePreviews={{}}
          editor={{
            options: sampleBudgetOptions,
            previous: null,
            history: sampleBudgetHistory,
            preview: { editing: true, suggestion: { method: "average", months: 6 } },
          }}
          folds={{ folded: ["pool", "suggestions"], remember: false }}
        />
      </Section>

      <Section title="Budżet — edytor z odmową przy polach, pozycja z etykietą jeszcze bez etykiety (bez podpowiedzi), pula szkicu z nierozstrzygniętą różnicą salda">
        <BudgetView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          budget={sampleBudget}
          tree={sampleTree}
          pending={sampleBudgetNothingPending}
          balances={samplePoolUnresolvedBalances}
          balancePreviews={{}}
          editor={{
            options: sampleBudgetOptions,
            previous: null,
            history: sampleBudgetHistory,
            preview: { editing: true, seeds: sampleRefusedDraft, state: sampleRefusedDraftState },
          }}
        />
      </Section>

      <Section title="Budżet — plan zmieniony w międzyczasie w innej karcie">
        <BudgetView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          budget={sampleBudget}
          tree={sampleTree}
          pending={sampleBudgetNothingPending}
          balances={samplePoolBalances}
          balancePreviews={{}}
          editor={{
            options: sampleBudgetOptions,
            previous: null,
            history: sampleBudgetHistory,
            preview: { editing: true, seeds: sampleRefusedDraft.slice(0, 1), state: sampleStaleState },
          }}
        />
      </Section>

      <Section title="Budżet — plan do edycji i miesiąc bez planu z „Skopiuj z…”">
        <div className="flex flex-col gap-10">
          <BudgetView
            month="2026-03"
            currency="PLN"
            currencies={sampleCurrencies}
            budget={sampleBudget}
            tree={sampleTree}
            pending={sampleBudgetNothingPending}
            balances={samplePoolBalances}
            balancePreviews={{}}
            editor={{
              options: sampleBudgetOptions,
              previous: null,
              history: sampleBudgetHistory,
              preview: {},
            }}
          />
          <BudgetView
            month="2026-04"
            currency="PLN"
            currencies={sampleCurrencies}
            budget={sampleBudgetWithoutPlan}
            tree={sampleTree}
            pending={sampleBudgetNothingPending}
            balances={samplePoolMissingBalances}
            balancePreviews={{}}
            editor={{
              options: sampleBudgetOptions,
              previous: { month: "2026-03", budget: sampleBudget },
              history: sampleBudgetHistory,
              preview: {},
            }}
          />
        </div>
      </Section>

      <Section title="Budżet — plan ze stałymi pozycjami po „Zastosuj do wszystkich” ze średniej z 3 miesięcy, z raportem pod przyciskiem, pula poniżej zera">
        <BudgetView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          budget={sampleBudgetWithFixed}
          tree={sampleTree}
          pending={sampleBudgetNothingPending}
          balances={samplePoolNegativeBalances}
          balancePreviews={{}}
          editor={{
            options: sampleBudgetOptions,
            previous: null,
            history: sampleBudgetHistory,
            preview: {
              editing: true,
              seeds: sampleAppliedDraft,
              suggestion: { method: "average", months: 3 },
              applyAllReport: sampleAppliedReport,
            },
          }}
        />
      </Section>

      <Section title="Budżet — pusty szkic po „Zastosuj do wszystkich”">
        <BudgetView
          month="2026-05"
          currency="EUR"
          currencies={sampleCurrencies}
          budget={sampleBudgetEmpty}
          tree={sampleTree}
          pending={sampleBudgetNothingPending}
          balances={samplePoolNoAccounts}
          balancePreviews={{}}
          editor={{
            options: sampleBudgetOptions,
            previous: null,
            history: sampleBudgetHistory,
            preview: { editing: true, applyAllReport: "empty" },
          }}
        />
      </Section>

      <Section title="Stałe pozycje — po terminie, wystąpienia miesiąca i lista aktywnych">
        <FixedItemsView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          overdue={sampleOverdueOccurrences}
          // Older ones left out, as after an item that started long ago.
          olderOverdue={3}
          occurrences={sampleMonthOccurrences}
          lists={sampleFixedItemLists}
          form={sampleFixedForm}
          preview={{
            occurrences: [
              undefined,
              undefined,
              undefined,
              undefined,
              { amount: "59,0,0", state: sampleOccurrenceRefused },
            ],
          }}
        />
      </Section>

      <Section title="Stałe pozycje — formularz nowej pozycji z odmową i lista zakończonych">
        <FixedItemsView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          overdue={[]}
          olderOverdue={0}
          occurrences={sampleMonthOccurrences.slice(0, 1)}
          lists={sampleFixedItemLists}
          form={sampleFixedForm}
          preview={{
            form: {
              open: true,
              state: sampleFixedItemRefused,
              values: { name: "Czynsz testowy", amount: "15,00,0", startDate: "2026-02-01" },
            },
            tab: "ended",
          }}
        />
      </Section>

      <Section title="Stałe pozycje — bez pozycji i bez wystąpień">
        <FixedItemsView
          month="2026-05"
          currency="EUR"
          currencies={sampleCurrencies}
          overdue={[]}
          olderOverdue={0}
          occurrences={[]}
          lists={sampleNoFixedItems}
          form={sampleFixedForm}
          preview={{}}
        />
      </Section>

      <Section title="Stałe pozycje — ładowanie">
        <FixedItemsSkeleton />
      </Section>

      <Section title="Stała pozycja — historia warunków, zmiana zapisana, bez usuwania">
        <FixedItemView
          item={sampleFixedItem}
          occurrences={sampleItemOccurrences}
          today={SAMPLE_FIXED_TODAY}
          options={sampleBudgetOptions}
          accounts={sampleFixedAccounts}
          preview={{ change: sampleFixedItemSaved }}
        />
      </Section>

      <Section title="Stała pozycja — od przyszłego miesiąca, z harmonogramem i pytaniem o usunięcie">
        <FixedItemView
          item={sampleNewFixedItem}
          occurrences={[]}
          today={SAMPLE_FIXED_TODAY}
          options={sampleBudgetOptions}
          accounts={sampleFixedAccounts}
          preview={{ confirmingDelete: true }}
        />
      </Section>

      <Section title="Stała pozycja — do poprawy, zmiana w międzyczasie w innej karcie">
        <FixedItemView
          item={sampleFixedItemToFix}
          occurrences={[]}
          today={SAMPLE_FIXED_TODAY}
          options={sampleBudgetOptions}
          accounts={sampleFixedAccounts}
          preview={{ change: sampleFixedItemStale }}
        />
      </Section>

      <Section title="Stała pozycja — ładowanie">
        <FixedItemSkeleton />
      </Section>

      <Section title="Historia zmian — zapisany plan miesiąca">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleBudgetSavedHistoryItems}
            total={sampleBudgetSavedHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Historia zmian — stałe pozycje">
        <FilteredHistory filters={{}}>
          <HistoryList
            items={sampleFixedItemHistoryItems}
            total={sampleFixedItemHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </FilteredHistory>
      </Section>

      <Section title="Stałe pozycje — transakcje do dopasowania (lista z „Inna…”)">
        <div className="max-w-md">
          <CandidateListPreview occurrence={sampleRentOccurrence} />
        </div>
      </Section>

      <Section title="Stałe pozycje — podpowiedź z odmową dopasowania">
        <FixedItemsView
          month="2026-03"
          currency="PLN"
          currencies={sampleCurrencies}
          overdue={[]}
          olderOverdue={0}
          occurrences={sampleMonthOccurrences.slice(0, 1)}
          lists={sampleNoFixedItems}
          form={sampleFixedForm}
          preview={{ occurrences: [{ matchState: sampleMatchRefused }] }}
        />
      </Section>

      <Section title="Szczegóły transakcji — zapłaciła stałą pozycję, podpowiedź kategorii">
        <TransactionDetailsView
          transaction={sampleMatchedTransactionDetails}
          classification={
            <ClassificationFormPreview
              transaction={sampleMatchedTransactionDetails}
              suggestion={sampleMatchedTransactionSuggestion}
              options={sampleApprovalOptions}
            />
          }
          fixedPlan={
            <MatchedItemCardPreview
              match={sampleTransactionFixedPlanMatch}
              transactionId={sampleMatchedTransactionDetails.id}
            />
          }
        />
      </Section>

      <Section title="Historia zmian — karty filtra stałej pozycji">
        <div className="flex flex-col gap-4">
          <FilterCardSample
            filters={sampleHistoryFixedItemFilters}
            subject={{ kind: "fixed_plan_item", status: "found", name: "Czynsz testowy" }}
          />
          <FilterCardSample
            filters={sampleHistoryFixedItemFilters}
            subject={{ kind: "fixed_plan_item", status: "deleted", removedName: "Subskrypcja" }}
          />
          <FilterCardSample
            filters={sampleHistoryFixedItemFilters}
            subject={{ kind: "fixed_plan_item", status: "unknown" }}
          />
          <NoSubjectHistory kind="fixed_plan_item" />
          <UnknownSubjectHistory kind="fixed_plan_item" />
        </div>
      </Section>

      <Section title="Czat">
        <State title="Pusta rozmowa">
          <ChatViewPreview turns={[]} />
        </State>
        <State title="Czeka w kolejce">
          <ChatViewPreview turns={sampleChatQueued} />
        </State>
        <State title="Model zajęty w tle">
          <ChatViewPreview turns={sampleChatBusy} />
        </State>
        <State title="W toku — zapytanie wykonane, odpowiedź się pisze">
          <ChatViewPreview turns={sampleChatInProgress} />
        </State>
        <State title="Sprawdzanie — kwoty odpowiedzi nie zgadzały się z wynikami, model ją poprawia">
          <ChatViewPreview turns={sampleChatChecking} />
        </State>
        <State title="Odpowiedź z tabelą zapytania i sumami miesiąca">
          <ChatViewPreview turns={sampleChatAnswered} draft="A w lutym?" />
        </State>
        <State title="Odpowiedź z uciętą tabelą">
          <ChatViewPreview turns={sampleChatTruncated} />
        </State>
        <State title="Błąd zapytania poprawiony przez model">
          <ChatViewPreview turns={sampleChatCorrected} />
        </State>
        <State title="Zapytania z rozwiniętym SQL">
          <ChatViewPreview turns={sampleChatCorrected} sqlOpen />
        </State>
        <State title="Liczba w odpowiedzi różna od wyników — ostrzeżenie">
          <ChatViewPreview turns={sampleChatAmountMismatch} />
        </State>
        <State title="Sumy dwóch miesięcy z wierszem „Razem”">
          <ChatViewPreview turns={sampleChatRange} />
        </State>
        <State title="Tabela szersza niż jej miejsce — wskazówka przewijania">
          <div className="max-w-xs">
            <ChatViewPreview turns={sampleChatRange} />
          </div>
        </State>
        <State title="Każdy błąd — przekroczony czas po zapytaniu, potem wszystkie kody">
          <ChatViewPreview turns={sampleChatFailed} />
          <div className="flex flex-col gap-3">
            {CHAT_ERROR_CODES.map((code) => (
              <ChatProblem key={code} problem={code} />
            ))}
            <ChatProblem problem="aborted" />
          </div>
        </State>
        <State title="Nie skonfigurowano">
          <ChatNotConfigured variables={["MODEL_BASE_URL", "MODEL_NAME", "CHAT_DATABASE_URL"]} />
        </State>
        <State title="Sesja wygasła">
          <ChatViewPreview turns={sampleChatSessionExpired} />
        </State>
      </Section>

      <Section title="Propozycje">
        <State title="Lista — brak otwartych propozycji">
          <ProposalListView items={[]} finished={false} />
        </State>
        <State title="Lista otwartych — jedna nieaktualna">
          <ProposalListView items={sampleOpenProposals} finished={false} />
        </State>
        <State title="Lista zakończonych">
          <ProposalListView items={sampleFinishedProposals} finished />
        </State>
        <State title="Lista zakończonych — starsze nie są pokazane">
          <ProposalListView items={sampleFinishedProposals} finished olderHidden />
        </State>
        <State title="Lista — brak zakończonych propozycji">
          <ProposalListView items={[]} finished />
        </State>
        <State title="Lista — ładowanie">
          <ProposalListSkeleton />
        </State>
        <State title="Propozycja aktualna">
          <ProposalDetailsView
            proposal={sampleCurrentProposal}
            decision={
              <ProposalDecisionPreview
                mode="current"
                approvedCount={sampleCurrentProposal.approvedCount}
                itemCount={sampleCurrentProposal.itemCount}
              />
            }
          />
        </State>
        <State title="Propozycja z zatwierdzonymi transakcjami — pole potwierdzenia">
          <ProposalDetailsView
            proposal={sampleProposalWithApproved}
            decision={
              <ProposalDecisionPreview
                mode="current"
                approvedCount={sampleProposalWithApproved.approvedCount}
                itemCount={sampleProposalWithApproved.itemCount}
              />
            }
          />
          <ProposalDecisionPreview
            mode="current"
            approvedCount={sampleProposalWithApproved.approvedCount}
            itemCount={sampleProposalWithApproved.itemCount}
            confirmed
          />
        </State>
        <State title="Propozycja nieaktualna — transakcja się zmieniła">
          <ProposalDetailsView
            proposal={sampleStaleItemsProposal}
            decision={
              <ProposalDecisionPreview
                mode="stale-items"
                approvedCount={sampleStaleItemsProposal.approvedCount}
                itemCount={sampleStaleItemsProposal.itemCount}
              />
            }
          />
        </State>
        <State title="Propozycja nieaktualna — kategoria się zmieniła">
          <ProposalDetailsView
            proposal={sampleStaleCategoryProposal}
            decision={
              <ProposalDecisionPreview
                mode="stale-category"
                approvedCount={sampleStaleCategoryProposal.approvedCount}
                itemCount={sampleStaleCategoryProposal.itemCount}
              />
            }
          />
        </State>
        <State title="Propozycja zatwierdzona — odnośnik do historii">
          <ProposalDetailsView proposal={sampleAppliedProposal} decision={null} />
        </State>
        <State title="Propozycja — ładowanie">
          <ProposalDetailsSkeleton />
        </State>
        <State title="Każda odmowa zatwierdzenia">
          <div className="flex flex-col gap-4">
            {APPLY_PROPOSAL_PROBLEMS.map((problem) => (
              <ProposalDecisionPreview
                key={problem}
                mode="current"
                approvedCount={0}
                itemCount={3}
                refused="apply"
                state={proposalErrorState("apply", problem)}
              />
            ))}
          </div>
        </State>
        <State title="Karta propozycji w czacie">
          <ChatViewPreview turns={sampleChatProposalTurn} />
        </State>
        <State title="Transakcja zatwierdzona z propozycji czatu">
          <TransactionDetailsView
            transaction={sampleApprovedTransactionDetails}
            chatApproval={sampleChatApproval}
          />
        </State>
        <State title="Menu z liczbą otwartych propozycji">
          <div className="w-62 rounded-lg bg-sidebar px-4 py-6 text-sidebar-foreground">
            <nav aria-label="Sekcje — podgląd">
              <NavLinks
                current="proposals"
                badges={{ "/proposals": <OpenProposalsBadge count={3} /> }}
              />
            </nav>
          </div>
        </State>
      </Section>

      <Section title="Reguły">
        <State title="Lista — brak reguł">
          <RuleList rules={[]} filter={{ problemOnly: false }} problems={0} />
        </State>
        <State title="Lista — reguła kontrahenta, z etykietą i zawężeniem, każdy sposób wzorca, odnośniki do propozycji z historii i do reguł do poprawy">
          <RuleList rules={sampleRules} filter={{ problemOnly: false }} problems={3} proposals={3} />
        </State>
        <State title="Lista — tylko do poprawy, każdy powód">
          <RuleList rules={sampleProblemRules} filter={{ problemOnly: true }} problems={3} />
        </State>
        <State title="Lista — reguły kategorii, potwierdzenie usunięcia">
          <RuleList
            rules={sampleRules.slice(2, 3)}
            filter={{ category: "Kategoria B / Podkategoria 1", problemOnly: false }}
            problems={0}
            confirmingId={sampleRules[2].id}
          />
        </State>
        <State title="Lista — filtr bez reguł">
          <RuleList rules={[]} filter={{ category: null, problemOnly: false }} problems={0} />
        </State>
        <State title="Stan modelu — wyłączony, źle ustawiony, bez odpowiedzi, ostatnia odpowiedź">
          <div className="flex flex-col gap-4">
            <ModelStatusLine status={{ state: "off" }} />
            <ModelStatusLine status={{ state: "misconfigured", variables: ["MODEL_NAME"] }} />
            <ModelStatusLine status={{ state: "on", lastAnswerOn: null, waiting: 1 }} />
            <ModelStatusLine status={{ state: "on", lastAnswerOn: "2026-03-15", waiting: 12 }} />
          </div>
        </State>
        <State title="Lista — ładowanie">
          <RulesSkeleton />
        </State>
        <State title="Propozycje z historii — z etykietą i klasą, wpływ, długi opis">
          <RuleProposalList proposals={sampleRuleProposals} />
        </State>
        <State title="Propozycje z historii — po przyjęciu propozycji, pusta lista">
          <RuleProposalList
            proposals={[]}
            notice={{ status: "accepted", created: 1, conflicts: 0 }}
          />
        </State>
        <State title="Propozycje z historii — podpowiedzi nie policzono">
          <RuleProposalList proposals={sampleRuleProposals.slice(1, 2)} notice={{ status: "suggestions-failed" }} />
        </State>
        <State title="Propozycje z historii — ładowanie">
          <RuleProposalsSkeleton />
        </State>
        <State title="Formularz — pusty">
          <RuleFormView
            options={sampleApprovalOptions}
            accounts={sampleRuleAccounts}
            state={{ status: "idle" }}
            preview={null}
            pending={null}
            send={null}
          />
        </State>
        <State title="Formularz — podgląd dopasowań">
          <RuleFormView
            options={sampleApprovalOptions}
            accounts={sampleRuleAccounts}
            state={{ status: "idle" }}
            preview={sampleRulePreview}
            pending={null}
            send={null}
          />
        </State>
        <State title="Formularz — podgląd bez dopasowań">
          <RuleFormView
            options={sampleApprovalOptions}
            accounts={sampleRuleAccounts}
            state={{ status: "idle" }}
            preview={sampleEmptyRulePreview}
            pending={null}
            send={null}
          />
        </State>
        <State title="Formularz — błędna składnia wyrażenia">
          <RuleFormView
            options={sampleApprovalOptions}
            accounts={sampleRuleAccounts}
            state={sampleRuleSyntaxError}
            preview={null}
            pending={null}
            send={null}
          />
        </State>
        <State title="Formularz — niebezpieczne wyrażenie">
          <RuleFormView
            options={sampleApprovalOptions}
            accounts={sampleRuleAccounts}
            state={sampleRuleUnsafeError}
            preview={null}
            pending={null}
            send={null}
          />
        </State>
        <State title="Formularz — brak etykiety w kategorii z etykietami">
          <RuleFormView
            options={sampleApprovalOptions}
            accounts={sampleRuleAccounts}
            state={sampleRuleLabelError(SAMPLE_LABELED_CATEGORY)}
            preview={null}
            pending={null}
            send={null}
          />
        </State>
        <State title="Formularz — wypełniony z transakcji, z ostrzeżeniem o innym celu">
          <RuleFormView
            options={sampleApprovalOptions}
            accounts={sampleRuleAccounts}
            source={sampleRuleSource(SAMPLE_LABELED_CATEGORY)}
            state={{ status: "idle" }}
            preview={sampleRuleSource(SAMPLE_LABELED_CATEGORY).preview}
            pending={null}
            send={null}
          />
        </State>
        <State title="Formularz — wypełniony z transakcji z kontrahentem, kontrahent jest równy">
          <RuleFormView
            options={sampleApprovalOptions}
            accounts={sampleRuleAccounts}
            source={sampleCounterpartyRuleSource(SAMPLE_LABELED_CATEGORY)}
            state={{ status: "idle" }}
            preview={sampleCounterpartyRuleSource(SAMPLE_LABELED_CATEGORY).preview}
            pending={null}
            send={null}
          />
        </State>
        <State title="Formularz — transakcji nie da się użyć">
          <RuleFormView
            options={sampleApprovalOptions}
            accounts={sampleRuleAccounts}
            sourceUnavailable
            state={{ status: "idle" }}
            preview={null}
            pending={null}
            send={null}
          />
        </State>
        <State title="Formularz z transakcji — wynik po zapisie">
          <RuleFormView
            options={sampleApprovalOptions}
            accounts={sampleRuleAccounts}
            state={sampleRuleSaved}
            preview={null}
            pending={null}
            send={null}
          />
        </State>
        <State title="Formularz z transakcji — zapisano, podpowiedzi nie policzono">
          <RuleFormView
            options={sampleApprovalOptions}
            accounts={sampleRuleAccounts}
            state={sampleRuleSavedFailed}
            preview={null}
            pending={null}
            send={null}
          />
        </State>
        <State title="Formularz — ładowanie">
          <RuleFormSkeleton />
        </State>
        <State title="Usunięcie kategorii, na którą wskazują reguły">
          <EditCategoryFormsPreview
            category={sampleSubcategory}
            impact={{ ...sampleEmptyCategoryImpact, rules: 2, references: 2 }}
          />
        </State>
        <State title="Historia zmian — dodana i usunięta reguła">
          <HistoryList
            items={sampleRuleHistoryItems}
            total={sampleRuleHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </State>
        <State title="Historia zmian — karty filtra reguły">
          <div className="flex flex-col gap-4">
            <FilterCardSample
              filters={sampleHistoryRuleFilters}
              subject={{
                kind: "classification_rule",
                status: "found",
                name: sampleHistoryRuleName,
              }}
            />
            <FilterCardSample
              filters={sampleHistoryRuleFilters}
              subject={{ kind: "classification_rule", status: "unknown" }}
            />
            <NoSubjectHistory kind="classification_rule" />
            <UnknownSubjectHistory kind="classification_rule" />
          </div>
        </State>
      </Section>

      <Section title="Podpowiedzi kategorii">
        <State title="Szczegóły — podpowiedź z reguły nad formularzem zatwierdzenia">
          <TransactionDetailsView
            transaction={sampleSuggestedTransactionDetails}
            categorySuggestion={
              <CategorySuggestionCardPreview
                suggestion={sampleRuleSuggestion}
                version={sampleSuggestedTransactionDetails.version}
              />
            }
            classification={
              <ClassificationFormPreview
                transaction={sampleSuggestedTransactionDetails}
                options={sampleApprovalOptions}
              />
            }
          />
        </State>
        <State title="Karta — podpowiedź z usuniętej reguły">
          <CategorySuggestionCardPreview
            suggestion={sampleDeletedRuleSuggestion}
            version={sampleSuggestedTransactionDetails.version}
          />
        </State>
        <State title="Karta — dwie reguły z tym samym celem, etykieta i klasa">
          <CategorySuggestionCardPreview
            suggestion={sampleTwoRulesSuggestion}
            version={sampleSuggestedTransactionDetails.version}
          />
        </State>
        <State title="Karta — podpowiedź z historii, identyczny opis">
          <CategorySuggestionCardPreview
            suggestion={sampleExactHistorySuggestion}
            version={sampleSuggestedTransactionDetails.version}
          />
        </State>
        <State title="Karta — podpowiedź z historii, podobny opis">
          <CategorySuggestionCardPreview
            suggestion={sampleSimilarHistorySuggestion}
            version={sampleSuggestedTransactionDetails.version}
          />
        </State>
        <State title="Karta — podpowiedź z modelu z oceną i powodem">
          <CategorySuggestionCardPreview
            suggestion={sampleModelSuggestion}
            version={sampleSuggestedTransactionDetails.version}
          />
        </State>
        <State title="Model szuka kategorii">
          <CategorySuggestionCardPreview
            suggestion={null}
            version={sampleSuggestedTransactionDetails.version}
            modelState="pending"
          />
        </State>
        <State title="Model nie odpowiedział">
          <CategorySuggestionCardPreview
            suggestion={null}
            version={sampleSuggestedTransactionDetails.version}
            modelState="failed"
          />
        </State>
        <State title="Karta — sprzeczne reguły">
          <CategorySuggestionCardPreview
            suggestion={sampleConflictSuggestion}
            version={sampleSuggestedTransactionDetails.version}
          />
        </State>
        <State title="Karta — odmowa, transakcja zmieniła się w międzyczasie">
          <CategorySuggestionCardPreview
            suggestion={sampleRuleSuggestion}
            version={sampleSuggestedTransactionDetails.version}
            state={sampleStaleSuggestionState}
          />
        </State>
        <State title="Karta — zatwierdzanie">
          <CategorySuggestionCardPreview
            suggestion={sampleRuleSuggestion}
            version={sampleSuggestedTransactionDetails.version}
            pending="approve"
          />
        </State>
        <State title="Lista — filtr podpowiedzi, wiersz z podpowiedzią i z konfliktem">
          <FilteredList filters={{ suggestion: "pending" }}>
            <TransactionList
              approvalOptions={sampleApprovalOptions}
              taxLabels={sampleTaxLabels}
              items={sampleSuggestionItems}
              total={sampleSuggestionItems.length}
              page={1}
              pageCount={1}
              filters={{ suggestion: "pending" }}
            />
          </FilteredList>
        </State>
        <State title="Lista — pasek z akcjami podpowiedzi, wszystkie z filtra, po zatwierdzeniu">
          <div className="flex flex-col gap-4">
            <SuggestionsDecidedNotice decision="approve" count={12} />
            <TransactionList
              approvalOptions={sampleApprovalOptions}
              taxLabels={sampleTaxLabels}
              items={sampleSuggestionItems}
              total={16}
              page={1}
              pageCount={1}
              filters={{ suggestion: "pending" }}
              selection="filter"
            />
          </div>
        </State>
        <State title="Lista — pasek z akcjami podpowiedzi, nic nie zaznaczone, po odrzuceniu">
          <div className="flex flex-col gap-4">
            <SuggestionsDecidedNotice decision="reject" count={1} />
            <TransactionList
              approvalOptions={sampleApprovalOptions}
              taxLabels={sampleTaxLabels}
              items={sampleSuggestionItems.slice(0, 1)}
              total={1}
              page={1}
              pageCount={1}
              filters={{ suggestion: "pending" }}
            />
          </div>
        </State>
        <State title="Potwierdzenie — zatwierdzenie podpowiedzi">
          <SuggestionDecisionFormPreview decision="approve" groups={sampleSuggestionGroups} />
        </State>
        <State title="Potwierdzenie — odrzucenie podpowiedzi">
          <SuggestionDecisionFormPreview
            decision="reject"
            groups={sampleSuggestionGroups.slice(1, 2)}
          />
        </State>
        <State title="Potwierdzenie — liczba się zmieniła">
          <SuggestionDecisionFormPreview
            decision="approve"
            groups={sampleSuggestionGroups.slice(0, 1)}
            state={sampleBulkCountChangedState}
          />
        </State>
        <State title="Potwierdzenie — kategoria nie przyjmuje już celu">
          <SuggestionDecisionFormPreview
            decision="approve"
            groups={sampleSuggestionGroups.slice(1)}
            state={sampleBulkCategoryChangedState}
          />
        </State>
        <State title="Potwierdzenie — brak podpowiedzi do decyzji">
          <NothingToDecide backHref="/transactions" />
        </State>
        <State title="Potwierdzenie — ładowanie">
          <SuggestionConfirmationSkeleton />
        </State>
        <State title="Pulpit miesiąca — podpowiedzi do decyzji i reguły do poprawy">
          <MonthOverviewView
            month="2026-04"
            currency="PLN"
            view="all"
            currencies={sampleCurrencies}
            totals={emptyMonthTotals("all", "2026-04", "PLN")}
            duplicateTransactions={0}
            refundCandidates={0}
            openingBalances={emptyOpeningBalances}
            bank={NO_BANK_ATTENTION}
            pendingSuggestions={4}
            ruleProblems={2}
            plan={sampleQuietMonthPlan}
          />
        </State>
        <State title="Zastosuj reguły — przed uruchomieniem">
          <ApplyRulesFormPreview />
        </State>
        <State title="Zastosuj reguły — podsumowanie">
          <ApplyRulesFormPreview state={sampleApplyRulesSummary} />
        </State>
        <State title="Zastosuj reguły — nic nie pasuje">
          <ApplyRulesFormPreview state={sampleApplyRulesNothing} />
        </State>
        <State title="Zastosuj reguły — błąd i trwające uruchomienie">
          <div className="flex flex-col gap-4">
            <ApplyRulesFormPreview state={sampleApplyRulesFailed} />
            <ApplyRulesFormPreview pending />
          </div>
        </State>
        <State title="Zastosuj reguły — reguła zapisana, podpowiedzi nie policzone">
          <ApplyRulesFormPreview failedAfterRule />
        </State>
        <State title="Historia zmian — zatwierdzenie z podpowiedzi">
          <HistoryList
            items={sampleSuggestionHistoryItems}
            total={sampleSuggestionHistoryItems.length}
            page={1}
            pageCount={1}
            filters={{}}
            categoryPaths={sampleHistoryCategoryPaths}
          />
        </State>
      </Section>

      <Section title="Objaśnienia pojęć">
        <State title="Pojęcie w tekście">
          <h4 className="font-heading text-base font-medium">
            <Term term="budgetPool">Pula</Term>
          </h4>
          <p className="text-sm">
            Kwota <Term term="budgetToAllocate">Do rozdzielenia</Term> zmienia się razem z planem.
          </p>
        </State>
        <State title="Plakietka z objaśnieniem">
          <div className="flex flex-wrap items-center gap-2">
            {sampleBalanceStatusBadges.map(({ status, variant, icon: Icon }) => (
              <TermBadge key={status} term={`openingBalanceStatus.${status}`} variant={variant}>
                <Icon aria-hidden="true" />
                {openingBalanceStatusNames[status]}
              </TermBadge>
            ))}
          </div>
        </State>
        <State title="Otwarte objaśnienie">
          <div className="flex flex-wrap items-start gap-4">
            <TermPanel term="openingBalanceStatus.migrated" />
            <TermPanel term="heldRecords" extra="Na koncie bank 1 czekają 2 operacje." />
          </div>
        </State>
        <State title="Zdanie z pojęciami">
          <p className="text-sm">
            <TermSentence parts={sampleTermSentence} />
          </p>
        </State>
        <State title="Wynik pobierania">
          <p className="text-sm">
            <TermSentence parts={bankSyncResultParts(sampleTermSyncCounts)} />
          </p>
        </State>
      </Section>
    </>
  );
}

// The connections to banks, seen at a fixed moment, so the expired consent
// and the days shown never change.
const SAMPLE_NOW = new Date("2026-03-15T12:00:00Z");

const SAMPLE_BANKS = ["bank 1", "bank 2", "bank 3", "bank 4"];

const sampleBankConnectionId = (n: number) =>
  BankConnectionIdSchema.parse(`01900000-0000-7000-8000-00000000090${n}`);
const sampleBankAccountId = (n: number) =>
  BankConnectionAccountIdSchema.parse(`01900000-0000-7000-8000-00000000091${n}`);
const sampleMappingAccountId = (n: number) =>
  AccountIdSchema.parse(`01900000-0000-7000-8000-00000000092${n}`);

const sampleBankConnections: BankConnectionListItem[] = [
  {
    id: sampleBankConnectionId(1),
    aspspName: "bank 1",
    aspspCountry: "PL",
    status: "active",
    consentValidUntil: new Date("2026-09-01T10:00:00Z"),
    lastSuccessfulSyncAt: new Date("2026-03-15T05:00:00Z"),
    lastErrorCode: null,
    accounts: 4,
    assignedAccounts: 2,
    unassignedAccounts: 1,
    // 15:30 in Poland, the next hour of the automatic downloads after `SAMPLE_NOW`.
    nextSyncAt: new Date("2026-03-15T14:30:00Z"),
    heldRecords: 2,
  },
  {
    id: sampleBankConnectionId(2),
    aspspName: "bank 2",
    aspspCountry: "PL",
    status: "active",
    consentValidUntil: new Date("2026-03-10T10:00:00Z"),
    lastSuccessfulSyncAt: null,
    lastErrorCode: null,
    accounts: 2,
    assignedAccounts: 0,
    unassignedAccounts: 2,
    nextSyncAt: new Date("2026-03-15T14:30:00Z"),
    heldRecords: 0,
  },
];

/**
 * The downloads of two connections: "bank 1" refused by the bank for now at
 * 8:00, with an earlier download that worked, and "bank 2" waiting for a new
 * sign-in, which has no next automatic download.
 */
const sampleSyncStateConnections: BankConnectionListItem[] = [
  {
    ...sampleBankConnections[0],
    lastSuccessfulSyncAt: new Date("2026-03-14T22:00:00Z"),
    lastErrorCode: "aspsp_rate_limit_exceeded",
  },
  {
    ...sampleBankConnections[1],
    status: "reconnect_required",
    lastSuccessfulSyncAt: new Date("2026-03-09T07:00:00Z"),
    lastErrorCode: "consent_expired",
    nextSyncAt: null,
  },
];

const sampleBankConnection: Omit<BankConnectionDetails, "accounts"> = {
  ...sampleBankConnections[0],
  authorizedAt: new Date("2026-03-05T10:00:00Z"),
  deletedAt: null,
};

/** "Połącz ponownie" of a connection in the lists, never submitting. */
const reconnectPreview = (connection: BankConnectionListItem) => (
  <ReconnectFormPreview bankName={connection.aspspName} />
);

/**
 * The consents of two connections at `SAMPLE_NOW`: "bank 1" active, its
 * consent ending in 10 days (within the warning of 14), and "bank 2" waiting
 * for a new sign-in since its consent ended.
 */
const sampleConsentConnections: BankConnectionListItem[] = [
  {
    ...sampleBankConnections[0],
    consentValidUntil: new Date("2026-03-25T10:00:00Z"),
  },
  {
    ...sampleBankConnections[1],
    status: "reconnect_required",
    consentValidUntil: new Date("2026-03-10T10:00:00Z"),
    lastSuccessfulSyncAt: new Date("2026-03-09T07:00:00Z"),
    lastErrorCode: "consent_expired",
    nextSyncAt: null,
  },
];

/** "bank 1" removed, but the intermediary did not confirm the end of its consent. */
const sampleRevocationFailedConnection: Omit<BankConnectionDetails, "accounts"> = {
  ...sampleBankConnection,
  status: "revocation_failed",
  lastErrorCode: "service_unavailable",
};

/** "bank 1" deleted. */
const sampleDeletedConnection: Omit<BankConnectionDetails, "accounts"> = {
  ...sampleBankConnection,
  status: "deleted",
  deletedAt: new Date("2026-03-14T09:05:00Z"),
};

/** The deleted connections: one with transactions still waiting for a decision. */
const sampleDeletedBankConnections: DeletedBankConnectionItem[] = [
  {
    id: sampleBankConnectionId(3),
    aspspName: "bank 3",
    deletedAt: new Date("2026-03-14T09:05:00Z"),
    heldRecords: 2,
  },
  {
    id: sampleBankConnectionId(4),
    aspspName: "bank 4",
    deletedAt: new Date("2026-01-20T08:00:00Z"),
    heldRecords: 0,
  },
];

const MAPPING_BANK_1 = sampleMappingAccountId(1);
const MAPPING_DOM = sampleMappingAccountId(2);

const NO_BANK_HISTORY = {
  migratedTransactions: 0,
  lastMigratedDate: null,
  bankOperations: 0,
  lastBankOperationDate: null,
  startDateRequired: false,
  suggestedFetchFrom: null,
};

/** Accounts of the app: one with old operations of the bank, one with sheet entries only. */
const sampleMappingTargets: MappingTarget[] = [
  {
    ...NO_BANK_HISTORY,
    id: MAPPING_BANK_1,
    name: "bank 1",
    currency: "PLN",
    migratedTransactions: 80,
    lastMigratedDate: "2026-02-27",
    bankOperations: 80,
    lastBankOperationDate: "2026-02-27",
  },
  { ...NO_BANK_HISTORY, id: sampleMappingAccountId(3), name: "Cyfrowe konto", currency: "PLN" },
  { ...NO_BANK_HISTORY, id: sampleMappingAccountId(4), name: "Ćwiczebne konto", currency: "EUR" },
  {
    ...NO_BANK_HISTORY,
    id: MAPPING_DOM,
    name: "Dom",
    currency: "PLN",
    migratedTransactions: 120,
    lastMigratedDate: "2026-02-28",
    startDateRequired: true,
    suggestedFetchFrom: "2026-03-01",
  },
];

/**
 * The accounts of a bank: one suggested (old operations of the bank), one
 * assigned from a first day, one in another currency without a choice, and a
 * business one.
 */
const sampleBankAccounts: MappingAccount[] = [
  {
    id: sampleBankAccountId(1),
    name: "konto 1",
    maskedNumber: "**** **** **** 0001",
    currency: "PLN",
    usage: "private",
    mapping: "unassigned",
    accountId: null,
    fetchFrom: null,
    missingInBank: false,
    balance: null,
    suggestion: {
      reason: "migrated",
      accountId: MAPPING_BANK_1,
      bankOperations: 80,
      lastBankOperationDate: "2026-02-27",
    },
  },
  {
    id: sampleBankAccountId(2),
    name: "konto 2",
    maskedNumber: "**** **** **** 0002",
    currency: "PLN",
    usage: "private",
    mapping: "assigned",
    accountId: MAPPING_DOM,
    fetchFrom: "2026-03-01",
    missingInBank: false,
    balance: null,
    suggestion: null,
  },
  {
    id: sampleBankAccountId(3),
    name: "konto 3",
    maskedNumber: "**** **** **** 0003",
    currency: "EUR",
    usage: "unknown",
    mapping: "unassigned",
    accountId: null,
    fetchFrom: null,
    missingInBank: false,
    balance: null,
    suggestion: null,
  },
  {
    id: sampleBankAccountId(4),
    name: "konto firmowe 1",
    maskedNumber: "**** **** **** 0004",
    currency: "PLN",
    usage: "business",
    mapping: "ignored",
    accountId: null,
    fetchFrom: null,
    missingInBank: false,
    balance: null,
    suggestion: null,
  },
];

/**
 * The accounts of a bank after "Pobierz teraz": "konto 1" with its closing
 * booked balance, "konto 2" without a balance (the bank gave one in euro
 * only), and "konto 3" in euro with a negative balance of another type from
 * an earlier download (the bank failed to give one now).
 */
const sampleBalanceBankAccounts: MappingAccount[] = [
  {
    ...sampleBankAccounts[0],
    mapping: "assigned",
    accountId: MAPPING_BANK_1,
    suggestion: null,
    balance: { amountMinor: 1234567n, currency: "PLN", balanceType: "CLBD", date: "2026-03-14" },
  },
  sampleBankAccounts[1],
  {
    ...sampleBankAccounts[2],
    mapping: "assigned",
    accountId: sampleMappingAccountId(4),
    balance: { amountMinor: -4510n, currency: "EUR", balanceType: "ITAV", date: "2026-03-10" },
  },
];

/** The balances that download did not keep, as its result names them. */
const sampleBalanceWarnings: BankBalanceWarningItem[] = [
  { accountName: "konto 2", reason: "other_currency", accountCurrency: "PLN", currencies: ["EUR"] },
  { accountName: "konto 3", reason: "read_failed" },
];

/** That download: new transactions, nothing skipped. */
const SAMPLE_BALANCE_SYNC_COUNTS: BankSyncResultCounts = {
  inserted: 2,
  alreadyPresent: 10,
  alreadyDecided: 0,
  held: 0,
  skipped: {
    pending: 0,
    no_reference: 0,
    no_date: 0,
    currency: 0,
    zero_amount: 0,
    before_start: 0,
  },
};

/** A download with transactions skipped for two reasons. */
const SAMPLE_SYNC_COUNTS: BankSyncResultCounts = {
  inserted: 3,
  alreadyPresent: 12,
  alreadyDecided: 0,
  held: 1,
  skipped: {
    pending: 2,
    no_reference: 0,
    no_date: 0,
    currency: 0,
    zero_amount: 0,
    before_start: 5,
  },
  newSuggestions: 2,
};

const sampleSyncRunId = (n: number) =>
  BankSyncRunIdSchema.parse(`01900000-0000-7000-8000-00000000093${n}`);

/** The last downloads of a connection, the latest first, one of each outcome. */
const sampleSyncRuns: BankSyncRunItem[] = [
  {
    id: sampleSyncRunId(1),
    trigger: "manual",
    outcome: "succeeded",
    startedAt: new Date("2026-03-15T07:00:00Z"),
    finishedAt: new Date("2026-03-15T07:00:12Z"),
    fetched: 23,
    inserted: 3,
    alreadyPresent: 12,
    alreadyDecided: 0,
    held: 1,
    unreadable: 0,
    counterpartiesFilled: 1,
    errorCode: null,
    skipped: 7,
  },
  {
    id: sampleSyncRunId(2),
    trigger: "scheduled",
    outcome: "rate_limited",
    startedAt: new Date("2026-03-14T22:00:00Z"),
    finishedAt: new Date("2026-03-14T22:00:03Z"),
    fetched: 0,
    inserted: 0,
    alreadyPresent: 0,
    alreadyDecided: 0,
    held: 0,
    unreadable: 0,
    counterpartiesFilled: 0,
    errorCode: "aspsp_rate_limit_exceeded",
    skipped: 0,
  },
  {
    id: sampleSyncRunId(3),
    trigger: "scheduled",
    outcome: "failed",
    startedAt: new Date("2026-03-14T14:30:00Z"),
    finishedAt: new Date("2026-03-14T14:50:00Z"),
    fetched: 0,
    inserted: 0,
    alreadyPresent: 0,
    alreadyDecided: 0,
    held: 0,
    unreadable: 0,
    counterpartiesFilled: 0,
    errorCode: "time_budget",
    skipped: 0,
  },
  {
    id: sampleSyncRunId(4),
    trigger: "scheduled",
    outcome: "succeeded",
    startedAt: new Date("2026-03-14T07:00:00Z"),
    finishedAt: new Date("2026-03-14T07:00:08Z"),
    fetched: 1,
    inserted: 0,
    alreadyPresent: 1,
    alreadyDecided: 0,
    held: 0,
    unreadable: 0,
    counterpartiesFilled: 0,
    errorCode: null,
    skipped: 0,
  },
];

/** Nothing of the connections to banks needs attention. */
const NO_BANK_ATTENTION: BankAttention = {
  heldRecords: 0,
  expiringConsents: 0,
  reconnectRequired: 0,
};

const sampleHeldRecordId = (n: number) =>
  BankHeldRecordIdSchema.parse(`01900000-0000-7000-8000-00000000094${n}`);
const sampleHeldTransactionId = (n: number) =>
  TransactionIdSchema.parse(`01900000-0000-7000-8000-00000000095${n}`);

const HELD_ACCOUNT = { id: MAPPING_BANK_1, name: "bank 1", currency: "PLN" };

/**
 * The transactions of a bank that wait for a decision, one of each reason: a
 * migrated one the bank now gives with another date and amount, an uncertain
 * one without a transaction to compare, one like a transaction added by hand,
 * and one whose amount the app cannot read, shown as the bank sent it.
 */
const sampleHeldRecords: HeldRecordItem[] = [
  {
    id: sampleHeldRecordId(1),
    reason: "changed",
    account: HELD_ACCOUNT,
    bank: {
      bookingDate: "2026-03-02",
      operationDate: "2026-03-01",
      amountMinor: -12500n,
      amountText: null,
      description: "zakupy 1 · sklep 1",
      counterpartyName: "sklep 1",
    },
    existing: {
      id: sampleHeldTransactionId(1),
      bookingDate: "2026-02-27",
      amountMinor: -12000n,
      description: "zakupy 1",
      counterpartyName: null,
      origin: "legacy_migration",
      version: "1772200000000000",
    },
  },
  {
    id: sampleHeldRecordId(2),
    reason: "uncertain",
    account: HELD_ACCOUNT,
    bank: {
      bookingDate: "2026-02-20",
      operationDate: null,
      amountMinor: -1500n,
      amountText: null,
      description: "Operacja bankowa",
      counterpartyName: null,
    },
    existing: null,
  },
  {
    id: sampleHeldRecordId(3),
    reason: "manual_match",
    account: HELD_ACCOUNT,
    bank: {
      bookingDate: "2026-03-11",
      operationDate: "2026-03-10",
      amountMinor: -4250n,
      amountText: null,
      description: "zakupy 2 · sklep 2",
      counterpartyName: "sklep 2",
    },
    existing: {
      id: sampleHeldTransactionId(2),
      bookingDate: "2026-03-10",
      amountMinor: -4250n,
      description: "Zakupy na targu",
      counterpartyName: null,
      origin: "manual",
      version: "1773100000000000",
    },
  },
  {
    id: sampleHeldRecordId(4),
    reason: "unreadable",
    account: HELD_ACCOUNT,
    bank: {
      bookingDate: "2026-03-14",
      operationDate: null,
      amountMinor: null,
      amountText: "-10.505",
      description: "zakupy 3 · sklep 3",
      counterpartyName: "sklep 3",
    },
    existing: null,
  },
];
