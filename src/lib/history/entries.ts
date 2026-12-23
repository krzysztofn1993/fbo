// The kinds of history entries and the shape of the details of each: one
// strict Zod schema per kind, used both to write an entry and to read it back,
// so an entry is stored in the form it is read in.
//
// Every schema is a `z.strictObject`: a field the schema does not name rejects
// the entry, on write and on read, which keeps transaction descriptions and
// comments out of the details. Entries never change, so the schema of an
// existing kind may only gain optional fields; dropping a field or changing
// its meaning takes a new kind. Amounts are stored as text of digits, since a
// JSON number loses precision past 2^53, and read back as `bigint`.
//
// Loaded by the database tests and by plain `node` scripts, so it imports only
// packages and relative `.ts` paths.

import { z } from "zod";

import {
  accountType,
  bankAccountMapping,
  bankHeldReason,
  bankSyncTrigger,
  budgetPlanningMethod,
  categoryKind,
  categorySuggestionSource,
  categoryType,
  classificationRuleKind,
  classificationRuleOrigin,
  fixedPlanDirection,
  fixedPlanFrequency,
  historyEntryKind,
  historySource,
  openingBalanceSource,
  reportingClass,
  reportingScope,
  tagColor,
} from "../db/schema.ts";
import { MonthSchema } from "../reporting/month.ts";
import {
  AccountIdSchema,
  BankConnectionAccountIdSchema,
  BankConnectionIdSchema,
  BankHeldRecordIdSchema,
  BankSyncRunIdSchema,
  BudgetIdSchema,
  CategoryIdSchema,
  ClassificationRuleIdSchema,
  FixedPlanItemIdSchema,
  type HistoryBatchId,
  PersonIdSchema,
  TagIdSchema,
  type TransactionId,
  TransactionIdSchema,
} from "../ids.ts";

export type HistoryEntryKind = (typeof historyEntryKind.enumValues)[number];
export type HistorySource = (typeof historySource.enumValues)[number];

/** An amount in minor units: text of digits with an optional minus in JSON, `bigint` in code. */
const AmountMinorSchema = z.codec(z.string().regex(/^-?\d+$/), z.bigint(), {
  decode: (text) => BigInt(text),
  encode: (amount) => amount.toString(),
});

/**
 * A part of a transaction as it was before or after a decision, without its
 * ID (a new split replaces the parts with new IDs).
 */
export const PartSnapshotSchema = z.strictObject({
  categoryId: CategoryIdSchema,
  amountMinor: AmountMinorSchema,
  label: z.string().nullable(),
  reportingClass: z.enum(reportingClass.enumValues),
  approved: z.boolean(),
});
export type PartSnapshot = z.output<typeof PartSnapshotSchema>;
/** A part snapshot in its stored JSON form. */
export type PartSnapshotJson = z.input<typeof PartSnapshotSchema>;

/**
 * The suggestion an approval took its target from: its source only, never
 * the rule or its pattern (optional: older entries and other approvals have
 * none).
 */
export const ApprovedSuggestionSchema = z.strictObject({
  source: z.enum(categorySuggestionSource.enumValues),
});
export type ApprovedSuggestion = z.output<typeof ApprovedSuggestionSchema>;

/** The parts of a transaction before and after a decision about its classification. */
export const ClassificationChangeDetailsSchema = z.strictObject({
  before: z.array(PartSnapshotSchema),
  after: z.array(PartSnapshotSchema),
  suggestion: ApprovedSuggestionSchema.optional(),
});
export type ClassificationChangeDetails = z.output<typeof ClassificationChangeDetailsSchema>;

/**
 * What the one-time migration from the old version moved, as counts, and how
 * many labels it gave one spelling in their category (a category and a label
 * key each); entries written before that count have no such field.
 */
export const LegacyDataMigratedDetailsSchema = z.strictObject({
  accounts: z.int().nonnegative(),
  categories: z.int().nonnegative(),
  transactions: z.int().nonnegative(),
  labelSpellingsUnified: z.int().nonnegative().optional(),
  /** The people the layout file made the migration create (optional: older entries have none). */
  people: z.int().nonnegative().optional(),
  /** Whether the layout file gave a built-in category another name (optional, as `people`). */
  builtinRenamed: z.boolean().optional(),
  /** The opening balances of the accounts moved over (optional, as `people`). */
  openingBalances: z.int().nonnegative().optional(),
  /** The budgets moved over (optional, as `people`). */
  budgets: z.int().nonnegative().optional(),
  /** Their items, the planned refunds among them (optional, as `people`). */
  budgetItems: z.int().nonnegative().optional(),
  /** Old negative items of expense moved over as planned income in the refunds (optional, as `people`). */
  plannedRefunds: z.int().nonnegative().optional(),
  /** The recurring series of the old version moved over as fixed items (optional, as `people`). */
  fixedItems: z.int().nonnegative().optional(),
  /** The occurrences the old version stored for them, checked and left out (optional, as `people`). */
  skippedOccurrences: z.int().nonnegative().optional(),
  /** Occurrences of those items before the month of the migration matched to the one transaction that paid each in full (optional, as `people`). */
  pastOccurrencesMatched: z.int().nonnegative().optional(),
  /** The other occurrences of those items before the month of the migration, stored as skipped (optional, as `people`). */
  pastOccurrencesSkipped: z.int().nonnegative().optional(),
  /** The classification rules moved over, those deleted among them (optional, as `people`). */
  rules: z.int().nonnegative().optional(),
  /** Rules moved over as deleted: not active or not approved in the old version (optional, as `people`). */
  rulesDeleted: z.int().nonnegative().optional(),
  /** Labels of rules dropped outside a labeled category (optional, as `people`). */
  ruleLabelsDropped: z.int().nonnegative().optional(),
  /** Transactions given the name of their old merchant as the name of their other party (optional, as `people`). */
  counterparties: z.int().nonnegative().optional(),
});
export type LegacyDataMigratedDetails = z.output<typeof LegacyDataMigratedDetailsSchema>;

/**
 * A person added or renamed: only its ID, since the history shows the name a
 * record has now and keeps no history of names.
 */
export const PersonDetailsSchema = z.strictObject({ personId: PersonIdSchema });

/** A person deleted, with a snapshot of its name: the record is gone. */
export const PersonDeletedDetailsSchema = z.strictObject({
  personId: PersonIdSchema,
  removedName: z.string(),
});

/** A currency code as accounts keep it: three capital letters. */
const CurrencySchema = z.string().regex(/^[A-Z]{3}$/);

/**
 * The reporting scopes an entry may hold: those of the schema, plus the
 * retired `excluded`, which entries written while it existed still hold.
 * Entries never change, so the history reads them with it; writes take their
 * values from the schema, which no longer has it.
 */
export const HISTORY_REPORTING_SCOPES = [...reportingScope.enumValues, "excluded"] as const;
export type HistoryReportingScope = (typeof HISTORY_REPORTING_SCOPES)[number];

/**
 * An account added: its fields except the name, which the history shows as
 * the account has it now, with no history of names.
 */
export const AccountCreatedDetailsSchema = z.strictObject({
  accountId: AccountIdSchema,
  type: z.enum(accountType.enumValues),
  currency: CurrencySchema,
  reportingScope: z.enum(HISTORY_REPORTING_SCOPES),
  personId: PersonIdSchema,
});

/** The fields of an account an edit changed, each with its value on one side of the edit. */
const AccountFieldChangesSchema = z.strictObject({
  type: z.enum(accountType.enumValues).optional(),
  currency: CurrencySchema.optional(),
  reportingScope: z.enum(HISTORY_REPORTING_SCOPES).optional(),
  personId: PersonIdSchema.optional(),
});

/**
 * An account edited: whether its name changed (the name itself is no field:
 * no history of names), and the other fields that changed, before and after,
 * with the same fields on both sides.
 */
export const AccountUpdatedDetailsSchema = z.strictObject({
  accountId: AccountIdSchema,
  nameChanged: z.boolean(),
  before: AccountFieldChangesSchema,
  after: AccountFieldChangesSchema,
});
export type AccountUpdatedDetails = z.output<typeof AccountUpdatedDetailsSchema>;

/** An account deleted, with a snapshot of its name: the record is gone. */
export const AccountDeletedDetailsSchema = z.strictObject({
  accountId: AccountIdSchema,
  removedName: z.string(),
});

/**
 * The person of a transaction set by hand before and after a change; null is
 * none, the transaction taking the person of its account.
 */
export const TransactionPersonChangedDetailsSchema = z.strictObject({
  before: PersonIdSchema.nullable(),
  after: PersonIdSchema.nullable(),
});

/**
 * The reporting scope of a transaction set by hand before and after a change;
 * null is none, the transaction taking the scope of its account.
 */
export const TransactionScopeChangedDetailsSchema = z.strictObject({
  before: z.enum(HISTORY_REPORTING_SCOPES).nullable(),
  after: z.enum(HISTORY_REPORTING_SCOPES).nullable(),
});

/** What happened to the comment of a transaction. */
export const COMMENT_CHANGES = ["added", "changed", "removed"] as const;
export type CommentChange = (typeof COMMENT_CHANGES)[number];

/** A comment of a transaction added, changed or removed: never its text. */
export const TransactionCommentChangedDetailsSchema = z.strictObject({
  change: z.enum(COMMENT_CHANGES),
});

/**
 * A transaction moved to another account of the same currency: the account
 * before and after. A move of several transactions at once gives each its
 * entry, all with the batch of the move.
 */
export const TransactionAccountChangedDetailsSchema = z.strictObject({
  fromAccountId: AccountIdSchema,
  toAccountId: AccountIdSchema,
});

/**
 * An account merged into another of the same currency: the account that went
 * away and the one that took its rows, a snapshot of the name of the one that
 * went away (the record is gone), and the number of rows moved over: its
 * transactions and the old accounts of the previous version it was made from.
 * One entry for the whole merge, none for each transaction moved. Since the
 * opening balances, also the months whose stored balances of the two
 * accounts were summed and those whose balance of the source alone was
 * deleted; an entry written before has no such fields. Since the connections
 * to banks, also the accounts of banks that were assigned to the source and
 * download into the target from then on (`bankMappingsMoved`; an entry
 * written before has none). Since the fixed items of the plan, also the terms
 * of fixed items moved to the target (`fixedPlanTerms`), written only when
 * the source had any. Since the classification rules, also the rules not
 * deleted that were narrowed to the source and are narrowed to the target from
 * then on (`classificationRules`), written only when there were any.
 */
export const AccountMergedDetailsSchema = z.strictObject({
  sourceId: AccountIdSchema,
  targetId: AccountIdSchema,
  removedName: z.string(),
  transactions: z.int().nonnegative(),
  legacyMapRows: z.int().nonnegative(),
  openingBalancesSummed: z.int().nonnegative().optional(),
  openingBalancesDropped: z.int().nonnegative().optional(),
  bankMappingsMoved: z.int().nonnegative().optional(),
  fixedPlanTerms: z.int().nonnegative().optional(),
  classificationRules: z.int().nonnegative().optional(),
});

/** A date as `YYYY-MM-DD`. */
const IsoDateSchema = z.iso.date();

/**
 * A transaction as it was added or deleted by hand: its account, booking date,
 * amount with its currency and its parts, never its description or comment.
 */
const TransactionSnapshotSchema = z.strictObject({
  accountId: AccountIdSchema,
  bookingDate: IsoDateSchema,
  amountMinor: AmountMinorSchema,
  currency: CurrencySchema,
  parts: z.array(PartSnapshotSchema),
});

/**
 * A transaction added by hand, with the part it was added with when a category
 * was chosen: one entry, not a separate approval.
 */
export const TransactionCreatedDetailsSchema = TransactionSnapshotSchema;

/**
 * A transaction added by hand deleted: a snapshot of it as it was, since the
 * record is gone; the description and the comment stay out of it. When the
 * transaction paid an occurrence of a fixed item, the match broken with it:
 * the item and the due date of the occurrence, which is expected again (an
 * optional field: entries written before the matches have none). `tagIds` are
 * the tags it had, left out when it had none.
 */
export const TransactionDeletedDetailsSchema = TransactionSnapshotSchema.extend({
  fixedPlanMatch: z
    .strictObject({
      itemId: FixedPlanItemIdSchema,
      dueDate: IsoDateSchema,
    })
    .optional(),
  tagIds: z.array(TagIdSchema).min(1).optional(),
});

/** The fields of a transaction added by hand that a correction changed, on one side of it. */
const TransactionFieldChangesSchema = z.strictObject({
  bookingDate: IsoDateSchema.optional(),
  amountMinor: AmountMinorSchema.optional(),
});

/**
 * A transaction added by hand corrected: its booking date and amount before
 * and after, with the same fields on both sides and only those that changed,
 * and whether its description changed (never its text). A new account is an
 * entry of its own (`transaction_account_changed`). A new amount of a
 * transaction with one part moves that part with it: `parts` then holds the
 * part before and after, as every change of the parts records them (an
 * optional field: entries written before it have none).
 */
export const TransactionUpdatedDetailsSchema = z.strictObject({
  before: TransactionFieldChangesSchema,
  after: TransactionFieldChangesSchema,
  descriptionChanged: z.boolean(),
  parts: ClassificationChangeDetailsSchema.optional(),
});
export type TransactionUpdatedDetails = z.output<typeof TransactionUpdatedDetailsSchema>;

/**
 * The labels of a category given one spelling: for each label, the spellings
 * its parts had (`from`, the old ones), the spelling they have now (`to`) and
 * how many parts changed. Labels are values of the category, not descriptions.
 */
export const LabelSpellingsUnifiedDetailsSchema = z.strictObject({
  categoryId: CategoryIdSchema,
  labels: z.array(
    z.strictObject({
      from: z.array(z.string()),
      to: z.string(),
      parts: z.int().positive(),
    }),
  ),
});
export type LabelSpellingsUnifiedDetails = z.output<typeof LabelSpellingsUnifiedDetailsSchema>;

/**
 * A category added: where (the root above it, null for a root) and with which
 * kind and type; its name is no field, since the history shows the name a
 * record has now and keeps no history of names.
 */
export const CategoryCreatedDetailsSchema = z.strictObject({
  categoryId: CategoryIdSchema,
  parentId: CategoryIdSchema.nullable(),
  kind: z.enum(categoryKind.enumValues),
  type: z.enum(categoryType.enumValues),
});

/** The fields of a category an edit changed, on one side of it, besides the name and the labels. */
const CategoryFieldChangesSchema = z.strictObject({
  kind: z.enum(categoryKind.enumValues).optional(),
});

/**
 * A category edited: whether its name changed (never the name itself) and its
 * kind before and after when it changed, with the same fields on both sides.
 * Turning its labels on or off is an entry of its own.
 */
export const CategoryUpdatedDetailsSchema = z.strictObject({
  categoryId: CategoryIdSchema,
  nameChanged: z.boolean(),
  before: CategoryFieldChangesSchema,
  after: CategoryFieldChangesSchema,
});
export type CategoryUpdatedDetails = z.output<typeof CategoryUpdatedDetailsSchema>;

/**
 * A category moved up or down among its siblings: its position before and
 * after, from 0. The sibling it swapped places with gets no entry.
 */
export const CategoryReorderedDetailsSchema = z.strictObject({
  categoryId: CategoryIdSchema,
  fromPosition: z.int().nonnegative(),
  toPosition: z.int().nonnegative(),
});

/**
 * The labels of a category turned on or off: how many parts got the label of
 * parts without one, or lost it, and for each column of another area that
 * follows the labels (items of budgets, terms of fixed items), how many of its
 * rows did (`references`, written when any did; absent in the entries from
 * before the plan). One entry for the category, none for each transaction.
 */
export const CategoryLabelsDetailsSchema = z.strictObject({
  categoryId: CategoryIdSchema,
  parts: z.int().nonnegative(),
  references: z
    .array(
      z.strictObject({
        table: z.string(),
        updated: z.int().nonnegative(),
      }),
    )
    .optional(),
});

/** A category deleted, with a snapshot of its name: the record is gone. */
export const CategoryDeletedDetailsSchema = z.strictObject({
  categoryId: CategoryIdSchema,
  removedName: z.string(),
});

/**
 * A label of a category renamed: its spelling before (`from`) and after
 * (`to`) and the number of its parts; when the new name was the name of
 * another label of the category, that label (`joined`, its spelling and its
 * parts), which the rename joined into it; and for each column of another
 * area that holds labels of the category, how many of its rows took the new
 * name and how many were joined. Labels are values of the category, not
 * descriptions.
 */
export const LabelRenamedDetailsSchema = z.strictObject({
  categoryId: CategoryIdSchema,
  from: z.string(),
  to: z.string(),
  parts: z.int().nonnegative(),
  joined: z
    .strictObject({
      label: z.string(),
      parts: z.int().nonnegative(),
    })
    .nullable(),
  references: z.array(
    z.strictObject({
      table: z.string(),
      updated: z.int().nonnegative(),
      merged: z.int().nonnegative(),
    }),
  ),
});
export type LabelRenamedDetails = z.output<typeof LabelRenamedDetailsSchema>;

/**
 * A category moved to another place in the tree: the root it was under and
 * the root it went under, null for the level of the roots. It goes at the end
 * of its new siblings; its kind and labels stay.
 */
export const CategoryMovedDetailsSchema = z.strictObject({
  categoryId: CategoryIdSchema,
  fromParentId: CategoryIdSchema.nullable(),
  toParentId: CategoryIdSchema.nullable(),
});

/**
 * A category merged into another: the category that went away and the one
 * that took its rows, a snapshot of the name of the one that went away (the
 * record is gone), the number of parts and old classification results moved
 * over, how many of those parts got a label from the name of the category
 * gone (a category without labels merged into one with labels) and how many
 * took the spelling a label already has in the target, the kind before
 * and after when the parts took another kind from the target (null when both
 * had the same), and how many items of budgets moved over and how many of
 * them were summed into an item of the target (`budgetItems`,
 * `budgetItemsJoined`, written when the source had items), and how many
 * terms of fixed items of the plan moved over (`fixedPlanTerms`, written when
 * the source had any), and how many matches of occurrences of fixed items to
 * transactions froze the source and moved over (`fixedPlanMatches`, written
 * when there were any), and how many classification rules not deleted moved
 * over (`classificationRules`, written when there were any). One entry for the
 * whole merge, none for each transaction.
 */
export const CategoryMergedDetailsSchema = z.strictObject({
  sourceId: CategoryIdSchema,
  targetId: CategoryIdSchema,
  removedName: z.string(),
  parts: z.int().nonnegative(),
  legacyResults: z.int().nonnegative(),
  labelsAssigned: z.int().nonnegative(),
  labelsUnified: z.int().nonnegative(),
  kindChanged: z
    .strictObject({
      before: z.enum(categoryKind.enumValues),
      after: z.enum(categoryKind.enumValues),
    })
    .nullable(),
  /** Absent before the budgets, and for a source without items of budgets. */
  budgetItems: z.int().nonnegative().optional(),
  budgetItemsJoined: z.int().nonnegative().optional(),
  /** Absent before the fixed items, and for a source without terms of fixed items. */
  fixedPlanTerms: z.int().nonnegative().optional(),
  /** Absent before the matches of occurrences, and for a source without any. */
  fixedPlanMatches: z.int().nonnegative().optional(),
  /** Absent before the classification rules, and for a source without rules not deleted. */
  classificationRules: z.int().nonnegative().optional(),
});
export type CategoryMergedDetails = z.output<typeof CategoryMergedDetailsSchema>;

/**
 * A stored opening balance as it was before or after a decision: its amount,
 * where it came from and the computed balance remembered with it (null for
 * none).
 */
export const OpeningBalanceSnapshotSchema = z.strictObject({
  amountMinor: AmountMinorSchema,
  source: z.enum(openingBalanceSource.enumValues),
  keptComputedMinor: AmountMinorSchema.nullable(),
});
export type OpeningBalanceSnapshot = z.output<typeof OpeningBalanceSnapshotSchema>;

/**
 * A decision about the opening balance of an account on the first day of a
 * month: the account, the month, the currency of the account and the stored
 * balance before and after; `before` is null when there was none (a balance
 * entered for the first time), `after` when the balance was deleted. The name
 * of the account is no field: the history shows the name it has now.
 */
export const OpeningBalanceChangeDetailsSchema = z.strictObject({
  accountId: AccountIdSchema,
  month: MonthSchema,
  currency: CurrencySchema,
  before: OpeningBalanceSnapshotSchema.nullable(),
  after: OpeningBalanceSnapshotSchema.nullable(),
});
export type OpeningBalanceChangeDetails = z.output<typeof OpeningBalanceChangeDetailsSchema>;

/**
 * A bank connected: the new connection and how many accounts of the bank it
 * brought, the business ones (never downloaded) among them. The name of the
 * bank is no field: only the deletion of a connection keeps it.
 */
export const BankConnectedDetailsSchema = z.strictObject({
  connectionId: BankConnectionIdSchema,
  accounts: z.int().nonnegative(),
  businessAccounts: z.int().nonnegative(),
});

/**
 * What was chosen for an account of a bank on one side of a change: not yet
 * (`unassigned`), no download (`ignored`), or an account to download into
 * with the first day to take (`fetchFrom`, left out for all the bank gives).
 */
const BankAccountMappingSnapshotSchema = z.strictObject({
  mapping: z.enum(bankAccountMapping.enumValues),
  accountId: AccountIdSchema.optional(),
  fetchFrom: IsoDateSchema.optional(),
});
export type BankAccountMappingSnapshot = z.output<typeof BankAccountMappingSnapshotSchema>;

/**
 * The accounts of a bank assigned to accounts of the app, or not downloaded:
 * for each account of the bank whose choice changed, the choice before and
 * after. One entry for the whole save of the page of the connection.
 */
export const BankAccountsAssignedDetailsSchema = z.strictObject({
  connectionId: BankConnectionIdSchema,
  changes: z
    .array(
      z.strictObject({
        connectionAccountId: BankConnectionAccountIdSchema,
        before: BankAccountMappingSnapshotSchema,
        after: BankAccountMappingSnapshotSchema,
      }),
    )
    .min(1),
});
export type BankAccountsAssignedDetails = z.output<typeof BankAccountsAssignedDetailsSchema>;

/**
 * A download from a bank that changed the data: the connection, the run, what
 * started it, how many transactions it inserted, how many known ones it gave
 * the name of the other party they lacked, how many transactions it put aside
 * for a decision for the first time, and the accounts of the app these
 * changes are on. A download that changed nothing appends no entry. Never a
 * description, a name of the other party, an amount or the name of the bank.
 */
export const BankSyncCompletedDetailsSchema = z.strictObject({
  connectionId: BankConnectionIdSchema,
  runId: BankSyncRunIdSchema,
  trigger: z.enum(bankSyncTrigger.enumValues),
  inserted: z.int().nonnegative(),
  counterpartiesFilled: z.int().nonnegative(),
  held: z.int().nonnegative(),
  accountIds: z.array(AccountIdSchema).min(1),
});
export type BankSyncCompletedDetails = z.output<typeof BankSyncCompletedDetailsSchema>;

/**
 * What can be decided about a transaction of a bank that waits for a
 * decision: take it in as a new transaction (`add`), turn it down as a
 * duplicate (`skip`), take it in in place of the transaction added by hand it
 * looks like (`replace`), take the change of the bank into the known
 * transaction (`apply`), or keep the transaction as it is (`keep`).
 */
export const BANK_HELD_DECISIONS = ["add", "skip", "replace", "apply", "keep"] as const;
export type BankHeldDecision = (typeof BANK_HELD_DECISIONS)[number];

/** The fields of a transaction a change of the bank changed, on one side of it. */
const BankRecordFieldChangesSchema = z.strictObject({
  bookingDate: IsoDateSchema.optional(),
  amountMinor: AmountMinorSchema.optional(),
});

/**
 * A transaction of a bank that waited for a decision, decided: the row that
 * waited, why it waited, what was decided and the account of the app it is
 * on. A change of the bank taken in (`apply`) adds the booking date and the
 * amount before and after, with the same fields on both sides and only those
 * that changed, and whether the description and the name of the other party
 * changed (never their text). A transaction added by hand replaced
 * (`replace`) adds the replaced transaction, which has its own entry
 * (`transaction_deleted`) in the same batch, and the parts the transaction of
 * the bank took from it (`before` empty, `after` the parts). Never a
 * description, a name of the other party or the name of the bank.
 */
export const BankRecordResolvedDetailsSchema = z.strictObject({
  heldRecordId: BankHeldRecordIdSchema,
  reason: z.enum(bankHeldReason.enumValues),
  decision: z.enum(BANK_HELD_DECISIONS),
  accountId: AccountIdSchema,
  change: z
    .strictObject({
      before: BankRecordFieldChangesSchema,
      after: BankRecordFieldChangesSchema,
      descriptionChanged: z.boolean(),
      counterpartyChanged: z.boolean(),
    })
    .optional(),
  replacedTransactionId: TransactionIdSchema.optional(),
  parts: ClassificationChangeDetailsSchema.optional(),
});
export type BankRecordResolvedDetails = z.output<typeof BankRecordResolvedDetailsSchema>;

/**
 * A connection to a bank removed by the user, and the accounts of the app its
 * accounts of the bank were assigned to (the subjects of the entry; none when
 * no account was assigned). When the intermediary confirmed the end of the
 * consent, or the session was already gone (`consentRevoked: true`), the
 * connection is deleted, so the entry keeps a snapshot of the name of its bank
 * (`bankName`). When it did not (`consentRevoked: false`), the connection
 * stays, unused, until a retry deletes it with an entry of its own; then no
 * name is kept.
 */
export const BankConnectionRemovedDetailsSchema = z.discriminatedUnion("consentRevoked", [
  z.strictObject({
    connectionId: BankConnectionIdSchema,
    consentRevoked: z.literal(true),
    bankName: z.string().min(1),
    accountIds: z.array(AccountIdSchema),
  }),
  z.strictObject({
    connectionId: BankConnectionIdSchema,
    consentRevoked: z.literal(false),
    accountIds: z.array(AccountIdSchema),
  }),
]);
export type BankConnectionRemovedDetails = z.output<typeof BankConnectionRemovedDetailsSchema>;

/**
 * The consent of a connection to a bank renewed by a new sign-in at the bank:
 * the same connection gets the new session, and its accounts of the bank are
 * matched by their `identification_hash`. How many of them the new session
 * still had (`accountsKept`, each keeping its choice), how many it brought
 * for the first time (`accountsNew`, waiting for a choice) and how many it no
 * longer had (`accountsMissing`, not downloaded until a session has them
 * again), and the accounts of the app the accounts of the bank are assigned
 * to (the subjects of the entry). Never the session, an ID of an account at
 * the intermediary or the name of the bank.
 */
export const BankConnectionRenewedDetailsSchema = z.strictObject({
  connectionId: BankConnectionIdSchema,
  accountsKept: z.int().nonnegative(),
  accountsNew: z.int().nonnegative(),
  accountsMissing: z.int().nonnegative(),
  accountIds: z.array(AccountIdSchema),
});
export type BankConnectionRenewedDetails = z.output<typeof BankConnectionRenewedDetailsSchema>;

/**
 * An item of a budget as it was before or after a save of the plan of its
 * month: its category, its label, its amount without a sign, its reporting
 * class and how its amount was worked out. Never its note, which is text of
 * the user: a change of it is only marked (`noteChanged`).
 */
export const BudgetItemSnapshotSchema = z.strictObject({
  categoryId: CategoryIdSchema,
  label: z.string().nullable(),
  amountMinor: AmountMinorSchema,
  reportingClass: z.enum(reportingClass.enumValues),
  planningMethod: z.enum(budgetPlanningMethod.enumValues),
  lookbackMonths: z.int().min(1).max(24).nullable(),
});
export type BudgetItemSnapshot = z.output<typeof BudgetItemSnapshotSchema>;

/**
 * The plan of a month saved: the budget, its month and currency, whether the
 * save created it, and the items it added, removed and changed (an item is
 * one by its category and label key), each changed one before and after and
 * whether its note changed. The categories of the items are the subjects of
 * the entry.
 */
export const BudgetSavedDetailsSchema = z.strictObject({
  budgetId: BudgetIdSchema,
  month: MonthSchema,
  currency: CurrencySchema,
  created: z.boolean(),
  added: z.array(BudgetItemSnapshotSchema),
  removed: z.array(BudgetItemSnapshotSchema),
  changed: z.array(
    z.strictObject({
      before: BudgetItemSnapshotSchema,
      after: BudgetItemSnapshotSchema,
      noteChanged: z.boolean(),
    }),
  ),
});
export type BudgetSavedDetails = z.output<typeof BudgetSavedDetailsSchema>;

/**
 * The schedule of a fixed item of the plan: how often it comes back, every
 * how many of that, its first due date and the last day a due date may fall
 * on (null for none).
 */
export const FixedPlanScheduleSnapshotSchema = z.strictObject({
  frequency: z.enum(fixedPlanFrequency.enumValues),
  interval: z.int().min(1).max(120),
  startDate: IsoDateSchema,
  endDate: IsoDateSchema.nullable(),
});
export type FixedPlanScheduleSnapshot = z.output<typeof FixedPlanScheduleSnapshotSchema>;

/**
 * The terms of a fixed item from a month on (`effectiveFrom`, its first day):
 * the amount without a sign, the category with its label, the reporting class
 * and the account (null for none).
 */
export const FixedPlanTermsSnapshotSchema = z.strictObject({
  effectiveFrom: IsoDateSchema,
  amountMinor: AmountMinorSchema,
  categoryId: CategoryIdSchema,
  label: z.string().nullable(),
  reportingClass: z.enum(reportingClass.enumValues),
  accountId: AccountIdSchema.nullable(),
});
export type FixedPlanTermsSnapshot = z.output<typeof FixedPlanTermsSnapshotSchema>;

/**
 * A fixed item added: its direction, currency, schedule and the terms it
 * starts with. Never its name or note: the history shows the name the item
 * has now.
 */
export const FixedItemCreatedDetailsSchema = z.strictObject({
  itemId: FixedPlanItemIdSchema,
  direction: z.enum(fixedPlanDirection.enumValues),
  currency: CurrencySchema,
  schedule: FixedPlanScheduleSnapshotSchema,
  terms: FixedPlanTermsSnapshotSchema,
});
export type FixedItemCreatedDetails = z.output<typeof FixedItemCreatedDetailsSchema>;

/**
 * A fixed item changed from a month on (`fromMonth`): its currency, the terms
 * in force in that month before and after the change, how many terms planned for later
 * months it replaced, whether its name and its note changed (never their
 * text) and, when its schedule changed, the schedule before and after.
 */
export const FixedItemChangedDetailsSchema = z.strictObject({
  itemId: FixedPlanItemIdSchema,
  currency: CurrencySchema,
  fromMonth: MonthSchema,
  before: FixedPlanTermsSnapshotSchema,
  after: FixedPlanTermsSnapshotSchema,
  replacedLaterTerms: z.int().nonnegative(),
  nameChanged: z.boolean(),
  noteChanged: z.boolean(),
  schedule: z
    .strictObject({
      before: FixedPlanScheduleSnapshotSchema,
      after: FixedPlanScheduleSnapshotSchema,
    })
    .optional(),
});
export type FixedItemChangedDetails = z.output<typeof FixedItemChangedDetailsSchema>;

/**
 * A fixed item ended: its end date before (null for none) and after, how
 * many decisions about occurrences after the new end were deleted with it,
 * and the category and account of the terms in force on the end date.
 */
export const FixedItemEndedDetailsSchema = z.strictObject({
  itemId: FixedPlanItemIdSchema,
  endDate: z.strictObject({
    before: IsoDateSchema.nullable(),
    after: IsoDateSchema,
  }),
  removedEvents: z.int().nonnegative(),
  categoryId: CategoryIdSchema,
  accountId: AccountIdSchema.nullable(),
});
export type FixedItemEndedDetails = z.output<typeof FixedItemEndedDetailsSchema>;

/**
 * A fixed item deleted, with a snapshot of its name (the record is gone) and
 * the terms it had, whose categories and accounts the entry is about too.
 */
export const FixedItemDeletedDetailsSchema = z.strictObject({
  itemId: FixedPlanItemIdSchema,
  removedName: z.string(),
  terms: z.array(FixedPlanTermsSnapshotSchema),
});
export type FixedItemDeletedDetails = z.output<typeof FixedItemDeletedDetailsSchema>;

/** What was decided about one occurrence: skipped, or another amount (null for that of the terms). */
const FixedOccurrenceStateSchema = z.strictObject({
  skipped: z.boolean(),
  amountMinor: AmountMinorSchema.nullable(),
});
export type FixedOccurrenceState = z.output<typeof FixedOccurrenceStateSchema>;

/**
 * One occurrence of a fixed item skipped, given another amount or put back
 * to the terms: its due date, the currency of the item, its state before and
 * after, and the category and account of the terms of its month.
 */
export const FixedOccurrenceSetDetailsSchema = z.strictObject({
  itemId: FixedPlanItemIdSchema,
  currency: CurrencySchema,
  dueDate: IsoDateSchema,
  before: FixedOccurrenceStateSchema,
  after: FixedOccurrenceStateSchema,
  categoryId: CategoryIdSchema,
  accountId: AccountIdSchema.nullable(),
});
export type FixedOccurrenceSetDetails = z.output<typeof FixedOccurrenceSetDetailsSchema>;

/**
 * The values of an occurrence of a fixed item frozen by its match to a
 * transaction: what it planned (its amount without a sign, in the currency of
 * the item), its category with the label and its reporting class.
 */
export const FixedOccurrenceResolvedSchema = z.strictObject({
  amountMinor: AmountMinorSchema,
  categoryId: CategoryIdSchema,
  label: z.string().nullable(),
  reportingClass: z.enum(reportingClass.enumValues),
});
export type FixedOccurrenceResolved = z.output<typeof FixedOccurrenceResolvedSchema>;

/**
 * An occurrence of a fixed item matched to the transaction of the entry, after
 * the user confirmed it, or that match undone: the item, the due date, the
 * currency of the item and the values the match froze. The match changes no
 * total: the transaction counts in the execution by its own parts.
 */
export const FixedOccurrenceMatchDetailsSchema = z.strictObject({
  itemId: FixedPlanItemIdSchema,
  dueDate: IsoDateSchema,
  currency: CurrencySchema,
  resolved: FixedOccurrenceResolvedSchema,
});
export type FixedOccurrenceMatchDetails = z.output<typeof FixedOccurrenceMatchDetailsSchema>;

/**
 * The transaction of the entry turned down as the match of one occurrence of
 * a fixed item, which no longer suggests it: the item, the due date and the
 * category of the terms of its month.
 */
export const FixedCandidateDismissedDetailsSchema = z.strictObject({
  itemId: FixedPlanItemIdSchema,
  dueDate: IsoDateSchema,
  categoryId: CategoryIdSchema,
});
export type FixedCandidateDismissedDetails = z.output<typeof FixedCandidateDismissedDetailsSchema>;

/**
 * A classification rule added or deleted (hidden): its kind, the category,
 * label and reporting class it suggests, its priority, the direction and the
 * account it is narrowed to (null for any) and where it came from. Never its
 * pattern or the name of the other party, which may come from a description.
 */
export const RuleDetailsSchema = z.strictObject({
  ruleId: ClassificationRuleIdSchema,
  kind: z.enum(classificationRuleKind.enumValues),
  categoryId: CategoryIdSchema,
  label: z.string().nullable(),
  reportingClass: z.enum(reportingClass.enumValues),
  priority: z.int().min(0).max(10000),
  direction: z.enum(fixedPlanDirection.enumValues).nullable(),
  accountId: AccountIdSchema.nullable(),
  origin: z.enum(classificationRuleOrigin.enumValues),
});
export type RuleDetails = z.output<typeof RuleDetailsSchema>;

const TagColorSchema = z.enum(tagColor.enumValues);

/**
 * A tag made where it was first put on a transaction, with the colour it got.
 * Its name is read from the tag, or from the entry of its deletion.
 */
export const TagCreatedDetailsSchema = z.strictObject({
  tagId: TagIdSchema,
  color: TagColorSchema,
});

/** A tag given another name; the names stay out, as those of a person renamed. */
export const TagRenamedDetailsSchema = z.strictObject({ tagId: TagIdSchema });

/** A tag given another colour. */
export const TagRecoloredDetailsSchema = z.strictObject({
  tagId: TagIdSchema,
  before: TagColorSchema,
  after: TagColorSchema,
});

/** A tag deleted: the name it had and the number of transactions it was taken off. */
export const TagDeletedDetailsSchema = z.strictObject({
  tagId: TagIdSchema,
  removedName: z.string(),
  transactions: z.int().nonnegative(),
});

/**
 * The tags of the transaction of the entry changed: only those really put on
 * it and taken off it, at least one in total.
 */
export const TransactionTagsChangedDetailsSchema = z
  .strictObject({
    added: z.array(TagIdSchema),
    removed: z.array(TagIdSchema),
  })
  .refine((details) => details.added.length + details.removed.length > 0);

/** The details schema of every kind; a kind without one does not compile. */
export const historyDetailsSchemas = {
  classification_assigned: ClassificationChangeDetailsSchema,
  classification_changed: ClassificationChangeDetailsSchema,
  classification_approved: ClassificationChangeDetailsSchema,
  legacy_data_migrated: LegacyDataMigratedDetailsSchema,
  // The parts when the approval was withdrawn, and the same parts not approved.
  approval_withdrawn: ClassificationChangeDetailsSchema,
  // A split saved and approved: two or more parts on either side.
  split_saved: ClassificationChangeDetailsSchema,
  person_created: PersonDetailsSchema,
  person_renamed: PersonDetailsSchema,
  person_deleted: PersonDeletedDetailsSchema,
  account_created: AccountCreatedDetailsSchema,
  account_updated: AccountUpdatedDetailsSchema,
  account_deleted: AccountDeletedDetailsSchema,
  transaction_person_changed: TransactionPersonChangedDetailsSchema,
  transaction_scope_changed: TransactionScopeChangedDetailsSchema,
  transaction_comment_changed: TransactionCommentChangedDetailsSchema,
  transaction_account_changed: TransactionAccountChangedDetailsSchema,
  account_merged: AccountMergedDetailsSchema,
  transaction_created: TransactionCreatedDetailsSchema,
  transaction_updated: TransactionUpdatedDetailsSchema,
  transaction_deleted: TransactionDeletedDetailsSchema,
  label_spellings_unified: LabelSpellingsUnifiedDetailsSchema,
  category_created: CategoryCreatedDetailsSchema,
  category_updated: CategoryUpdatedDetailsSchema,
  category_reordered: CategoryReorderedDetailsSchema,
  category_labels_enabled: CategoryLabelsDetailsSchema,
  category_labels_disabled: CategoryLabelsDetailsSchema,
  category_deleted: CategoryDeletedDetailsSchema,
  label_renamed: LabelRenamedDetailsSchema,
  category_moved: CategoryMovedDetailsSchema,
  category_merged: CategoryMergedDetailsSchema,
  // A balance entered or corrected by hand.
  opening_balance_set: OpeningBalanceChangeDetailsSchema,
  // The computed balance taken as the stored one.
  opening_balance_computed_accepted: OpeningBalanceChangeDetailsSchema,
  // The stored balance kept, the computed balance remembered with it.
  opening_balance_difference_kept: OpeningBalanceChangeDetailsSchema,
  // A balance entered by hand deleted: the month is computed again.
  opening_balance_deleted: OpeningBalanceChangeDetailsSchema,
  bank_connected: BankConnectedDetailsSchema,
  bank_accounts_assigned: BankAccountsAssignedDetailsSchema,
  bank_sync_completed: BankSyncCompletedDetailsSchema,
  bank_record_resolved: BankRecordResolvedDetailsSchema,
  bank_connection_removed: BankConnectionRemovedDetailsSchema,
  bank_connection_renewed: BankConnectionRenewedDetailsSchema,
  budget_saved: BudgetSavedDetailsSchema,
  fixed_item_created: FixedItemCreatedDetailsSchema,
  fixed_item_changed: FixedItemChangedDetailsSchema,
  fixed_item_ended: FixedItemEndedDetailsSchema,
  fixed_item_deleted: FixedItemDeletedDetailsSchema,
  fixed_occurrence_set: FixedOccurrenceSetDetailsSchema,
  fixed_occurrence_matched: FixedOccurrenceMatchDetailsSchema,
  fixed_occurrence_unmatched: FixedOccurrenceMatchDetailsSchema,
  fixed_candidate_dismissed: FixedCandidateDismissedDetailsSchema,
  rule_created: RuleDetailsSchema,
  rule_deleted: RuleDetailsSchema,
  tag_created: TagCreatedDetailsSchema,
  tag_renamed: TagRenamedDetailsSchema,
  tag_recolored: TagRecoloredDetailsSchema,
  tag_deleted: TagDeletedDetailsSchema,
  transaction_tags_changed: TransactionTagsChangedDetailsSchema,
} satisfies Record<HistoryEntryKind, z.ZodType>;

/** The details of an entry of kind `K`, as code works with them. */
export type HistoryDetails<K extends HistoryEntryKind> = z.output<
  (typeof historyDetailsSchemas)[K]
>;

/** An entry to append; the database gives its ID and the time it was recorded. */
export type NewHistoryEntry = {
  [K in HistoryEntryKind]: {
    kind: K;
    source: HistorySource;
    /** The transaction the decision is about, or null for one about no single transaction. */
    transactionId: TransactionId | null;
    /** Shared by the entries of one decision about several transactions. */
    batchId?: HistoryBatchId | null;
    details: HistoryDetails<K>;
  };
}[HistoryEntryKind];

/** The details schema of `kind`; throws for a value that is not a kind. */
export function detailsSchemaOf(kind: string): z.ZodType {
  if (!Object.hasOwn(historyDetailsSchemas, kind)) {
    throw new Error(`Unknown history entry kind "${kind}".`);
  }
  return historyDetailsSchemas[kind as HistoryEntryKind];
}

/**
 * Describes why details do not match the schema of their kind: the kind and
 * the paths and codes of the problems, never the values (a label is free text).
 */
export function detailsProblem(kind: string, error: z.ZodError): string {
  const problems = error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.code}`)
    .join(", ");
  return `The details of a history entry of kind "${kind}" do not match its schema (${problems}).`;
}

/** Reads the stored details of an entry of `kind`; throws when they do not match its schema. */
export function parseHistoryDetails<K extends HistoryEntryKind>(
  kind: K,
  json: unknown,
): HistoryDetails<K> {
  const result = detailsSchemaOf(kind).safeParse(json);
  if (!result.success) {
    throw new Error(detailsProblem(kind, result.error));
  }
  return result.data as HistoryDetails<K>;
}

/** A part snapshot in its stored form: the amount as text. Throws when it does not match. */
export function serializePartSnapshot(part: PartSnapshot): PartSnapshotJson {
  return PartSnapshotSchema.encode(part);
}
