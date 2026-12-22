// Database schema of the new version: people, accounts, categories, transactions and
// their parts, the budgets of the months and the fixed items of the plan, the
// history of decisions about them, the connections to banks with their
// downloads, the proposals of the chat, the classification rules with the
// suggestions of categories they give, the tags of transactions, and the tables
// that map rows of the old version to the records created from them or keep old
// data that has no target model yet.
//
// Loaded by the Next server, by plain `node` scripts and by drizzle-kit, so it
// imports only from packages, plus types through relative `.ts` paths. Enum
// values are English identifiers; the names shown to the user come from the
// translation file. New IDs are UUIDv7, given by PostgreSQL 18 (`uuidv7()`).
// Every ID column carries its brand from `ids.ts`, so the IDs that queries and
// `RETURNING` give back are branded where they leave the database.
//
// After a change here run `npm run db:generate` and commit the new migration.

import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type {
  AccountId,
  BankAuthorizationId,
  BankConnectionAccountId,
  BankConnectionId,
  BankHeldRecordId,
  BankSyncRunId,
  BudgetId,
  BudgetItemId,
  CategoryId,
  CategorySuggestionId,
  ChatProposalId,
  ClassificationRuleId,
  FixedPlanItemId,
  HistoryBatchId,
  HistoryEntryId,
  LegacyAccountId,
  LegacyBalanceSnapshotId,
  LegacyBankConnectionId,
  LegacyBankSyncRunId,
  LegacyBudgetAllocationId,
  LegacyBudgetId,
  LegacyCategoryId,
  LegacyClassificationResultId,
  LegacyClassificationRuleId,
  LegacyHistoricalProposalId,
  LegacyImportRunId,
  LegacyMerchantId,
  LegacyRecurringExpenseId,
  LegacySourceFileId,
  LegacyTransactionId,
  OpeningBalanceId,
  PersonId,
  TagId,
  TransactionId,
  TransactionPartId,
} from "../ids.ts";
import type { BankEntryMetadata } from "../banking/entries.ts";

export const accountType = pgEnum("account_type", [
  "bank",
  "cash",
  "investment",
  "liability",
  "other",
]);

export const reportingScope = pgEnum("reporting_scope", ["personal", "business"]);

export const categoryKind = pgEnum("category_kind", ["income", "expense", "transfer"]);

/**
 * What a built-in category is for. The app recognises a built-in category by
 * this role, never by its name, which the user may change: `refunds` is the
 * income category of refunds, labeled, a root, one in the database.
 */
export const categoryBuiltinRole = pgEnum("category_builtin_role", ["refunds"]);

/** A `labeled` category takes a label on each entry instead of having subcategories. */
export const categoryType = pgEnum("category_type", ["standard", "labeled"]);

/** How a transaction part counts in reports. */
export const reportingClass = pgEnum("reporting_class", [
  "standard",
  "business_tax",
  "business_expense",
  "savings_investment",
]);

/**
 * What a history entry records. Adding a kind takes the steps in `AGENTS.md`;
 * the shape of its details lives in `src/lib/history/entries.ts`.
 */
export const historyEntryKind = pgEnum("history_entry_kind", [
  "classification_assigned",
  "classification_changed",
  "classification_approved",
  "legacy_data_migrated",
  "approval_withdrawn",
  "split_saved",
  "person_created",
  "person_renamed",
  "person_deleted",
  "account_created",
  "account_updated",
  "account_deleted",
  "transaction_person_changed",
  "transaction_scope_changed",
  "transaction_comment_changed",
  "transaction_account_changed",
  "account_merged",
  "transaction_created",
  "transaction_updated",
  "transaction_deleted",
  "label_spellings_unified",
  "category_created",
  "category_updated",
  "category_reordered",
  "category_labels_enabled",
  "category_labels_disabled",
  "category_deleted",
  "label_renamed",
  "category_moved",
  "category_merged",
  "opening_balance_set",
  "opening_balance_computed_accepted",
  "opening_balance_difference_kept",
  "opening_balance_deleted",
  "bank_connected",
  "bank_accounts_assigned",
  "bank_sync_completed",
  "bank_record_resolved",
  "bank_connection_removed",
  "bank_connection_renewed",
  "budget_saved",
  "fixed_item_created",
  "fixed_item_changed",
  "fixed_item_ended",
  "fixed_item_deleted",
  "fixed_occurrence_set",
  "fixed_occurrence_matched",
  "fixed_occurrence_unmatched",
  "fixed_candidate_dismissed",
  "rule_created",
  "rule_deleted",
  "tag_created",
  "tag_renamed",
  "tag_recolored",
  "tag_deleted",
  "transaction_tags_changed",
]);

/**
 * Who or what made the decision a history entry records. `bank` is a download
 * from a bank, started by the button or by the scheduler: the source says
 * where the data came from, not who clicked. `chat` is an applied proposal of
 * the chat: the administrator approved it, the chat proposed it.
 */
export const historySource = pgEnum("history_entry_source", [
  "manual",
  "migration",
  "bank",
  "chat",
]);

/**
 * The kind of record a history entry is about besides its transaction. An
 * area that adds a kind gives it a name and a way to look its name up.
 */
export const historySubjectKind = pgEnum("history_subject_kind", [
  "account",
  "category",
  "person",
  "fixed_plan_item",
  "classification_rule",
  "tag",
]);

/**
 * Where a transaction came from: moved over from the old version, added by
 * hand, or downloaded from a bank. Only a transaction added by hand may have
 * its date, amount and description corrected, or be deleted.
 */
export const transactionOrigin = pgEnum("transaction_origin", [
  "legacy_migration",
  "manual",
  "bank",
]);

/**
 * The state of a connection to a bank: `active` downloads, `reconnect_required`
 * waits for a new sign-in at the bank (the consent expired or the bank
 * refused it), `revocation_failed` was deleted by the user but the bank
 * intermediary did not confirm the end of the consent, and `deleted` is gone,
 * with its transactions and trace kept.
 */
export const bankConnectionStatus = pgEnum("bank_connection_status", [
  "active",
  "reconnect_required",
  "revocation_failed",
  "deleted",
]);

/** Whom an account of a bank is for, as the bank says: a business account is never downloaded. */
export const bankAccountUsage = pgEnum("bank_account_usage", ["private", "business", "unknown"]);

/**
 * What the user chose for an account of a bank: not yet (`unassigned`), an
 * account to download into (`assigned`), or no download (`ignored`).
 */
export const bankAccountMapping = pgEnum("bank_account_mapping", [
  "unassigned",
  "assigned",
  "ignored",
]);

/** What started a download: the button of the page or the scheduler. */
export const bankSyncTrigger = pgEnum("bank_sync_trigger", ["manual", "scheduled"]);

/** How a download ended; `running` while it runs. */
export const bankSyncOutcome = pgEnum("bank_sync_outcome", [
  "running",
  "succeeded",
  "rate_limited",
  "reconnect_required",
  "failed",
]);

/**
 * Why a transaction of a bank waits for a decision: the bank changed a known
 * one (`changed`), it is not recognised and not later than the last migrated
 * one (`uncertain`), it looks like a transaction added by hand
 * (`manual_match`), or its amount cannot be read (`unreadable`: more decimal
 * places than its currency has, not a decimal, or a currency without known
 * decimal places), so it is never inserted and the administrator adds it by
 * hand from what the bank sent.
 */
export const bankHeldReason = pgEnum("bank_held_reason", [
  "changed",
  "uncertain",
  "manual_match",
  "unreadable",
]);

/**
 * The state of a held transaction: waiting (`open`), taken in (`accepted`),
 * turned down (`rejected`), or replaced by a newer version of the same
 * transaction of the bank (`superseded`, a technical state, not a decision).
 */
export const bankHeldStatus = pgEnum("bank_held_status", [
  "open",
  "accepted",
  "rejected",
  "superseded",
]);

/**
 * Where a stored opening balance came from: moved over from the old version,
 * or entered by hand (also a moved one someone corrected).
 */
export const openingBalanceSource = pgEnum("opening_balance_source", ["migrated", "manual"]);

/**
 * How the amount of a budget item was arrived at: typed by hand, or taken
 * from the average or the median of the months before the month of the
 * budget (`lookback_months` of them).
 */
export const budgetPlanningMethod = pgEnum("budget_planning_method", [
  "manual",
  "historical_average",
  "historical_median",
]);

/**
 * How often a fixed item of the plan comes back: once on its start date, or
 * every `interval` weeks, months or years from it.
 */
export const fixedPlanFrequency = pgEnum("fixed_plan_frequency", [
  "once",
  "weekly",
  "monthly",
  "yearly",
]);

/** Whether a fixed item of the plan is money that comes in or money that goes out. */
export const fixedPlanDirection = pgEnum("fixed_plan_direction", ["income", "expense"]);

/** Where a transaction of the old version came from. */
export const legacySourceKind = pgEnum("legacy_source_kind", [
  "legacy_excel",
  "bank_file",
  "bank_api",
  "manual",
]);

/** What produced a classification result of the old version. */
export const legacyClassifierType = pgEnum("legacy_classifier_type", [
  "merchant_rule",
  "regex_rule",
  "historical_seed",
  "similar_history",
  "local_classifier",
  "ollama",
]);

export const legacyClassificationStatus = pgEnum("legacy_classification_status", [
  "suggested",
  "approved",
  "rejected",
  "conflict",
  "superseded",
]);

function createdAt() {
  return timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
}

function updatedAt() {
  return timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
}

// A person accounts belong to; their transactions take the person of their
// account. Names are unique regardless of case: Drizzle cannot declare an
// expression index here, so `persons_lower_name_key` on lower(name) lives in a
// custom migration in drizzle/. The same migration adds the SQL function
// `kasa_nostra_seed_starter_rows()` (under the old name of the app, which a
// later migration changes), which inserts the starter person when there is none
// (and, since a later migration, the built-in categories): the migrations call
// it, and so do the test helpers after they empty the tables.
export const persons = pgTable("persons", {
  id: uuid("id").$type<PersonId>().primaryKey().default(sql`uuidv7()`),
  name: text("name").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").$type<AccountId>().primaryKey().default(sql`uuidv7()`),
    name: text("name").notNull(),
    type: accountType("type").notNull(),
    /** ISO 4217 code in capitals, for example "EUR". */
    currency: text("currency").notNull(),
    reportingScope: reportingScope("reporting_scope").notNull(),
    /** The person of the account, which its transactions take. */
    personId: uuid("person_id")
      .$type<PersonId>()
      .notNull()
      .references(() => persons.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("accounts_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    index("accounts_person_id_idx").on(t.personId),
  ],
);

// Names are unique among siblings regardless of case, root categories
// included. Drizzle cannot express an expression index with NULLS NOT
// DISTINCT, so the index `categories_parent_id_lower_name_key` on
// (parent_id, lower(name)) lives in a custom migration in drizzle/.
//
// A built-in category has a role, at most one category each, and keeps what
// the app recognises it by: refunds are an income root with labels. The SQL
// function `kasa_nostra_seed_starter_rows()` inserts it when there is none,
// last among the roots, as it inserts the starter person.
export const categories = pgTable(
  "categories",
  {
    id: uuid("id").$type<CategoryId>().primaryKey().default(sql`uuidv7()`),
    /** Null for a root category; there are two levels at most. */
    parentId: uuid("parent_id")
      .$type<CategoryId>()
      .references((): AnyPgColumn => categories.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    kind: categoryKind("kind").notNull(),
    type: categoryType("type").notNull().default("standard"),
    /** Order among the siblings, from 0. */
    position: integer("position").notNull(),
    /** Set on a built-in category only; null for every other one. */
    builtinRole: categoryBuiltinRole("builtin_role"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("categories_position_check", sql`${t.position} >= 0`),
    check("categories_labeled_root_check", sql`${t.type} = 'standard' OR ${t.parentId} IS NULL`),
    check(
      "categories_builtin_refunds_check",
      sql`${t.builtinRole} IS NULL OR (${t.parentId} IS NULL AND ${t.kind} = 'income' AND ${t.type} = 'labeled')`,
    ),
    uniqueIndex("categories_builtin_role_key").on(t.builtinRole).where(sql`${t.builtinRole} IS NOT NULL`),
    unique("categories_parent_id_position_key").on(t.parentId, t.position).nullsNotDistinct(),
    index("categories_parent_id_idx").on(t.parentId),
  ],
);

/**
 * Old account ID → account created from it. Several old accounts may point at
 * one account: the layout file merged them.
 */
export const legacyAccountMap = pgTable("legacy_account_map", {
  legacyId: uuid("legacy_id").$type<LegacyAccountId>().primaryKey(),
  accountId: uuid("account_id")
    .$type<AccountId>()
    .notNull()
    .references(() => accounts.id, { onDelete: "restrict" }),
  migratedAt: timestamp("migrated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Old category ID → category created from it. Several old rows may point at
 * one category: old names that differ only in case were merged. An old
 * subcategory that became a label of a labeled category (the layout file
 * gathers old subcategories into the built-in refunds, and a merge of a
 * category without labels into a labeled one names its rows) keeps that
 * label here, so later data of the old category lands on the category with
 * the label; null for every other row.
 */
export const legacyCategoryMap = pgTable("legacy_category_map", {
  legacyId: uuid("legacy_id").$type<LegacyCategoryId>().primaryKey(),
  categoryId: uuid("category_id")
    .$type<CategoryId>()
    .notNull()
    .references(() => categories.id, { onDelete: "restrict" }),
  label: text("label"),
  migratedAt: timestamp("migrated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A transaction on an account. Its currency is the currency of the account,
 * and its person and reporting scope are those of the account unless set on
 * the transaction itself. Inflows are positive, outflows negative. The list orders by booking date,
 * then by ID: IDs are UUIDv7, so rows inserted in source order keep it.
 */
export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").$type<TransactionId>().primaryKey().default(sql`uuidv7()`),
    accountId: uuid("account_id")
      .$type<AccountId>()
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    /** `YYYY-MM-DD`; the date that places the transaction in a month. */
    bookingDate: date("booking_date", { mode: "string" }).notNull(),
    operationDate: date("operation_date", { mode: "string" }),
    /** In the smallest unit of the account currency. */
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    description: text("description"),
    /** Replaces the reporting scope of the account for this transaction. */
    reportingScopeOverride: reportingScope("reporting_scope_override"),
    /** Replaces the person of the account for this transaction. */
    personOverrideId: uuid("person_override_id")
      .$type<PersonId>()
      .references(() => persons.id, { onDelete: "restrict" }),
    /**
     * A note of the user, at most `COMMENT_MAX_LENGTH` characters
     * (`src/lib/transactions/comment.ts`); none is null, never blank text.
     */
    comment: text("comment"),
    /** Where the transaction came from; set when it is written, never changed. */
    origin: transactionOrigin("origin").notNull(),
    /**
     * The name of the other party as the bank gives it (the creditor of an
     * outflow, the debtor of an inflow), or for a transaction moved over from
     * the old version the name of its old merchant, cut at 200 characters;
     * null when neither gave one. Not normalised, and not part of the
     * comparison of a known bank transaction.
     */
    counterpartyName: text("counterparty_name"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("transactions_booking_date_id_idx").on(t.bookingDate.desc(), t.id.desc()),
    index("transactions_account_id_idx").on(t.accountId),
    index("transactions_person_override_id_idx").on(t.personOverrideId),
    check(
      "transactions_comment_check",
      sql`${t.comment} IS NULL OR (char_length(${t.comment}) <= 1000 AND btrim(${t.comment}) <> '')`,
    ),
  ],
);

/**
 * A part of a transaction in one category. A transaction without parts is
 * unclassified; the classification state is derived from the parts, never
 * stored.
 */
export const transactionParts = pgTable(
  "transaction_parts",
  {
    id: uuid("id").$type<TransactionPartId>().primaryKey().default(sql`uuidv7()`),
    transactionId: uuid("transaction_id")
      .$type<TransactionId>()
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .$type<CategoryId>()
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    /** In the smallest unit of the account currency. */
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    /** Set on parts in a `labeled` category. */
    label: text("label"),
    reportingClass: reportingClass("reporting_class").notNull().default("standard"),
    approved: boolean("approved").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("transaction_parts_transaction_id_idx").on(t.transactionId),
    index("transaction_parts_category_id_idx").on(t.categoryId),
  ],
);

/** Old transaction ID → transaction created from it, one to one. */
export const legacyTransactionMap = pgTable("legacy_transaction_map", {
  legacyId: uuid("legacy_id").$type<LegacyTransactionId>().primaryKey(),
  transactionId: uuid("transaction_id")
    .$type<TransactionId>()
    .notNull()
    .unique("legacy_transaction_map_transaction_id_key")
    .references(() => transactions.id, { onDelete: "restrict" }),
  migratedAt: timestamp("migrated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Where a migrated transaction came from, in the shape of the old data: the
 * source columns of the old transaction with the import run, source file and
 * bank connection it pointed at. One row per migrated transaction. The old IDs
 * have no foreign key, since those records are not migrated.
 */
export const legacyTransactionSources = pgTable(
  "legacy_transaction_sources",
  {
    transactionId: uuid("transaction_id")
      .$type<TransactionId>()
      .primaryKey()
      .references(() => transactions.id, { onDelete: "cascade" }),
    sourceKind: legacySourceKind("source_kind").notNull(),
    legacyMerchantId: uuid("legacy_merchant_id").$type<LegacyMerchantId>(),
    legacyImportRunId: uuid("legacy_import_run_id").$type<LegacyImportRunId>(),
    importerType: text("importer_type"),
    importerVersion: text("importer_version"),
    legacySourceFileId: uuid("legacy_source_file_id").$type<LegacySourceFileId>(),
    sourceFileName: text("source_file_name"),
    sourceFileSha256: text("source_file_sha256"),
    sourceFileMimeType: text("source_file_mime_type"),
    sourceFileSizeBytes: bigint("source_file_size_bytes", { mode: "bigint" }),
    sourceSheet: text("source_sheet"),
    sourceCell: text("source_cell"),
    sourceRecordIndex: integer("source_record_index"),
    rawSourceValue: text("raw_source_value"),
    rawRecordHash: text("raw_record_hash"),
    normalizedRecordHash: text("normalized_record_hash"),
    bankRecordIdHash: text("bank_record_id_hash"),
    legacyBankConnectionId: uuid("legacy_bank_connection_id").$type<LegacyBankConnectionId>(),
    bankProvider: text("bank_provider"),
    /** The old `aspsp_name`. */
    bankName: text("bank_name"),
    bankCountry: text("bank_country"),
    legacyBankSyncRunId: uuid("legacy_bank_sync_run_id").$type<LegacyBankSyncRunId>(),
    bankSyncStartedAt: timestamp("bank_sync_started_at", { withTimezone: true }),
    providerSourceMetadata: jsonb("provider_source_metadata").$type<Record<string, unknown>>(),
  },
  (t) => [
    // A download from a bank looks a known transaction up by the hash of its
    // entry, among the migrated ones as well (`entryHash` in
    // `src/lib/banking/entries.ts`, the same formula as the old version).
    index("legacy_transaction_sources_bank_record_id_hash_idx").on(t.bankRecordIdHash),
  ],
);

/**
 * Classification results of the old version (suggestions of its classifiers),
 * kept with their old values, timestamps included (to the millisecond, as a
 * JavaScript Date carries them), for later suggestions. The old rule and
 * proposal IDs have no foreign key.
 */
export const legacyClassificationResults = pgTable(
  "legacy_classification_results",
  {
    legacyId: uuid("legacy_id").$type<LegacyClassificationResultId>().primaryKey(),
    transactionId: uuid("transaction_id")
      .$type<TransactionId>()
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .$type<CategoryId>()
      .references(() => categories.id, { onDelete: "restrict" }),
    label: text("label"),
    legacyRuleId: uuid("legacy_rule_id").$type<LegacyClassificationRuleId>(),
    legacyRuleIds: jsonb("legacy_rule_ids").$type<LegacyClassificationRuleId[]>().notNull(),
    classifierType: legacyClassifierType("classifier_type").notNull(),
    classifierVersion: text("classifier_version").notNull(),
    /** Confidence in basis points, 10 000 being certain. */
    confidenceBps: integer("confidence_bps"),
    reason: text("reason"),
    legacyHistoricalProposalId: uuid(
      "legacy_historical_proposal_id",
    ).$type<LegacyHistoricalProposalId>(),
    provenance: jsonb("provenance").$type<Record<string, unknown>>().notNull(),
    status: legacyClassificationStatus("status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("legacy_classification_results_transaction_id_idx").on(t.transactionId),
    index("legacy_classification_results_category_id_idx").on(t.categoryId),
  ],
);

/**
 * Two transactions that may record the same money movement. A pair is only
 * marked: both transactions still count until someone resolves it. The
 * migration puts the row from the bank first and the row from the spreadsheet
 * second.
 */
export const possibleDuplicates = pgTable(
  "possible_duplicates",
  {
    firstTransactionId: uuid("first_transaction_id")
      .$type<TransactionId>()
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    secondTransactionId: uuid("second_transaction_id")
      .$type<TransactionId>()
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    /**
     * Days between the two transactions: for a migrated pair, the smaller of
     * the gaps from the sheet row's booking date to the bank row's booking
     * date and to its operation date.
     */
    dayDifference: integer("day_difference").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.firstTransactionId, t.secondTransactionId] }),
    check(
      "possible_duplicates_distinct_check",
      sql`${t.firstTransactionId} <> ${t.secondTransactionId}`,
    ),
    check("possible_duplicates_day_difference_check", sql`${t.dayDifference} >= 0`),
    index("possible_duplicates_second_transaction_id_idx").on(t.secondTransactionId),
  ],
);

/**
 * The balance of an account on the first day of a month, stored: moved over
 * from the old version or entered by hand. A month without one has its
 * balance computed on every read from the nearest earlier stored balance of
 * the account and the transactions in between (`src/lib/balances/`), never
 * stored. In the smallest unit of the account currency; negative for a debt.
 * `kept_computed_minor` is the computed balance at the moment the stored one
 * was confirmed (entered, kept or moved over): while the computed balance
 * stays the same, a difference between the two needs no attention.
 */
export const openingBalances = pgTable(
  "opening_balances",
  {
    id: uuid("id").$type<OpeningBalanceId>().primaryKey().default(sql`uuidv7()`),
    accountId: uuid("account_id")
      .$type<AccountId>()
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    /** `YYYY-MM-01`. */
    monthStart: date("month_start", { mode: "string" }).notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    source: openingBalanceSource("source").notNull(),
    keptComputedMinor: bigint("kept_computed_minor", { mode: "bigint" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("opening_balances_account_id_month_start_key").on(t.accountId, t.monthStart),
    check("opening_balances_month_start_check", sql`extract(day from ${t.monthStart}) = 1`),
  ],
);

/**
 * Where a migrated opening balance came from: the balance snapshot of the old
 * version, with its old account, amount and source cell. Tied to the account
 * and month, not to the row of the balance, so a delete of a balance corrected
 * by hand keeps the trace. Several rows meet on one balance when the layout
 * file merged old accounts. The old source file ID has no foreign key, since
 * the file is not migrated.
 */
export const legacyOpeningBalanceSources = pgTable(
  "legacy_opening_balance_sources",
  {
    legacyId: uuid("legacy_id").$type<LegacyBalanceSnapshotId>().primaryKey(),
    accountId: uuid("account_id")
      .$type<AccountId>()
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    /** `YYYY-MM-01`. */
    monthStart: date("month_start", { mode: "string" }).notNull(),
    legacyAccountId: uuid("legacy_account_id").$type<LegacyAccountId>().notNull(),
    /** The amount of the old snapshot, in the smallest unit of its currency. */
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    legacySourceFileId: uuid("legacy_source_file_id").$type<LegacySourceFileId>(),
    sourceSheet: text("source_sheet"),
    sourceCell: text("source_cell"),
  },
  (t) => [
    index("legacy_opening_balance_sources_account_id_month_start_idx").on(
      t.accountId,
      t.monthStart,
    ),
  ],
);

// The budget: one plan per month and currency, shared by the personal and the
// business part, with the items entered by hand. What was spent and earned is
// never stored here: it is counted from the approved transactions on every
// read (`src/lib/budget/month-budget.ts`).

/**
 * The plan of one month in one currency, created by its first save. Its
 * `updated_at` is its version, which a save compares and moves on, and so
 * does a write of the catalog that changes its items.
 */
export const budgets = pgTable(
  "budgets",
  {
    id: uuid("id").$type<BudgetId>().primaryKey().default(sql`uuidv7()`),
    /** `YYYY-MM-01`. */
    month: date("month", { mode: "string" }).notNull(),
    /** ISO 4217 code in capitals, for example "PLN". */
    currency: text("currency").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("budgets_month_currency_key").on(t.month, t.currency),
    check("budgets_month_check", sql`extract(day from ${t.month}) = 1`),
    check("budgets_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  ],
);

/**
 * An item of a budget entered by hand: a category of income or expense, with
 * a label in a labeled category, and the amount planned, without a sign (the
 * kind of the category gives the direction). One item per category and label
 * in a budget, labels compared by their key (`labelKey`): Drizzle cannot
 * declare that expression index with NULLS NOT DISTINCT, so
 * `budget_items_budget_id_category_id_label_key` on (budget_id, category_id,
 * `labelKeySql(label)`) lives in a custom migration in drizzle/. A category
 * with items is not deleted; a merge of categories moves them, summing the
 * items that meet on one label (`mergeBudgetItems` in
 * `src/lib/budget/catalog-write.ts`).
 */
export const budgetItems = pgTable(
  "budget_items",
  {
    id: uuid("id").$type<BudgetItemId>().primaryKey().default(sql`uuidv7()`),
    budgetId: uuid("budget_id")
      .$type<BudgetId>()
      .notNull()
      .references(() => budgets.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .$type<CategoryId>()
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    /** Set in a `labeled` category. */
    label: text("label"),
    /** In the smallest unit of the currency of the budget; never below zero. */
    plannedAmountMinor: bigint("planned_amount_minor", { mode: "bigint" }).notNull(),
    reportingClass: reportingClass("reporting_class").notNull().default("standard"),
    planningMethod: budgetPlanningMethod("planning_method").notNull().default("manual"),
    /** The months of history an average or a median took; null for `manual`. */
    lookbackMonths: integer("lookback_months"),
    /** A note of the user, at most 1000 characters; none is null, never blank text. */
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("budget_items_budget_id_idx").on(t.budgetId),
    index("budget_items_category_id_idx").on(t.categoryId),
    check("budget_items_planned_amount_check", sql`${t.plannedAmountMinor} >= 0`),
    check(
      "budget_items_label_check",
      sql`${t.label} IS NULL OR (char_length(${t.label}) <= 200 AND btrim(${t.label}) <> '')`,
    ),
    // The method is of a type created in the same migration, so its values may
    // be used in its SQL (see `bank_connections_bank_key`).
    check(
      "budget_items_lookback_months_check",
      sql`(${t.planningMethod} = 'manual') = (${t.lookbackMonths} IS NULL) AND (${t.lookbackMonths} IS NULL OR ${t.lookbackMonths} BETWEEN 1 AND 24)`,
    ),
    check(
      "budget_items_note_check",
      sql`${t.note} IS NULL OR (char_length(${t.note}) <= 1000 AND btrim(${t.note}) <> '')`,
    ),
  ],
);

/** Old budget ID → budget created from it, one to one. */
export const legacyBudgetMap = pgTable("legacy_budget_map", {
  legacyId: uuid("legacy_id").$type<LegacyBudgetId>().primaryKey(),
  budgetId: uuid("budget_id")
    .$type<BudgetId>()
    .notNull()
    .references(() => budgets.id, { onDelete: "restrict" }),
  migratedAt: timestamp("migrated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Where a migrated budget item came from: the old item (its
 * `budget_allocations` row) with the cell of the spreadsheet it was read
 * from. Several rows may point at one item: two items joined into one (a
 * rename of a label, a merge of categories) keep both traces. `planned_refund`
 * marks an old negative item of an expense category moved over as planned
 * income in the built-in refunds. The old source file ID has no foreign key,
 * since the file is not migrated.
 */
export const legacyBudgetItems = pgTable(
  "legacy_budget_items",
  {
    legacyId: uuid("legacy_id").$type<LegacyBudgetAllocationId>().primaryKey(),
    budgetItemId: uuid("budget_item_id")
      .$type<BudgetItemId>()
      .notNull()
      .references(() => budgetItems.id, { onDelete: "cascade" }),
    legacySourceFileId: uuid("legacy_source_file_id").$type<LegacySourceFileId>(),
    sourceFileName: text("source_file_name"),
    sourceSheet: text("source_sheet"),
    sourceCell: text("source_cell"),
    plannedRefund: boolean("planned_refund").notNull().default(false),
    migratedAt: timestamp("migrated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("legacy_budget_items_budget_item_id_idx").on(t.budgetItemId)],
);

// The fixed items of the plan: an income or an expense that comes back on a
// schedule (or once), with the terms it is planned with from a month on. Its
// occurrences are worked out from the schedule and the terms on every read
// (`src/lib/fixed-plan/occurrences.ts`), never stored; a row of
// `fixed_plan_occurrences` only records what was decided about one of them.

/**
 * A fixed item: its name, direction, currency and schedule (the frequency,
 * every how many of it, the first due date and the last day it may fall on,
 * inclusive), and a note. A `once` item falls on its start date only, so its
 * interval is 1 and it has no end. Its `updated_at` is its version, which a
 * change of the item compares and moves on.
 */
export const fixedPlanItems = pgTable(
  "fixed_plan_items",
  {
    id: uuid("id").$type<FixedPlanItemId>().primaryKey().default(sql`uuidv7()`),
    name: text("name").notNull(),
    direction: fixedPlanDirection("direction").notNull(),
    /** ISO 4217 code in capitals, for example "PLN". */
    currency: text("currency").notNull(),
    frequency: fixedPlanFrequency("frequency").notNull(),
    interval: integer("interval").notNull().default(1),
    startDate: date("start_date", { mode: "string" }).notNull(),
    /** The last day an occurrence may fall on, inclusive; null for none. */
    endDate: date("end_date", { mode: "string" }),
    /** A note of the user, at most 1000 characters; none is null, never blank text. */
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      "fixed_plan_items_name_check",
      sql`char_length(${t.name}) <= 200 AND btrim(${t.name}) <> ''`,
    ),
    check("fixed_plan_items_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    // The frequency is of a type created in the same migration, so its values
    // may be used in its SQL (see `bank_connections_bank_key`).
    check(
      "fixed_plan_items_interval_check",
      sql`${t.interval} BETWEEN 1 AND 120 AND (${t.frequency} <> 'once' OR ${t.interval} = 1)`,
    ),
    check(
      "fixed_plan_items_end_date_check",
      sql`${t.endDate} IS NULL OR (${t.endDate} >= ${t.startDate} AND ${t.frequency} <> 'once')`,
    ),
    check(
      "fixed_plan_items_note_check",
      sql`${t.note} IS NULL OR (char_length(${t.note}) <= 1000 AND btrim(${t.note}) <> '')`,
    ),
  ],
);

/**
 * The terms of a fixed item from a month on (`effective_from`, the first day
 * of the month): the amount without a sign, the category with its label in a
 * labeled category, the reporting class and, optionally, the account. An
 * occurrence of the month M takes the terms with the latest `effective_from`
 * not after M, so a change from a month on leaves the months before it as
 * they were planned. A category or an account with terms is not deleted; a
 * merge moves the terms, with the label a part of their label gets.
 */
export const fixedPlanItemTerms = pgTable(
  "fixed_plan_item_terms",
  {
    itemId: uuid("item_id")
      .$type<FixedPlanItemId>()
      .notNull()
      .references(() => fixedPlanItems.id, { onDelete: "cascade" }),
    /** `YYYY-MM-01`. */
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    /** In the smallest unit of the currency of the item; above zero. */
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    categoryId: uuid("category_id")
      .$type<CategoryId>()
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    /** Set in a `labeled` category. */
    label: text("label"),
    reportingClass: reportingClass("reporting_class").notNull().default("standard"),
    accountId: uuid("account_id")
      .$type<AccountId>()
      .references(() => accounts.id, { onDelete: "restrict" }),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.effectiveFrom] }),
    index("fixed_plan_item_terms_category_id_idx").on(t.categoryId),
    index("fixed_plan_item_terms_account_id_idx").on(t.accountId),
    check(
      "fixed_plan_item_terms_effective_from_check",
      sql`extract(day from ${t.effectiveFrom}) = 1`,
    ),
    check("fixed_plan_item_terms_amount_check", sql`${t.amountMinor} > 0`),
    check(
      "fixed_plan_item_terms_label_check",
      sql`${t.label} IS NULL OR (char_length(${t.label}) <= 200 AND btrim(${t.label}) <> '')`,
    ),
  ],
);

/**
 * What was decided about one occurrence of a fixed item, by its due date:
 * skipped in its month, or planned with another amount there (never both),
 * and, in the tables below that point at it, the transaction it was matched
 * to and the candidates turned down for it. A row exists only while it
 * records something: a write that would leave it without a skip, another
 * amount, a match and a turned-down candidate deletes it.
 */
export const fixedPlanOccurrences = pgTable(
  "fixed_plan_occurrences",
  {
    itemId: uuid("item_id")
      .$type<FixedPlanItemId>()
      .notNull()
      .references(() => fixedPlanItems.id, { onDelete: "cascade" }),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    /** In the smallest unit of the currency of the item; above zero, null for the amount of the terms. */
    amountOverrideMinor: bigint("amount_override_minor", { mode: "bigint" }),
    skipped: boolean("skipped").notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.dueDate] }),
    check(
      "fixed_plan_occurrences_amount_override_check",
      sql`${t.amountOverrideMinor} IS NULL OR ${t.amountOverrideMinor} > 0`,
    ),
    check(
      "fixed_plan_occurrences_skipped_or_amount_check",
      sql`NOT (${t.skipped} AND ${t.amountOverrideMinor} IS NOT NULL)`,
    ),
  ],
);

/**
 * The transaction an occurrence of a fixed item was matched to, after the
 * user confirmed it, with the values of the occurrence frozen at that moment
 * (its amount, category, label and reporting class), so a later change of
 * the terms leaves a paid occurrence as it was. One transaction pays one
 * occurrence at most. The row goes with its occurrence, and with its
 * transaction, which a delete of a transaction added by hand records in its
 * history entry; a category with frozen matches is not deleted, and a merge
 * moves them with the label a part of their label gets.
 */
export const fixedPlanMatches = pgTable(
  "fixed_plan_matches",
  {
    itemId: uuid("item_id").$type<FixedPlanItemId>().notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    transactionId: uuid("transaction_id")
      .$type<TransactionId>()
      .notNull()
      .unique("fixed_plan_matches_transaction_id_key")
      .references(() => transactions.id, { onDelete: "cascade" }),
    /** In the smallest unit of the currency of the item; above zero, without a sign. */
    resolvedAmountMinor: bigint("resolved_amount_minor", { mode: "bigint" }).notNull(),
    resolvedCategoryId: uuid("resolved_category_id")
      .$type<CategoryId>()
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    resolvedLabel: text("resolved_label"),
    resolvedReportingClass: reportingClass("resolved_reporting_class").notNull(),
    matchedAt: timestamp("matched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.dueDate] }),
    foreignKey({
      name: "fixed_plan_matches_occurrence_fk",
      columns: [t.itemId, t.dueDate],
      foreignColumns: [fixedPlanOccurrences.itemId, fixedPlanOccurrences.dueDate],
    }).onDelete("cascade"),
    index("fixed_plan_matches_resolved_category_id_idx").on(t.resolvedCategoryId),
    check("fixed_plan_matches_amount_check", sql`${t.resolvedAmountMinor} > 0`),
    check(
      "fixed_plan_matches_label_check",
      sql`${t.resolvedLabel} IS NULL OR (char_length(${t.resolvedLabel}) <= 200 AND btrim(${t.resolvedLabel}) <> '')`,
    ),
  ],
);

/**
 * A transaction the user turned down as the match of one occurrence of a
 * fixed item: it is no longer suggested for it, nor listed among its
 * candidates. The row goes with its occurrence and with its transaction.
 */
export const fixedPlanDismissedCandidates = pgTable(
  "fixed_plan_dismissed_candidates",
  {
    itemId: uuid("item_id").$type<FixedPlanItemId>().notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    transactionId: uuid("transaction_id")
      .$type<TransactionId>()
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.dueDate, t.transactionId] }),
    foreignKey({
      name: "fixed_plan_dismissed_candidates_occurrence_fk",
      columns: [t.itemId, t.dueDate],
      foreignColumns: [fixedPlanOccurrences.itemId, fixedPlanOccurrences.dueDate],
    }).onDelete("cascade"),
    index("fixed_plan_dismissed_candidates_transaction_id_idx").on(t.transactionId),
  ],
);

/**
 * Old recurring series ID → fixed item created from it, one to one. The row
 * goes with the item, should the item be deleted.
 */
export const legacyFixedPlanItemMap = pgTable("legacy_fixed_plan_item_map", {
  legacyId: uuid("legacy_id").$type<LegacyRecurringExpenseId>().primaryKey(),
  itemId: uuid("item_id")
    .$type<FixedPlanItemId>()
    .notNull()
    .unique("legacy_fixed_plan_item_map_item_id_key")
    .references(() => fixedPlanItems.id, { onDelete: "cascade" }),
  migratedAt: timestamp("migrated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The history of decisions about the data: one entry per decision, written in
 * the same database transaction as the change itself, through
 * `appendHistoryEntry` in `src/lib/history/write.ts`, which checks the details
 * against the schema of the kind. Entries are append-only: a trigger from a
 * custom migration in drizzle/ refuses UPDATE and DELETE (TRUNCATE still
 * works). `transaction_id` has no foreign key on purpose, so an entry outlives
 * the transaction it is about. New kinds follow the rule in `AGENTS.md`.
 */
export const historyEntries = pgTable(
  "history_entries",
  {
    id: uuid("id").$type<HistoryEntryId>().primaryKey().default(sql`uuidv7()`),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    kind: historyEntryKind("kind").notNull(),
    source: historySource("source").notNull(),
    transactionId: uuid("transaction_id").$type<TransactionId>(),
    batchId: uuid("batch_id").$type<HistoryBatchId>(),
    /** Shape checked by the Zod schema of the kind, on write and on read. */
    details: jsonb("details").$type<unknown>().notNull(),
  },
  (t) => [
    index("history_entries_recorded_at_id_idx").on(t.recordedAt.desc(), t.id.desc()),
    index("history_entries_transaction_id_idx").on(t.transactionId),
    index("history_entries_batch_id_idx").on(t.batchId),
    // The merges, which every history page reads (`listMergeRedirects`). Not
    // partial: a predicate naming `category_merged` would use a value added in
    // the same release, which an upgrade applies in the same transaction.
    index("history_entries_kind_idx").on(t.kind),
  ],
);

/**
 * The records a history entry is about besides its transaction (an entry
 * about a merge of two accounts has both), derived from its details by the
 * registry in `src/lib/history/kinds.ts` and written with the entry by
 * `appendHistoryEntry`. `subject_id` has no foreign key on purpose, like
 * `transaction_id` of the entry: the record may be merged or deleted and the
 * entry stays. Append-only like the entries: a trigger from a custom migration
 * in drizzle/ refuses UPDATE and DELETE (TRUNCATE still works).
 */
export const historyEntrySubjects = pgTable(
  "history_entry_subjects",
  {
    entryId: uuid("entry_id")
      .$type<HistoryEntryId>()
      .notNull()
      .references(() => historyEntries.id, { onDelete: "restrict" }),
    subjectKind: historySubjectKind("subject_kind").notNull(),
    subjectId: uuid("subject_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.entryId, t.subjectKind, t.subjectId] }),
    index("history_entry_subjects_subject_kind_subject_id_entry_id_idx").on(
      t.subjectKind,
      t.subjectId,
      t.entryId.desc(),
    ),
  ],
);

// The connections to banks. A connection is one consent at one bank through
// the bank intermediary (Enable Banking); its accounts are assigned to
// accounts of the app, and each download is a run. No row here holds a
// password of a bank, a number of an account in full, a description of a
// transaction outside the held ones, or a response of the intermediary.

/**
 * A connection to a bank. `session_id` is the session of the intermediary,
 * null once the connection is deleted. `sync_run_id` and `sync_started_at`
 * are the lock of a download: the run that holds it, taken by a conditional
 * update (no foreign key, since the runs point at the connection). At most one
 * connection that is not deleted per bank.
 */
export const bankConnections = pgTable(
  "bank_connections",
  {
    id: uuid("id").$type<BankConnectionId>().primaryKey().default(sql`uuidv7()`),
    /** The intermediary, `enable_banking`. */
    provider: text("provider").notNull(),
    /** The name of the bank as the intermediary gives it (its `aspsp_name`). */
    aspspName: text("aspsp_name").notNull(),
    /** ISO 3166 code in capitals, for example "PL". */
    aspspCountry: text("aspsp_country").notNull(),
    /** `personal` or `business`, as the session of the intermediary says. */
    psuType: text("psu_type").notNull(),
    /**
     * The headers about the user present that the bank requires, from the
     * list of banks: a download started by the user sends all of them or none.
     */
    requiredPsuHeaders: text("required_psu_headers").array().notNull().default(sql`'{}'::text[]`),
    sessionId: text("session_id"),
    status: bankConnectionStatus("status").notNull(),
    consentValidUntil: timestamp("consent_valid_until", { withTimezone: true }).notNull(),
    authorizedAt: timestamp("authorized_at", { withTimezone: true }).notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    syncRunId: uuid("sync_run_id").$type<BankSyncRunId>(),
    syncStartedAt: timestamp("sync_started_at", { withTimezone: true }),
    lastAttemptedSyncAt: timestamp("last_attempted_sync_at", { withTimezone: true }),
    lastSuccessfulSyncAt: timestamp("last_successful_sync_at", { withTimezone: true }),
    /** A code only (`[a-z0-9_-]`, at most 40 characters), never a message of the intermediary. */
    lastErrorCode: text("last_error_code"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("bank_connections_aspsp_country_check", sql`${t.aspspCountry} ~ '^[A-Z]{2}$'`),
    // The status is of a type created in the same migration, so its values may
    // be used in its SQL (only a value added to an existing type may not).
    uniqueIndex("bank_connections_bank_key")
      .on(t.provider, t.aspspName, t.aspspCountry)
      .where(sql`${t.status} <> 'deleted'`),
  ],
);

/**
 * A sign-in at a bank between its start and the return from the bank. The
 * `state` sent to the bank is kept as its hash only. `connection_id` is set
 * when the sign-in renews a connection, null for a new one.
 */
export const bankAuthorizations = pgTable(
  "bank_authorizations",
  {
    id: uuid("id").$type<BankAuthorizationId>().primaryKey().default(sql`uuidv7()`),
    stateHash: text("state_hash").notNull(),
    aspspName: text("aspsp_name").notNull(),
    aspspCountry: text("aspsp_country").notNull(),
    connectionId: uuid("connection_id")
      .$type<BankConnectionId>()
      .references(() => bankConnections.id, { onDelete: "restrict" }),
    /** Ten minutes after the start. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("bank_authorizations_state_hash_key").on(t.stateHash),
    index("bank_authorizations_connection_id_idx").on(t.connectionId),
  ],
);

/**
 * An account of a bank as a connection sees it. The same account keeps its
 * `identification_hash` across sessions of the intermediary, while its
 * `provider_account_uid` changes with each session (null when the current
 * session does not have the account). `fetched_through` is the last day the
 * account was downloaded in full in its current assignment: null until the
 * first download, set by the write of a download, cleared by a change of the
 * assignment.
 */
export const bankConnectionAccounts = pgTable(
  "bank_connection_accounts",
  {
    id: uuid("id").$type<BankConnectionAccountId>().primaryKey().default(sql`uuidv7()`),
    connectionId: uuid("connection_id")
      .$type<BankConnectionId>()
      .notNull()
      .references(() => bankConnections.id, { onDelete: "restrict" }),
    identificationHash: text("identification_hash").notNull(),
    providerAccountUid: text("provider_account_uid"),
    /** The name the bank gives the account; null when it gives none. */
    name: text("name"),
    /** The last four characters of the account number only: "**** **** **** 1234". */
    maskedNumber: text("masked_number"),
    /** ISO 4217 code in capitals, for example "PLN". */
    currency: text("currency").notNull(),
    usage: bankAccountUsage("usage").notNull(),
    mapping: bankAccountMapping("mapping").notNull().default("unassigned"),
    /** The account downloaded into; set exactly when the mapping is `assigned`. */
    accountId: uuid("account_id")
      .$type<AccountId>()
      .references(() => accounts.id, { onDelete: "restrict" }),
    /** `YYYY-MM-DD`; transactions booked earlier are skipped. Null takes all the bank gives. */
    fetchFrom: date("fetch_from", { mode: "string" }),
    fetchedThrough: date("fetched_through", { mode: "string" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("bank_connection_accounts_connection_id_identification_hash_key").on(
      t.connectionId,
      t.identificationHash,
    ),
    index("bank_connection_accounts_account_id_idx").on(t.accountId),
    check("bank_connection_accounts_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      "bank_connection_accounts_assigned_check",
      sql`(${t.mapping} = 'assigned') = (${t.accountId} IS NOT NULL)`,
    ),
    check(
      "bank_connection_accounts_business_check",
      sql`${t.usage} <> 'business' OR ${t.mapping} <> 'assigned'`,
    ),
  ],
);

/**
 * One download of a connection: what started it, how it ended and what it
 * counted, with an error code at most. A technical record, not a decision:
 * a download that changed data also appends its history entry. Holds no
 * description and no amount.
 */
export const bankSyncRuns = pgTable(
  "bank_sync_runs",
  {
    id: uuid("id").$type<BankSyncRunId>().primaryKey().default(sql`uuidv7()`),
    connectionId: uuid("connection_id")
      .$type<BankConnectionId>()
      .notNull()
      .references(() => bankConnections.id, { onDelete: "restrict" }),
    trigger: bankSyncTrigger("trigger").notNull(),
    outcome: bankSyncOutcome("outcome").notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    fetched: integer("fetched").notNull().default(0),
    inserted: integer("inserted").notNull().default(0),
    alreadyPresent: integer("already_present").notNull().default(0),
    alreadyDecided: integer("already_decided").notNull().default(0),
    held: integer("held").notNull().default(0),
    counterpartiesFilled: integer("counterparties_filled").notNull().default(0),
    /** Open held versions closed because the bank now gives another version of the same entry. */
    superseded: integer("superseded").notNull().default(0),
    skippedPending: integer("skipped_pending").notNull().default(0),
    skippedNoReference: integer("skipped_no_reference").notNull().default(0),
    skippedNoDate: integer("skipped_no_date").notNull().default(0),
    skippedZeroAmount: integer("skipped_zero_amount").notNull().default(0),
    skippedCurrency: integer("skipped_currency").notNull().default(0),
    skippedBeforeStart: integer("skipped_before_start").notNull().default(0),
    /** Transactions whose amount could not be read, put aside or found waiting (`unreadable`). */
    unreadable: integer("unreadable").notNull().default(0),
    /** Whether the download sent the headers about the user present to the bank. */
    psuHeadersSent: boolean("psu_headers_sent").notNull().default(false),
    /** A code only (`[a-z0-9_-]`, at most 40 characters). */
    errorCode: text("error_code"),
  },
  (t) => [index("bank_sync_runs_connection_id_started_at_idx").on(t.connectionId, t.startedAt.desc())],
);

/**
 * Where a transaction downloaded from a bank came from: its connection, the
 * account of the bank, the first download that brought it and the hash of its
 * entry. A transaction of a bank is known by that hash within its
 * `dedupe_account_id`, the account it was inserted into, which a move of the
 * transaction to another account does not change and a merge of accounts
 * repoints. The data compared with a later download is the current row of the
 * transaction, so there is no version here. `metadata` holds the direction,
 * the status and the merchant category code, never an ID of the intermediary.
 */
export const transactionBankSources = pgTable(
  "transaction_bank_sources",
  {
    transactionId: uuid("transaction_id")
      .$type<TransactionId>()
      .primaryKey()
      .references(() => transactions.id, { onDelete: "cascade" }),
    dedupeAccountId: uuid("dedupe_account_id")
      .$type<AccountId>()
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    connectionId: uuid("connection_id")
      .$type<BankConnectionId>()
      .notNull()
      .references(() => bankConnections.id, { onDelete: "restrict" }),
    connectionAccountId: uuid("connection_account_id")
      .$type<BankConnectionAccountId>()
      .notNull()
      .references(() => bankConnectionAccounts.id, { onDelete: "restrict" }),
    firstSyncRunId: uuid("first_sync_run_id")
      .$type<BankSyncRunId>()
      .notNull()
      .references(() => bankSyncRuns.id, { onDelete: "restrict" }),
    entryHash: text("entry_hash").notNull(),
    metadata: jsonb("metadata").$type<BankEntryMetadata>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("transaction_bank_sources_dedupe_account_id_entry_hash_key").on(
      t.dedupeAccountId,
      t.entryHash,
    ),
    index("transaction_bank_sources_connection_id_idx").on(t.connectionId),
    index("transaction_bank_sources_connection_account_id_idx").on(t.connectionAccountId),
    index("transaction_bank_sources_first_sync_run_id_idx").on(t.firstSyncRunId),
  ],
);

/**
 * A transaction of a bank that waits for a decision, with the data the bank
 * gave for this version of it (`version_hash`, `versionHash` in
 * `src/lib/banking/entries.ts`). A decision taken on a version is kept, so
 * the same version never waits again; a newer version of the same entry
 * supersedes the open one, and at most one version of an entry is open.
 * `existing_transaction_id` is the transaction it may duplicate: the known one
 * the bank changed, or the one added by hand it looks like.
 */
export const bankHeldRecords = pgTable(
  "bank_held_records",
  {
    id: uuid("id").$type<BankHeldRecordId>().primaryKey().default(sql`uuidv7()`),
    accountId: uuid("account_id")
      .$type<AccountId>()
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    connectionAccountId: uuid("connection_account_id")
      .$type<BankConnectionAccountId>()
      .notNull()
      .references(() => bankConnectionAccounts.id, { onDelete: "restrict" }),
    entryHash: text("entry_hash").notNull(),
    versionHash: text("version_hash").notNull(),
    reason: bankHeldReason("reason").notNull(),
    status: bankHeldStatus("status").notNull().default("open"),
    existingTransactionId: uuid("existing_transaction_id")
      .$type<TransactionId>()
      .references(() => transactions.id, { onDelete: "set null" }),
    /** `YYYY-MM-DD`. */
    bookingDate: date("booking_date", { mode: "string" }).notNull(),
    operationDate: date("operation_date", { mode: "string" }),
    /**
     * In the smallest unit of the account currency; inflows positive, outflows
     * negative. Null only for one whose amount cannot be read (`unreadable`).
     */
    amountMinor: bigint("amount_minor", { mode: "bigint" }),
    /**
     * The amount exactly as the bank sent it, with a minus sign for an
     * outflow, for one whose amount cannot be read; null for the others.
     */
    amountText: text("amount_text"),
    description: text("description").notNull(),
    counterpartyName: text("counterparty_name"),
    metadata: jsonb("metadata").$type<BankEntryMetadata>().notNull(),
    firstSeenRunId: uuid("first_seen_run_id")
      .$type<BankSyncRunId>()
      .notNull()
      .references(() => bankSyncRuns.id, { onDelete: "restrict" }),
    lastSeenRunId: uuid("last_seen_run_id")
      .$type<BankSyncRunId>()
      .notNull()
      .references(() => bankSyncRuns.id, { onDelete: "restrict" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("bank_held_records_account_id_entry_hash_version_hash_key").on(
      t.accountId,
      t.entryHash,
      t.versionHash,
    ),
    // The status is of a type created in the same migration (see `bank_connections_bank_key`).
    uniqueIndex("bank_held_records_open_key")
      .on(t.accountId, t.entryHash)
      .where(sql`${t.status} = 'open'`),
    index("bank_held_records_connection_account_id_idx").on(t.connectionAccountId),
    index("bank_held_records_existing_transaction_id_idx").on(t.existingTransactionId),
    index("bank_held_records_first_seen_run_id_idx").on(t.firstSeenRunId),
    index("bank_held_records_last_seen_run_id_idx").on(t.lastSeenRunId),
    check(
      "bank_held_records_amount_check",
      sql`${t.amountMinor} IS NOT NULL OR ${t.amountText} IS NOT NULL`,
    ),
  ],
);

/**
 * The balance of an account of a bank as the bank gave it at the last
 * download started by the user, with its type and date. Shown next to the
 * account of the bank only; it never enters reports or opening balances.
 */
export const bankAccountBalances = pgTable("bank_account_balances", {
  connectionAccountId: uuid("connection_account_id")
    .$type<BankConnectionAccountId>()
    .primaryKey()
    .references(() => bankConnectionAccounts.id, { onDelete: "cascade" }),
  /** In the smallest unit of `currency`; negative for a debt. */
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  currency: text("currency").notNull(),
  /** The type of the balance as the bank names it, for example "CLBD". */
  balanceType: text("balance_type").notNull(),
  referenceDate: date("reference_date", { mode: "string" }),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
});

// The proposals of the chat. The model never writes financial data: it stores
// a proposal of one category, with a label in a labeled category, for a group
// of transactions, each with the reporting class it suggests, and only the
// administrator's approval of the whole proposal turns it into approved
// classifications, recorded in the history with the source `chat`. Neither
// the question nor the model's reasoning is stored.

/**
 * Where a proposal of the chat is: `pending` until it is decided, then
 * `applied`, `rejected`, `superseded` (by its refresh) or `deleted` (a stale
 * one taken away, never shown). Whether a pending one is stale is derived on
 * every read, never stored.
 */
export const chatProposalStatus = pgEnum("chat_proposal_status", [
  "pending",
  "applied",
  "rejected",
  "superseded",
  "deleted",
]);

/**
 * A proposal of the chat: the category and label for its items, the model
 * that made it and the number of items it had when it was made, which a
 * missing item row (gone with its deleted transaction) no longer matches.
 * `applied_batch_id` is the batch of the history entries an apply wrote, null
 * for an apply of one item, which takes no batch.
 */
export const chatProposals = pgTable(
  "chat_proposals",
  {
    id: uuid("id").$type<ChatProposalId>().primaryKey().default(sql`uuidv7()`),
    status: chatProposalStatus("status").notNull().default("pending"),
    categoryId: uuid("category_id")
      .$type<CategoryId>()
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    /** Set for a `labeled` category only, in the spelling of the category. */
    label: text("label"),
    modelName: text("model_name").notNull(),
    itemCount: integer("item_count").notNull(),
    createdAt: createdAt(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    appliedBatchId: uuid("applied_batch_id").$type<HistoryBatchId>(),
    supersededById: uuid("superseded_by_id")
      .$type<ChatProposalId>()
      .references((): AnyPgColumn => chatProposals.id, { onDelete: "set null" }),
  },
  (t) => [
    // The status is of a type created in the same migration (see `bank_connections_bank_key`).
    check(
      "chat_proposals_decided_at_check",
      sql`(${t.decidedAt} IS NULL) = (${t.status} = 'pending')`,
    ),
    check(
      "chat_proposals_applied_batch_id_check",
      sql`${t.appliedBatchId} IS NULL OR ${t.status} = 'applied'`,
    ),
    check("chat_proposals_item_count_check", sql`${t.itemCount} > 0`),
    check(
      "chat_proposals_label_check",
      sql`${t.label} IS NULL OR (char_length(${t.label}) <= 200 AND btrim(${t.label}) <> '')`,
    ),
    index("chat_proposals_status_created_at_idx").on(t.status, t.createdAt.desc()),
    index("chat_proposals_category_id_idx").on(t.categoryId),
    index("chat_proposals_superseded_by_id_idx").on(t.supersededById),
  ],
);

/**
 * A transaction of a proposal, with the version it was proposed at (as
 * `transactionVersion` gives it), the reporting class the model suggested for
 * it, and whether it was approved when proposed. The row goes with its
 * proposal and with its transaction.
 */
export const chatProposalItems = pgTable(
  "chat_proposal_items",
  {
    proposalId: uuid("proposal_id")
      .$type<ChatProposalId>()
      .notNull()
      .references(() => chatProposals.id, { onDelete: "cascade" }),
    transactionId: uuid("transaction_id")
      .$type<TransactionId>()
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    transactionVersion: text("transaction_version").notNull(),
    reportingClass: reportingClass("reporting_class").notNull(),
    wasApproved: boolean("was_approved").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.proposalId, t.transactionId] }),
    index("chat_proposal_items_transaction_id_idx").on(t.transactionId),
  ],
);

/**
 * What a classification rule matches: a regular expression on the normalised
 * description, or the exact normalised name of the other party.
 */
export const classificationRuleKind = pgEnum("classification_rule_kind", [
  "description_pattern",
  "counterparty_exact",
]);

/**
 * Where a classification rule came from: written on the rules page, from an
 * approved transaction, from a proposal out of the approved history, or moved
 * over from the old version.
 */
export const classificationRuleOrigin = pgEnum("classification_rule_origin", [
  "manual",
  "transaction",
  "history_proposal",
  "legacy",
]);

/**
 * A rule that suggests a category, a label (in a `labeled` category) and a
 * reporting class for the transactions it matches, narrowed to a direction
 * and an account when they are set. A deleted rule is hidden
 * (`deleted_at`), never removed while a category or an account keeps it: it
 * no longer suggests, and it keeps no category or account from being deleted.
 */
export const classificationRules = pgTable(
  "classification_rules",
  {
    id: uuid("id").$type<ClassificationRuleId>().primaryKey().default(sql`uuidv7()`),
    kind: classificationRuleKind("kind").notNull(),
    /** The regular expression of a `description_pattern` rule, flags `iu`. */
    pattern: text("pattern"),
    /** The normalised name of the other party of a `counterparty_exact` rule, in the case it was written in; compared regardless of case. */
    counterpartyName: text("counterparty_name"),
    categoryId: uuid("category_id")
      .$type<CategoryId>()
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    /** Set for a `labeled` category only, in the spelling of the category. */
    label: text("label"),
    reportingClass: reportingClass("reporting_class").notNull().default("standard"),
    /** The lower, the stronger. */
    priority: integer("priority").notNull().default(100),
    /** Null matches both directions. */
    direction: fixedPlanDirection("direction"),
    /** Null matches every account. */
    accountId: uuid("account_id")
      .$type<AccountId>()
      .references(() => accounts.id, { onDelete: "restrict" }),
    origin: classificationRuleOrigin("origin").notNull(),
    sourceTransactionId: uuid("source_transaction_id")
      .$type<TransactionId>()
      .references(() => transactions.id, { onDelete: "set null" }),
    usageCount: integer("usage_count").notNull().default(0),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      "classification_rules_priority_check",
      sql`${t.priority} >= 0 AND ${t.priority} <= 10000`,
    ),
    check(
      "classification_rules_pattern_check",
      sql`${t.pattern} IS NULL OR (char_length(${t.pattern}) <= 256 AND ${t.pattern} <> '')`,
    ),
    check(
      "classification_rules_counterparty_name_check",
      sql`${t.counterpartyName} IS NULL OR (char_length(${t.counterpartyName}) <= 200 AND btrim(${t.counterpartyName}) <> '')`,
    ),
    // The kind is of a type created in the same migration (see `bank_connections_bank_key`).
    check(
      "classification_rules_kind_check",
      sql`(${t.kind} = 'description_pattern' AND ${t.pattern} IS NOT NULL AND ${t.counterpartyName} IS NULL)
        OR (${t.kind} = 'counterparty_exact' AND ${t.counterpartyName} IS NOT NULL AND ${t.pattern} IS NULL)`,
    ),
    check(
      "classification_rules_label_check",
      sql`${t.label} IS NULL OR (char_length(${t.label}) <= 200 AND btrim(${t.label}) <> '')`,
    ),
    check("classification_rules_usage_count_check", sql`${t.usageCount} >= 0`),
    index("classification_rules_category_id_idx").on(t.categoryId),
    index("classification_rules_account_id_idx").on(t.accountId),
    index("classification_rules_kind_priority_idx")
      .on(t.kind, t.priority)
      .where(sql`${t.deletedAt} IS NULL`),
    index("classification_rules_source_transaction_id_idx").on(t.sourceTransactionId),
  ],
);

/**
 * Old classification rule ID → rule created from it, one to one. A hidden
 * rule deleted for good with its category or account takes its row along.
 */
export const legacyClassificationRuleMap = pgTable("legacy_classification_rule_map", {
  legacyId: uuid("legacy_id").$type<LegacyClassificationRuleId>().primaryKey(),
  ruleId: uuid("rule_id")
    .$type<ClassificationRuleId>()
    .notNull()
    .unique("legacy_classification_rule_map_rule_id_key")
    .references(() => classificationRules.id, { onDelete: "cascade" }),
  migratedAt: timestamp("migrated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Where a suggestion of a category comes from, from the strongest to the
 * weakest: a rule on the other party, a rule on the description, the same
 * description in the approved history, a similar one, the model.
 */
export const categorySuggestionSource = pgEnum("category_suggestion_source", [
  "counterparty_rule",
  "description_rule",
  "exact_history",
  "similar_history",
  "model",
]);

/**
 * What became of a suggestion: `pending` until it is decided, or `conflict`
 * for rules of equal strength with different targets, which suggest nothing;
 * then `approved` (the transaction was approved with its target), `rejected`
 * (by the user), `overridden` (the transaction got parts otherwise),
 * `superseded` (by a stronger suggestion or one of its own source with
 * another target) or `withdrawn` (what it came from no longer holds).
 */
export const categorySuggestionStatus = pgEnum("category_suggestion_status", [
  "pending",
  "conflict",
  "approved",
  "rejected",
  "overridden",
  "superseded",
  "withdrawn",
]);

/**
 * A suggestion of a category, a label (in a `labeled` category) and a
 * reporting class for a transaction without parts, kept next to the
 * transaction and never a part of it: the transaction stays unclassified until
 * the suggestion is approved. `transaction_version` is the version of the
 * transaction when it was written or refreshed (as `transactionVersion` gives
 * it); another version makes it stale, which is derived on every read, never
 * stored. A conflict has no target. The row goes with its transaction.
 */
export const categorySuggestions = pgTable(
  "category_suggestions",
  {
    id: uuid("id").$type<CategorySuggestionId>().primaryKey().default(sql`uuidv7()`),
    transactionId: uuid("transaction_id")
      .$type<TransactionId>()
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    transactionVersion: text("transaction_version").notNull(),
    source: categorySuggestionSource("source").notNull(),
    status: categorySuggestionStatus("status").notNull(),
    /** Null for a conflict only. */
    categoryId: uuid("category_id")
      .$type<CategoryId>()
      .references(() => categories.id, { onDelete: "restrict" }),
    /** Set for a `labeled` category only, in the spelling of the category. */
    label: text("label"),
    /** Null for a conflict only. */
    reportingClass: reportingClass("reporting_class"),
    /** How sure the source is, in basis points (10000 = certain); null when it gives none. */
    confidenceBps: integer("confidence_bps"),
    /**
     * Why the source suggests it, in a few words; null when it gives none. For
     * the same description in the history, the share of the references that
     * agree as "N/M" (`exactHistoryReason`).
     */
    reason: text("reason"),
    createdAt: createdAt(),
    /** When it stopped being `pending` or `conflict`. */
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    // The status and the source are of types created in the same migration
    // (see `bank_connections_bank_key`).
    check(
      "category_suggestions_decided_at_check",
      sql`(${t.decidedAt} IS NULL) = (${t.status} IN ('pending', 'conflict'))`,
    ),
    // A target is a category with a class; only a conflict, which a rule
    // layer alone gives, has none, also once it is decided.
    check(
      "category_suggestions_target_check",
      sql`(${t.categoryId} IS NULL) = (${t.reportingClass} IS NULL)
        AND (${t.categoryId} IS NOT NULL
          OR (${t.label} IS NULL AND ${t.source} IN ('counterparty_rule', 'description_rule')))
        AND (${t.status} <> 'conflict' OR ${t.categoryId} IS NULL)
        AND (${t.status} NOT IN ('pending', 'approved', 'rejected') OR ${t.categoryId} IS NOT NULL)`,
    ),
    check(
      "category_suggestions_label_check",
      sql`${t.label} IS NULL OR (char_length(${t.label}) <= 200 AND btrim(${t.label}) <> '')`,
    ),
    check(
      "category_suggestions_confidence_bps_check",
      sql`${t.confidenceBps} IS NULL OR ${t.confidenceBps} BETWEEN 0 AND 10000`,
    ),
    check(
      "category_suggestions_reason_check",
      sql`${t.reason} IS NULL OR (char_length(${t.reason}) <= 200 AND btrim(${t.reason}) <> '')`,
    ),
    check(
      "category_suggestions_transaction_version_check",
      sql`${t.transactionVersion} ~ '^[0-9]+$'`,
    ),
    // One current suggestion (pending or a conflict) per transaction.
    uniqueIndex("category_suggestions_current_key")
      .on(t.transactionId)
      .where(sql`${t.status} IN ('pending', 'conflict')`),
    index("category_suggestions_transaction_id_idx").on(t.transactionId),
    index("category_suggestions_category_id_idx").on(t.categoryId),
  ],
);

/**
 * The rules a suggestion from rules came from: one, or several of the same
 * strength with the same target, or those of a conflict. A rule deleted for
 * good (a hidden rule that goes with its category or account) takes its rows
 * along, and the suggestion then names no rule.
 */
export const categorySuggestionRules = pgTable(
  "category_suggestion_rules",
  {
    suggestionId: uuid("suggestion_id")
      .$type<CategorySuggestionId>()
      .notNull()
      .references(() => categorySuggestions.id, { onDelete: "cascade" }),
    ruleId: uuid("rule_id")
      .$type<ClassificationRuleId>()
      .notNull()
      .references(() => classificationRules.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.suggestionId, t.ruleId] }),
    index("category_suggestion_rules_rule_id_idx").on(t.ruleId),
  ],
);

/**
 * A proposal of a rule out of the approved history that the user turned down:
 * the description, normalised and in capitals as the history compares it, and
 * the direction of the transactions. The proposals themselves are worked out
 * on every read, so only the dismissal is stored, and a proposal with this key
 * does not come back.
 */
export const ruleProposalDismissals = pgTable(
  "rule_proposal_dismissals",
  {
    normalizedDescription: text("normalized_description").notNull(),
    direction: fixedPlanDirection("direction").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.normalizedDescription, t.direction] }),
    check(
      "rule_proposal_dismissals_normalized_description_check",
      sql`char_length(${t.normalizedDescription}) <= 2000 AND btrim(${t.normalizedDescription}) <> ''`,
    ),
  ],
);

/**
 * What the model answered when the model pass of the bank scheduler asked it
 * about a transaction: a suggestion, none (no category, too unsure, or no
 * answer through its tool), or an answer that broke its rules (not the shape
 * asked for, or a category that was not offered).
 */
export const modelSuggestionOutcome = pgEnum("model_suggestion_outcome", [
  "suggested",
  "no_suggestion",
  "invalid_answer",
]);

/**
 * The last question to the model about a transaction that it answered. An
 * answer (a suggestion, none, or an invalid one) holds only for the
 * categories it was offered: the key of that
 * list (`offeredCategoriesKey` in
 * `src/lib/category-suggestions/model.ts`), so after a change of the
 * categories the model may be offered for the transaction (one added, moved,
 * renamed, of another kind, without labels any more, or deleted) the
 * transaction is asked again, and the new answer replaces the row (not while
 * a suggestion is still shown, nor after the user rejected one of the model:
 * `model-queries.ts`). A row
 * without a key (written before the key was kept) holds for no list. A model
 * that could not be reached, refused or was busy leaves no row, and the
 * transaction waits for the next pass. The row goes with its transaction.
 */
export const modelSuggestionAttempts = pgTable(
  "model_suggestion_attempts",
  {
    transactionId: uuid("transaction_id")
      .$type<TransactionId>()
      .primaryKey()
      .references(() => transactions.id, { onDelete: "cascade" }),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull().defaultNow(),
    outcome: modelSuggestionOutcome("outcome").notNull(),
    /** The SHA-256 of the list of categories offered, in hexadecimal; null for a row from before. */
    offeredCategoriesKey: text("offered_categories_key"),
  },
  (t) => [
    check(
      "model_suggestion_attempts_offered_categories_key_check",
      sql`${t.offeredCategoriesKey} IS NULL OR ${t.offeredCategoriesKey} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

/**
 * The colour of a tag: one of the sixteen tokens `--tag-1` … `--tag-16` of
 * `src/app/globals.css`, in the order a new tag takes them (`nextTagColor` in
 * `src/lib/tags/colors.ts`).
 */
export const tagColor = pgEnum("tag_color", [
  "tag_1",
  "tag_2",
  "tag_3",
  "tag_4",
  "tag_5",
  "tag_6",
  "tag_7",
  "tag_8",
  "tag_9",
  "tag_10",
  "tag_11",
  "tag_12",
  "tag_13",
  "tag_14",
  "tag_15",
  "tag_16",
]);

/**
 * A tag: a mark the user puts on whole transactions, to find a group of them
 * later. Unlike the label of a part it belongs to no category and changes no
 * total. `name` is kept as typed (`checkTagName` in
 * `src/lib/tags/tag-name.ts`); `name_key` is the name without case and Polish
 * diacritics (`tagNameKey`), unique, so names that differ only in those are one
 * tag. The colour is not unique: once every colour is taken, tags share them.
 */
export const tags = pgTable(
  "tags",
  {
    id: uuid("id").$type<TagId>().primaryKey().default(sql`uuidv7()`),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull().unique("tags_name_key_key"),
    color: tagColor("color").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      "tags_name_check",
      sql`char_length(${t.name}) BETWEEN 1 AND 60 AND btrim(${t.name}) <> ''`,
    ),
  ],
);

/**
 * A tag on a transaction. The row goes with its transaction and with its tag.
 * Adding or removing one never moves the version of the transaction
 * (`src/lib/tags/transaction-tag-write.ts`).
 */
export const transactionTags = pgTable(
  "transaction_tags",
  {
    transactionId: uuid("transaction_id")
      .$type<TransactionId>()
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .$type<TagId>()
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.transactionId, t.tagId] }),
    index("transaction_tags_tag_id_transaction_id_idx").on(t.tagId, t.transactionId),
  ],
);
