// What history entries each write function leaves. Data is written only in the
// write functions of `src/lib/<area>/*-write.ts` and of the migration from the
// old version (`src/lib/legacy/write.ts`); ESLint keeps inserts, updates,
// deletes and raw SQL through `db` and `tx` out of other files. Every function
// those modules export is declared here, with the kinds of entries it may
// append, or exempted with the reason it records no decision. The test next to
// this file checks that every exported function is listed, that every listed
// function exists and that every kind of entry has a function that writes it.
// That a function really appends its entry is checked by its database test.
//
// Modules are named by their path from the root of the repository.

import type { HistoryEntryKind } from "./entries.ts";

/** A write function and every kind of entry it may append. */
export type HistoryCoverage = {
  module: string;
  fn: string;
  kinds: readonly HistoryEntryKind[];
};

/** An exported function of a write module that records no decision, and why. */
export type HistoryExemption = {
  module: string;
  fn: string;
  reason: string;
};

const CLASSIFICATION_WRITE = "src/lib/transactions/classification-write.ts";
const PERSON_WRITE = "src/lib/catalog/person-write.ts";
const ACCOUNT_WRITE = "src/lib/catalog/account-write.ts";
const SETTINGS_WRITE = "src/lib/transactions/settings-write.ts";
const TRANSACTION_VERSION_WRITE = "src/lib/transactions/transaction-version-write.ts";
const ACCOUNT_MOVE_WRITE = "src/lib/transactions/account-move-write.ts";
const ACCOUNT_MERGE_WRITE = "src/lib/catalog/account-merge-write.ts";
const REFERENCE_WRITE = "src/lib/catalog/reference-write.ts";
const MANUAL_WRITE = "src/lib/transactions/manual-write.ts";
const LABEL_WRITE = "src/lib/catalog/label-write.ts";
const CATEGORY_WRITE = "src/lib/catalog/category-write.ts";
const CATEGORY_MERGE_WRITE = "src/lib/catalog/category-merge-write.ts";
const OPENING_BALANCE_WRITE = "src/lib/balances/opening-balance-write.ts";
const BALANCE_ACCOUNT_MERGE_WRITE = "src/lib/balances/account-merge-write.ts";
const BUDGET_CATALOG_WRITE = "src/lib/budget/catalog-write.ts";
const BUDGET_PLAN_WRITE = "src/lib/budget/plan-write.ts";
const FIXED_ITEM_WRITE = "src/lib/fixed-plan/fixed-item-write.ts";
const OCCURRENCE_WRITE = "src/lib/fixed-plan/occurrence-write.ts";
const MATCH_WRITE = "src/lib/fixed-plan/match-write.ts";
const AUTHORIZATION_WRITE = "src/lib/banking/authorization-write.ts";
const ACCOUNT_MAPPING_WRITE = "src/lib/banking/account-mapping-write.ts";
const SYNC_RUN_WRITE = "src/lib/banking/sync-run-write.ts";
const SYNC_WRITE = "src/lib/banking/sync-write.ts";
const BANK_TRANSACTION_WRITE = "src/lib/banking/bank-transaction-write.ts";
const HELD_RECORD_WRITE = "src/lib/banking/held-record-write.ts";
const DISCONNECT_WRITE = "src/lib/banking/disconnect-write.ts";
const PROPOSAL_WRITE = "src/lib/chat/proposal-write.ts";
const RULE_WRITE = "src/lib/rules/rule-write.ts";
const RULE_PROPOSAL_WRITE = "src/lib/rules/proposal-write.ts";
const SUGGESTION_APPLY_WRITE = "src/lib/category-suggestions/apply-write.ts";
const SUGGESTION_WRITE = "src/lib/category-suggestions/suggestion-write.ts";
const SUGGESTION_SETTLE_WRITE = "src/lib/category-suggestions/settle-write.ts";
const SUGGESTION_BULK_WRITE = "src/lib/category-suggestions/bulk-write.ts";
const MODEL_ATTEMPT_WRITE = "src/lib/category-suggestions/model-attempt-write.ts";
const TAG_WRITE = "src/lib/tags/tag-write.ts";
const TRANSACTION_TAG_WRITE = "src/lib/tags/transaction-tag-write.ts";

export const historyCoverage: readonly HistoryCoverage[] = [
  {
    module: CLASSIFICATION_WRITE,
    fn: "approveCategory",
    kinds: ["classification_assigned", "classification_changed", "classification_approved"],
  },
  // The same approval inside a transaction of the caller, with the source and
  // batch of its decision (an applied proposal of the chat).
  {
    module: CLASSIFICATION_WRITE,
    fn: "approveCategoryInTx",
    kinds: ["classification_assigned", "classification_changed", "classification_approved"],
  },
  {
    module: CLASSIFICATION_WRITE,
    fn: "approveParts",
    // The kind comes from `classificationEntryKind`, but under today's rule of
    // approving the parts as they are only a transaction that needs review gets
    // through, so the entry is always an approval. A change of that rule
    // updates this list.
    kinds: ["classification_approved"],
  },
  {
    module: CLASSIFICATION_WRITE,
    fn: "withdrawApproval",
    kinds: ["approval_withdrawn"],
  },
  {
    module: CLASSIFICATION_WRITE,
    fn: "saveSplit",
    // `split_saved` when either side has two or more parts, otherwise the kind
    // of the comparison. A save that changes only the layout of the parts
    // appends no entry, the one exception AGENTS.md allows.
    kinds: [
      "split_saved",
      "classification_assigned",
      "classification_changed",
      "classification_approved",
    ],
  },
  { module: PERSON_WRITE, fn: "createPerson", kinds: ["person_created"] },
  // A rename to the very same name writes nothing.
  { module: PERSON_WRITE, fn: "renamePerson", kinds: ["person_renamed"] },
  { module: PERSON_WRITE, fn: "deletePerson", kinds: ["person_deleted"] },
  { module: ACCOUNT_WRITE, fn: "createAccount", kinds: ["account_created"] },
  // An edit that changes no field writes nothing.
  { module: ACCOUNT_WRITE, fn: "updateAccount", kinds: ["account_updated"] },
  { module: ACCOUNT_WRITE, fn: "deleteAccount", kinds: ["account_deleted"] },
  {
    module: SETTINGS_WRITE,
    fn: "updateTransactionSettings",
    // One entry for each field that changed, the date, amount and description
    // of a transaction added by hand in one; a save that changes no field
    // writes nothing.
    kinds: [
      "transaction_account_changed",
      "transaction_updated",
      "transaction_person_changed",
      "transaction_scope_changed",
      "transaction_comment_changed",
    ],
  },
  // One entry for each transaction moved, with the batch of the move when
  // several move; a transaction already on the account gets none.
  {
    module: ACCOUNT_MOVE_WRITE,
    fn: "moveTransactionsToAccount",
    kinds: ["transaction_account_changed"],
  },
  // The core of every move, which the caller runs on rows it has locked.
  {
    module: ACCOUNT_MOVE_WRITE,
    fn: "moveLockedTransactions",
    kinds: ["transaction_account_changed"],
  },
  // A transaction added by hand, with its part when a category was chosen, is
  // one entry, not an addition and an approval.
  { module: MANUAL_WRITE, fn: "createManualTransaction", kinds: ["transaction_created"] },
  { module: MANUAL_WRITE, fn: "deleteManualTransaction", kinds: ["transaction_deleted"] },
  // One entry for the whole merge, none for each transaction it moves.
  { module: ACCOUNT_MERGE_WRITE, fn: "mergeAccounts", kinds: ["account_merged"] },
  // One entry for each category whose labels got one spelling, or none when
  // the caller (the migration from the old version) counts them in its own.
  { module: LABEL_WRITE, fn: "unifyLabelSpellings", kinds: ["label_spellings_unified"] },
  { module: LABEL_WRITE, fn: "unifyAllLabelSpellings", kinds: ["label_spellings_unified"] },
  // One entry for the rename of a label, also when it joins another label; a
  // rename to the very same spelling is refused and writes nothing.
  { module: LABEL_WRITE, fn: "renameLabel", kinds: ["label_renamed"] },
  { module: CATEGORY_WRITE, fn: "createCategory", kinds: ["category_created"] },
  {
    module: CATEGORY_WRITE,
    fn: "updateCategory",
    // An entry for a new name or kind, and one for the labels turned on or
    // off, with the number of parts they changed; an edit that changes
    // nothing writes nothing.
    kinds: ["category_updated", "category_labels_enabled", "category_labels_disabled"],
  },
  // The category moved gets the entry; the sibling it swapped places with does not.
  { module: CATEGORY_WRITE, fn: "moveCategoryUp", kinds: ["category_reordered"] },
  { module: CATEGORY_WRITE, fn: "moveCategoryDown", kinds: ["category_reordered"] },
  { module: CATEGORY_WRITE, fn: "deleteCategory", kinds: ["category_deleted"] },
  // The category moved gets the entry; its old and new siblings, renumbered, do not.
  { module: CATEGORY_WRITE, fn: "moveCategory", kinds: ["category_moved"] },
  // One entry for the whole merge, none for each transaction whose parts it moves.
  {
    module: CATEGORY_MERGE_WRITE,
    fn: "mergeCategories",
    kinds: ["category_merged"],
  },
  // One entry for each decision about the opening balance of an account and
  // month; a write that leaves the balance as it is writes nothing.
  { module: OPENING_BALANCE_WRITE, fn: "setOpeningBalance", kinds: ["opening_balance_set"] },
  {
    module: OPENING_BALANCE_WRITE,
    fn: "acceptComputedBalance",
    kinds: ["opening_balance_computed_accepted"],
  },
  {
    module: OPENING_BALANCE_WRITE,
    fn: "keepStoredBalance",
    kinds: ["opening_balance_difference_kept"],
  },
  { module: OPENING_BALANCE_WRITE, fn: "deleteOpeningBalance", kinds: ["opening_balance_deleted"] },
  // A new connection with the accounts of its bank: one entry, about no account yet.
  { module: AUTHORIZATION_WRITE, fn: "saveBankConnection", kinds: ["bank_connected"] },
  // One entry for a save of the page of a connection that changed a choice;
  // a save that changes nothing writes nothing.
  { module: ACCOUNT_MAPPING_WRITE, fn: "assignBankAccounts", kinds: ["bank_accounts_assigned"] },
  // One entry for a download that inserted, completed or put aside a
  // transaction; a download that changes nothing writes no entry.
  { module: SYNC_WRITE, fn: "writeSyncResult", kinds: ["bank_sync_completed"] },
  // One entry for a decision about a transaction of a bank that waited; a
  // transaction added by hand replaced by it also gets its deletion entry, in
  // the same batch, and the match of a fixed item it paid, moved to the copy,
  // a `fixed_occurrence_matched` entry about the copy.
  {
    module: HELD_RECORD_WRITE,
    fn: "resolveHeldRecord",
    kinds: [
      "bank_record_resolved",
      "transaction_deleted",
      "fixed_occurrence_matched",
      "transaction_tags_changed",
    ],
  },
  // One entry for a connection removed: deleted, or kept unused when the
  // intermediary did not confirm the end of the consent; a retry that deletes
  // it appends a second one, and a retry that fails again appends none.
  { module: DISCONNECT_WRITE, fn: "recordDisconnect", kinds: ["bank_connection_removed"] },
  // One entry for a consent renewed by a new sign-in at the bank, with the
  // accounts of the bank matched by their `identification_hash`.
  { module: AUTHORIZATION_WRITE, fn: "renewBankConnection", kinds: ["bank_connection_renewed"] },
  // One entry for a save of the plan of a month that added, removed or
  // changed an item; a save that changes nothing writes nothing.
  { module: BUDGET_PLAN_WRITE, fn: "saveBudgetPlan", kinds: ["budget_saved"] },
  // One entry for each decision about a fixed item; a change or an end that
  // changes nothing writes nothing.
  { module: FIXED_ITEM_WRITE, fn: "createFixedItem", kinds: ["fixed_item_created"] },
  { module: FIXED_ITEM_WRITE, fn: "changeFixedItem", kinds: ["fixed_item_changed"] },
  { module: FIXED_ITEM_WRITE, fn: "endFixedItem", kinds: ["fixed_item_ended"] },
  { module: FIXED_ITEM_WRITE, fn: "deleteFixedItem", kinds: ["fixed_item_deleted"] },
  // One entry for a skip, another amount or a return to the terms of one
  // occurrence; a write that leaves it as it is writes nothing.
  { module: OCCURRENCE_WRITE, fn: "setOccurrence", kinds: ["fixed_occurrence_set"] },
  // One entry for a match the user confirmed, one for a match undone and one
  // for a candidate turned down, each with its transaction; turning down a
  // candidate turned down already writes nothing.
  { module: MATCH_WRITE, fn: "confirmMatch", kinds: ["fixed_occurrence_matched"] },
  { module: MATCH_WRITE, fn: "undoMatch", kinds: ["fixed_occurrence_unmatched"] },
  { module: MATCH_WRITE, fn: "dismissCandidate", kinds: ["fixed_candidate_dismissed"] },
  // One entry for each transaction an applied proposal of the chat changes,
  // with the source `chat` and, when two or more change, one batch.
  {
    module: PROPOSAL_WRITE,
    fn: "applyProposal",
    kinds: ["classification_assigned", "classification_changed", "classification_approved"],
  },
  // One entry for a rule added, one for a rule deleted (hidden); deleting a
  // rule deleted already writes nothing.
  { module: RULE_WRITE, fn: "createRule", kinds: ["rule_created"] },
  { module: RULE_WRITE, fn: "createRuleInTx", kinds: ["rule_created"] },
  { module: RULE_WRITE, fn: "deleteRule", kinds: ["rule_deleted"] },
  // A proposal of the history accepted adds its rule through `createRule`.
  { module: RULE_PROPOSAL_WRITE, fn: "acceptRuleProposal", kinds: ["rule_created"] },
  // A tag is made inside the write that first puts it on a transaction.
  { module: TAG_WRITE, fn: "ensureTagInTx", kinds: ["tag_created"] },
  { module: TAG_WRITE, fn: "renameTag", kinds: ["tag_renamed"] },
  { module: TAG_WRITE, fn: "recolorTag", kinds: ["tag_recolored"] },
  { module: TAG_WRITE, fn: "deleteTag", kinds: ["tag_deleted"] },
  {
    module: TRANSACTION_TAG_WRITE,
    fn: "addTransactionTag",
    kinds: ["tag_created", "transaction_tags_changed"],
  },
  {
    module: TRANSACTION_TAG_WRITE,
    fn: "removeTransactionTag",
    kinds: ["transaction_tags_changed"],
  },
  {
    module: TRANSACTION_TAG_WRITE,
    fn: "changeTagsOfTransactions",
    kinds: ["tag_created", "transaction_tags_changed"],
  },
  // An approved suggestion is an approval of a category of a transaction
  // without parts, with the source `manual` and the source of the suggestion
  // in its details: always the first parts of the transaction.
  {
    module: SUGGESTION_WRITE,
    fn: "approveCategorySuggestion",
    kinds: ["classification_assigned"],
  },
  // The same approval of many suggestions at once from the list, one entry
  // per transaction, all with one batch when two or more are approved.
  {
    module: SUGGESTION_BULK_WRITE,
    fn: "approveCategorySuggestions",
    kinds: ["classification_assigned"],
  },
  {
    module: "src/lib/legacy/write.ts",
    fn: "writeMigrationPlan",
    kinds: ["legacy_data_migrated"],
  },
];

/** Why a helper of a write records nothing itself. */
const PART_OF_A_WRITE = "Part of a write that appends its own entry.";

/** Why the writes of the suggestions of categories other than their approval record nothing. */
const SUGGESTION_NOT_A_DECISION = "A suggestion is not a decision about data.";

/** Why the writes of a proposal of the chat other than its apply record nothing. */
const PROPOSAL_NOT_A_DECISION =
  "A proposal is not a decision about data; only an applied proposal is recorded (B14).";

export const historyExempt: readonly HistoryExemption[] = [
  // The lock and the version of a transaction, which every write of a
  // transaction or its parts takes and moves.
  { module: TRANSACTION_VERSION_WRITE, fn: "lockTransaction", reason: PART_OF_A_WRITE },
  { module: TRANSACTION_VERSION_WRITE, fn: "touchTransaction", reason: PART_OF_A_WRITE },
  // The rows of a merged record moved to the record that stays, by the rules
  // of the registry of references; the merge appends one entry for it all.
  { module: REFERENCE_WRITE, fn: "repointReferences", reason: PART_OF_A_WRITE },
  // The stored opening balances of a merged account, summed into those of the
  // account that stays or deleted, by the `custom` rule of the registry; the
  // merge of the accounts appends its entry with their numbers.
  { module: BALANCE_ACCOUNT_MERGE_WRITE, fn: "mergeOpeningBalances", reason: PART_OF_A_WRITE },
  // The items of budgets in a write of the catalog: moved (and summed) by the
  // `custom` rule of a merge of categories, which appends `category_merged`
  // with their numbers, and renamed (and summed) by the `join` of a rename of
  // a label, which appends `label_renamed` with theirs.
  {
    module: BUDGET_CATALOG_WRITE,
    fn: "mergeBudgetItems",
    reason: "Part of a write of the catalog that appends its own entry.",
  },
  {
    module: BUDGET_CATALOG_WRITE,
    fn: "joinBudgetItemLabels",
    reason: "Part of a write of the catalog that appends its own entry.",
  },
  {
    module: BUDGET_CATALOG_WRITE,
    fn: "toggleBudgetItemLabels",
    reason: "Part of a write of the catalog that appends its own entry.",
  },
  // The match and the turned-down candidacies of a transaction being deleted,
  // with the rows of their occurrences left empty; the deletion appends
  // `transaction_deleted` with the match it broke.
  { module: MATCH_WRITE, fn: "releaseTransactionOccurrences", reason: PART_OF_A_WRITE },
  // The match and the turned-down candidacies of a transaction by hand moved
  // to its copy from the bank; the resolution of the held record appends
  // `fixed_occurrence_matched` about the copy with what it gives.
  { module: MATCH_WRITE, fn: "moveTransactionOccurrences", reason: PART_OF_A_WRITE },
  // The tags of a transaction by hand moved to its copy from the bank; the
  // resolution of the held record appends `transaction_tags_changed` about the
  // copy with what it gives.
  { module: TRANSACTION_TAG_WRITE, fn: "moveTransactionTags", reason: PART_OF_A_WRITE },
  // The advisory lock of the writes that choose the name or colour of a tag.
  { module: TAG_WRITE, fn: "lockTagCatalogue", reason: PART_OF_A_WRITE },
  // The positions of the siblings of a category, contiguous from 0 again
  // after a change of their order, a delete or a move.
  { module: CATEGORY_WRITE, fn: "renumberSiblings", reason: PART_OF_A_WRITE },
  // A sign-in at a bank in progress is no decision about the data: the
  // connection it may end in appends its entry when it is saved.
  {
    module: AUTHORIZATION_WRITE,
    fn: "recordAuthorizationStart",
    reason: "A sign-in at a bank in progress, not a decision about the data.",
  },
  {
    module: AUTHORIZATION_WRITE,
    fn: "consumeAuthorization",
    reason: "Uses up the one-time state of a sign-in at a bank, not a decision about the data.",
  },
  // The lock and the record of a download are its technical state: a failed
  // download decides nothing, and one that changed the data appends its entry
  // in `writeSyncResult`.
  {
    module: SYNC_RUN_WRITE,
    fn: "acquireSyncLock",
    reason: "Takes the lock of a download and records its start, not a decision about the data.",
  },
  {
    module: SYNC_RUN_WRITE,
    fn: "finishSyncRun",
    reason: "Records how a download ended and releases its lock, not a decision about the data.",
  },
  {
    module: DISCONNECT_WRITE,
    fn: "beginDisconnect",
    reason:
      "Takes the lock of the downloads for a removal, whose entry `recordDisconnect` appends; not a decision about the data.",
  },
  // A part of the writes of a download and of a decision about a transaction
  // of a bank, each of which appends its own entry.
  {
    module: BANK_TRANSACTION_WRITE,
    fn: "insertBankTransactions",
    reason:
      "Inserts transactions of a bank with their sources inside a write that appends its own entry.",
  },
  // Storing, rejecting, refreshing or deleting a proposal of the chat changes
  // no financial data; its row keeps its status and times.
  { module: PROPOSAL_WRITE, fn: "createProposal", reason: PROPOSAL_NOT_A_DECISION },
  { module: PROPOSAL_WRITE, fn: "rejectProposal", reason: PROPOSAL_NOT_A_DECISION },
  { module: PROPOSAL_WRITE, fn: "deleteProposal", reason: PROPOSAL_NOT_A_DECISION },
  { module: PROPOSAL_WRITE, fn: "refreshProposal", reason: PROPOSAL_NOT_A_DECISION },
  // A run of the suggestions creates, refreshes, replaces and withdraws
  // suggestions, and a rejection ends one; none writes a part or moves the
  // version of a transaction.
  { module: SUGGESTION_APPLY_WRITE, fn: "applyCategorySuggestions", reason: SUGGESTION_NOT_A_DECISION },
  { module: SUGGESTION_APPLY_WRITE, fn: "writeSuggestionCandidate", reason: SUGGESTION_NOT_A_DECISION },
  // The answer of the model about a transaction, with the suggestion it gave.
  { module: MODEL_ATTEMPT_WRITE, fn: "recordModelSuggestion", reason: SUGGESTION_NOT_A_DECISION },
  { module: SUGGESTION_WRITE, fn: "rejectCategorySuggestion", reason: SUGGESTION_NOT_A_DECISION },
  { module: SUGGESTION_BULK_WRITE, fn: "rejectCategorySuggestions", reason: SUGGESTION_NOT_A_DECISION },
  // A proposal of a rule out of the history turned down: only its key is
  // stored, so it does not come back.
  { module: RULE_PROPOSAL_WRITE, fn: "dismissRuleProposal", reason: SUGGESTION_NOT_A_DECISION },
  // The current suggestion ended by an approval or a split, which append
  // their own entry.
  { module: SUGGESTION_SETTLE_WRITE, fn: "settleCategorySuggestion", reason: PART_OF_A_WRITE },
];
