// Database schema of the new version: people, accounts, categories, transactions and
// their parts, the history of decisions about them, and the tables that map rows of the old version to the records
// created from them or keep old data that has no target model yet.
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
  CategoryId,
  HistoryBatchId,
  HistoryEntryId,
  LegacyAccountId,
  LegacyBalanceSnapshotId,
  LegacyBankConnectionId,
  LegacyBankSyncRunId,
  LegacyCategoryId,
  LegacyClassificationResultId,
  LegacyClassificationRuleId,
  LegacyHistoricalProposalId,
  LegacyImportRunId,
  LegacyMerchantId,
  LegacySourceFileId,
  LegacyTransactionId,
  OpeningBalanceId,
  PersonId,
  TransactionId,
  TransactionPartId,
} from "../ids.ts";

export const accountType = pgEnum("account_type", [
  "bank",
  "cash",
  "investment",
  "liability",
  "other",
]);

export const reportingScope = pgEnum("reporting_scope", ["personal", "business", "excluded"]);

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
]);

/** Who or what made the decision a history entry records. */
export const historySource = pgEnum("history_entry_source", ["manual", "migration"]);

/**
 * The kind of record a history entry is about besides its transaction. An
 * area that adds a kind gives it a name and a way to look its name up.
 */
export const historySubjectKind = pgEnum("history_subject_kind", [
  "account",
  "category",
  "person",
]);

/**
 * Where a transaction came from: moved over from the old version, or added by
 * hand. Only a transaction added by hand may have its date, amount and
 * description corrected, or be deleted.
 */
export const transactionOrigin = pgEnum("transaction_origin", ["legacy_migration", "manual"]);

/**
 * Where a stored opening balance came from: moved over from the old version,
 * or entered by hand (also a moved one someone corrected).
 */
export const openingBalanceSource = pgEnum("opening_balance_source", ["migrated", "manual"]);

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
// `fbo_seed_starter_rows()`, which inserts the starter person when there is
// none (and, since a later migration, the built-in categories): the migrations
// call it, and so do the test helpers after they empty the tables.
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
// function `fbo_seed_starter_rows()` inserts it when there is none, last
// among the roots, as it inserts the starter person.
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
export const legacyTransactionSources = pgTable("legacy_transaction_sources", {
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
});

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
