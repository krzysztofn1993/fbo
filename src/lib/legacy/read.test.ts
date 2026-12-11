import { describe, expect, it } from "vitest";

import { parseLegacyRecords } from "@/lib/legacy/read";

const ACCOUNT_ID = "a0000000-0000-4000-8000-000000000001";
const ROOT_ID = "c0000000-0000-4000-8000-000000000001";
const CHILD_ID = "c0000000-0000-4000-8000-000000000002";
const CREATED = new Date("2024-01-01T12:00:00Z");
const UPDATED = new Date("2024-01-02T12:00:00Z");

/** A row as `pg` returns it for the accounts query. */
function accountRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: ACCOUNT_ID,
    name: "bank 1",
    type: "bank",
    currency: "PLN",
    reporting_scope: "personal",
    is_active: true,
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

/** A row as `pg` returns it for the categories query. */
function categoryRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: ROOT_ID,
    parent_id: null,
    name: "Kategoria A",
    kind: "expense",
    is_active: true,
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

const NO_TRANSACTIONS = {
  transactions: [],
  parts: [],
  classificationResults: [],
  balanceSnapshots: [],
  budgets: [],
  budgetAllocations: [],
  recurringExpenses: [],
  plannedTransactions: [],
  classificationRules: [],
  merchants: [],
};

describe("parseLegacyRecords", () => {
  it("turns the rows into the snapshot the translation reads", () => {
    const result = parseLegacyRecords({
      accounts: [accountRecord()],
      referencedInactive: [{ id: ACCOUNT_ID }],
      categories: [categoryRecord(), categoryRecord({ id: CHILD_ID, parent_id: ROOT_ID })],
      ...NO_TRANSACTIONS,
    });

    expect(result).toEqual({
      ok: true,
      snapshot: {
        accounts: [
          {
            id: ACCOUNT_ID,
            name: "bank 1",
            type: "bank",
            currency: "PLN",
            reportingScope: "personal",
            isActive: true,
            createdAt: CREATED,
            updatedAt: UPDATED,
          },
        ],
        referencedInactiveAccountIds: new Set([ACCOUNT_ID]),
        categories: [
          {
            id: ROOT_ID,
            parentId: null,
            name: "Kategoria A",
            kind: "expense",
            isActive: true,
            createdAt: CREATED,
            updatedAt: UPDATED,
          },
          {
            id: CHILD_ID,
            parentId: ROOT_ID,
            name: "Kategoria A",
            kind: "expense",
            isActive: true,
            createdAt: CREATED,
            updatedAt: UPDATED,
          },
        ],
        transactions: [],
        parts: [],
        classificationResults: [],
        balanceSnapshots: [],
        budgets: [],
        budgetAllocations: [],
        recurringExpenses: [],
        plannedTransactions: [],
        classificationRules: [],
        merchants: [],
      },
    });
  });

  it("leaves enum values and the currency as text for the translation to check", () => {
    const result = parseLegacyRecords({
      accounts: [accountRecord({ type: "savings", currency: "zł", reporting_scope: "family" })],
      referencedInactive: [],
      categories: [categoryRecord({ kind: "unknown" })],
      ...NO_TRANSACTIONS,
    });
    expect(result.ok).toBe(true);
  });

  it("reports every row of an unexpected shape by query, row and column", () => {
    const result = parseLegacyRecords({
      accounts: [accountRecord(), accountRecord({ id: "not-a-uuid", is_active: null })],
      referencedInactive: [{ id: 7 }],
      categories: [categoryRecord({ parent_id: "", created_at: "2024-01-01" })],
      ...NO_TRANSACTIONS,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems).toHaveLength(5);
      expect(result.problems[0]).toMatch(/^The old database returned an unexpected value in accounts row 2, column "id": /);
      expect(result.problems[1]).toContain('accounts row 2, column "is_active"');
      expect(result.problems[2]).toContain('referenced accounts row 1, column "id"');
      expect(result.problems[3]).toContain('categories row 1, column "parent_id"');
      expect(result.problems[4]).toContain('categories row 1, column "created_at"');
    }
  });
});

const TRANSACTION_ID = "d0000000-0000-4000-8000-000000000001";
const RESULT_ID = "e0000000-0000-4000-8000-000000000001";
const RULE_ID = "f6000000-0000-4000-8000-000000000001";
const SYNC_STARTED = new Date("2024-01-03T12:00:00Z");

/** A row as `pg` returns it for the transactions query: text amounts and dates, parsed jsonb. */
function transactionRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: TRANSACTION_ID,
    account_id: ACCOUNT_ID,
    merchant_id: null,
    booking_date: "2024-03-05",
    operation_date: "2024-03-04",
    amount_minor: "-12345678901234567",
    currency: "PLN",
    source_kind: "bank_api",
    reporting_scope_override: null,
    description: "opis 1",
    note: null,
    refund_of_transaction_id: null,
    import_run_id: null,
    importer_type: null,
    importer_version: null,
    source_file_id: null,
    source_file_name: null,
    source_file_sha256: null,
    source_file_mime_type: null,
    source_file_size_bytes: "2048",
    source_sheet: null,
    source_cell: null,
    source_record_index: 3,
    raw_source_value: null,
    raw_record_hash: "raw-1",
    normalized_record_hash: null,
    bank_record_id_hash: "bank-record-1",
    bank_connection_id: "f3000000-0000-4000-8000-000000000001",
    bank_provider: "provider 1",
    bank_name: "bank 1",
    bank_country: "PL",
    bank_sync_run_id: "f4000000-0000-4000-8000-000000000001",
    bank_sync_started_at: SYNC_STARTED,
    provider_source_metadata: { status: "BOOK" },
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

function partRecord(overrides: Record<string, unknown> = {}) {
  return {
    transaction_id: TRANSACTION_ID,
    category_id: ROOT_ID,
    amount_minor: "-1500",
    label: null,
    reporting_class: "standard",
    manually_approved: true,
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

function resultRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: RESULT_ID,
    transaction_id: TRANSACTION_ID,
    category_id: null,
    label: null,
    rule_id: RULE_ID,
    rule_ids: [RULE_ID],
    classifier_type: "merchant_rule",
    classifier_version: "1",
    confidence_bps: 9000,
    reason: null,
    historical_proposal_id: null,
    provenance: { rule: "reguła 1" },
    status: "approved",
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

function records(
  overrides: Partial<
    Record<
      | "transactions"
      | "parts"
      | "classificationResults"
      | "balanceSnapshots"
      | "budgets"
      | "budgetAllocations"
      | "recurringExpenses"
      | "plannedTransactions"
      | "classificationRules"
      | "merchants",
      unknown[]
    >
  >,
) {
  return {
    accounts: [],
    referencedInactive: [],
    categories: [],
    transactions: [],
    parts: [],
    classificationResults: [],
    balanceSnapshots: [],
    budgets: [],
    budgetAllocations: [],
    recurringExpenses: [],
    plannedTransactions: [],
    classificationRules: [],
    merchants: [],
    ...overrides,
  };
}

describe("parseLegacyRecords for transactions", () => {
  it("parses amounts to bigint, keeps dates as text and brands the old IDs", () => {
    const result = parseLegacyRecords(
      records({
        transactions: [transactionRecord()],
        parts: [partRecord()],
        classificationResults: [resultRecord()],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const [transaction] = result.snapshot.transactions;
    expect(transaction).toMatchObject({
      id: TRANSACTION_ID,
      accountId: ACCOUNT_ID,
      bookingDate: "2024-03-05",
      operationDate: "2024-03-04",
      // Beyond Number.MAX_SAFE_INTEGER, so it must never pass through a number.
      amountMinor: -12345678901234567n,
      sourceKind: "bank_api",
      sourceFileSizeBytes: 2048n,
      sourceRecordIndex: 3,
      bankName: "bank 1",
      bankSyncStartedAt: SYNC_STARTED,
      providerSourceMetadata: { status: "BOOK" },
    });
    expect(result.snapshot.parts).toEqual([
      {
        transactionId: TRANSACTION_ID,
        categoryId: ROOT_ID,
        amountMinor: -1500n,
        label: null,
        reportingClass: "standard",
        manuallyApproved: true,
        createdAt: CREATED,
        updatedAt: UPDATED,
      },
    ]);
    expect(result.snapshot.classificationResults).toEqual([
      {
        id: RESULT_ID,
        transactionId: TRANSACTION_ID,
        categoryId: null,
        label: null,
        ruleId: RULE_ID,
        ruleIds: [RULE_ID],
        classifierType: "merchant_rule",
        classifierVersion: "1",
        confidenceBps: 9000,
        reason: null,
        historicalProposalId: null,
        provenance: { rule: "reguła 1" },
        status: "approved",
        createdAt: CREATED,
        updatedAt: UPDATED,
      },
    ]);
  });

  it("leaves the enum values and the currency as text for the translation to check", () => {
    const result = parseLegacyRecords(
      records({
        transactions: [
          transactionRecord({
            source_kind: "fax",
            reporting_scope_override: "family",
            currency: "zł",
            provider_source_metadata: null,
          }),
        ],
        parts: [partRecord({ reporting_class: "other" })],
        classificationResults: [resultRecord({ classifier_type: "oracle", status: "maybe" })],
      }),
    );
    expect(result.ok).toBe(true);
  });

  it("reports amounts, dates, IDs and jsonb of an unexpected shape by query, row and column, never the value", () => {
    const result = parseLegacyRecords(
      records({
        transactions: [
          transactionRecord(),
          transactionRecord({
            amount_minor: "12.50",
            booking_date: "05.03.2024",
            account_id: "konto-1",
            provider_source_metadata: ["BOOK"],
          }),
        ],
        parts: [partRecord({ amount_minor: 1500 })],
        classificationResults: [resultRecord({ rule_ids: [RULE_ID, "reguła-1"], provenance: null })],
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.problems).toHaveLength(7);
    const columns = [
      'transactions row 2, column "account_id"',
      'transactions row 2, column "booking_date"',
      'transactions row 2, column "amount_minor"',
      'transactions row 2, column "provider_source_metadata"',
      'transaction parts row 1, column "amount_minor"',
      'classification results row 1, column "rule_ids"',
      'classification results row 1, column "provenance"',
    ];
    columns.forEach((column, index) => {
      expect(result.problems[index]).toContain(column);
    });
    for (const value of ["12.50", "05.03.2024", "konto-1", "reguła-1"]) {
      expect(result.problems.join("\n")).not.toContain(value);
    }
  });
});

const SNAPSHOT_ID = "b0000000-0000-4000-8000-000000000001";
const SOURCE_FILE_ID = "f1000000-0000-4000-8000-000000000001";

/** A row as `pg` returns it for the balance snapshots query: text amount and date. */
function balanceSnapshotRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: SNAPSHOT_ID,
    account_id: ACCOUNT_ID,
    balance_date: "2024-03-01",
    balance_minor: "-12345678901234567",
    currency: "PLN",
    source_file_id: SOURCE_FILE_ID,
    source_sheet: "Arkusz 1",
    source_cell: "C7",
    ...overrides,
  };
}

describe("parseLegacyRecords for balance snapshots", () => {
  it("parses the amount to bigint, keeps the date as text and brands the old IDs", () => {
    const result = parseLegacyRecords(
      records({
        balanceSnapshots: [
          balanceSnapshotRecord(),
          balanceSnapshotRecord({
            id: "b0000000-0000-4000-8000-000000000002",
            source_file_id: null,
            source_sheet: null,
            source_cell: null,
          }),
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.snapshot.balanceSnapshots).toEqual([
      {
        id: SNAPSHOT_ID,
        accountId: ACCOUNT_ID,
        balanceDate: "2024-03-01",
        // Beyond Number.MAX_SAFE_INTEGER, so it must never pass through a number.
        balanceMinor: -12345678901234567n,
        currency: "PLN",
        sourceFileId: SOURCE_FILE_ID,
        sourceSheet: "Arkusz 1",
        sourceCell: "C7",
      },
      {
        id: "b0000000-0000-4000-8000-000000000002",
        accountId: ACCOUNT_ID,
        balanceDate: "2024-03-01",
        balanceMinor: -12345678901234567n,
        currency: "PLN",
        sourceFileId: null,
        sourceSheet: null,
        sourceCell: null,
      },
    ]);
  });

  it("leaves the currency as text and the date unchecked for the translation", () => {
    const result = parseLegacyRecords(
      records({ balanceSnapshots: [balanceSnapshotRecord({ currency: "zł", balance_date: "2024-03-15" })] }),
    );
    expect(result.ok).toBe(true);
  });

  it("reports a row of an unexpected shape by query, row and column, never the value", () => {
    const result = parseLegacyRecords(
      records({
        balanceSnapshots: [
          balanceSnapshotRecord(),
          balanceSnapshotRecord({
            account_id: "konto-1",
            balance_date: "01.03.2024",
            balance_minor: 1250,
          }),
        ],
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.problems).toHaveLength(3);
    const columns = [
      'balance snapshots row 2, column "account_id"',
      'balance snapshots row 2, column "balance_date"',
      'balance snapshots row 2, column "balance_minor"',
    ];
    columns.forEach((column, index) => {
      expect(result.problems[index]).toContain(column);
    });
    for (const value of ["konto-1", "01.03.2024", "1250"]) {
      expect(result.problems.join("\n")).not.toContain(value);
    }
  });
});

const BUDGET_ID = "9a000000-0000-4000-8000-000000000001";
const BUDGET_ITEM_ID = "9b000000-0000-4000-8000-000000000001";

/** A row as `pg` returns it for the budgets query: the month as text. */
function budgetRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: BUDGET_ID,
    month: "2024-03-01",
    currency: "PLN",
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

/** A row as `pg` returns it for the budget items query: text amount, the file name joined. */
function budgetItemRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: BUDGET_ITEM_ID,
    budget_id: BUDGET_ID,
    category_id: CHILD_ID,
    label: "etykieta 1",
    planned_amount_minor: "12345678901234567",
    reporting_class: "standard",
    planning_method: "historical_median",
    lookback_months: 12,
    note: "notatka 1",
    source_file_id: SOURCE_FILE_ID,
    source_file_name: "plik 1.xlsx",
    source_sheet: "Budżet",
    source_cell: "D4",
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

describe("parseLegacyRecords for budgets", () => {
  it("parses the amount to bigint, keeps the month as text and brands the old IDs", () => {
    const result = parseLegacyRecords(
      records({
        budgets: [budgetRecord()],
        budgetAllocations: [
          budgetItemRecord(),
          budgetItemRecord({
            id: "9b000000-0000-4000-8000-000000000002",
            label: null,
            planning_method: "manual",
            lookback_months: null,
            note: null,
            source_file_id: null,
            source_file_name: null,
            source_sheet: null,
            source_cell: null,
          }),
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.snapshot.budgets).toEqual([
      { id: BUDGET_ID, month: "2024-03-01", currency: "PLN", createdAt: CREATED, updatedAt: UPDATED },
    ]);
    expect(result.snapshot.budgetAllocations).toEqual([
      {
        id: BUDGET_ITEM_ID,
        budgetId: BUDGET_ID,
        categoryId: CHILD_ID,
        label: "etykieta 1",
        // Beyond Number.MAX_SAFE_INTEGER, so it must never pass through a number.
        plannedAmountMinor: 12345678901234567n,
        reportingClass: "standard",
        planningMethod: "historical_median",
        lookbackMonths: 12,
        note: "notatka 1",
        sourceFileId: SOURCE_FILE_ID,
        sourceFileName: "plik 1.xlsx",
        sourceSheet: "Budżet",
        sourceCell: "D4",
        createdAt: CREATED,
        updatedAt: UPDATED,
      },
      {
        id: "9b000000-0000-4000-8000-000000000002",
        budgetId: BUDGET_ID,
        categoryId: CHILD_ID,
        label: null,
        plannedAmountMinor: 12345678901234567n,
        reportingClass: "standard",
        planningMethod: "manual",
        lookbackMonths: null,
        note: null,
        sourceFileId: null,
        sourceFileName: null,
        sourceSheet: null,
        sourceCell: null,
        createdAt: CREATED,
        updatedAt: UPDATED,
      },
    ]);
  });

  it("leaves the enum values, the currency and the day of the month for the translation", () => {
    const result = parseLegacyRecords(
      records({
        budgets: [budgetRecord({ month: "2024-03-15", currency: "zł" })],
        budgetAllocations: [
          budgetItemRecord({ reporting_class: "other", planning_method: "guess", lookback_months: 99 }),
        ],
      }),
    );
    expect(result.ok).toBe(true);
  });

  it("reports a row of an unexpected shape by query, row and column, never the value", () => {
    const result = parseLegacyRecords(
      records({
        budgets: [budgetRecord({ month: "03.2024" })],
        budgetAllocations: [
          budgetItemRecord(),
          budgetItemRecord({
            category_id: "kategoria-1",
            planned_amount_minor: "12.50",
            lookback_months: "12",
          }),
        ],
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.problems).toHaveLength(4);
    const columns = [
      'budgets row 1, column "month"',
      'budget items row 2, column "category_id"',
      'budget items row 2, column "planned_amount_minor"',
      'budget items row 2, column "lookback_months"',
    ];
    columns.forEach((column, index) => {
      expect(result.problems[index]).toContain(column);
    });
    for (const value of ["03.2024", "kategoria-1", "12.50"]) {
      expect(result.problems.join("\n")).not.toContain(value);
    }
  });
});

const SERIES_ID = "9c000000-0000-4000-8000-000000000001";
const OCCURRENCE_ID = "9d000000-0000-4000-8000-000000000001";

/** A row as `pg` returns it for the recurring series query: text amount and dates. */
function seriesRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: SERIES_ID,
    description: "Subskrypcja",
    amount_minor: "-12345678901234567",
    currency: "PLN",
    account_id: ACCOUNT_ID,
    category_id: CHILD_ID,
    label: "etykieta 1",
    reporting_class: "standard",
    frequency: "monthly",
    interval: 1,
    anchor_date: "2024-01-31",
    end_date: null,
    is_active: true,
    note: "notatka 1",
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

/** A row as `pg` returns it for the planned transactions query. */
function occurrenceRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: OCCURRENCE_ID,
    account_id: ACCOUNT_ID,
    category_id: CHILD_ID,
    expected_date: "2024-02-29",
    amount_minor: "-1500",
    currency: "PLN",
    description: "Subskrypcja",
    label: "etykieta 1",
    note: null,
    recurring_expense_id: SERIES_ID,
    scheduled_occurrence_date: "2024-02-29",
    reporting_class: "standard",
    status: "planned",
    matched_transaction_id: null,
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

describe("parseLegacyRecords for recurring series", () => {
  it("parses the amounts to bigint, keeps dates and enum values as text and brands the old IDs", () => {
    const result = parseLegacyRecords(
      records({
        recurringExpenses: [seriesRecord()],
        plannedTransactions: [occurrenceRecord({ status: "cancelled" })],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.snapshot.recurringExpenses).toEqual([
      {
        id: SERIES_ID,
        description: "Subskrypcja",
        // Beyond Number.MAX_SAFE_INTEGER, so it must never pass through a number.
        amountMinor: -12345678901234567n,
        currency: "PLN",
        accountId: ACCOUNT_ID,
        categoryId: CHILD_ID,
        label: "etykieta 1",
        reportingClass: "standard",
        frequency: "monthly",
        interval: 1,
        anchorDate: "2024-01-31",
        endDate: null,
        isActive: true,
        note: "notatka 1",
        createdAt: CREATED,
        updatedAt: UPDATED,
      },
    ]);
    expect(result.snapshot.plannedTransactions).toEqual([
      {
        id: OCCURRENCE_ID,
        accountId: ACCOUNT_ID,
        categoryId: CHILD_ID,
        expectedDate: "2024-02-29",
        amountMinor: -1500n,
        currency: "PLN",
        description: "Subskrypcja",
        label: "etykieta 1",
        note: null,
        recurringExpenseId: SERIES_ID,
        scheduledOccurrenceDate: "2024-02-29",
        reportingClass: "standard",
        status: "cancelled",
        matchedTransactionId: null,
        createdAt: CREATED,
        updatedAt: UPDATED,
      },
    ]);
  });

  it("reports a row of an unexpected shape by query, row and column, never the value", () => {
    const result = parseLegacyRecords(
      records({
        recurringExpenses: [seriesRecord({ interval: "co miesiąc" })],
        plannedTransactions: [
          occurrenceRecord(),
          occurrenceRecord({ id: "zdarzenie-1", expected_date: "29.02.2024" }),
        ],
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.problems).toHaveLength(3);
    const columns = [
      'recurring series row 1, column "interval"',
      'planned transactions row 2, column "id"',
      'planned transactions row 2, column "expected_date"',
    ];
    columns.forEach((column, index) => {
      expect(result.problems[index]).toContain(column);
    });
    for (const value of ["co miesiąc", "zdarzenie-1", "29.02.2024"]) {
      expect(result.problems.join("\n")).not.toContain(value);
    }
  });
});

const MERCHANT_ID = "f5000000-0000-4000-8000-000000000001";
const PROPOSAL_ID = "f7000000-0000-4000-8000-000000000001";
const USED = new Date("2024-01-03T12:00:00Z");

/** A row as `pg` returns it for the classification rules query. */
function ruleRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: RULE_ID,
    type: "merchant_exact",
    priority: 100,
    merchant_id: MERCHANT_ID,
    pattern: null,
    target_category_id: CHILD_ID,
    target_label: "etykieta 1",
    reporting_class: "standard",
    account_id: ACCOUNT_ID,
    reporting_scope: null,
    is_active: true,
    is_approved: false,
    usage_count: 3,
    last_used_at: USED,
    created_at: CREATED,
    updated_at: UPDATED,
    match_merchant_name: false,
    historical_proposal_id: PROPOSAL_ID,
    currency: null,
    direction: "expense",
    ...overrides,
  };
}

/** A row as `pg` returns it for the merchants query. */
function merchantRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: MERCHANT_ID,
    name: "sprzedawca 1",
    normalized_name: "SPRZEDAWCA 1",
    is_active: true,
    ...overrides,
  };
}

describe("parseLegacyRecords for classification rules and merchants", () => {
  it("keeps enum values as text and the dates as they come, and brands the old IDs", () => {
    const result = parseLegacyRecords(
      records({ classificationRules: [ruleRecord()], merchants: [merchantRecord()] }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.snapshot.classificationRules).toEqual([
      {
        id: RULE_ID,
        type: "merchant_exact",
        priority: 100,
        merchantId: MERCHANT_ID,
        pattern: null,
        targetCategoryId: CHILD_ID,
        targetLabel: "etykieta 1",
        reportingClass: "standard",
        accountId: ACCOUNT_ID,
        reportingScope: null,
        isActive: true,
        isApproved: false,
        usageCount: 3,
        lastUsedAt: USED,
        createdAt: CREATED,
        updatedAt: UPDATED,
        matchMerchantName: false,
        historicalProposalId: PROPOSAL_ID,
        currency: null,
        direction: "expense",
      },
    ]);
    expect(result.snapshot.merchants).toEqual([
      { id: MERCHANT_ID, name: "sprzedawca 1", normalizedName: "SPRZEDAWCA 1", isActive: true },
    ]);
  });

  it("reports a row of an unexpected shape by query, row and column, never the value", () => {
    const result = parseLegacyRecords(
      records({
        classificationRules: [
          ruleRecord(),
          ruleRecord({ target_category_id: null, usage_count: "trzy" }),
        ],
        merchants: [merchantRecord({ id: "sprzedawca-1" })],
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.problems).toHaveLength(3);
    const columns = [
      'classification rules row 2, column "target_category_id"',
      'classification rules row 2, column "usage_count"',
      'merchants row 1, column "id"',
    ];
    columns.forEach((column, index) => {
      expect(result.problems[index]).toContain(column);
    });
    for (const value of ["trzy", "sprzedawca-1"]) {
      expect(result.problems.join("\n")).not.toContain(value);
    }
  });
});
