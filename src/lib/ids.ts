// Branded identifiers: one brand per entity, and separate brands for the IDs
// of the old version, so an old ID cannot be passed where a new one is
// expected, nor an account ID where a category ID is expected.
//
// A value gets its brand where it enters: parsed by one of these schemas, or
// typed by its column in `db/schema.ts` when it comes from the database.
// Loaded by plain `node` scripts, so it imports only packages.

import { z } from "zod";

/** New IDs are UUIDv7, given by the database. */
export const AccountIdSchema = z.uuid({ version: "v7" }).brand<"AccountId">();
export type AccountId = z.infer<typeof AccountIdSchema>;

export const CategoryIdSchema = z.uuid({ version: "v7" }).brand<"CategoryId">();
export type CategoryId = z.infer<typeof CategoryIdSchema>;

export const TransactionIdSchema = z.uuid({ version: "v7" }).brand<"TransactionId">();
export type TransactionId = z.infer<typeof TransactionIdSchema>;

export const TransactionPartIdSchema = z.uuid({ version: "v7" }).brand<"TransactionPartId">();
export type TransactionPartId = z.infer<typeof TransactionPartIdSchema>;

/** A person accounts and transactions belong to. */
export const PersonIdSchema = z.uuid({ version: "v7" }).brand<"PersonId">();
export type PersonId = z.infer<typeof PersonIdSchema>;

export const HistoryEntryIdSchema = z.uuid({ version: "v7" }).brand<"HistoryEntryId">();
export type HistoryEntryId = z.infer<typeof HistoryEntryIdSchema>;

/** Groups the history entries of one decision about several transactions. */
export const HistoryBatchIdSchema = z.uuid({ version: "v7" }).brand<"HistoryBatchId">();
export type HistoryBatchId = z.infer<typeof HistoryBatchIdSchema>;

/** A stored opening balance of an account on the first day of a month. */
export const OpeningBalanceIdSchema = z.uuid({ version: "v7" }).brand<"OpeningBalanceId">();
export type OpeningBalanceId = z.infer<typeof OpeningBalanceIdSchema>;

/** A connection to a bank through the bank intermediary. */
export const BankConnectionIdSchema = z.uuid({ version: "v7" }).brand<"BankConnectionId">();
export type BankConnectionId = z.infer<typeof BankConnectionIdSchema>;

/** An account of a bank as a connection sees it, assigned to an account or not. */
export const BankConnectionAccountIdSchema = z
  .uuid({ version: "v7" })
  .brand<"BankConnectionAccountId">();
export type BankConnectionAccountId = z.infer<typeof BankConnectionAccountIdSchema>;

/** A sign-in at a bank in progress, from its start to the return from the bank. */
export const BankAuthorizationIdSchema = z.uuid({ version: "v7" }).brand<"BankAuthorizationId">();
export type BankAuthorizationId = z.infer<typeof BankAuthorizationIdSchema>;

/** One download of the transactions of a connection. */
export const BankSyncRunIdSchema = z.uuid({ version: "v7" }).brand<"BankSyncRunId">();
export type BankSyncRunId = z.infer<typeof BankSyncRunIdSchema>;

/** A transaction of a bank that waits for a decision before it enters the data. */
export const BankHeldRecordIdSchema = z.uuid({ version: "v7" }).brand<"BankHeldRecordId">();
export type BankHeldRecordId = z.infer<typeof BankHeldRecordIdSchema>;

/** The plan of one month in one currency. */
export const BudgetIdSchema = z.uuid({ version: "v7" }).brand<"BudgetId">();
export type BudgetId = z.infer<typeof BudgetIdSchema>;

/** A line of a budget entered by hand: a category, perhaps with a label, and its amount. */
export const BudgetItemIdSchema = z.uuid({ version: "v7" }).brand<"BudgetItemId">();
export type BudgetItemId = z.infer<typeof BudgetItemIdSchema>;

/** A fixed item of the plan: an income or an expense that comes back on a schedule, or once. */
export const FixedPlanItemIdSchema = z.uuid({ version: "v7" }).brand<"FixedPlanItemId">();
export type FixedPlanItemId = z.infer<typeof FixedPlanItemIdSchema>;

/** A proposal of the chat: a category for a group of transactions, waiting for a decision. */
export const ChatProposalIdSchema = z.uuid({ version: "v7" }).brand<"ChatProposalId">();
export type ChatProposalId = z.infer<typeof ChatProposalIdSchema>;

/** A classification rule: what it matches and the category it suggests. */
export const ClassificationRuleIdSchema = z.uuid({ version: "v7" }).brand<"ClassificationRuleId">();
export type ClassificationRuleId = z.infer<typeof ClassificationRuleIdSchema>;

/** A suggestion of a category for a transaction, kept next to it until it is decided. */
export const CategorySuggestionIdSchema = z.uuid({ version: "v7" }).brand<"CategorySuggestionId">();
export type CategorySuggestionId = z.infer<typeof CategorySuggestionIdSchema>;

/** A tag of the user: a named, coloured mark of whole transactions. */
export const TagIdSchema = z.uuid({ version: "v7" }).brand<"TagId">();
export type TagId = z.infer<typeof TagIdSchema>;

// The old columns are of type `uuid`, which accepts any 8-4-4-4-12 hex value
// regardless of version or variant, so old IDs are checked for that form only.

export const LegacyAccountIdSchema = z.guid().brand<"LegacyAccountId">();
export type LegacyAccountId = z.infer<typeof LegacyAccountIdSchema>;

export const LegacyCategoryIdSchema = z.guid().brand<"LegacyCategoryId">();
export type LegacyCategoryId = z.infer<typeof LegacyCategoryIdSchema>;

export const LegacyTransactionIdSchema = z.guid().brand<"LegacyTransactionId">();
export type LegacyTransactionId = z.infer<typeof LegacyTransactionIdSchema>;

export const LegacyClassificationResultIdSchema = z
  .guid()
  .brand<"LegacyClassificationResultId">();
export type LegacyClassificationResultId = z.infer<typeof LegacyClassificationResultIdSchema>;

/** A balance snapshot of an old account, moved over as an opening balance. */
export const LegacyBalanceSnapshotIdSchema = z.guid().brand<"LegacyBalanceSnapshotId">();
export type LegacyBalanceSnapshotId = z.infer<typeof LegacyBalanceSnapshotIdSchema>;

/** A budget of the old version, moved over as a budget. */
export const LegacyBudgetIdSchema = z.guid().brand<"LegacyBudgetId">();
export type LegacyBudgetId = z.infer<typeof LegacyBudgetIdSchema>;

/** A line of a budget of the old version (its `budget_allocations`), moved over as a budget item. */
export const LegacyBudgetAllocationIdSchema = z.guid().brand<"LegacyBudgetAllocationId">();
export type LegacyBudgetAllocationId = z.infer<typeof LegacyBudgetAllocationIdSchema>;

/** A recurring series of the old version (`recurring_expenses`), moved over as a fixed item. */
export const LegacyRecurringExpenseIdSchema = z.guid().brand<"LegacyRecurringExpenseId">();
export type LegacyRecurringExpenseId = z.infer<typeof LegacyRecurringExpenseIdSchema>;

/**
 * An occurrence of a series of the old version (`planned_transactions`):
 * checked by the migration and not moved over, since the occurrences of a
 * fixed item are worked out from it.
 */
export const LegacyPlannedTransactionIdSchema = z.guid().brand<"LegacyPlannedTransactionId">();
export type LegacyPlannedTransactionId = z.infer<typeof LegacyPlannedTransactionIdSchema>;

// Old IDs of records that are not migrated: they stay in the `legacy_*` tables
// without a foreign key, for the changes that move those records later.

export const LegacyMerchantIdSchema = z.guid().brand<"LegacyMerchantId">();
export type LegacyMerchantId = z.infer<typeof LegacyMerchantIdSchema>;

export const LegacyClassificationRuleIdSchema = z.guid().brand<"LegacyClassificationRuleId">();
export type LegacyClassificationRuleId = z.infer<typeof LegacyClassificationRuleIdSchema>;

export const LegacyHistoricalProposalIdSchema = z.guid().brand<"LegacyHistoricalProposalId">();
export type LegacyHistoricalProposalId = z.infer<typeof LegacyHistoricalProposalIdSchema>;

export const LegacySourceFileIdSchema = z.guid().brand<"LegacySourceFileId">();
export type LegacySourceFileId = z.infer<typeof LegacySourceFileIdSchema>;

export const LegacyImportRunIdSchema = z.guid().brand<"LegacyImportRunId">();
export type LegacyImportRunId = z.infer<typeof LegacyImportRunIdSchema>;

export const LegacyBankConnectionIdSchema = z.guid().brand<"LegacyBankConnectionId">();
export type LegacyBankConnectionId = z.infer<typeof LegacyBankConnectionIdSchema>;

export const LegacyBankSyncRunIdSchema = z.guid().brand<"LegacyBankSyncRunId">();
export type LegacyBankSyncRunId = z.infer<typeof LegacyBankSyncRunIdSchema>;
