// A made-up old database for the migration tests: a hand-written minimal DDL
// with only the columns the migration reads, made-up rows and a made-up
// category layout. Nothing here comes from a real instance.
//
// Imported by tests only; relative `.ts` imports like the modules the
// migration script loads.

import {
  type LegacyAccountId,
  LegacyAccountIdSchema,
  type LegacyBalanceSnapshotId,
  LegacyBalanceSnapshotIdSchema,
  type LegacyBankConnectionId,
  LegacyBankConnectionIdSchema,
  type LegacyBankSyncRunId,
  LegacyBankSyncRunIdSchema,
  type LegacyBudgetAllocationId,
  LegacyBudgetAllocationIdSchema,
  type LegacyBudgetId,
  LegacyBudgetIdSchema,
  type LegacyCategoryId,
  LegacyCategoryIdSchema,
  type LegacyClassificationResultId,
  LegacyClassificationResultIdSchema,
  type LegacyClassificationRuleId,
  LegacyClassificationRuleIdSchema,
  type LegacyHistoricalProposalId,
  LegacyHistoricalProposalIdSchema,
  type LegacyImportRunId,
  LegacyImportRunIdSchema,
  type LegacyMerchantId,
  LegacyMerchantIdSchema,
  type LegacyPlannedTransactionId,
  LegacyPlannedTransactionIdSchema,
  type LegacyRecurringExpenseId,
  LegacyRecurringExpenseIdSchema,
  type LegacySourceFileId,
  LegacySourceFileIdSchema,
  type LegacyTransactionId,
  LegacyTransactionIdSchema,
} from "../ids.ts";
import type { LegacyAccountRow, LegacyCategoryRow } from "./accounts-categories.ts";
import type { LegacyBalanceSnapshotRow } from "./balances.ts";
import type { LegacyBudgetAllocationRow, LegacyBudgetRow } from "./budgets.ts";
import type { LegacyPlannedTransactionRow, LegacyRecurringExpenseRow } from "./fixed-plan.ts";
import { ACCOUNT_REFERENCE_TABLES } from "./read.ts";
import type { LegacyClassificationRuleRow, LegacyMerchantRow } from "./rules.ts";

/** A pool, a client or a pool client. */
type Queryable = {
  query(text: string, values?: unknown[]): Promise<unknown>;
};

/** Tables that only need to exist with an `account_id` column. */
const ACCOUNT_STUB_TABLES = ACCOUNT_REFERENCE_TABLES.filter(
  (table) =>
    table !== "transactions" &&
    table !== "account_balance_snapshots" &&
    table !== "recurring_expenses" &&
    table !== "planned_transactions" &&
    table !== "classification_rules",
);

/** Drops and recreates the old tables; the old enums are PostgreSQL enums too. */
export async function createLegacySchema(client: Queryable): Promise<void> {
  const stubTables = ACCOUNT_STUB_TABLES.map(
    (table) => `CREATE TABLE ${table} (account_id uuid REFERENCES accounts (id));`,
  ).join("\n");
  await client.query(`
    DROP TABLE IF EXISTS planned_transactions, recurring_expenses, budget_allocations, budgets,
      classification_results, classification_rules, merchants,
      transaction_splits, transactions, account_balance_snapshots, bank_sync_runs, bank_connections, import_runs, source_files,
      ${ACCOUNT_STUB_TABLES.join(", ")}, categories, accounts CASCADE;
    DROP TYPE IF EXISTS account_type, reporting_scope, category_kind, transaction_source_kind,
      reporting_class, classification_result_classifier_type, classification_result_status,
      budget_planning_method, recurring_frequency, planned_transaction_status,
      classification_rule_type;
    CREATE TYPE account_type AS ENUM ('bank', 'cash', 'investment', 'liability', 'other');
    CREATE TYPE reporting_scope AS ENUM ('personal', 'business', 'excluded');
    CREATE TYPE category_kind AS ENUM ('income', 'expense', 'transfer', 'mixed');
    CREATE TYPE transaction_source_kind AS ENUM ('legacy_excel', 'bank_file', 'bank_api', 'manual');
    CREATE TYPE reporting_class AS ENUM
      ('standard', 'business_tax', 'business_expense', 'savings_investment');
    CREATE TYPE classification_result_classifier_type AS ENUM ('merchant_rule', 'regex_rule',
      'historical_seed', 'similar_history', 'local_classifier', 'ollama');
    CREATE TYPE classification_result_status AS ENUM
      ('suggested', 'approved', 'rejected', 'conflict', 'superseded');
    CREATE TYPE budget_planning_method AS ENUM
      ('manual', 'historical_average', 'historical_median');
    CREATE TYPE recurring_frequency AS ENUM ('weekly', 'monthly', 'yearly');
    CREATE TYPE planned_transaction_status AS ENUM ('planned', 'completed', 'cancelled');
    CREATE TYPE classification_rule_type AS ENUM ('merchant_exact', 'regex');
    CREATE TABLE accounts (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      type account_type NOT NULL,
      currency varchar(3) NOT NULL,
      reporting_scope reporting_scope NOT NULL,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL
    );
    CREATE TABLE categories (
      id uuid PRIMARY KEY,
      parent_id uuid REFERENCES categories (id),
      name text NOT NULL,
      kind category_kind NOT NULL,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL,
      UNIQUE NULLS NOT DISTINCT (parent_id, name)
    );
    ${stubTables}
    CREATE TABLE source_files (
      id uuid PRIMARY KEY,
      original_name text NOT NULL,
      mime_type text NOT NULL,
      size_bytes bigint NOT NULL,
      sha256 text NOT NULL UNIQUE
    );
    CREATE TABLE import_runs (
      id uuid PRIMARY KEY,
      source_file_id uuid NOT NULL REFERENCES source_files (id),
      importer_type text NOT NULL,
      importer_version text NOT NULL
    );
    CREATE TABLE bank_connections (
      id uuid PRIMARY KEY,
      provider text NOT NULL,
      aspsp_name text NOT NULL,
      aspsp_country varchar(2) NOT NULL
    );
    CREATE TABLE bank_sync_runs (
      id uuid PRIMARY KEY,
      bank_connection_id uuid NOT NULL REFERENCES bank_connections (id),
      started_at timestamptz NOT NULL
    );
    CREATE TABLE merchants (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      normalized_name text NOT NULL,
      is_active boolean NOT NULL DEFAULT true
    );
    CREATE TABLE classification_rules (
      id uuid PRIMARY KEY,
      type classification_rule_type NOT NULL,
      priority integer NOT NULL DEFAULT 100,
      merchant_id uuid REFERENCES merchants (id),
      pattern text,
      target_category_id uuid NOT NULL REFERENCES categories (id),
      target_label text,
      reporting_class reporting_class NOT NULL DEFAULT 'standard',
      account_id uuid REFERENCES accounts (id),
      reporting_scope reporting_scope,
      is_active boolean NOT NULL DEFAULT true,
      is_approved boolean NOT NULL DEFAULT false,
      usage_count integer NOT NULL DEFAULT 0,
      last_used_at timestamptz,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL,
      match_merchant_name boolean NOT NULL DEFAULT false,
      historical_proposal_id uuid,
      currency varchar(3),
      direction varchar(7)
    );
    CREATE TABLE transactions (
      id uuid PRIMARY KEY,
      account_id uuid REFERENCES accounts (id),
      merchant_id uuid REFERENCES merchants (id),
      booking_date date NOT NULL,
      operation_date date,
      amount_minor bigint NOT NULL,
      currency varchar(3) NOT NULL,
      source_kind transaction_source_kind NOT NULL,
      reporting_scope_override reporting_scope,
      description text,
      note text,
      refund_of_transaction_id uuid REFERENCES transactions (id),
      import_run_id uuid REFERENCES import_runs (id),
      source_file_id uuid REFERENCES source_files (id),
      source_sheet text,
      source_cell text,
      source_record_index integer,
      raw_source_value text,
      raw_record_hash text,
      normalized_record_hash text,
      bank_record_id_hash text,
      bank_connection_id uuid REFERENCES bank_connections (id),
      bank_sync_run_id uuid REFERENCES bank_sync_runs (id),
      provider_source_metadata jsonb,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL
    );
    CREATE TABLE account_balance_snapshots (
      id uuid PRIMARY KEY,
      account_id uuid NOT NULL REFERENCES accounts (id),
      balance_date date NOT NULL,
      balance_minor bigint NOT NULL,
      currency varchar(3) NOT NULL,
      source_file_id uuid REFERENCES source_files (id),
      source_sheet text,
      source_cell text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX account_balance_snapshots_account_date_idx
      ON account_balance_snapshots (account_id, balance_date);
    CREATE TABLE transaction_splits (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      transaction_id uuid NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
      category_id uuid NOT NULL REFERENCES categories (id),
      amount_minor bigint NOT NULL,
      label text,
      reporting_class reporting_class NOT NULL DEFAULT 'standard',
      manually_approved boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL
    );
    CREATE TABLE budgets (
      id uuid PRIMARY KEY,
      month date NOT NULL,
      currency varchar(3) NOT NULL,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL,
      UNIQUE (month, currency)
    );
    CREATE TABLE budget_allocations (
      id uuid PRIMARY KEY,
      budget_id uuid NOT NULL REFERENCES budgets (id) ON DELETE CASCADE,
      category_id uuid NOT NULL REFERENCES categories (id),
      label text,
      planned_amount_minor bigint NOT NULL,
      reporting_class reporting_class NOT NULL DEFAULT 'standard',
      planning_method budget_planning_method NOT NULL,
      lookback_months integer,
      note text,
      source_file_id uuid REFERENCES source_files (id) ON DELETE SET NULL,
      source_sheet text,
      source_cell text,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL
    );
    CREATE TABLE recurring_expenses (
      id uuid PRIMARY KEY,
      description text NOT NULL,
      amount_minor bigint NOT NULL,
      currency varchar(3) NOT NULL,
      account_id uuid REFERENCES accounts (id) ON DELETE SET NULL,
      category_id uuid REFERENCES categories (id),
      label text,
      reporting_class reporting_class NOT NULL DEFAULT 'standard',
      frequency recurring_frequency NOT NULL,
      interval integer NOT NULL DEFAULT 1,
      anchor_date date NOT NULL,
      end_date date,
      is_active boolean NOT NULL DEFAULT true,
      note text,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL
    );
    CREATE TABLE planned_transactions (
      id uuid PRIMARY KEY,
      account_id uuid REFERENCES accounts (id) ON DELETE SET NULL,
      category_id uuid REFERENCES categories (id),
      expected_date date NOT NULL,
      amount_minor bigint NOT NULL,
      currency varchar(3) NOT NULL,
      description text NOT NULL,
      label text,
      note text,
      recurring_expense_id uuid REFERENCES recurring_expenses (id) ON DELETE SET NULL,
      scheduled_occurrence_date date,
      reporting_class reporting_class NOT NULL DEFAULT 'standard',
      status planned_transaction_status NOT NULL DEFAULT 'planned',
      matched_transaction_id uuid REFERENCES transactions (id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL
    );
    CREATE TABLE classification_results (
      id uuid PRIMARY KEY,
      transaction_id uuid NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
      category_id uuid REFERENCES categories (id),
      label text,
      rule_id uuid,
      rule_ids jsonb NOT NULL DEFAULT '[]',
      classifier_type classification_result_classifier_type NOT NULL,
      classifier_version text NOT NULL DEFAULT '1',
      confidence_bps integer,
      reason text,
      historical_proposal_id uuid,
      provenance jsonb NOT NULL DEFAULT '{}',
      status classification_result_status NOT NULL,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL
    );
  `);
}

function at(day: number): Date {
  return new Date(Date.UTC(2024, 0, day, 12));
}

export const ACCOUNT_BANK_1 = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000001");
export const ACCOUNT_CASH_1 = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000002");
export const ACCOUNT_INACTIVE = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000003");

export const LEGACY_ACCOUNTS: LegacyAccountRow[] = [
  {
    id: ACCOUNT_BANK_1,
    name: "bank 1",
    type: "bank",
    currency: "PLN",
    reportingScope: "personal",
    isActive: true,
    createdAt: at(1),
    updatedAt: at(5),
  },
  {
    id: ACCOUNT_CASH_1,
    name: "cash 1",
    type: "cash",
    currency: "EUR",
    reportingScope: "business",
    isActive: true,
    createdAt: at(2),
    updatedAt: at(2),
  },
  {
    id: ACCOUNT_INACTIVE,
    name: "cash 2",
    type: "cash",
    currency: "PLN",
    reportingScope: "personal",
    isActive: false,
    createdAt: at(3),
    updatedAt: at(4),
  },
];

export const ROOT_A = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000001");
export const ROOT_B = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000002");
export const ROOT_C = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000003");
export const SUB_A1 = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000011");
export const SUB_A2 = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000012");
export const SUB_A3 = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000013");
export const SUB_B_BONUS_OLD = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000021");
export const SUB_B_BONUS_NEW = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000022");
export const SUB_B_SALARY = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000023");

function category(
  id: LegacyCategoryId,
  parentId: LegacyCategoryId | null,
  name: string,
  kind: string,
  createdDay: number,
  updatedDay = createdDay,
): LegacyCategoryRow {
  return {
    id,
    parentId,
    name,
    kind,
    isActive: true,
    createdAt: at(createdDay),
    updatedAt: at(updatedDay),
  };
}

/**
 * Three roots: "Kategoria A" with three subcategories (the last one missing
 * from the layout), "Kategoria B" of income with a pair of names that differ
 * only in case, and "Kategoria C", labeled in the layout.
 */
export const LEGACY_CATEGORIES: LegacyCategoryRow[] = [
  category(ROOT_A, null, "Kategoria A", "expense", 1),
  category(ROOT_B, null, "Kategoria B", "income", 1),
  category(ROOT_C, null, "Kategoria C", "expense", 2),
  category(SUB_A1, ROOT_A, "Podkategoria 1", "expense", 3),
  category(SUB_A2, ROOT_A, "Podkategoria 2", "expense", 3),
  category(SUB_A3, ROOT_A, "Podkategoria 3", "expense", 9),
  category(SUB_B_BONUS_OLD, ROOT_B, "premia", "income", 4, 6),
  category(SUB_B_BONUS_NEW, ROOT_B, "Premia", "income", 5, 8),
  category(SUB_B_SALARY, ROOT_B, "Wynagrodzenie", "income", 4),
];

/**
 * The layout orders the roots and subcategories differently from both their
 * creation and the alphabet, and names one subcategory missing from the data.
 */
export const LEGACY_LAYOUT = {
  roots: [
    { name: "Kategoria C", type: "labeled" },
    { name: "Kategoria A", children: ["Podkategoria 2", "Podkategoria 1", "Podkategoria 9"] },
    { name: "Kategoria B", children: ["Wynagrodzenie", "Premia"] },
  ],
};

export async function insertLegacyAccounts(
  client: Queryable,
  rows: readonly LegacyAccountRow[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      "INSERT INTO accounts (id, name, type, currency, reporting_scope, is_active, created_at," +
        " updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [
        row.id,
        row.name,
        row.type,
        row.currency,
        row.reportingScope,
        row.isActive,
        row.createdAt,
        row.updatedAt,
      ],
    );
  }
}

/** Inserts the rows in the given order, so parents must come before children. */
export async function insertLegacyCategories(
  client: Queryable,
  rows: readonly LegacyCategoryRow[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      "INSERT INTO categories (id, parent_id, name, kind, is_active, created_at, updated_at)" +
        " VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [row.id, row.parentId, row.name, row.kind, row.isActive, row.createdAt, row.updatedAt],
    );
  }
}

// Transactions. Booking dates fall in March and April 2024; old timestamps in
// January, shared by each import as in the old version. Amounts are made up.

export const SOURCE_FILE_1 = LegacySourceFileIdSchema.parse("f1000000-0000-4000-8000-000000000001");
export const IMPORT_RUN_1 = LegacyImportRunIdSchema.parse("f2000000-0000-4000-8000-000000000001");
export const BANK_CONNECTION_1 = LegacyBankConnectionIdSchema.parse(
  "f3000000-0000-4000-8000-000000000001",
);
export const BANK_SYNC_RUN_1 = LegacyBankSyncRunIdSchema.parse(
  "f4000000-0000-4000-8000-000000000001",
);
export const MERCHANT_1 = LegacyMerchantIdSchema.parse("f5000000-0000-4000-8000-000000000001");
export const RULE_1 = LegacyClassificationRuleIdSchema.parse(
  "f6000000-0000-4000-8000-000000000001",
);
export const RULE_2 = LegacyClassificationRuleIdSchema.parse(
  "f6000000-0000-4000-8000-000000000002",
);
export const PROPOSAL_1 = LegacyHistoricalProposalIdSchema.parse(
  "f7000000-0000-4000-8000-000000000001",
);

const transactionId = (n: number): LegacyTransactionId =>
  LegacyTransactionIdSchema.parse(`d0000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

// The old IDs are numbered against the order in the source, so a migration
// that kept the order of the old IDs would fail the order test.
/** Spreadsheet, a label in the labeled category, record 2 of sheet 1. */
export const TX_SHEET_LABELED = transactionId(5);
/** Spreadsheet, income with a label that the new model drops, record 1 of sheet 1. */
export const TX_SHEET_INCOME = transactionId(7);
/** Spreadsheet, on the EUR account, with a business reporting class and a scope override. */
export const TX_SHEET_CASH = transactionId(1);
/** Spreadsheet, without parts or description. */
export const TX_SHEET_UNCLASSIFIED = transactionId(2);
/** Spreadsheet, split into two parts. */
export const TX_SHEET_SPLIT = transactionId(9);
/** Bank, approved part and an approved classification result, with the merchant "sprzedawca 1". */
export const TX_BANK_APPROVED = transactionId(3);
/** Bank, a part that is not approved and a suggested result. */
export const TX_BANK_REVIEW = transactionId(8);
/** Bank, without parts, a rejected result without a category, no operation date. */
export const TX_BANK_UNCLASSIFIED = transactionId(4);
/** Bank, in April. */
export const TX_BANK_APRIL = transactionId(6);

/** The fixture transactions in their position in the source, the order the migration keeps. */
export const SOURCE_ORDER: LegacyTransactionId[] = [
  // 2024-03-05: spreadsheet by file, sheet and record, then the bank by operation date.
  TX_SHEET_INCOME,
  TX_SHEET_LABELED,
  TX_SHEET_CASH,
  TX_BANK_REVIEW,
  TX_BANK_APPROVED,
  TX_BANK_UNCLASSIFIED,
  // 2024-03-12, 2024-04-02, 2024-04-10.
  TX_SHEET_UNCLASSIFIED,
  TX_BANK_APRIL,
  TX_SHEET_SPLIT,
];

export type LegacyTransactionSeed = {
  id: LegacyTransactionId;
  accountId: LegacyAccountId | null;
  merchantId: LegacyMerchantId | null;
  bookingDate: string;
  operationDate: string | null;
  amountMinor: bigint;
  currency: string;
  sourceKind: string;
  reportingScopeOverride: string | null;
  description: string | null;
  note: string | null;
  refundOfTransactionId: LegacyTransactionId | null;
  importRunId: LegacyImportRunId | null;
  sourceFileId: LegacySourceFileId | null;
  sourceSheet: string | null;
  sourceCell: string | null;
  sourceRecordIndex: number | null;
  rawSourceValue: string | null;
  rawRecordHash: string | null;
  normalizedRecordHash: string | null;
  bankRecordIdHash: string | null;
  bankConnectionId: LegacyBankConnectionId | null;
  bankSyncRunId: LegacyBankSyncRunId | null;
  providerSourceMetadata: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
};

export type LegacyPartSeed = {
  transactionId: LegacyTransactionId;
  categoryId: LegacyCategoryId;
  amountMinor: bigint;
  label: string | null;
  reportingClass: string;
  manuallyApproved: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type LegacyClassificationResultSeed = {
  id: LegacyClassificationResultId;
  transactionId: LegacyTransactionId;
  categoryId: LegacyCategoryId | null;
  label: string | null;
  ruleId: LegacyClassificationRuleId | null;
  ruleIds: LegacyClassificationRuleId[];
  classifierType: string;
  classifierVersion: string;
  confidenceBps: number | null;
  reason: string | null;
  historicalProposalId: LegacyHistoricalProposalId | null;
  provenance: Record<string, unknown>;
  status: string;
  createdAt: Date;
  updatedAt: Date;
};

function sheetRow(
  id: LegacyTransactionId,
  values: Pick<LegacyTransactionSeed, "bookingDate" | "amountMinor" | "description"> &
    Partial<LegacyTransactionSeed> & { sourceSheet: string; sourceRecordIndex: number },
): LegacyTransactionSeed {
  return {
    id,
    accountId: ACCOUNT_BANK_1,
    merchantId: null,
    operationDate: null,
    currency: "PLN",
    sourceKind: "legacy_excel",
    reportingScopeOverride: null,
    note: null,
    refundOfTransactionId: null,
    importRunId: IMPORT_RUN_1,
    sourceFileId: SOURCE_FILE_1,
    sourceCell: `B${values.sourceRecordIndex + 1}`,
    rawSourceValue: String(values.amountMinor),
    rawRecordHash: `raw-${id.slice(-2)}`,
    normalizedRecordHash: `normalized-${id.slice(-2)}`,
    bankRecordIdHash: null,
    bankConnectionId: null,
    bankSyncRunId: null,
    providerSourceMetadata: null,
    createdAt: at(10),
    updatedAt: at(10),
    ...values,
  };
}

function bankRow(
  id: LegacyTransactionId,
  values: Pick<LegacyTransactionSeed, "bookingDate" | "operationDate" | "amountMinor"> &
    Partial<LegacyTransactionSeed>,
): LegacyTransactionSeed {
  return {
    id,
    accountId: ACCOUNT_BANK_1,
    merchantId: null,
    currency: "PLN",
    sourceKind: "bank_api",
    reportingScopeOverride: null,
    description: `opis z banku ${id.slice(-1)}`,
    note: null,
    refundOfTransactionId: null,
    importRunId: null,
    sourceFileId: null,
    sourceSheet: null,
    sourceCell: null,
    sourceRecordIndex: null,
    rawSourceValue: null,
    rawRecordHash: `raw-${id.slice(-2)}`,
    normalizedRecordHash: `normalized-${id.slice(-2)}`,
    bankRecordIdHash: `bank-record-${id.slice(-2)}`,
    bankConnectionId: BANK_CONNECTION_1,
    bankSyncRunId: BANK_SYNC_RUN_1,
    providerSourceMetadata: { status: "BOOK" },
    createdAt: at(20),
    updatedAt: at(20),
    ...values,
  };
}

export const LEGACY_TRANSACTIONS: LegacyTransactionSeed[] = [
  sheetRow(TX_SHEET_LABELED, {
    bookingDate: "2024-03-05",
    amountMinor: -1500n,
    description: "opis 1",
    sourceSheet: "Arkusz 1",
    sourceRecordIndex: 2,
  }),
  sheetRow(TX_SHEET_INCOME, {
    bookingDate: "2024-03-05",
    amountMinor: 50000n,
    description: "Premia",
    sourceSheet: "Arkusz 1",
    sourceRecordIndex: 1,
  }),
  sheetRow(TX_SHEET_CASH, {
    accountId: ACCOUNT_CASH_1,
    currency: "EUR",
    reportingScopeOverride: "personal",
    bookingDate: "2024-03-05",
    amountMinor: -700n,
    description: "opis 2",
    sourceSheet: "Arkusz 2",
    sourceRecordIndex: 1,
  }),
  sheetRow(TX_SHEET_UNCLASSIFIED, {
    bookingDate: "2024-03-12",
    amountMinor: -2500n,
    description: null,
    sourceSheet: "Arkusz 1",
    sourceRecordIndex: 3,
  }),
  sheetRow(TX_SHEET_SPLIT, {
    bookingDate: "2024-04-10",
    amountMinor: -3000n,
    description: "opis 3",
    sourceSheet: "Arkusz 1",
    sourceRecordIndex: 4,
  }),
  bankRow(TX_BANK_APPROVED, {
    bookingDate: "2024-03-05",
    operationDate: "2024-03-04",
    amountMinor: -1500n,
    merchantId: MERCHANT_1,
  }),
  bankRow(TX_BANK_REVIEW, {
    bookingDate: "2024-03-05",
    operationDate: "2024-03-03",
    amountMinor: -900n,
  }),
  bankRow(TX_BANK_UNCLASSIFIED, {
    bookingDate: "2024-03-05",
    operationDate: null,
    amountMinor: 12000n,
    providerSourceMetadata: null,
  }),
  bankRow(TX_BANK_APRIL, {
    bookingDate: "2024-04-02",
    operationDate: "2024-04-01",
    amountMinor: -1200n,
  }),
];

function part(
  transactionId: LegacyTransactionId,
  categoryId: LegacyCategoryId,
  amountMinor: bigint,
  values: Partial<LegacyPartSeed> = {},
): LegacyPartSeed {
  return {
    transactionId,
    categoryId,
    amountMinor,
    label: null,
    reportingClass: "standard",
    manuallyApproved: true,
    createdAt: at(10),
    updatedAt: at(11),
    ...values,
  };
}

export const LEGACY_PARTS: LegacyPartSeed[] = [
  part(TX_SHEET_LABELED, ROOT_C, -1500n, { label: "etykieta 1" }),
  // The old version labeled income parts with their category name.
  part(TX_SHEET_INCOME, SUB_B_BONUS_NEW, 50000n, { label: "Premia" }),
  part(TX_SHEET_CASH, SUB_A1, -700n, { reportingClass: "business_expense" }),
  part(TX_SHEET_SPLIT, SUB_A1, -1000n),
  part(TX_SHEET_SPLIT, SUB_A2, -2000n, { reportingClass: "business_tax" }),
  part(TX_BANK_APPROVED, SUB_A2, -1500n, { createdAt: at(20), updatedAt: at(21) }),
  part(TX_BANK_REVIEW, SUB_A1, -900n, {
    manuallyApproved: false,
    createdAt: at(20),
    updatedAt: at(20),
  }),
  part(TX_BANK_APRIL, SUB_A2, -1200n, { createdAt: at(20), updatedAt: at(20) }),
];

const resultId = (n: number): LegacyClassificationResultId =>
  LegacyClassificationResultIdSchema.parse(`e0000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

export const RESULT_APPROVED = resultId(1);
export const RESULT_SUGGESTED = resultId(2);
export const RESULT_REJECTED = resultId(3);

export const LEGACY_CLASSIFICATION_RESULTS: LegacyClassificationResultSeed[] = [
  {
    id: RESULT_APPROVED,
    transactionId: TX_BANK_APPROVED,
    categoryId: SUB_A2,
    label: null,
    ruleId: RULE_1,
    ruleIds: [RULE_1, RULE_2],
    classifierType: "merchant_rule",
    classifierVersion: "1",
    confidenceBps: 10000,
    reason: "reguła 1",
    historicalProposalId: null,
    provenance: { rule: "reguła 1" },
    status: "approved",
    createdAt: at(20),
    updatedAt: at(21),
  },
  {
    id: RESULT_SUGGESTED,
    transactionId: TX_BANK_REVIEW,
    categoryId: SUB_A1,
    label: null,
    ruleId: null,
    ruleIds: [],
    classifierType: "similar_history",
    classifierVersion: "2",
    confidenceBps: 7500,
    reason: "podobna transakcja",
    historicalProposalId: PROPOSAL_1,
    provenance: {},
    status: "suggested",
    createdAt: at(20),
    updatedAt: at(20),
  },
  {
    id: RESULT_REJECTED,
    transactionId: TX_BANK_UNCLASSIFIED,
    categoryId: null,
    label: null,
    ruleId: null,
    ruleIds: [],
    classifierType: "regex_rule",
    classifierVersion: "1",
    confidenceBps: null,
    reason: null,
    historicalProposalId: null,
    provenance: { pattern: "wzorzec 1" },
    status: "rejected",
    createdAt: at(20),
    updatedAt: at(22),
  },
];

/** Inserts one source file, import run, bank connection and bank sync run. */
export async function insertLegacySources(client: Queryable): Promise<void> {
  await client.query(
    "INSERT INTO source_files (id, original_name, mime_type, size_bytes, sha256)" +
      " VALUES ($1, 'plik 1.xlsx', 'application/vnd.ms-excel', 2048, 'sha-1')",
    [SOURCE_FILE_1],
  );
  await client.query(
    "INSERT INTO import_runs (id, source_file_id, importer_type, importer_version)" +
      " VALUES ($1, $2, 'importer 1', '1.0')",
    [IMPORT_RUN_1, SOURCE_FILE_1],
  );
  await client.query(
    "INSERT INTO bank_connections (id, provider, aspsp_name, aspsp_country)" +
      " VALUES ($1, 'provider 1', 'bank 1', 'PL')",
    [BANK_CONNECTION_1],
  );
  await client.query(
    "INSERT INTO bank_sync_runs (id, bank_connection_id, started_at) VALUES ($1, $2, $3)",
    [BANK_SYNC_RUN_1, BANK_CONNECTION_1, at(20)],
  );
}

export async function insertLegacyTransactions(
  client: Queryable,
  rows: readonly LegacyTransactionSeed[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      "INSERT INTO transactions (id, account_id, merchant_id, booking_date, operation_date," +
        " amount_minor, currency, source_kind, reporting_scope_override, description, note," +
        " refund_of_transaction_id, import_run_id, source_file_id, source_sheet, source_cell," +
        " source_record_index, raw_source_value, raw_record_hash, normalized_record_hash," +
        " bank_record_id_hash, bank_connection_id, bank_sync_run_id, provider_source_metadata," +
        " created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12," +
        " $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26)",
      [
        row.id,
        row.accountId,
        row.merchantId,
        row.bookingDate,
        row.operationDate,
        row.amountMinor.toString(),
        row.currency,
        row.sourceKind,
        row.reportingScopeOverride,
        row.description,
        row.note,
        row.refundOfTransactionId,
        row.importRunId,
        row.sourceFileId,
        row.sourceSheet,
        row.sourceCell,
        row.sourceRecordIndex,
        row.rawSourceValue,
        row.rawRecordHash,
        row.normalizedRecordHash,
        row.bankRecordIdHash,
        row.bankConnectionId,
        row.bankSyncRunId,
        row.providerSourceMetadata === null ? null : JSON.stringify(row.providerSourceMetadata),
        row.createdAt,
        row.updatedAt,
      ],
    );
  }
}

export async function insertLegacyParts(
  client: Queryable,
  rows: readonly LegacyPartSeed[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      "INSERT INTO transaction_splits (transaction_id, category_id, amount_minor, label," +
        " reporting_class, manually_approved, created_at, updated_at)" +
        " VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [
        row.transactionId,
        row.categoryId,
        row.amountMinor.toString(),
        row.label,
        row.reportingClass,
        row.manuallyApproved,
        row.createdAt,
        row.updatedAt,
      ],
    );
  }
}

export async function insertLegacyClassificationResults(
  client: Queryable,
  rows: readonly LegacyClassificationResultSeed[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      "INSERT INTO classification_results (id, transaction_id, category_id, label, rule_id," +
        " rule_ids, classifier_type, classifier_version, confidence_bps, reason," +
        " historical_proposal_id, provenance, status, created_at, updated_at)" +
        " VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)",
      [
        row.id,
        row.transactionId,
        row.categoryId,
        row.label,
        row.ruleId,
        JSON.stringify(row.ruleIds),
        row.classifierType,
        row.classifierVersion,
        row.confidenceBps,
        row.reason,
        row.historicalProposalId,
        JSON.stringify(row.provenance),
        row.status,
        row.createdAt,
        row.updatedAt,
      ],
    );
  }
}

// Balance snapshots on the first day of a month. The transactions of "bank 1"
// add up to 55 600 in March and -4 200 in April, so its April and May
// balances differ from the computed ones; on "cash 1" (-700 in March) the
// April balance is the computed one. Amounts are made up.

export const snapshotId = (n: number): LegacyBalanceSnapshotId =>
  LegacyBalanceSnapshotIdSchema.parse(`b0000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

function balanceSnapshot(
  n: number,
  accountId: LegacyAccountId,
  balanceDate: string,
  balanceMinor: bigint,
  values: Partial<LegacyBalanceSnapshotRow> = {},
): LegacyBalanceSnapshotRow {
  return {
    id: snapshotId(n),
    accountId,
    balanceDate,
    balanceMinor,
    currency: "PLN",
    sourceFileId: SOURCE_FILE_1,
    sourceSheet: "Salda",
    sourceCell: `B${n + 1}`,
    ...values,
  };
}

export const LEGACY_BALANCE_SNAPSHOTS: LegacyBalanceSnapshotRow[] = [
  balanceSnapshot(1, ACCOUNT_BANK_1, "2024-03-01", 100_000n),
  balanceSnapshot(2, ACCOUNT_BANK_1, "2024-04-01", 150_000n),
  balanceSnapshot(3, ACCOUNT_BANK_1, "2024-05-01", 151_400n),
  balanceSnapshot(4, ACCOUNT_CASH_1, "2024-03-01", 20_000n, {
    currency: "EUR",
    sourceFileId: null,
    sourceSheet: null,
    sourceCell: null,
  }),
  balanceSnapshot(5, ACCOUNT_CASH_1, "2024-04-01", 19_300n, { currency: "EUR" }),
];

export async function insertLegacyBalanceSnapshots(
  client: Queryable,
  rows: readonly LegacyBalanceSnapshotRow[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      "INSERT INTO account_balance_snapshots (id, account_id, balance_date, balance_minor," +
        " currency, source_file_id, source_sheet, source_cell)" +
        " VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [
        row.id,
        row.accountId,
        row.balanceDate,
        row.balanceMinor.toString(),
        row.currency,
        row.sourceFileId,
        row.sourceSheet,
        row.sourceCell,
      ],
    );
  }
}

/** The merchant of `TX_BANK_APPROVED`, whose name becomes the name of its other party. */
export const LEGACY_MERCHANTS: LegacyMerchantRow[] = [
  { id: MERCHANT_1, name: " sprzedawca 1 ", normalizedName: "SPRZEDAWCA 1", isActive: true },
];

export async function insertLegacyMerchants(
  client: Queryable,
  rows: readonly LegacyMerchantRow[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      "INSERT INTO merchants (id, name, normalized_name, is_active) VALUES ($1, $2, $3, $4)",
      [row.id, row.name, row.normalizedName, row.isActive],
    );
  }
}

/** Fills the empty old tables with the made-up rows; only active accounts are referenced. */
export async function seedLegacyDatabase(client: Queryable): Promise<void> {
  await insertLegacyAccounts(client, LEGACY_ACCOUNTS);
  await insertLegacyCategories(client, LEGACY_CATEGORIES);
  await insertLegacyMerchants(client, LEGACY_MERCHANTS);
  await client.query("INSERT INTO account_live_balances (account_id) VALUES ($1)", [
    ACCOUNT_BANK_1,
  ]);
  await insertLegacySources(client);
  await insertLegacyTransactions(client, LEGACY_TRANSACTIONS);
  await insertLegacyParts(client, LEGACY_PARTS);
  await insertLegacyClassificationResults(client, LEGACY_CLASSIFICATION_RESULTS);
  await insertLegacyBalanceSnapshots(client, LEGACY_BALANCE_SNAPSHOTS);
}

// Possible duplicate pairs: a separate set, added on top of the rows above,
// with a second bank account that the layout merges with "bank 1". One case
// per rule of the pairing, in May to July 2024; each case has an amount of its
// own, so no case can pair with another one or with the rows above.

export const ACCOUNT_BANK_2 = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000004");

/** Older than "bank 1", so it leads the merged account. */
export const LEGACY_ACCOUNT_BANK_2: LegacyAccountRow = {
  id: ACCOUNT_BANK_2,
  name: "bank 2",
  type: "bank",
  currency: "PLN",
  reportingScope: "personal",
  isActive: true,
  createdAt: new Date("2023-12-01T00:00:00Z"),
  updatedAt: new Date("2023-12-02T00:00:00Z"),
};

/** The category layout with "bank 1" and "bank 2" merged into one new account. */
export const DUPLICATES_LAYOUT = {
  ...LEGACY_LAYOUT,
  accounts: [{ name: "Konto wspólne", legacyNames: ["bank 1", "bank 2"] }],
};

/** Same booking date, on the two merged old accounts: a pair, 0 days. */
export const DUP_SHEET_SAME_DAY = transactionId(201);
export const DUP_BANK_SAME_DAY = transactionId(202);
/** Booking dates five days apart, the operation date one day: a pair, 1 day. */
export const DUP_SHEET_OPERATION_DATE = transactionId(203);
export const DUP_BANK_OPERATION_DATE = transactionId(204);
/** From a bank file without an operation date, exactly three days: a pair, 3 days. */
export const DUP_SHEET_THREE_DAYS = transactionId(205);
export const DUP_BANK_THREE_DAYS = transactionId(206);
/** Four days from both dates of the bank row: no pair. */
export const DUP_SHEET_FOUR_DAYS = transactionId(207);
export const DUP_BANK_FOUR_DAYS = transactionId(208);
/** One bank row, two spreadsheet rows of the same amount: the closer one pairs. */
export const DUP_BANK_CONTESTED = transactionId(209);
export const DUP_SHEET_CLOSER = transactionId(210);
export const DUP_SHEET_FARTHER = transactionId(211);
/**
 * All three candidates are two days apart. The bank row with two candidates
 * would take the earlier spreadsheet row by booking date and position, but the
 * sum of candidate counts puts its pair with the later one first, so the
 * earlier spreadsheet row stays free for the bank row whose only candidate it
 * is (through the operation date): two pairs instead of one.
 */
export const SECOND_KEY_SHEET_EARLY = transactionId(212);
export const SECOND_KEY_SHEET_LATE = transactionId(213);
export const SECOND_KEY_BANK_BOTH = transactionId(214);
export const SECOND_KEY_BANK_ONE = transactionId(215);
/** Two bank rows and two spreadsheet rows on one day, each pair within one source: no pair. */
export const DUP_BANK_SAME_SOURCE_1 = transactionId(216);
export const DUP_BANK_SAME_SOURCE_2 = transactionId(217);
export const DUP_SHEET_SAME_SOURCE_1 = transactionId(218);
export const DUP_SHEET_SAME_SOURCE_2 = transactionId(219);
/** Same day and amount, but the spreadsheet row is on another new account: no pair. */
export const DUP_SHEET_OTHER_ACCOUNT = transactionId(220);
export const DUP_BANK_OTHER_ACCOUNT = transactionId(221);

const duplicateSheetRow = (
  id: LegacyTransactionId,
  sourceRecordIndex: number,
  bookingDate: string,
  amountMinor: bigint,
  values: Partial<Pick<LegacyTransactionSeed, "accountId" | "currency">> = {},
): LegacyTransactionSeed =>
  sheetRow(id, {
    bookingDate,
    amountMinor,
    description: `opis ${id.slice(-3)}`,
    sourceSheet: "Arkusz 3",
    sourceRecordIndex,
    ...values,
  });

export const LEGACY_DUPLICATE_TRANSACTIONS: LegacyTransactionSeed[] = [
  duplicateSheetRow(DUP_SHEET_SAME_DAY, 1, "2024-05-06", -4100n, { accountId: ACCOUNT_BANK_2 }),
  bankRow(DUP_BANK_SAME_DAY, {
    bookingDate: "2024-05-06",
    operationDate: "2024-05-03",
    amountMinor: -4100n,
  }),
  duplicateSheetRow(DUP_SHEET_OPERATION_DATE, 2, "2024-05-08", -4200n),
  bankRow(DUP_BANK_OPERATION_DATE, {
    bookingDate: "2024-05-13",
    operationDate: "2024-05-09",
    amountMinor: -4200n,
  }),
  duplicateSheetRow(DUP_SHEET_THREE_DAYS, 3, "2024-05-20", -4300n, { accountId: ACCOUNT_BANK_2 }),
  bankRow(DUP_BANK_THREE_DAYS, {
    sourceKind: "bank_file",
    bookingDate: "2024-05-23",
    operationDate: null,
    amountMinor: -4300n,
  }),
  duplicateSheetRow(DUP_SHEET_FOUR_DAYS, 4, "2024-05-27", -4400n),
  bankRow(DUP_BANK_FOUR_DAYS, {
    bookingDate: "2024-05-31",
    operationDate: "2024-05-23",
    amountMinor: -4400n,
  }),
  bankRow(DUP_BANK_CONTESTED, {
    bookingDate: "2024-06-04",
    operationDate: "2024-06-04",
    amountMinor: -4500n,
  }),
  duplicateSheetRow(DUP_SHEET_CLOSER, 5, "2024-06-04", -4500n),
  duplicateSheetRow(DUP_SHEET_FARTHER, 6, "2024-06-05", -4500n, { accountId: ACCOUNT_BANK_2 }),
  duplicateSheetRow(SECOND_KEY_SHEET_EARLY, 7, "2024-06-10", -4600n),
  duplicateSheetRow(SECOND_KEY_SHEET_LATE, 8, "2024-06-14", -4600n),
  bankRow(SECOND_KEY_BANK_BOTH, {
    bookingDate: "2024-06-12",
    operationDate: "2024-06-12",
    amountMinor: -4600n,
  }),
  bankRow(SECOND_KEY_BANK_ONE, {
    bookingDate: "2024-06-20",
    operationDate: "2024-06-08",
    amountMinor: -4600n,
  }),
  bankRow(DUP_BANK_SAME_SOURCE_1, {
    bookingDate: "2024-07-01",
    operationDate: "2024-07-01",
    amountMinor: -4700n,
  }),
  bankRow(DUP_BANK_SAME_SOURCE_2, {
    bookingDate: "2024-07-01",
    operationDate: "2024-07-01",
    amountMinor: -4700n,
  }),
  duplicateSheetRow(DUP_SHEET_SAME_SOURCE_1, 9, "2024-07-01", -4800n),
  duplicateSheetRow(DUP_SHEET_SAME_SOURCE_2, 10, "2024-07-01", -4800n, {
    accountId: ACCOUNT_BANK_2,
  }),
  duplicateSheetRow(DUP_SHEET_OTHER_ACCOUNT, 11, "2024-07-08", -4900n, {
    accountId: ACCOUNT_CASH_1,
    currency: "EUR",
  }),
  bankRow(DUP_BANK_OTHER_ACCOUNT, {
    bookingDate: "2024-07-08",
    operationDate: "2024-07-08",
    amountMinor: -4900n,
  }),
];

/**
 * Balance snapshots of "bank 2", which `DUPLICATES_LAYOUT` merges with "bank
 * 1": in March and May both old accounts have one, so the merged account gets
 * their sum; in April only "bank 1" has one, so the merged account gets none.
 */
export const LEGACY_BANK_2_BALANCE_SNAPSHOTS: LegacyBalanceSnapshotRow[] = [
  balanceSnapshot(11, ACCOUNT_BANK_2, "2024-03-01", 5_000n),
  balanceSnapshot(12, ACCOUNT_BANK_2, "2024-05-01", 7_000n),
];

/**
 * Adds the second bank account with its balance snapshots to a database
 * filled by `seedLegacyDatabase`; run the migration with `DUPLICATES_LAYOUT`.
 */
export async function seedLegacyMergedBalances(client: Queryable): Promise<void> {
  await insertLegacyAccounts(client, [LEGACY_ACCOUNT_BANK_2]);
  await insertLegacyBalanceSnapshots(client, LEGACY_BANK_2_BALANCE_SNAPSHOTS);
}

/**
 * Adds the second bank account and the duplicate cases to a database filled
 * by `seedLegacyDatabase`; run the migration with `DUPLICATES_LAYOUT`.
 */
export async function seedLegacyDuplicates(client: Queryable): Promise<void> {
  await insertLegacyAccounts(client, [LEGACY_ACCOUNT_BANK_2]);
  await insertLegacyTransactions(client, LEGACY_DUPLICATE_TRANSACTIONS);
}

// Refunds: a separate set, added on top of the rows above, of subcategories of
// the income root "Kategoria B" that the layout file gathers into the built-in
// refunds as labels. Two of them, one with a typo in its name, become one label
// each, two others become the one label "Podatek". Their transactions are
// income in March 2024, in PLN.

export const SUB_B_REFUND_1 = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000031");
export const SUB_B_REFUND_2 = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000032");
export const SUB_B_TAX_REFUND_1 = LegacyCategoryIdSchema.parse(
  "c0000000-0000-4000-8000-000000000033",
);
export const SUB_B_TAX_REFUND_2 = LegacyCategoryIdSchema.parse(
  "c0000000-0000-4000-8000-000000000034",
);

export const LEGACY_REFUND_CATEGORIES: LegacyCategoryRow[] = [
  category(SUB_B_REFUND_1, ROOT_B, "refund 1", "income", 6),
  category(SUB_B_REFUND_2, ROOT_B, "refnud 2", "income", 6),
  category(SUB_B_TAX_REFUND_1, ROOT_B, "tax refund 1", "income", 7),
  category(SUB_B_TAX_REFUND_2, ROOT_B, "tax refund 2", "income", 7),
];

/** The layout with the built-in refunds between "Kategoria C" and "Kategoria A". */
export const REFUNDS_LAYOUT = {
  roots: [
    LEGACY_LAYOUT.roots[0],
    {
      builtin: "refunds",
      fromSubcategories: {
        legacyRoot: "Kategoria B",
        entries: [
          "refund 1",
          { legacyName: "refnud 2", label: "refund 2" },
          { legacyName: "tax refund 1", label: "Podatek" },
          { legacyName: "tax refund 2", label: "Podatek" },
        ],
      },
    },
    ...LEGACY_LAYOUT.roots.slice(1),
  ],
};

/** A refund with a label of its own, which the label of the file replaces. */
export const TX_REFUND_1 = transactionId(301);
export const TX_REFUND_2 = transactionId(302);
/** Split between the two tax refunds, which become one label. */
export const TX_TAX_REFUNDS = transactionId(303);

export const LEGACY_REFUND_TRANSACTIONS: LegacyTransactionSeed[] = [
  sheetRow(TX_REFUND_1, {
    bookingDate: "2024-03-20",
    amountMinor: 2500n,
    description: "opis 4",
    sourceSheet: "Arkusz 3",
    sourceRecordIndex: 1,
  }),
  sheetRow(TX_REFUND_2, {
    bookingDate: "2024-03-21",
    amountMinor: 1100n,
    description: "opis 5",
    sourceSheet: "Arkusz 3",
    sourceRecordIndex: 2,
  }),
  sheetRow(TX_TAX_REFUNDS, {
    bookingDate: "2024-03-22",
    amountMinor: 9000n,
    description: "opis 6",
    sourceSheet: "Arkusz 3",
    sourceRecordIndex: 3,
  }),
];

export const LEGACY_REFUND_PARTS: LegacyPartSeed[] = [
  part(TX_REFUND_1, SUB_B_REFUND_1, 2500n, { label: "etykieta 2" }),
  part(TX_REFUND_2, SUB_B_REFUND_2, 1100n, { label: "refnud 2" }),
  part(TX_TAX_REFUNDS, SUB_B_TAX_REFUND_1, 4000n),
  part(TX_TAX_REFUNDS, SUB_B_TAX_REFUND_2, 5000n, { manuallyApproved: false }),
];

export const RESULT_REFUND = resultId(4);

export const LEGACY_REFUND_CLASSIFICATION_RESULTS: LegacyClassificationResultSeed[] = [
  {
    ...LEGACY_CLASSIFICATION_RESULTS[0],
    id: RESULT_REFUND,
    transactionId: TX_TAX_REFUNDS,
    categoryId: SUB_B_TAX_REFUND_2,
    label: "zwrot 1",
    status: "suggested",
  },
];

/**
 * Adds the refund subcategories with their transactions to a database filled
 * by `seedLegacyDatabase`; run the migration with `REFUNDS_LAYOUT`.
 */
export async function seedLegacyRefunds(client: Queryable): Promise<void> {
  await insertLegacyCategories(client, LEGACY_REFUND_CATEGORIES);
  await insertLegacyTransactions(client, LEGACY_REFUND_TRANSACTIONS);
  await insertLegacyParts(client, LEGACY_REFUND_PARTS);
  await insertLegacyClassificationResults(client, LEGACY_REFUND_CLASSIFICATION_RESULTS);
}

// Budgets: a separate set, added on top of the rows above and the refunds, in
// March and April 2024 in PLN and an empty one in March in EUR. The items
// cover a subcategory, the labeled root (one label its parts use, in other
// letters, one new), the merged income subcategory with a label it drops, a
// subcategory gathered into the refunds, and a negative item in the expense
// subcategory "Podkategoria 3" that `BUDGET_LAYOUT` makes a planned refund.
// Amounts are made up.

export const budgetId = (n: number): LegacyBudgetId =>
  LegacyBudgetIdSchema.parse(`9a000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
export const budgetItemId = (n: number): LegacyBudgetAllocationId =>
  LegacyBudgetAllocationIdSchema.parse(`9b000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

export const BUDGET_MARCH = budgetId(1);
export const BUDGET_APRIL = budgetId(2);
export const BUDGET_MARCH_EUR = budgetId(3);

export const LEGACY_BUDGETS: LegacyBudgetRow[] = [
  { id: BUDGET_MARCH, month: "2024-03-01", currency: "PLN", createdAt: at(15), updatedAt: at(16) },
  { id: BUDGET_APRIL, month: "2024-04-01", currency: "PLN", createdAt: at(15), updatedAt: at(17) },
  { id: BUDGET_MARCH_EUR, month: "2024-03-01", currency: "EUR", createdAt: at(15), updatedAt: at(15) },
];

/** An old item as it is inserted; the name of its file comes from `source_files`. */
export type LegacyBudgetAllocationSeed = Omit<LegacyBudgetAllocationRow, "sourceFileName">;

function budgetItem(
  n: number,
  budget: LegacyBudgetId,
  categoryId: LegacyCategoryId,
  plannedAmountMinor: bigint,
  values: Partial<LegacyBudgetAllocationSeed> = {},
): LegacyBudgetAllocationSeed {
  return {
    id: budgetItemId(n),
    budgetId: budget,
    categoryId,
    label: null,
    plannedAmountMinor,
    reportingClass: "standard",
    planningMethod: "manual",
    lookbackMonths: null,
    note: null,
    sourceFileId: SOURCE_FILE_1,
    sourceSheet: "Budżet",
    sourceCell: `C${n + 1}`,
    createdAt: at(15),
    updatedAt: at(15),
    ...values,
  };
}

/** A subcategory, with a note of nothing but spaces. */
export const ITEM_SUBCATEGORY = budgetItemId(1);
/** The label of the labeled root its parts spell "Etykieta 1", in capitals. */
export const ITEM_LABELED_PARTS = budgetItemId(2);
/** A label of the labeled root no part uses, in small letters. */
export const ITEM_LABELED_NEW = budgetItemId(3);
/** The merged income subcategory, with a label it drops and a median of 12 months. */
export const ITEM_MERGED = budgetItemId(4);
/** A subcategory gathered into the refunds as "Podatek". */
export const ITEM_GATHERED = budgetItemId(5);
/** Negative, in "Podkategoria 3": a planned refund. */
export const ITEM_REFUND_MARCH = budgetItemId(6);
/** An average of 3 months, with a note and no source file. */
export const ITEM_APRIL = budgetItemId(7);
/** Negative, in "Podkategoria 3": a planned refund. */
export const ITEM_REFUND_APRIL = budgetItemId(8);

export const LEGACY_BUDGET_ITEMS: LegacyBudgetAllocationSeed[] = [
  budgetItem(1, BUDGET_MARCH, SUB_A1, 30_000n, { note: "   " }),
  budgetItem(2, BUDGET_MARCH, ROOT_C, 20_000n, {
    label: "ETYKIETA 1",
    reportingClass: "business_expense",
    createdAt: at(16),
  }),
  budgetItem(3, BUDGET_MARCH, ROOT_C, 5_000n, { label: " etykieta 5 ", createdAt: at(16) }),
  budgetItem(4, BUDGET_MARCH, SUB_B_BONUS_OLD, 50_000n, {
    label: "premia",
    planningMethod: "historical_median",
    lookbackMonths: 12,
    createdAt: at(17),
  }),
  budgetItem(5, BUDGET_MARCH, SUB_B_TAX_REFUND_1, 4_000n, { createdAt: at(17) }),
  budgetItem(6, BUDGET_MARCH, SUB_A3, -1_500n, { note: "notatka 1", createdAt: at(18) }),
  budgetItem(7, BUDGET_APRIL, SUB_A2, 10_000n, {
    planningMethod: "historical_average",
    lookbackMonths: 3,
    note: "notatka 2",
    sourceFileId: null,
    sourceSheet: null,
    sourceCell: null,
  }),
  budgetItem(8, BUDGET_APRIL, SUB_A3, -900n),
];

/** The refunds layout with the negative items of "Podkategoria 3" as planned refunds. */
export const BUDGET_LAYOUT = {
  ...REFUNDS_LAYOUT,
  budget: {
    plannedRefunds: [
      { legacyRoot: "Kategoria A", legacyName: "Podkategoria 3", label: "subskrypcja 1" },
    ],
  },
};

export async function insertLegacyBudgets(
  client: Queryable,
  rows: readonly LegacyBudgetRow[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      "INSERT INTO budgets (id, month, currency, created_at, updated_at) VALUES ($1, $2, $3, $4, $5)",
      [row.id, row.month, row.currency, row.createdAt, row.updatedAt],
    );
  }
}

export async function insertLegacyBudgetItems(
  client: Queryable,
  rows: readonly LegacyBudgetAllocationSeed[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      "INSERT INTO budget_allocations (id, budget_id, category_id, label, planned_amount_minor," +
        " reporting_class, planning_method, lookback_months, note, source_file_id, source_sheet," +
        " source_cell, created_at, updated_at)" +
        " VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
      [
        row.id,
        row.budgetId,
        row.categoryId,
        row.label,
        row.plannedAmountMinor.toString(),
        row.reportingClass,
        row.planningMethod,
        row.lookbackMonths,
        row.note,
        row.sourceFileId,
        row.sourceSheet,
        row.sourceCell,
        row.createdAt,
        row.updatedAt,
      ],
    );
  }
}

/**
 * Adds the refund subcategories and the budgets to a database filled by
 * `seedLegacyDatabase`; run the migration with `BUDGET_LAYOUT`.
 */
export async function seedLegacyBudgets(client: Queryable): Promise<void> {
  await seedLegacyRefunds(client);
  await insertLegacyBudgets(client, LEGACY_BUDGETS);
  await insertLegacyBudgetItems(client, LEGACY_BUDGET_ITEMS);
}

// Recurring series: a separate set, added on top of the rows above, of the one
// series the old version had, monthly from 31 January 2024 on "bank 1" in the
// labeled root "Kategoria C", with a label its parts spell "Etykieta 1", and
// its three occurrences, faithful copies of it on its due dates (29 February
// in a leap year). Run the migration with `LEGACY_LAYOUT`. Amounts are made
// up.

export const seriesId = (n: number): LegacyRecurringExpenseId =>
  LegacyRecurringExpenseIdSchema.parse(`9c000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
export const plannedTransactionId = (n: number): LegacyPlannedTransactionId =>
  LegacyPlannedTransactionIdSchema.parse(`9d000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

export const SERIES_MONTHLY = seriesId(1);

export const LEGACY_RECURRING_EXPENSES: LegacyRecurringExpenseRow[] = [
  {
    id: SERIES_MONTHLY,
    description: " Subskrypcja ",
    amountMinor: -4_999n,
    currency: "PLN",
    accountId: ACCOUNT_BANK_1,
    categoryId: ROOT_C,
    label: "etykieta 1",
    reportingClass: "standard",
    frequency: "monthly",
    interval: 1,
    anchorDate: "2024-01-31",
    endDate: null,
    isActive: true,
    note: "notatka serii",
    createdAt: at(20),
    updatedAt: at(21),
  },
];

/** A faithful copy of `SERIES_MONTHLY` due on `date`. */
function seriesOccurrence(n: number, date: string): LegacyPlannedTransactionRow {
  const series = LEGACY_RECURRING_EXPENSES[0];
  return {
    id: plannedTransactionId(n),
    accountId: series.accountId,
    categoryId: series.categoryId,
    expectedDate: date,
    amountMinor: series.amountMinor,
    currency: series.currency,
    description: series.description,
    label: series.label,
    note: null,
    recurringExpenseId: series.id,
    scheduledOccurrenceDate: date,
    reportingClass: series.reportingClass,
    status: "planned",
    matchedTransactionId: null,
    createdAt: at(20 + n),
    updatedAt: at(20 + n),
  };
}

export const LEGACY_PLANNED_TRANSACTIONS: LegacyPlannedTransactionRow[] = [
  seriesOccurrence(1, "2024-01-31"),
  seriesOccurrence(2, "2024-02-29"),
  seriesOccurrence(3, "2024-03-31"),
];

export async function insertLegacyRecurringExpenses(
  client: Queryable,
  rows: readonly LegacyRecurringExpenseRow[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      "INSERT INTO recurring_expenses (id, description, amount_minor, currency, account_id," +
        " category_id, label, reporting_class, frequency, interval, anchor_date, end_date," +
        " is_active, note, created_at, updated_at)" +
        " VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)",
      [
        row.id,
        row.description,
        row.amountMinor.toString(),
        row.currency,
        row.accountId,
        row.categoryId,
        row.label,
        row.reportingClass,
        row.frequency,
        row.interval,
        row.anchorDate,
        row.endDate,
        row.isActive,
        row.note,
        row.createdAt,
        row.updatedAt,
      ],
    );
  }
}

export async function insertLegacyPlannedTransactions(
  client: Queryable,
  rows: readonly LegacyPlannedTransactionRow[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      "INSERT INTO planned_transactions (id, account_id, category_id, expected_date, amount_minor," +
        " currency, description, label, note, recurring_expense_id, scheduled_occurrence_date," +
        " reporting_class, status, matched_transaction_id, created_at, updated_at)" +
        " VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)",
      [
        row.id,
        row.accountId,
        row.categoryId,
        row.expectedDate,
        row.amountMinor.toString(),
        row.currency,
        row.description,
        row.label,
        row.note,
        row.recurringExpenseId,
        row.scheduledOccurrenceDate,
        row.reportingClass,
        row.status,
        row.matchedTransactionId,
        row.createdAt,
        row.updatedAt,
      ],
    );
  }
}

/**
 * Payments of `SERIES_MONTHLY` (49,99 in "Kategoria C" with its label, on
 * "bank 1"): one of the occurrence due 2024-02-29, and two that may each pay
 * the one due 2024-03-31. The occurrence due 2024-01-31 has none.
 */
export const LEGACY_SERIES_PAYMENTS: LegacyTransactionSeed[] = [
  sheetRow(transactionId(41), {
    bookingDate: "2024-02-27",
    amountMinor: -4_999n,
    description: "opis serii 1",
    sourceSheet: "Arkusz 3",
    sourceRecordIndex: 1,
  }),
  sheetRow(transactionId(42), {
    bookingDate: "2024-03-29",
    amountMinor: -4_999n,
    description: "opis serii 2",
    sourceSheet: "Arkusz 3",
    sourceRecordIndex: 2,
  }),
  sheetRow(transactionId(43), {
    bookingDate: "2024-04-02",
    amountMinor: -4_999n,
    description: "opis serii 3",
    sourceSheet: "Arkusz 3",
    sourceRecordIndex: 3,
  }),
];

/**
 * Adds the payments of the series to a database filled by
 * `seedLegacyDatabase`, with a part each in its category, its label spelled
 * in capitals.
 */
export async function seedLegacySeriesPayments(client: Queryable): Promise<void> {
  await insertLegacyTransactions(client, LEGACY_SERIES_PAYMENTS);
  await insertLegacyParts(
    client,
    LEGACY_SERIES_PAYMENTS.map((row) =>
      part(row.id, ROOT_C, row.amountMinor, { label: "ETYKIETA 1" }),
    ),
  );
}

/**
 * Adds the series and its occurrences to a database filled by
 * `seedLegacyDatabase`; run the migration with `LEGACY_LAYOUT`.
 */
export async function seedLegacyFixedItems(client: Queryable): Promise<void> {
  await insertLegacyRecurringExpenses(client, LEGACY_RECURRING_EXPENSES);
  await insertLegacyPlannedTransactions(client, LEGACY_PLANNED_TRANSACTIONS);
}

// Classification rules: a separate set, added on top of the rows above and the
// refunds; run the migration with `REFUNDS_LAYOUT`. A rule on the merchant of
// `TX_BANK_APPROVED` narrowed to "bank 1", a rule on a second merchant with
// spaces in its name and a class, a pattern in the labeled "Kategoria C" with
// its label in other letters than its parts, a disabled pattern with a label
// the standard subcategory drops, and a pattern not approved on a subcategory
// gathered into the refunds. The rules are created in another order than their
// old IDs. A bank transaction without parts has the second merchant, so the
// suggestions find the rule on it after the migration. Names, patterns and
// amounts are made up.

export const MERCHANT_2 = LegacyMerchantIdSchema.parse("f5000000-0000-4000-8000-000000000002");

export const LEGACY_RULE_MERCHANTS: LegacyMerchantRow[] = [
  { id: MERCHANT_2, name: "  sprzedawca   2 ", normalizedName: "SPRZEDAWCA 2", isActive: false },
];

export const RULE_MERCHANT_1 = RULE_1;
export const RULE_MERCHANT_2 = LegacyClassificationRuleIdSchema.parse(
  "f6000000-0000-4000-8000-000000000003",
);
export const RULE_LABELED = RULE_2;
export const RULE_DISABLED = LegacyClassificationRuleIdSchema.parse(
  "f6000000-0000-4000-8000-000000000004",
);
export const RULE_GATHERED = LegacyClassificationRuleIdSchema.parse(
  "f6000000-0000-4000-8000-000000000005",
);

function legacyRule(
  id: LegacyClassificationRuleId,
  createdDay: number,
  values: Partial<LegacyClassificationRuleRow>,
): LegacyClassificationRuleRow {
  return {
    id,
    type: "regex",
    priority: 100,
    merchantId: null,
    pattern: null,
    targetCategoryId: SUB_A1,
    targetLabel: null,
    reportingClass: "standard",
    accountId: null,
    reportingScope: null,
    isActive: true,
    isApproved: true,
    usageCount: 0,
    lastUsedAt: null,
    createdAt: at(createdDay),
    updatedAt: at(createdDay + 1),
    matchMerchantName: false,
    historicalProposalId: null,
    currency: null,
    direction: null,
    ...values,
  };
}

/** In the order of their creation, the order the migration keeps. */
export const LEGACY_RULES: LegacyClassificationRuleRow[] = [
  legacyRule(RULE_LABELED, 10, {
    pattern: "^opis \\d+$",
    targetCategoryId: ROOT_C,
    targetLabel: "ETYKIETA 1",
    usageCount: 4,
    lastUsedAt: at(25),
    historicalProposalId: PROPOSAL_1,
  }),
  legacyRule(RULE_MERCHANT_1, 11, {
    type: "merchant_exact",
    merchantId: MERCHANT_1,
    priority: 50,
    targetCategoryId: SUB_A2,
    accountId: ACCOUNT_BANK_1,
    direction: "expense",
    usageCount: 12,
    lastUsedAt: at(26),
  }),
  legacyRule(RULE_MERCHANT_2, 12, {
    type: "merchant_exact",
    merchantId: MERCHANT_2,
    targetCategoryId: SUB_A1,
    reportingClass: "business_expense",
  }),
  legacyRule(RULE_DISABLED, 13, {
    pattern: "opis",
    targetCategoryId: SUB_A1,
    targetLabel: "etykieta 3",
    isActive: false,
    updatedAt: at(28),
  }),
  legacyRule(RULE_GATHERED, 14, {
    pattern: "zwrot",
    targetCategoryId: SUB_B_REFUND_1,
    targetLabel: "etykieta 2",
    isApproved: false,
    updatedAt: at(29),
  }),
];

/** Bank, without parts, with the second merchant. */
export const TX_BANK_MERCHANT_2 = transactionId(401);

export const LEGACY_RULE_TRANSACTIONS: LegacyTransactionSeed[] = [
  bankRow(TX_BANK_MERCHANT_2, {
    bookingDate: "2024-04-20",
    operationDate: "2024-04-19",
    amountMinor: -4321n,
    merchantId: MERCHANT_2,
  }),
];

export async function insertLegacyRules(
  client: Queryable,
  rows: readonly LegacyClassificationRuleRow[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      "INSERT INTO classification_rules (id, type, priority, merchant_id, pattern," +
        " target_category_id, target_label, reporting_class, account_id, reporting_scope," +
        " is_active, is_approved, usage_count, last_used_at, created_at, updated_at," +
        " match_merchant_name, historical_proposal_id, currency, direction)" +
        " VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17," +
        " $18, $19, $20)",
      [
        row.id,
        row.type,
        row.priority,
        row.merchantId,
        row.pattern,
        row.targetCategoryId,
        row.targetLabel,
        row.reportingClass,
        row.accountId,
        row.reportingScope,
        row.isActive,
        row.isApproved,
        row.usageCount,
        row.lastUsedAt,
        row.createdAt,
        row.updatedAt,
        row.matchMerchantName,
        row.historicalProposalId,
        row.currency,
        row.direction,
      ],
    );
  }
}

/**
 * Adds the rules and their second merchant to a database filled by
 * `seedLegacyDatabase` and `seedLegacyRefunds`; run the migration with
 * `REFUNDS_LAYOUT`.
 */
export async function seedLegacyRules(client: Queryable): Promise<void> {
  await insertLegacyMerchants(client, LEGACY_RULE_MERCHANTS);
  await insertLegacyTransactions(client, LEGACY_RULE_TRANSACTIONS);
  await insertLegacyRules(client, LEGACY_RULES);
}
