import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { asc, eq, isNull, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  accounts,
  categories,
  classificationRules,
  historyEntries,
  historyEntrySubjects,
  legacyAccountMap,
  legacyCategoryMap,
  legacyClassificationResults,
  legacyOpeningBalanceSources,
  legacyTransactionMap,
  legacyTransactionSources,
  openingBalances as storedBalances,
  persons,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, testLegacyDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import {
  insertAccount,
  insertPerson,
  insertRootCategory,
  starterPersonId,
} from "@/lib/db/test-rows";
import { openingBalances } from "@/lib/balances/opening-balances";
import { applyCategorySuggestions } from "@/lib/category-suggestions/apply-write";
import { createAccount } from "@/lib/catalog/account-write";
import { renamePerson } from "@/lib/catalog/person-write";
import { parseHistoryDetails } from "@/lib/history/entries";
import { appendHistoryEntry } from "@/lib/history/write";
import { LegacyCategoryIdSchema } from "@/lib/ids";
import {
  ACCOUNT_BANK_1,
  ACCOUNT_BANK_2,
  ACCOUNT_CASH_1,
  ACCOUNT_INACTIVE,
  BANK_SYNC_RUN_1,
  BUDGET_APRIL,
  BUDGET_LAYOUT,
  BUDGET_MARCH,
  BUDGET_MARCH_EUR,
  createLegacySchema,
  DUP_BANK_CONTESTED,
  DUP_BANK_OPERATION_DATE,
  DUP_BANK_SAME_DAY,
  DUP_BANK_THREE_DAYS,
  DUP_SHEET_CLOSER,
  DUP_SHEET_OPERATION_DATE,
  DUP_SHEET_SAME_DAY,
  DUP_SHEET_THREE_DAYS,
  DUPLICATES_LAYOUT,
  insertLegacyAccounts,
  insertLegacyBalanceSnapshots,
  insertLegacyCategories,
  ITEM_APRIL,
  ITEM_GATHERED,
  ITEM_LABELED_NEW,
  ITEM_LABELED_PARTS,
  ITEM_MERGED,
  ITEM_REFUND_APRIL,
  ITEM_REFUND_MARCH,
  ITEM_SUBCATEGORY,
  LEGACY_ACCOUNT_BANK_2,
  LEGACY_BALANCE_SNAPSHOTS,
  LEGACY_BANK_2_BALANCE_SNAPSHOTS,
  LEGACY_BUDGET_ITEMS,
  LEGACY_BUDGETS,
  LEGACY_LAYOUT,
  LEGACY_PLANNED_TRANSACTIONS,
  LEGACY_RECURRING_EXPENSES,
  LEGACY_REFUND_TRANSACTIONS,
  LEGACY_RULES,
  LEGACY_TRANSACTIONS,
  MERCHANT_1,
  PROPOSAL_1,
  REFUNDS_LAYOUT,
  RESULT_APPROVED,
  RESULT_REFUND,
  RESULT_REJECTED,
  RESULT_SUGGESTED,
  ROOT_A,
  ROOT_B,
  ROOT_C,
  RULE_1,
  RULE_2,
  RULE_DISABLED,
  RULE_GATHERED,
  RULE_LABELED,
  RULE_MERCHANT_1,
  RULE_MERCHANT_2,
  SECOND_KEY_BANK_BOTH,
  SECOND_KEY_BANK_ONE,
  SECOND_KEY_SHEET_EARLY,
  SECOND_KEY_SHEET_LATE,
  plannedTransactionId,
  SERIES_MONTHLY,
  seedLegacyBudgets,
  seedLegacyDatabase,
  seedLegacyDuplicates,
  seedLegacyFixedItems,
  seedLegacySeriesPayments,
  seedLegacyMergedBalances,
  seedLegacyRefunds,
  seedLegacyRules,
  snapshotId,
  SOURCE_FILE_1,
  SOURCE_ORDER,
  SUB_A1,
  SUB_A2,
  SUB_A3,
  SUB_B_BONUS_NEW,
  SUB_B_BONUS_OLD,
  SUB_B_REFUND_1,
  SUB_B_REFUND_2,
  SUB_B_SALARY,
  SUB_B_TAX_REFUND_1,
  SUB_B_TAX_REFUND_2,
  TX_BANK_APPROVED,
  TX_BANK_APRIL,
  TX_BANK_MERCHANT_2,
  TX_BANK_REVIEW,
  TX_BANK_UNCLASSIFIED,
  TX_REFUND_1,
  TX_REFUND_2,
  TX_SHEET_CASH,
  TX_SHEET_INCOME,
  TX_SHEET_LABELED,
  TX_SHEET_SPLIT,
  TX_SHEET_UNCLASSIFIED,
  TX_TAX_REFUNDS,
} from "@/lib/legacy/legacy-fixture";
import { type MigrationOptions, runLegacyMigration } from "@/lib/legacy/migrate";
import { AlreadyMigratedError } from "@/lib/legacy/write";
import { monthTotals } from "@/lib/reporting/month-totals";

const newPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const legacyPool = new pg.Pool({ connectionString: testLegacyDatabaseUrl(), max: 2 });
const db = drizzle({ client: newPool });

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let layoutDir: string;
let layoutFile: string;

beforeAll(async () => {
  await createLegacySchema(legacyPool);
  // The layout file lives outside the repository, as the real one does.
  layoutDir = await mkdtemp(join(tmpdir(), "kasa-nostra-category-layout-"));
  layoutFile = join(layoutDir, "layout.json");
});

beforeEach(async () => {
  await truncateTables(newPool);
  await truncateTables(legacyPool);
  await seedLegacyDatabase(legacyPool);
  await writeFile(layoutFile, JSON.stringify(LEGACY_LAYOUT));
});

afterAll(async () => {
  await Promise.all([newPool.end(), legacyPool.end()]);
  await rm(layoutDir, { recursive: true, force: true });
});

/**
 * The clock of a run: in April 2024, so the three occurrences of the series
 * of the fixtures due from January to March 2024 come before its month.
 */
const MIGRATED_ON = new Date("2024-04-15T10:00:00Z");

function migrate(overrides: Partial<MigrationOptions> = {}) {
  return runLegacyMigration({
    newDatabaseUrl: testDatabaseUrl(),
    legacyDatabaseUrl: testLegacyDatabaseUrl(),
    layoutFile,
    now: MIGRATED_ON,
    ...overrides,
  });
}

async function rowCounts() {
  const result = await newPool.query<Record<string, number>>(`
    SELECT (SELECT count(*)::int FROM accounts) AS accounts,
           (SELECT count(*)::int FROM categories) AS categories,
           (SELECT count(*)::int FROM legacy_account_map) AS account_map,
           (SELECT count(*)::int FROM legacy_category_map) AS category_map,
           (SELECT count(*)::int FROM transactions) AS transactions,
           (SELECT count(*)::int FROM transaction_parts) AS transaction_parts,
           (SELECT count(*)::int FROM legacy_transaction_map) AS transaction_map,
           (SELECT count(*)::int FROM legacy_transaction_sources) AS transaction_sources,
           (SELECT count(*)::int FROM legacy_classification_results) AS classification_results,
           (SELECT count(*)::int FROM possible_duplicates) AS possible_duplicates,
           (SELECT count(*)::int FROM opening_balances) AS opening_balances,
           (SELECT count(*)::int FROM legacy_opening_balance_sources) AS opening_balance_sources,
           (SELECT count(*)::int FROM budgets) AS budgets,
           (SELECT count(*)::int FROM budget_items) AS budget_items,
           (SELECT count(*)::int FROM legacy_budget_map) AS budget_map,
           (SELECT count(*)::int FROM legacy_budget_items) AS budget_item_sources,
           (SELECT count(*)::int FROM fixed_plan_items) AS fixed_items,
           (SELECT count(*)::int FROM fixed_plan_item_terms) AS fixed_item_terms,
           (SELECT count(*)::int FROM fixed_plan_occurrences) AS fixed_occurrences,
           (SELECT count(*)::int FROM legacy_fixed_plan_item_map) AS fixed_item_map,
           (SELECT count(*)::int FROM classification_rules) AS rules,
           (SELECT count(*)::int FROM legacy_classification_rule_map) AS rule_map,
           (SELECT count(*)::int FROM history_entries) AS history_entries,
           (SELECT count(*)::int FROM history_entry_subjects) AS history_entry_subjects,
           (SELECT count(*)::int FROM persons) AS persons`);
  return result.rows[0];
}

const NO_ROWS = {
  accounts: 0,
  // The built-in refunds of a fresh database.
  categories: 1,
  account_map: 0,
  category_map: 0,
  transactions: 0,
  transaction_parts: 0,
  transaction_map: 0,
  transaction_sources: 0,
  classification_results: 0,
  possible_duplicates: 0,
  opening_balances: 0,
  opening_balance_sources: 0,
  budgets: 0,
  budget_items: 0,
  budget_map: 0,
  budget_item_sources: 0,
  fixed_items: 0,
  fixed_item_terms: 0,
  fixed_occurrences: 0,
  fixed_item_map: 0,
  rules: 0,
  rule_map: 0,
  history_entries: 0,
  history_entry_subjects: 0,
  // The starter person of a fresh database.
  persons: 1,
};

/** The marked pairs by old IDs, the first and the second transaction, with the source kinds. */
async function duplicatePairs() {
  const result = await newPool.query<{
    first: string;
    second: string;
    day_difference: number;
    first_source: string;
    second_source: string;
    same_account: boolean;
  }>(`
    SELECT fm.legacy_id::text AS first, sm.legacy_id::text AS second, d.day_difference,
           fs.source_kind::text AS first_source, ss.source_kind::text AS second_source,
           ft.account_id = st.account_id AS same_account
    FROM possible_duplicates d
    JOIN legacy_transaction_map fm ON fm.transaction_id = d.first_transaction_id
    JOIN legacy_transaction_map sm ON sm.transaction_id = d.second_transaction_id
    JOIN legacy_transaction_sources fs ON fs.transaction_id = d.first_transaction_id
    JOIN legacy_transaction_sources ss ON ss.transaction_id = d.second_transaction_id
    JOIN transactions ft ON ft.id = d.first_transaction_id
    JOIN transactions st ON st.id = d.second_transaction_id
    ORDER BY 1, 2`);
  return result.rows;
}

/** Sum of the amounts per booking month and currency, as text. */
const OLD_TOTALS_SQL = `
  SELECT to_char(booking_date, 'YYYY-MM') AS month, currency, sum(amount_minor)::text AS total
  FROM transactions GROUP BY 1, 2 ORDER BY 1, 2`;
const NEW_TOTALS_SQL = `
  SELECT to_char(t.booking_date, 'YYYY-MM') AS month, a.currency,
         sum(t.amount_minor)::text AS total
  FROM transactions t JOIN accounts a ON a.id = t.account_id GROUP BY 1, 2 ORDER BY 1, 2`;

describe("runLegacyMigration", () => {
  it("moves active accounts and all categories with legacy maps", async () => {
    const outcome = await migrate();
    expect(outcome.status).toBe("migrated");

    const accountRows = await db.select().from(accounts).orderBy(asc(accounts.createdAt));
    expect(accountRows.map(({ name, type, currency, reportingScope }) => ({
      name,
      type,
      currency,
      reportingScope,
    }))).toEqual([
      { name: "bank 1", type: "bank", currency: "PLN", reportingScope: "personal" },
      { name: "cash 1", type: "cash", currency: "EUR", reportingScope: "business" },
    ]);
    const accountMap = await db.select().from(legacyAccountMap);
    const accountIdOf = new Map(accountMap.map((row) => [row.legacyId, row.accountId]));
    expect([...accountIdOf.keys()].sort()).toEqual([ACCOUNT_BANK_1, ACCOUNT_CASH_1]);
    expect(accountIdOf.has(ACCOUNT_INACTIVE)).toBe(false);
    expect(accountIdOf.get(ACCOUNT_BANK_1)).toBe(accountRows[0].id);

    const categoryRows = await db.select().from(categories);
    const categoryMap = await db.select().from(legacyCategoryMap);
    const categoryIdOf = new Map(categoryMap.map((row) => [row.legacyId, row.categoryId]));
    // With the built-in refunds the database had before.
    expect(categoryRows).toHaveLength(9);
    expect(categoryMap).toHaveLength(9);
    for (const row of [...accountRows, ...categoryRows]) {
      expect(row.id).toMatch(UUID_V7);
    }

    const byId = new Map(categoryRows.map((row) => [row.id, row]));
    const tree = (parentId: string | null) =>
      categoryRows
        .filter((row) => row.parentId === parentId)
        .sort((a, b) => a.position - b.position)
        .map((row) => ({ name: row.name, position: row.position, type: row.type }));

    // Roots and subcategories follow the layout file; the one missing from it
    // is last. The built-in refunds move after the migrated roots.
    expect(tree(null)).toEqual([
      { name: "Kategoria C", position: 0, type: "labeled" },
      { name: "Kategoria A", position: 1, type: "standard" },
      { name: "Kategoria B", position: 2, type: "standard" },
      { name: "Zwroty", position: 3, type: "labeled" },
    ]);
    expect(categoryRows.find((row) => row.name === "Zwroty")?.builtinRole).toBe("refunds");
    expect(tree(categoryIdOf.get(ROOT_A) ?? "")).toEqual([
      { name: "Podkategoria 2", position: 0, type: "standard" },
      { name: "Podkategoria 1", position: 1, type: "standard" },
      { name: "Podkategoria 3", position: 2, type: "standard" },
    ]);
    expect(tree(categoryIdOf.get(ROOT_B) ?? "")).toEqual([
      { name: "Wynagrodzenie", position: 0, type: "standard" },
      { name: "Premia", position: 1, type: "standard" },
    ]);

    // The pair that differs only in case is one record with two map rows.
    const merged = categoryIdOf.get(SUB_B_BONUS_OLD);
    expect(merged).toBeDefined();
    expect(categoryIdOf.get(SUB_B_BONUS_NEW)).toBe(merged);
    expect(categoryMap.filter((row) => row.categoryId === merged)).toHaveLength(2);
    const mergedRow = merged === undefined ? undefined : byId.get(merged);
    expect(mergedRow?.kind).toBe("income");
    expect(mergedRow?.createdAt.toISOString()).toBe("2024-01-04T12:00:00.000Z");
    expect(mergedRow?.updatedAt.toISOString()).toBe("2024-01-08T12:00:00.000Z");

    for (const legacyId of [ROOT_A, ROOT_B, ROOT_C, SUB_A1, SUB_A2, SUB_A3, SUB_B_SALARY]) {
      const categoryId = categoryIdOf.get(legacyId);
      expect(categoryId !== undefined && byId.has(categoryId)).toBe(true);
    }

    if (outcome.status === "migrated") {
      expect(outcome.report).toMatchObject({
        accountsMigrated: 2,
        accountsSkipped: 1,
        rootCategories: 3,
        subcategories: 5,
        accountMapRows: 2,
        categoryMapRows: 9,
        mergedGroups: [{ name: "Premia", parentName: "Kategoria B", rowCount: 2 }],
        labeledCategories: ["Kategoria C"],
        appendedSubcategories: [{ parentName: "Kategoria A", name: "Podkategoria 3" }],
        builtinCategories: [{ name: "Zwroty", position: 3 }],
      });
      expect(outcome.report.layoutWarnings).toHaveLength(1);
      expect(outcome.report.layoutWarnings[0]).toContain("Podkategoria 9");
    }
  });

  it("starts the history with one entry that counts what the report counts", async () => {
    const outcome = await migrate();
    expect(outcome.status).toBe("migrated");
    if (outcome.status !== "migrated") {
      return;
    }

    const entries = await db.select().from(historyEntries);
    expect(entries).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(UUID_V7),
        kind: "legacy_data_migrated",
        source: "migration",
        transactionId: null,
        batchId: null,
        recordedAt: expect.any(Date),
      }),
    ]);
    const [entry] = entries;
    expect(parseHistoryDetails("legacy_data_migrated", entry.details)).toEqual({
      accounts: outcome.report.accountsMigrated,
      categories: outcome.report.rootCategories + outcome.report.subcategories,
      transactions: outcome.report.transactions.transactions,
      labelSpellingsUnified: outcome.report.labelSpellingsUnified,
      people: outcome.report.people.created.length,
      builtinRenamed: false,
      openingBalances: outcome.report.balances.migrated,
      budgets: outcome.report.budgets.budgets,
      budgetItems: outcome.report.budgets.items,
      plannedRefunds: outcome.report.budgets.plannedRefunds,
      fixedItems: outcome.report.fixedItems.fixedItems,
      skippedOccurrences: outcome.report.fixedItems.skippedOccurrences,
      pastOccurrencesMatched: outcome.report.fixedItems.pastOccurrencesMatched,
      pastOccurrencesSkipped: outcome.report.fixedItems.pastOccurrencesSkipped,
      rules: outcome.report.rules.rules,
      rulesDeleted: outcome.report.rules.deleted,
      ruleLabelsDropped: outcome.report.rules.labelsDropped,
      counterparties: outcome.report.rules.counterparties,
    });
    // The made-up old database: two active accounts, 3 + 5 categories, a
    // label of one spelling each, and a balance per snapshot; the layout file
    // names no people.
    expect(entry.details).toEqual({
      accounts: 2,
      categories: 8,
      transactions: LEGACY_TRANSACTIONS.length,
      labelSpellingsUnified: 0,
      people: 0,
      builtinRenamed: false,
      openingBalances: LEGACY_BALANCE_SNAPSHOTS.length,
      budgets: 0,
      budgetItems: 0,
      plannedRefunds: 0,
      fixedItems: 0,
      skippedOccurrences: 0,
      pastOccurrencesMatched: 0,
      pastOccurrencesSkipped: 0,
      rules: 0,
      rulesDeleted: 0,
      ruleLabelsDropped: 0,
      // The merchant of one bank transaction.
      counterparties: 1,
    });

    // The entry is about the data as a whole: no subjects and no batch.
    expect(entry.batchId).toBeNull();
    expect(await db.select().from(historyEntrySubjects)).toEqual([]);

    // Written after the transactions, so its UUIDv7 ID is past theirs.
    const order = await newPool.query<{ entry_is_latest: boolean }>(`
      SELECT (SELECT id FROM history_entries) >
             (SELECT id FROM transactions ORDER BY id DESC LIMIT 1) AS entry_is_latest`);
    expect(order.rows[0].entry_is_latest).toBe(true);
  });

  it("moves every transaction with its parts, source trace and classification results", async () => {
    const outcome = await migrate();
    expect(outcome.status).toBe("migrated");

    expect(await rowCounts()).toEqual({
      accounts: 2,
      categories: 9,
      account_map: 2,
      category_map: 9,
      transactions: LEGACY_TRANSACTIONS.length,
      transaction_parts: 8,
      transaction_map: LEGACY_TRANSACTIONS.length,
      transaction_sources: LEGACY_TRANSACTIONS.length,
      classification_results: 3,
      possible_duplicates: 1,
      opening_balances: LEGACY_BALANCE_SNAPSHOTS.length,
      opening_balance_sources: LEGACY_BALANCE_SNAPSHOTS.length,
      budgets: 0,
      budget_items: 0,
      budget_map: 0,
      budget_item_sources: 0,
      fixed_items: 0,
      fixed_item_terms: 0,
      fixed_occurrences: 0,
      fixed_item_map: 0,
      rules: 0,
      rule_map: 0,
      history_entries: 1,
      history_entry_subjects: 0,
      persons: 1,
    });

    const accountIdOf = new Map(
      (await db.select().from(legacyAccountMap)).map((row) => [row.legacyId, row.accountId]),
    );
    const categoryIdOf = new Map(
      (await db.select().from(legacyCategoryMap)).map((row) => [row.legacyId, row.categoryId]),
    );
    const transactionMap = await db.select().from(legacyTransactionMap);
    const transactionIdOf = new Map(transactionMap.map((row) => [row.legacyId, row.transactionId]));
    expect([...transactionIdOf.keys()].sort()).toEqual(
      LEGACY_TRANSACTIONS.map((row) => row.id).sort(),
    );
    const newId = (legacyId: (typeof SOURCE_ORDER)[number]) => {
      const id = transactionIdOf.get(legacyId);
      if (id === undefined) {
        throw new Error(`transaction ${legacyId} was not migrated`);
      }
      return id;
    };

    const transactionRows = await db.select().from(transactions);
    for (const row of transactionRows) {
      expect(row.id).toMatch(UUID_V7);
      expect(row.origin).toBe("legacy_migration");
    }
    const transactionOf = new Map(transactionRows.map((row) => [row.id, row]));
    expect(transactionOf.get(newId(TX_SHEET_CASH))).toMatchObject({
      accountId: accountIdOf.get(ACCOUNT_CASH_1),
      bookingDate: "2024-03-05",
      operationDate: null,
      amountMinor: -700n,
      description: "opis 2",
      reportingScopeOverride: "personal",
      createdAt: new Date("2024-01-10T12:00:00Z"),
    });
    expect(transactionOf.get(newId(TX_BANK_APPROVED))).toMatchObject({
      accountId: accountIdOf.get(ACCOUNT_BANK_1),
      operationDate: "2024-03-04",
      reportingScopeOverride: null,
      // The name of its old merchant, trimmed, as the name of its other party.
      counterpartyName: "sprzedawca 1",
    });
    expect(transactionOf.get(newId(TX_SHEET_UNCLASSIFIED))?.description).toBeNull();
    // A transaction without a merchant has no other party.
    expect(
      transactionRows.filter((row) => row.counterpartyName !== null).map((row) => row.id),
    ).toEqual([newId(TX_BANK_APPROVED)]);

    // Inserted one by one in source order, so the UUIDv7 IDs keep it.
    const ordered = await newPool.query<{ legacy_id: string }>(`
      SELECT m.legacy_id::text AS legacy_id
      FROM transactions t JOIN legacy_transaction_map m ON m.transaction_id = t.id
      ORDER BY t.booking_date, t.id`);
    expect(ordered.rows.map((row) => row.legacy_id)).toEqual(SOURCE_ORDER);

    const partsOf = async (legacyId: (typeof SOURCE_ORDER)[number]) =>
      (
        await db
          .select()
          .from(transactionParts)
          .where(eq(transactionParts.transactionId, newId(legacyId)))
          .orderBy(asc(transactionParts.id))
      ).map(({ categoryId, amountMinor, label, reportingClass, approved }) => ({
        categoryId,
        amountMinor,
        label,
        reportingClass,
        approved,
      }));
    const part = { label: null, reportingClass: "standard", approved: true };
    expect(await partsOf(TX_SHEET_LABELED)).toEqual([
      { ...part, categoryId: categoryIdOf.get(ROOT_C), amountMinor: -1500n, label: "Etykieta 1" },
    ]);
    // The income label is dropped; the part keeps the merged category and the amount.
    expect(await partsOf(TX_SHEET_INCOME)).toEqual([
      { ...part, categoryId: categoryIdOf.get(SUB_B_BONUS_NEW), amountMinor: 50000n },
    ]);
    expect(categoryIdOf.get(SUB_B_BONUS_NEW)).toBe(categoryIdOf.get(SUB_B_BONUS_OLD));
    expect(await partsOf(TX_SHEET_CASH)).toEqual([
      {
        ...part,
        categoryId: categoryIdOf.get(SUB_A1),
        amountMinor: -700n,
        reportingClass: "business_expense",
      },
    ]);
    expect(await partsOf(TX_SHEET_SPLIT)).toEqual([
      { ...part, categoryId: categoryIdOf.get(SUB_A1), amountMinor: -1000n },
      {
        ...part,
        categoryId: categoryIdOf.get(SUB_A2),
        amountMinor: -2000n,
        reportingClass: "business_tax",
      },
    ]);
    expect(await partsOf(TX_BANK_REVIEW)).toEqual([
      { ...part, categoryId: categoryIdOf.get(SUB_A1), amountMinor: -900n, approved: false },
    ]);
    expect(await partsOf(TX_SHEET_UNCLASSIFIED)).toEqual([]);
    expect(await partsOf(TX_BANK_UNCLASSIFIED)).toEqual([]);

    const results = new Map(
      (await db.select().from(legacyClassificationResults)).map((row) => [row.legacyId, row]),
    );
    expect(results.get(RESULT_APPROVED)).toMatchObject({
      transactionId: newId(TX_BANK_APPROVED),
      categoryId: categoryIdOf.get(SUB_A2),
      legacyRuleId: RULE_1,
      legacyRuleIds: [RULE_1, RULE_2],
      classifierType: "merchant_rule",
      confidenceBps: 10000,
      provenance: { rule: "reguła 1" },
      status: "approved",
      createdAt: new Date("2024-01-20T12:00:00Z"),
      updatedAt: new Date("2024-01-21T12:00:00Z"),
    });
    expect(results.get(RESULT_SUGGESTED)).toMatchObject({
      transactionId: newId(TX_BANK_REVIEW),
      categoryId: categoryIdOf.get(SUB_A1),
      classifierType: "similar_history",
      classifierVersion: "2",
      legacyHistoricalProposalId: PROPOSAL_1,
      reason: "podobna transakcja",
      status: "suggested",
    });
    expect(results.get(RESULT_REJECTED)).toMatchObject({
      transactionId: newId(TX_BANK_UNCLASSIFIED),
      categoryId: null,
      legacyRuleIds: [],
      status: "rejected",
    });

    const sources = new Map(
      (await db.select().from(legacyTransactionSources)).map((row) => [row.transactionId, row]),
    );
    expect(sources.get(newId(TX_SHEET_LABELED))).toMatchObject({
      sourceKind: "legacy_excel",
      legacySourceFileId: SOURCE_FILE_1,
      sourceFileName: "plik 1.xlsx",
      sourceFileSha256: "sha-1",
      sourceFileMimeType: "application/vnd.ms-excel",
      sourceFileSizeBytes: 2048n,
      importerType: "importer 1",
      importerVersion: "1.0",
      sourceSheet: "Arkusz 1",
      sourceCell: "B3",
      sourceRecordIndex: 2,
      rawSourceValue: "-1500",
      legacyBankConnectionId: null,
      providerSourceMetadata: null,
    });
    expect(sources.get(newId(TX_BANK_APPROVED))).toMatchObject({
      sourceKind: "bank_api",
      legacyMerchantId: MERCHANT_1,
      legacyImportRunId: null,
      sourceFileName: null,
      bankProvider: "provider 1",
      bankName: "bank 1",
      bankCountry: "PL",
      legacyBankSyncRunId: BANK_SYNC_RUN_1,
      bankSyncStartedAt: new Date("2024-01-20T12:00:00Z"),
      bankRecordIdHash: "bank-record-03",
      providerSourceMetadata: { status: "BOOK" },
    });

    // Every month and currency adds up to the same total as in the old database.
    const oldTotals = await legacyPool.query(OLD_TOTALS_SQL);
    const newTotals = await newPool.query(NEW_TOTALS_SQL);
    expect(oldTotals.rows.length).toBeGreaterThan(2);
    expect(newTotals.rows).toEqual(oldTotals.rows);

    if (outcome.status === "migrated") {
      expect(outcome.report.transactions).toEqual({
        transactions: LEGACY_TRANSACTIONS.length,
        bySource: { legacy_excel: 5, bank_file: 0, bank_api: 4, manual: 0 },
        parts: 8,
        byState: { unclassified: 2, needs_review: 1, approved: 6 },
        labelsKept: 1,
        labelsDropped: 1,
        gatheredParts: 0,
        gatheredLabelsReplaced: 0,
        commentsMoved: 0,
        blankNotesSkipped: 0,
        classificationResults: 3,
        resultsByStatus: { suggested: 1, approved: 1, rejected: 1, conflict: 0, superseded: 0 },
        possibleDuplicates: {
          pairs: 1,
          sameDayWithoutCompetitor: 1,
          nearDateWithoutCompetitor: 0,
          withCompetitor: 0,
          byMonth: { "2024-03": 1 },
        },
      });
    }
    // The labeled spreadsheet row and the approved bank row share account, day and amount.
    expect(await duplicatePairs()).toEqual([
      {
        first: TX_BANK_APPROVED,
        second: TX_SHEET_LABELED,
        day_difference: 0,
        first_source: "bank_api",
        second_source: "legacy_excel",
        same_account: true,
      },
    ]);
  });

  it.each<[string, string, unknown[], string]>([
    [
      "a transaction without an account",
      "UPDATE transactions SET account_id = NULL WHERE id = $1",
      [TX_SHEET_UNCLASSIFIED],
      "has no account",
    ],
    [
      "a transaction in another currency than its account",
      "UPDATE transactions SET currency = 'EUR' WHERE id = $1",
      [TX_BANK_APRIL],
      "but its account is in PLN",
    ],
    [
      "a note longer than a comment can hold",
      "UPDATE transactions SET note = repeat('x', 1001) WHERE id = $1",
      [TX_BANK_APRIL],
      "has a note longer than 1000 characters",
    ],
    [
      "a transaction marked as a refund",
      "UPDATE transactions SET refund_of_transaction_id = $2 WHERE id = $1",
      [TX_BANK_APRIL, TX_BANK_APPROVED],
      "refund",
    ],
    [
      "parts that do not sum to the amount",
      "UPDATE transaction_splits SET amount_minor = amount_minor - 1 WHERE transaction_id = $1",
      [TX_BANK_APRIL],
      "do not sum to its amount",
    ],
    [
      "a part that goes the other way than the amount",
      `WITH moved AS (
         UPDATE transaction_splits SET amount_minor = amount_minor - 100 WHERE transaction_id = $1
         RETURNING transaction_id, category_id, created_at, updated_at
       )
       INSERT INTO transaction_splits (transaction_id, category_id, amount_minor, created_at, updated_at)
       SELECT transaction_id, category_id, 100, created_at, updated_at FROM moved`,
      [TX_BANK_APRIL],
      "a part goes the other way than its amount",
    ],
    [
      "a part in the labeled category without a label",
      "UPDATE transaction_splits SET label = NULL WHERE transaction_id = $1",
      [TX_SHEET_LABELED],
      "labeled category but has no label",
    ],
    [
      "a conflicting result on a transaction without parts",
      "UPDATE classification_results SET status = 'conflict' WHERE id = $1",
      [RESULT_REJECTED],
      "no parts but a conflicting classification result",
    ],
  ])("writes neither accounts nor transactions with %s", async (_, statement, values, message) => {
    await legacyPool.query(statement, values);

    const outcome = await migrate();
    expect(outcome.status).toBe("invalid");
    if (outcome.status === "invalid") {
      expect(outcome.problems).toEqual([expect.stringContaining(message)]);
    }
    expect(await rowCounts()).toEqual(NO_ROWS);
  });

  it("moves a note into the comment of its transaction, trimmed, and leaves a blank one out", async () => {
    await legacyPool.query("UPDATE transactions SET note = $2 WHERE id = $1", [
      TX_BANK_APRIL,
      "  notatka 1\ndruga linia ",
    ]);
    await legacyPool.query("UPDATE transactions SET note = '   ' WHERE id = $1", [TX_SHEET_CASH]);

    const outcome = await migrate();
    expect(outcome.status).toBe("migrated");
    if (outcome.status === "migrated") {
      expect(outcome.report.transactions).toMatchObject({ commentsMoved: 1, blankNotesSkipped: 1 });
    }
    const comments = await db
      .select({ legacyId: legacyTransactionMap.legacyId, comment: transactions.comment })
      .from(transactions)
      .innerJoin(legacyTransactionMap, eq(legacyTransactionMap.transactionId, transactions.id));
    const commentOf = new Map(comments.map((row) => [row.legacyId, row.comment]));
    expect(commentOf.get(TX_BANK_APRIL)).toBe("notatka 1\ndruga linia");
    expect(commentOf.get(TX_SHEET_CASH)).toBeNull();
    expect(comments.filter((row) => row.comment !== null)).toHaveLength(1);
    // The history counts the moved records only, never a note.
    const [entry] = await db.select().from(historyEntries);
    expect(JSON.stringify(entry.details)).not.toContain("notatka");
  });

  it("writes nothing when an old enum has a value the new schema does not know", async () => {
    // Added outside a transaction, and kept: the next file run recreates the type.
    await legacyPool.query("ALTER TYPE transaction_source_kind ADD VALUE IF NOT EXISTS 'fax'");
    await legacyPool.query("UPDATE transactions SET source_kind = 'fax' WHERE id = $1", [
      TX_SHEET_SPLIT,
    ]);

    const outcome = await migrate();
    expect(outcome).toEqual({
      status: "invalid",
      problems: [expect.stringContaining('unknown source kind "fax"')],
    });
    expect(await rowCounts()).toEqual(NO_ROWS);
  });

  it.each<[string, () => Promise<void>]>([
    [
      "an account with a transaction",
      async () => {
        const accountId = await insertAccount(db, { name: "bank 9" });
        await db
          .insert(transactions)
          .values({
            accountId,
            bookingDate: "2024-05-01",
            amountMinor: -100n,
            origin: "legacy_migration",
          });
      },
    ],
    [
      "a category",
      async () => {
        await insertRootCategory(db, { name: "Kategoria 9", kind: "expense" });
      },
    ],
    [
      "a history entry alone",
      async () => {
        await db.transaction((tx) =>
          appendHistoryEntry(tx, {
            kind: "legacy_data_migrated",
            source: "migration",
            transactionId: null,
            details: { accounts: 0, categories: 0, transactions: 0 },
          }),
        );
      },
    ],
  ])("refuses when only some of the tables are empty: %s", async (_, fill) => {
    await fill();
    const before = await rowCounts();

    const outcome = await migrate();
    expect(outcome.status).toBe("refused");
    if (outcome.status === "refused") {
      expect(outcome.message).toContain("already been migrated");
    }
    expect(await rowCounts()).toEqual(before);
  });

  it("writes more transactions than one insert batch holds", async () => {
    // Copies of one spreadsheet row with its part, under new old IDs, so every
    // batched table gets more rows than a single batch of the write takes.
    const copies = 600;
    await legacyPool.query(
      `WITH copied AS (
         INSERT INTO transactions
         SELECT (jsonb_populate_record(NULL::transactions,
                   to_jsonb(t) || jsonb_build_object('id', gen_random_uuid()))).*
         FROM transactions t, generate_series(1, $2::int)
         WHERE t.id = $1
         RETURNING id
       )
       INSERT INTO transaction_splits
         (transaction_id, category_id, amount_minor, label, reporting_class, manually_approved,
          created_at, updated_at)
       SELECT c.id, s.category_id, s.amount_minor, s.label, s.reporting_class, s.manually_approved,
              s.created_at, s.updated_at
       FROM copied c CROSS JOIN transaction_splits s
       WHERE s.transaction_id = $1`,
      [TX_SHEET_CASH, copies],
    );

    const outcome = await migrate();
    expect(outcome.status).toBe("migrated");
    expect(await rowCounts()).toEqual({
      accounts: 2,
      categories: 9,
      account_map: 2,
      category_map: 9,
      transactions: LEGACY_TRANSACTIONS.length + copies,
      transaction_parts: 8 + copies,
      transaction_map: LEGACY_TRANSACTIONS.length + copies,
      transaction_sources: LEGACY_TRANSACTIONS.length + copies,
      classification_results: 3,
      possible_duplicates: 1,
      opening_balances: LEGACY_BALANCE_SNAPSHOTS.length,
      opening_balance_sources: LEGACY_BALANCE_SNAPSHOTS.length,
      budgets: 0,
      budget_items: 0,
      budget_map: 0,
      budget_item_sources: 0,
      fixed_items: 0,
      fixed_item_terms: 0,
      fixed_occurrences: 0,
      fixed_item_map: 0,
      rules: 0,
      rule_map: 0,
      history_entries: 1,
      history_entry_subjects: 0,
      persons: 1,
    });
    const linked = await newPool.query<{ parts: number; sources: number }>(`
      SELECT (SELECT count(*)::int FROM transactions t
              WHERE EXISTS (SELECT 1 FROM transaction_parts p WHERE p.transaction_id = t.id)) AS parts,
             (SELECT count(*)::int FROM transactions t
              JOIN legacy_transaction_sources s ON s.transaction_id = t.id) AS sources`);
    const withParts = await legacyPool.query<{ count: number }>(
      "SELECT count(DISTINCT transaction_id)::int AS count FROM transaction_splits",
    );
    expect(linked.rows[0]).toEqual({
      parts: withParts.rows[0].count,
      sources: LEGACY_TRANSACTIONS.length + copies,
    });
  });

  it("gives each label of a category one spelling with a capital first letter, counted in its entry", async () => {
    // Copies of the cash row moved into the labeled category: two with the
    // label of the labeled row in capitals, one with a label of its own in
    // small letters.
    const copy = (count: number, label: string) =>
      legacyPool.query(
        `WITH copied AS (
           INSERT INTO transactions
           SELECT (jsonb_populate_record(NULL::transactions,
                     to_jsonb(t) || jsonb_build_object('id', gen_random_uuid()))).*
           FROM transactions t, generate_series(1, $2::int)
           WHERE t.id = $1
           RETURNING id
         )
         INSERT INTO transaction_splits
           (transaction_id, category_id, amount_minor, label, reporting_class, manually_approved,
            created_at, updated_at)
         SELECT c.id, $3, s.amount_minor, $4, s.reporting_class, s.manually_approved,
                s.created_at, s.updated_at
         FROM copied c CROSS JOIN transaction_splits s
         WHERE s.transaction_id = $1`,
        [TX_SHEET_CASH, count, ROOT_C, label],
      );
    await copy(2, "ETYKIETA 1");
    await copy(1, "etykieta 2");

    const outcome = await migrate();
    expect(outcome.status).toBe("migrated");
    if (outcome.status !== "migrated") {
      return;
    }

    // "Etykieta 1" of the labeled row against "ETYKIETA 1" twice: the most parts win.
    const [labeled] = await db
      .select({ id: legacyCategoryMap.categoryId })
      .from(legacyCategoryMap)
      .where(eq(legacyCategoryMap.legacyId, ROOT_C));
    const labels = await db
      .select({ label: transactionParts.label })
      .from(transactionParts)
      .where(eq(transactionParts.categoryId, labeled.id));
    expect(labels.map((row) => row.label).sort()).toEqual([
      "ETYKIETA 1",
      "ETYKIETA 1",
      "ETYKIETA 1",
      "Etykieta 2",
    ]);
    expect(outcome.report.labelSpellingsUnified).toBe(1);

    // No entries of their own: the number is in the entry of the migration,
    // which stays the last and the only one.
    const entries = await db.select().from(historyEntries);
    expect(entries.map((entry) => entry.kind)).toEqual(["legacy_data_migrated"]);
    expect(entries[0].details).toMatchObject({ labelSpellingsUnified: 1 });
    const order = await newPool.query<{ entry_is_latest: boolean }>(`
      SELECT (SELECT id FROM history_entries) >
             (SELECT id FROM transactions ORDER BY id DESC LIMIT 1) AS entry_is_latest`);
    expect(order.rows[0].entry_is_latest).toBe(true);
  });

  it("writes nothing when a root of the layout file has the name of a built-in category", async () => {
    await writeFile(
      layoutFile,
      JSON.stringify({
        roots: [
          { name: "Kategoria C", type: "labeled" },
          { name: "Kategoria A", children: ["Podkategoria 2", "Podkategoria 1"] },
          {
            name: "zwroty",
            legacyName: "Kategoria B",
            children: ["Wynagrodzenie", "Premia"],
          },
        ],
      }),
    );

    const outcome = await migrate();
    expect(outcome.status).toBe("invalid");
    if (outcome.status === "invalid") {
      expect(outcome.problems).toEqual([
        expect.stringContaining('Root category "zwroty" has the name of a built-in category'),
      ]);
    }
    expect(await rowCounts()).toEqual(NO_ROWS);
  });

  it("rolls back every row when the write fails after the transactions are in", async () => {
    // The pairs are written last, so failing there leaves every other table
    // filled inside the write transaction until it rolls back.
    await newPool.query(`
      CREATE FUNCTION fail_on_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'injected write failure';
      END
      $$`);
    await newPool.query(`
      CREATE TRIGGER fail_on_insert BEFORE INSERT ON possible_duplicates
      FOR EACH STATEMENT EXECUTE FUNCTION fail_on_insert()`);
    try {
      const outcome = await migrate();
      expect(outcome.status).toBe("failed");
      if (outcome.status === "failed") {
        expect(outcome.message).toContain("injected write failure");
      }
    } finally {
      await newPool.query("DROP TRIGGER fail_on_insert ON possible_duplicates");
      await newPool.query("DROP FUNCTION fail_on_insert()");
    }
    expect(await rowCounts()).toEqual(NO_ROWS);
  });

  it("refuses a second run and leaves the rows as they are", async () => {
    expect((await migrate()).status).toBe("migrated");
    const before = await rowCounts();
    expect(before.opening_balances).toBeGreaterThan(0);

    const second = await migrate();
    expect(second.status).toBe("refused");
    if (second.status === "refused") {
      expect(second.message).toContain("already been migrated");
    }
    expect(await rowCounts()).toEqual(before);
  });

  it("refuses after any change the history records, such as renaming the starter person", async () => {
    // A fresh database: only the starter person, which a rename keeps but records.
    const starter = await starterPersonId(db);
    expect(await renamePerson(db, { id: starter, name: "osoba A" })).toEqual({
      ok: true,
      changed: true,
    });
    const before = await rowCounts();

    const outcome = await migrate();
    expect(outcome.status).toBe("refused");
    if (outcome.status === "refused") {
      expect(outcome.message).toBe(new AlreadyMigratedError().message);
    }
    expect(await rowCounts()).toEqual(before);
    expect(before).toEqual({ ...NO_ROWS, history_entries: 1, history_entry_subjects: 1 });
  });

  it("refuses after an account was added by hand", async () => {
    const created = await createAccount(db, {
      name: "gotówka 1",
      type: "cash",
      currency: "PLN",
      reportingScope: "personal",
      personId: await starterPersonId(db),
    });
    expect(created.ok).toBe(true);
    const before = await rowCounts();

    const outcome = await migrate();
    expect(outcome.status).toBe("refused");
    expect(await rowCounts()).toEqual(before);
  });

  it("writes nothing when a category is on a third level", async () => {
    await insertLegacyCategories(legacyPool, [
      {
        id: LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000031"),
        parentId: SUB_A1,
        name: "Podkategoria 1a",
        kind: "expense",
        isActive: true,
        createdAt: new Date("2024-02-01T00:00:00Z"),
        updatedAt: new Date("2024-02-01T00:00:00Z"),
      },
    ]);

    const outcome = await migrate();
    expect(outcome.status).toBe("invalid");
    if (outcome.status === "invalid") {
      expect(outcome.problems.join("\n")).toContain("third level");
    }
    expect(await rowCounts()).toEqual(NO_ROWS);
  });

  it("writes nothing when another row refers to the skipped inactive account", async () => {
    await insertLegacyBalanceSnapshots(legacyPool, [
      {
        ...LEGACY_BALANCE_SNAPSHOTS[0],
        id: snapshotId(99),
        accountId: ACCOUNT_INACTIVE,
      },
    ]);

    const outcome = await migrate();
    expect(outcome.status).toBe("invalid");
    if (outcome.status === "invalid") {
      expect(outcome.problems).toHaveLength(1);
      expect(outcome.problems[0]).toContain(ACCOUNT_INACTIVE);
    }
    expect(await rowCounts()).toEqual(NO_ROWS);
  });

  it("writes nothing when a root category has no entry in the layout file", async () => {
    await insertLegacyCategories(legacyPool, [
      {
        id: LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000004"),
        parentId: null,
        name: "Kategoria D",
        kind: "expense",
        isActive: true,
        createdAt: new Date("2024-02-01T00:00:00Z"),
        updatedAt: new Date("2024-02-01T00:00:00Z"),
      },
    ]);

    const outcome = await migrate();
    expect(outcome.status).toBe("invalid");
    if (outcome.status === "invalid") {
      expect(outcome.problems.join("\n")).toContain("Kategoria D");
    }
    expect(await rowCounts()).toEqual(NO_ROWS);
  });

  it("writes nothing when an old row has an unexpected shape", async () => {
    // The made-up old schema forbids it, so the column is relaxed for this test only.
    await legacyPool.query("ALTER TABLE categories ALTER COLUMN is_active DROP NOT NULL");
    try {
      await legacyPool.query("UPDATE categories SET is_active = NULL WHERE id = $1", [SUB_A1]);

      const outcome = await migrate();
      expect(outcome).toEqual({
        status: "invalid",
        problems: [expect.stringContaining('categories row 4, column "is_active"')],
      });
      expect(await rowCounts()).toEqual(NO_ROWS);
    } finally {
      await truncateTables(legacyPool);
      await legacyPool.query("ALTER TABLE categories ALTER COLUMN is_active SET NOT NULL");
    }
  });

  it("writes nothing when the layout file cannot be read", async () => {
    const outcome = await migrate({ layoutFile: join(layoutDir, "missing.json") });
    expect(outcome.status).toBe("invalid");
    expect(await rowCounts()).toEqual(NO_ROWS);
  });

  it("refuses the same database on both sides", async () => {
    const sameUrl = new URL(testDatabaseUrl());
    sameUrl.searchParams.set("application_name", "legacy");

    for (const legacyDatabaseUrl of [testDatabaseUrl(), sameUrl.toString()]) {
      const outcome = await migrate({ legacyDatabaseUrl });
      expect(outcome.status).toBe("refused");
      if (outcome.status === "refused") {
        expect(outcome.message).toContain("same database");
      }
    }
    expect(await rowCounts()).toEqual(NO_ROWS);
  });

  describe("with accounts renamed and merged by the layout file", () => {
    beforeEach(async () => {
      await insertLegacyAccounts(legacyPool, [LEGACY_ACCOUNT_BANK_2]);
    });

    it("maps every merged old account to one new account", async () => {
      await writeFile(
        layoutFile,
        JSON.stringify({
          ...LEGACY_LAYOUT,
          accounts: [
            { name: "Konto wspólne", legacyNames: ["bank 1", "Bank 2"] },
            { name: "Gotówka", legacyNames: ["cash 1"] },
          ],
        }),
      );

      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      if (outcome.status === "migrated") {
        expect(outcome.report).toMatchObject({
          accountsMigrated: 2,
          accountMapRows: 3,
          renamedAccounts: [{ from: "cash 1", to: "Gotówka" }],
          mergedAccounts: [{ name: "Konto wspólne", oldAccountCount: 2 }],
        });
      }

      const accountRows = await db.select().from(accounts);
      const idOf = new Map(accountRows.map((row) => [row.name, row.id]));
      expect([...idOf.keys()].sort()).toEqual(["Gotówka", "Konto wspólne"]);
      const accountMap = await db.select().from(legacyAccountMap);
      expect(
        Object.fromEntries(accountMap.map((row) => [row.legacyId, row.accountId])),
      ).toEqual({
        [ACCOUNT_BANK_1]: idOf.get("Konto wspólne"),
        [ACCOUNT_BANK_2]: idOf.get("Konto wspólne"),
        [ACCOUNT_CASH_1]: idOf.get("Gotówka"),
      });
      // The merged account keeps the creation time of the older old account.
      const merged = accountRows.find((row) => row.name === "Konto wspólne");
      expect(merged?.createdAt.toISOString()).toBe("2023-12-01T00:00:00.000Z");
    });

    it("writes nothing when merged accounts differ in currency", async () => {
      await writeFile(
        layoutFile,
        JSON.stringify({
          ...LEGACY_LAYOUT,
          accounts: [{ name: "Konto wspólne", legacyNames: ["bank 2", "cash 1"] }],
        }),
      );

      const outcome = await migrate();
      expect(outcome.status).toBe("invalid");
      if (outcome.status === "invalid") {
        expect(outcome.problems).toEqual([
          expect.stringContaining("merges accounts that differ in type, currency or reporting scope"),
        ]);
      }
      expect(await rowCounts()).toEqual(NO_ROWS);
    });
  });

  describe("with old subcategories gathered into the built-in refunds", () => {
    beforeEach(async () => {
      await seedLegacyRefunds(legacyPool);
      await writeFile(layoutFile, JSON.stringify(REFUNDS_LAYOUT));
    });

    /** The labeled refunds category, its parts and the labels of the map rows that point at it. */
    async function refunds() {
      const [category] = await db
        .select()
        .from(categories)
        .where(eq(categories.builtinRole, "refunds"));
      const map = await db
        .select({ legacyId: legacyCategoryMap.legacyId, label: legacyCategoryMap.label })
        .from(legacyCategoryMap)
        .where(eq(legacyCategoryMap.categoryId, category.id));
      return { category, map };
    }

    /** The category and label of the parts of the transaction with the old ID `legacyId`. */
    async function partsOf(legacyId: string) {
      const rows = await newPool.query<{ category_id: string; label: string | null; approved: boolean }>(
        `SELECT p.category_id, p.label, p.approved
         FROM transaction_parts p
         JOIN legacy_transaction_map m ON m.transaction_id = p.transaction_id
         WHERE m.legacy_id = $1
         ORDER BY p.amount_minor`,
        [legacyId],
      );
      return rows.rows;
    }

    it("gathers them into the refunds at the place of the entry, with the labels of the file", async () => {
      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      if (outcome.status !== "migrated") {
        return;
      }

      const { category, map } = await refunds();
      // Second among the roots, as in the file, under its own name.
      const roots = await db
        .select({ name: categories.name, position: categories.position })
        .from(categories)
        .where(isNull(categories.parentId))
        .orderBy(asc(categories.position));
      expect(roots).toEqual([
        { name: "Kategoria C", position: 0 },
        { name: "Zwroty", position: 1 },
        { name: "Kategoria A", position: 2 },
        { name: "Kategoria B", position: 3 },
      ]);
      // "Kategoria B" keeps only the subcategories the file does not gather.
      const [rootB] = await db
        .select({ id: legacyCategoryMap.categoryId })
        .from(legacyCategoryMap)
        .where(eq(legacyCategoryMap.legacyId, ROOT_B));
      const children = await db
        .select({ name: categories.name })
        .from(categories)
        .where(eq(categories.parentId, rootB.id))
        .orderBy(asc(categories.position));
      expect(children.map((row) => row.name)).toEqual(["Wynagrodzenie", "Premia"]);

      // The map keeps each old subcategory with its label, in the file's
      // spelling with a capital first letter; two old ones share one label.
      expect(Object.fromEntries(map.map((row) => [row.legacyId, row.label]))).toEqual({
        [SUB_B_REFUND_1]: "Refund 1",
        [SUB_B_REFUND_2]: "Refund 2",
        [SUB_B_TAX_REFUND_1]: "Podatek",
        [SUB_B_TAX_REFUND_2]: "Podatek",
      });
      // Every other map row has no label.
      const others = await db
        .select({ label: legacyCategoryMap.label })
        .from(legacyCategoryMap)
        .where(ne(legacyCategoryMap.categoryId, category.id));
      expect(others.every((row) => row.label === null)).toBe(true);

      // The parts take the refunds and the label of the file, their own label
      // replaced, and keep their approval.
      expect(await partsOf(TX_REFUND_1)).toEqual([
        { category_id: category.id, label: "Refund 1", approved: true },
      ]);
      expect(await partsOf(TX_REFUND_2)).toEqual([
        { category_id: category.id, label: "Refund 2", approved: true },
      ]);
      expect(await partsOf(TX_TAX_REFUNDS)).toEqual([
        { category_id: category.id, label: "Podatek", approved: true },
        { category_id: category.id, label: "Podatek", approved: false },
      ]);

      // The old classification result follows its subcategory.
      const [result] = await db
        .select({
          categoryId: legacyClassificationResults.categoryId,
          label: legacyClassificationResults.label,
        })
        .from(legacyClassificationResults)
        .where(eq(legacyClassificationResults.legacyId, RESULT_REFUND));
      expect(result).toEqual({ categoryId: category.id, label: "Podatek" });

      expect(outcome.report).toMatchObject({
        subcategories: 5,
        categoryMapRows: 13,
        gatheredSubcategories: 4,
        gatheredLabels: 3,
        builtinCategories: [{ name: "Zwroty", position: 1, renamedFrom: null }],
        transactions: { gatheredParts: 4, gatheredLabelsReplaced: 1 },
        labelSpellingsUnified: 0,
      });
      // The subcategories gathered are no categories of their own.
      expect((await db.select().from(categories)).length).toBe(9);
    });

    it("renames the refunds when the entry gives a name", async () => {
      await writeFile(
        layoutFile,
        JSON.stringify({
          roots: REFUNDS_LAYOUT.roots.map((root) =>
            "builtin" in root ? { ...root, name: "Zwroty i rabaty" } : root,
          ),
        }),
      );
      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      const { category } = await refunds();
      expect(category).toMatchObject({ name: "Zwroty i rabaty", position: 1, type: "labeled" });
      if (outcome.status === "migrated") {
        expect(outcome.report.builtinCategories).toEqual([
          { name: "Zwroty i rabaty", position: 1, renamedFrom: "Zwroty" },
        ]);
      }
      // The history keeps that a built-in category got another name, not the name.
      const [entry] = await db.select().from(historyEntries);
      expect(entry.details).toMatchObject({ builtinRenamed: true });
    });

    it("leaves the month totals as they are when the subcategories stay subcategories", async () => {
      // The same old database with the refunds as subcategories of their income root.
      await writeFile(layoutFile, JSON.stringify(LEGACY_LAYOUT));
      expect((await migrate()).status).toBe("migrated");
      const asSubcategories = await monthTotals(db);

      await truncateTables(newPool);
      await writeFile(layoutFile, JSON.stringify(REFUNDS_LAYOUT));
      expect((await migrate()).status).toBe("migrated");
      const gathered = await monthTotals(db);

      // The same totals; only the share of refunds in the income, which the
      // subcategories had none of, comes from the gathered parts now.
      expect(asSubcategories.map((row) => row.incomeRefunds)).toEqual(
        asSubcategories.map(() => 0n),
      );
      expect(gathered.map((row) => ({ ...row, incomeRefunds: 0n }))).toEqual(asSubcategories);
      // The refunds count as income of their month and currency.
      const march = gathered.find(
        (row) => row.view === "all" && row.month === "2024-03" && row.currency === "PLN",
      );
      expect(march?.income).toBe(50000n + 2500n + 1100n);
      expect(march?.incomeRefunds).toBe(2500n + 1100n);
    });

    it.each<[string, () => Promise<void>, string]>([
      [
        "an old root that does not exist",
        () =>
          writeFile(
            layoutFile,
            JSON.stringify({
              roots: REFUNDS_LAYOUT.roots.map((root) =>
                "builtin" in root
                  ? {
                      ...root,
                      fromSubcategories: { ...root.fromSubcategories, legacyRoot: "Kategoria Z" },
                    }
                  : root,
              ),
            }),
          ),
        'gathers subcategories of "Kategoria Z", which matches no root category',
      ],
      [
        "a name that matches no subcategory",
        () =>
          writeFile(
            layoutFile,
            JSON.stringify({
              roots: REFUNDS_LAYOUT.roots.map((root) =>
                "builtin" in root
                  ? {
                      ...root,
                      fromSubcategories: {
                        ...root.fromSubcategories,
                        entries: [...root.fromSubcategories.entries, "refund 9"],
                      },
                    }
                  : root,
              ),
            }),
          ),
        'gathers "refund 9", which matches no subcategory of "Kategoria B"',
      ],
      [
        "a subcategory that has a place of its own",
        () =>
          writeFile(
            layoutFile,
            JSON.stringify({
              roots: REFUNDS_LAYOUT.roots.map((root) =>
                "children" in root && root.name === "Kategoria B"
                  ? { ...root, children: [...(root.children ?? []), "refund 1"] }
                  : root,
              ),
            }),
          ),
        'gathers "refund 1", which also has a place of its own under "Kategoria B"',
      ],
      [
        "a negative part",
        async () => {
          await legacyPool.query(
            "UPDATE transactions SET amount_minor = -amount_minor WHERE id = $1",
            [TX_REFUND_2],
          );
          await legacyPool.query(
            "UPDATE transaction_splits SET amount_minor = -amount_minor WHERE transaction_id = $1",
            [TX_REFUND_2],
          );
        },
        'is negative, but its subcategory "refnud 2" is gathered',
      ],
      [
        "a label in two spellings",
        () =>
          writeFile(
            layoutFile,
            JSON.stringify({
              roots: REFUNDS_LAYOUT.roots.map((root) =>
                "builtin" in root
                  ? {
                      ...root,
                      fromSubcategories: {
                        ...root.fromSubcategories,
                        entries: [
                          { legacyName: "tax refund 1", label: "Podatek" },
                          { legacyName: "tax refund 2", label: "podatek" },
                        ],
                      },
                    }
                  : root,
              ),
            }),
          ),
        'spells the label "podatek", but entries[0] spells it "Podatek"',
      ],
      [
        "a database without the built-in refunds",
        async () => {
          await newPool.query("DELETE FROM categories WHERE builtin_role = 'refunds'");
        },
        'places the built-in "refunds" category, which the database does not have',
      ],
    ])("writes nothing for %s", async (_, change, problem) => {
      await change();
      const before = await rowCounts();

      const outcome = await migrate();
      expect(outcome.status).toBe("invalid");
      if (outcome.status === "invalid") {
        expect(outcome.problems).toEqual([expect.stringContaining(problem)]);
      }
      expect(await rowCounts()).toEqual(before);
    });
  });

  describe("with the people of the layout file", () => {
    beforeEach(async () => {
      await insertLegacyAccounts(legacyPool, [LEGACY_ACCOUNT_BANK_2]);
    });

    /** The person of each new account by account name, and the people by name. */
    async function peopleOfAccounts() {
      const people = await db.select().from(persons).orderBy(asc(persons.id));
      const nameOf = new Map(people.map((person) => [person.id, person.name]));
      const accountRows = await db.select().from(accounts);
      return {
        people: people.map((person) => person.name),
        accounts: Object.fromEntries(
          accountRows.map((row) => [row.name, nameOf.get(row.personId)]),
        ),
      };
    }

    it("creates the people of the file and gives each account its person, the starter one too", async () => {
      const starter = await starterPersonId(db);
      await writeFile(
        layoutFile,
        JSON.stringify({
          ...LEGACY_LAYOUT,
          people: ["osoba A", " WSPÓLNE ", "osoba B", "osoba C"],
          accounts: [
            { name: "bank 1", legacyNames: ["bank 1"], person: "osoba A" },
            { name: "bank 2", legacyNames: ["bank 2"], person: "wspólne" },
          ],
        }),
      );

      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      if (outcome.status === "migrated") {
        expect(outcome.report.people).toEqual({
          created: ["osoba A", "osoba B", "osoba C"],
          reused: ["Wspólne"],
          assigned: [
            { account: "bank 2", person: "Wspólne" },
            { account: "bank 1", person: "osoba A" },
          ],
          defaulted: [{ account: "cash 1", person: "Wspólne" }],
          unused: ["osoba B", "osoba C"],
        });
      }
      expect(await peopleOfAccounts()).toEqual({
        people: ["Wspólne", "osoba A", "osoba B", "osoba C"],
        accounts: { "bank 1": "osoba A", "bank 2": "Wspólne", "cash 1": "Wspólne" },
      });
      // The starter person stays the same record.
      expect(await starterPersonId(db)).toBe(starter);
      // People made by the migration are part of it: no entry of their own,
      // their number in the entry of the migration.
      const entries = await db.select().from(historyEntries);
      expect(entries.map((entry) => entry.kind)).toEqual(["legacy_data_migrated"]);
      expect(entries[0].details).toMatchObject({ people: 3 });
    });

    it("gives every account the starter person when the file names no people", async () => {
      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      if (outcome.status === "migrated") {
        expect(outcome.report.people).toEqual({
          created: [],
          reused: [],
          assigned: [],
          defaulted: [
            { account: "bank 2", person: "Wspólne" },
            { account: "bank 1", person: "Wspólne" },
            { account: "cash 1", person: "Wspólne" },
          ],
          unused: [],
        });
      }
      expect((await peopleOfAccounts()).people).toEqual(["Wspólne"]);
    });

    it("writes nothing when an account names a person neither in the file nor in the database", async () => {
      await insertPerson(db, "osoba D");
      await writeFile(
        layoutFile,
        JSON.stringify({
          ...LEGACY_LAYOUT,
          people: ["osoba A"],
          accounts: [
            { name: "bank 1", legacyNames: ["bank 1"], person: "osoba D" },
            { name: "bank 2", legacyNames: ["bank 2"], person: "osoba X" },
          ],
        }),
      );
      const before = await rowCounts();

      expect(await migrate()).toEqual({
        status: "invalid",
        problems: [
          'Layout account "bank 2" names the person "osoba X", who is neither in "people" nor in the database.',
        ],
      });
      expect(await rowCounts()).toEqual(before);
    });

    it("refuses an account without a person when the database has no person", async () => {
      await db.delete(persons);
      await writeFile(
        layoutFile,
        JSON.stringify({
          ...LEGACY_LAYOUT,
          people: ["osoba A"],
          accounts: [{ name: "bank 1", legacyNames: ["bank 1"], person: "osoba A" }],
        }),
      );

      const outcome = await migrate();
      expect(outcome.status).toBe("invalid");
      if (outcome.status === "invalid") {
        expect(outcome.problems).toEqual([
          expect.stringContaining('There is no person to assign account "bank 2" to'),
          expect.stringContaining('There is no person to assign account "cash 1" to'),
        ]);
      }
      expect(await rowCounts()).toEqual({ ...NO_ROWS, persons: 0 });
    });
  });

  describe("with possible duplicates on merged accounts", () => {
    beforeEach(async () => {
      await seedLegacyDuplicates(legacyPool);
      await writeFile(layoutFile, JSON.stringify(DUPLICATES_LAYOUT));
    });

    it("stores one-to-one pairs, the bank row first, counted in disjoint buckets", async () => {
      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");

      const pair = (
        first: string,
        second: string,
        dayDifference: number,
        firstSource = "bank_api",
      ) => ({
        first,
        second,
        day_difference: dayDifference,
        first_source: firstSource,
        second_source: "legacy_excel",
        same_account: true,
      });
      const expected = [
        pair(TX_BANK_APPROVED, TX_SHEET_LABELED, 0),
        pair(DUP_BANK_SAME_DAY, DUP_SHEET_SAME_DAY, 0),
        pair(DUP_BANK_OPERATION_DATE, DUP_SHEET_OPERATION_DATE, 1),
        pair(DUP_BANK_THREE_DAYS, DUP_SHEET_THREE_DAYS, 3, "bank_file"),
        pair(DUP_BANK_CONTESTED, DUP_SHEET_CLOSER, 0),
        pair(SECOND_KEY_BANK_BOTH, SECOND_KEY_SHEET_LATE, 2),
        pair(SECOND_KEY_BANK_ONE, SECOND_KEY_SHEET_EARLY, 2),
      ].sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0));
      expect(await duplicatePairs()).toEqual(expected);

      // The pairs join rows of both merged old accounts.
      const accountMap = await db.select().from(legacyAccountMap);
      const accountIdOf = new Map(accountMap.map((row) => [row.legacyId, row.accountId]));
      expect(accountIdOf.get(ACCOUNT_BANK_2)).toBe(accountIdOf.get(ACCOUNT_BANK_1));

      if (outcome.status === "migrated") {
        const report = outcome.report.transactions.possibleDuplicates;
        expect(report).toEqual({
          pairs: expected.length,
          sameDayWithoutCompetitor: 2,
          nearDateWithoutCompetitor: 2,
          withCompetitor: 3,
          byMonth: { "2024-03": 1, "2024-05": 3, "2024-06": 3 },
        });
        expect(
          report.sameDayWithoutCompetitor +
            report.nearDateWithoutCompetitor +
            report.withCompetitor,
        ).toBe(report.pairs);
      }
    });
  });

  describe("with the balance snapshots of the old accounts", () => {
    /** The stored balances, the oldest account first, by month, with source and kept computed balance. */
    async function storedBalanceRows() {
      const rows = await db
        .select({
          account: accounts.name,
          monthStart: storedBalances.monthStart,
          amountMinor: storedBalances.amountMinor,
          source: storedBalances.source,
          keptComputedMinor: storedBalances.keptComputedMinor,
        })
        .from(storedBalances)
        .innerJoin(accounts, eq(accounts.id, storedBalances.accountId))
        .orderBy(asc(accounts.createdAt), asc(storedBalances.monthStart));
      return rows;
    }

    /** The opening balances of a selection, by default of the personal PLN accounts. */
    function balancesOf(month: string, currency = "PLN", view: "personal" | "business" = "personal") {
      return openingBalances(db, { month, currency, view });
    }

    /** A row of `storedBalanceRows` of a balance moved over. */
    function migratedBalance(
      account: string,
      monthStart: string,
      amountMinor: bigint,
      keptComputedMinor: bigint | null,
    ) {
      return { account, monthStart, amountMinor, source: "migrated", keptComputedMinor };
    }

    it("moves each snapshot as an opening balance kept with the balance computed then, with its trace", async () => {
      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      if (outcome.status !== "migrated") {
        return;
      }
      expect(outcome.report.balances).toEqual({
        migrated: 5,
        accounts: 2,
        months: { from: "2024-03", to: "2024-05" },
        skippedPartialMerges: [],
      });

      // "bank 1": 100 000 + 55 600 in March is 155 600 computed for April,
      // and 150 000 - 4 200 in April is 145 800 for May; the first balance of
      // an account has no computed one.
      expect(await storedBalanceRows()).toEqual([
        migratedBalance("bank 1", "2024-03-01", 100_000n, null),
        migratedBalance("bank 1", "2024-04-01", 150_000n, 155_600n),
        migratedBalance("bank 1", "2024-05-01", 151_400n, 145_800n),
        migratedBalance("cash 1", "2024-03-01", 20_000n, null),
        migratedBalance("cash 1", "2024-04-01", 19_300n, 19_300n),
      ]);

      const accountIdOf = new Map(
        (await db.select().from(legacyAccountMap)).map((row) => [row.legacyId, row.accountId]),
      );
      const sources = await db
        .select()
        .from(legacyOpeningBalanceSources)
        .orderBy(asc(legacyOpeningBalanceSources.legacyId));
      expect(sources).toEqual(
        LEGACY_BALANCE_SNAPSHOTS.map((snapshot) => ({
          legacyId: snapshot.id,
          accountId: accountIdOf.get(snapshot.accountId),
          monthStart: snapshot.balanceDate,
          legacyAccountId: snapshot.accountId,
          amountMinor: snapshot.balanceMinor,
          legacySourceFileId: snapshot.sourceFileId,
          sourceSheet: snapshot.sourceSheet,
          sourceCell: snapshot.sourceCell,
        })),
      );

      // Written before the entry of the migration, which stays the last insert.
      const order = await newPool.query<{ entry_is_latest: boolean }>(`
        SELECT (SELECT id FROM history_entries) >
               (SELECT id FROM opening_balances ORDER BY id DESC LIMIT 1) AS entry_is_latest`);
      expect(order.rows[0].entry_is_latest).toBe(true);
      expect((await db.select().from(historyEntries)).map((entry) => entry.kind)).toEqual([
        "legacy_data_migrated",
      ]);
    });

    it("leaves no difference unresolved right after the migration, until a transaction before a balance changes", async () => {
      expect((await migrate()).status).toBe("migrated");

      const april = await balancesOf("2024-04");
      expect(april.accounts).toEqual([
        expect.objectContaining({
          accountName: "bank 1",
          status: "migrated",
          amountMinor: 150_000n,
          difference: -5_600n,
          differenceKept: true,
        }),
      ]);
      expect(april.unresolvedDifferenceCount).toBe(0);
      const may = await balancesOf("2024-05");
      expect(may.accounts[0]).toMatchObject({ difference: 5_600n, differenceKept: true });
      expect(may.unresolvedDifferenceCount).toBe(0);
      const cash = await balancesOf("2024-04", "EUR", "business");
      expect(cash.accounts[0]).toMatchObject({ status: "migrated", difference: 0n });
      expect(cash.unresolvedDifferenceCount).toBe(0);

      // A migrated transaction of March changes: the computed balance of
      // April moves, so its difference needs attention again; May starts from
      // the stored balance of April and stays as it was.
      const [changed] = await db
        .select({ id: legacyTransactionMap.transactionId })
        .from(legacyTransactionMap)
        .where(eq(legacyTransactionMap.legacyId, TX_SHEET_UNCLASSIFIED));
      await db
        .update(transactions)
        .set({ amountMinor: -2_600n })
        .where(eq(transactions.id, changed.id));

      const aprilAfter = await balancesOf("2024-04");
      expect(aprilAfter.accounts[0]).toMatchObject({
        difference: -5_500n,
        differenceKept: false,
      });
      expect(aprilAfter.unresolvedDifferenceCount).toBe(1);
      const mayAfter = await balancesOf("2024-05");
      expect(mayAfter.unresolvedDifferenceCount).toBe(0);
    });

    it("adds up the balances of merged accounts and skips a month only some of them have", async () => {
      await seedLegacyMergedBalances(legacyPool);
      await writeFile(layoutFile, JSON.stringify(DUPLICATES_LAYOUT));

      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      if (outcome.status !== "migrated") {
        return;
      }
      expect(outcome.report.balances).toEqual({
        migrated: 4,
        accounts: 2,
        months: { from: "2024-03", to: "2024-05" },
        skippedPartialMerges: [{ account: "Konto wspólne", months: ["2024-04"] }],
      });
      // Months and names only, never an amount.
      expect(JSON.stringify(outcome.report.balances)).not.toMatch(/150000|5000|7000/);

      // March: 100 000 + 5 000; May: 151 400 + 7 000, kept with 105 000 and
      // the transactions of March and April, 55 600 - 4 200.
      expect(await storedBalanceRows()).toEqual([
        // Created with the older "bank 2".
        migratedBalance("Konto wspólne", "2024-03-01", 105_000n, null),
        migratedBalance("Konto wspólne", "2024-05-01", 158_400n, 156_400n),
        migratedBalance("cash 1", "2024-03-01", 20_000n, null),
        migratedBalance("cash 1", "2024-04-01", 19_300n, 19_300n),
      ]);

      // Each balance of the merged account keeps both snapshots; the skipped
      // April snapshot leaves no trace.
      const sources = await db
        .select({
          legacyId: legacyOpeningBalanceSources.legacyId,
          monthStart: legacyOpeningBalanceSources.monthStart,
        })
        .from(legacyOpeningBalanceSources)
        .orderBy(asc(legacyOpeningBalanceSources.legacyId));
      expect(sources).toEqual(
        [
          LEGACY_BALANCE_SNAPSHOTS[0],
          LEGACY_BALANCE_SNAPSHOTS[2],
          LEGACY_BALANCE_SNAPSHOTS[3],
          LEGACY_BALANCE_SNAPSHOTS[4],
          ...LEGACY_BANK_2_BALANCE_SNAPSHOTS,
        ].map((snapshot) => ({ legacyId: snapshot.id, monthStart: snapshot.balanceDate })),
      );

      const [entry] = await db.select().from(historyEntries);
      expect(entry.details).toMatchObject({ openingBalances: 4 });
    });

    it.each<[string, string, unknown[], string]>([
      [
        "a snapshot on another day than the first of a month",
        "UPDATE account_balance_snapshots SET balance_date = '2024-04-02' WHERE id = $1",
        [snapshotId(2)],
        'field "balance_date": 2024-04-02 is not the first day of a month',
      ],
      [
        "a snapshot in another currency than its account",
        "UPDATE account_balance_snapshots SET currency = 'EUR' WHERE id = $1",
        [snapshotId(3)],
        'field "currency": it is in EUR, but its account is in PLN',
      ],
      [
        "two snapshots of one old account on one day",
        "UPDATE account_balance_snapshots SET balance_date = '2024-03-01' WHERE id = $1",
        [snapshotId(2)],
        "is of the same old account on the same day 2024-03-01",
      ],
    ])("writes nothing with %s", async (_, statement, values, message) => {
      await legacyPool.query(statement, values);

      const outcome = await migrate();
      expect(outcome.status).toBe("invalid");
      if (outcome.status === "invalid") {
        expect(outcome.problems).toEqual([expect.stringContaining(message)]);
        // The snapshot by its old ID, never by its amount.
        expect(outcome.problems.join("\n")).not.toMatch(/150000|151400/);
      }
      expect(await rowCounts()).toEqual(NO_ROWS);
    });

    it("rolls back every row and the entry when writing a balance fails", async () => {
      await newPool.query(`
        CREATE FUNCTION fail_on_insert() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'injected write failure';
        END
        $$`);
      await newPool.query(`
        CREATE TRIGGER fail_on_insert BEFORE INSERT ON legacy_opening_balance_sources
        FOR EACH STATEMENT EXECUTE FUNCTION fail_on_insert()`);
      try {
        const outcome = await migrate();
        expect(outcome.status).toBe("failed");
        if (outcome.status === "failed") {
          expect(outcome.message).toContain("injected write failure");
        }
      } finally {
        await newPool.query("DROP TRIGGER fail_on_insert ON legacy_opening_balance_sources");
        await newPool.query("DROP FUNCTION fail_on_insert()");
      }
      expect(await rowCounts()).toEqual(NO_ROWS);
    });
  });

  describe("with the budgets of the old version", () => {
    beforeEach(async () => {
      await seedLegacyBudgets(legacyPool);
      await writeFile(layoutFile, JSON.stringify(BUDGET_LAYOUT));
    });

    /** The migrated items by old ID: budget, category, label, amount and trace. */
    async function migratedItems() {
      const rows = await newPool.query<{
        legacy_id: string;
        legacy_budget_id: string;
        month: string;
        currency: string;
        category: string;
        builtin_role: string | null;
        label: string | null;
        planned_amount_minor: string;
        reporting_class: string;
        planning_method: string;
        lookback_months: number | null;
        note: string | null;
        source_file_name: string | null;
        source_sheet: string | null;
        source_cell: string | null;
        planned_refund: boolean;
      }>(`
        SELECT s.legacy_id::text AS legacy_id, m.legacy_id::text AS legacy_budget_id,
               b.month::text AS month, b.currency, c.name AS category,
               c.builtin_role::text AS builtin_role, i.label,
               i.planned_amount_minor::text AS planned_amount_minor,
               i.reporting_class::text AS reporting_class,
               i.planning_method::text AS planning_method, i.lookback_months, i.note,
               s.source_file_name, s.source_sheet, s.source_cell, s.planned_refund
        FROM budget_items i
        JOIN budgets b ON b.id = i.budget_id
        JOIN legacy_budget_map m ON m.budget_id = b.id
        JOIN categories c ON c.id = i.category_id
        JOIN legacy_budget_items s ON s.budget_item_id = i.id
        ORDER BY s.legacy_id`);
      return new Map(rows.rows.map((row) => [row.legacy_id, row]));
    }

    it("moves every budget and item with the map of old IDs and the trace to the spreadsheet", async () => {
      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      if (outcome.status !== "migrated") {
        return;
      }

      const counts = await rowCounts();
      expect(counts).toMatchObject({
        budgets: LEGACY_BUDGETS.length,
        budget_items: LEGACY_BUDGET_ITEMS.length,
        budget_map: LEGACY_BUDGETS.length,
        budget_item_sources: LEGACY_BUDGET_ITEMS.length,
        history_entries: 1,
      });
      const budgetRows = await newPool.query<{ legacy_id: string; month: string; currency: string }>(`
        SELECT m.legacy_id::text AS legacy_id, b.month::text AS month, b.currency
        FROM budgets b JOIN legacy_budget_map m ON m.budget_id = b.id ORDER BY b.id`);
      // In the order of month and currency, so the IDs follow it.
      expect(budgetRows.rows).toEqual([
        { legacy_id: BUDGET_MARCH_EUR, month: "2024-03-01", currency: "EUR" },
        { legacy_id: BUDGET_MARCH, month: "2024-03-01", currency: "PLN" },
        { legacy_id: BUDGET_APRIL, month: "2024-04-01", currency: "PLN" },
      ]);

      const items = await migratedItems();
      const trace = (cell: string | null) => ({
        source_file_name: cell === null ? null : "plik 1.xlsx",
        source_sheet: cell === null ? null : "Budżet",
        source_cell: cell,
      });
      expect(items.get(ITEM_SUBCATEGORY)).toEqual({
        legacy_id: ITEM_SUBCATEGORY,
        legacy_budget_id: BUDGET_MARCH,
        month: "2024-03-01",
        currency: "PLN",
        category: "Podkategoria 1",
        builtin_role: null,
        label: null,
        planned_amount_minor: "30000",
        reporting_class: "standard",
        planning_method: "manual",
        lookback_months: null,
        // A note of nothing but spaces is none.
        note: null,
        ...trace("C2"),
        planned_refund: false,
      });
      expect(items.get(ITEM_LABELED_PARTS)).toMatchObject({
        category: "Kategoria C",
        // The spelling its parts use, not the capitals of the old item.
        label: "Etykieta 1",
        planned_amount_minor: "20000",
        reporting_class: "business_expense",
      });
      expect(items.get(ITEM_LABELED_NEW)).toMatchObject({
        category: "Kategoria C",
        label: "Etykieta 5",
      });
      expect(items.get(ITEM_MERGED)).toMatchObject({
        category: "Premia",
        // A label outside a labeled category is dropped.
        label: null,
        planning_method: "historical_median",
        lookback_months: 12,
      });
      expect(items.get(ITEM_GATHERED)).toMatchObject({
        builtin_role: "refunds",
        label: "Podatek",
        planned_amount_minor: "4000",
        planned_refund: false,
      });
      // The negative expense items: planned income in the refunds, without the sign.
      expect(items.get(ITEM_REFUND_MARCH)).toEqual({
        legacy_id: ITEM_REFUND_MARCH,
        legacy_budget_id: BUDGET_MARCH,
        month: "2024-03-01",
        currency: "PLN",
        category: "Zwroty",
        builtin_role: "refunds",
        label: "Subskrypcja 1",
        planned_amount_minor: "1500",
        reporting_class: "standard",
        planning_method: "manual",
        lookback_months: null,
        note: "notatka 1",
        ...trace("C7"),
        planned_refund: true,
      });
      expect(items.get(ITEM_REFUND_APRIL)).toMatchObject({
        legacy_budget_id: BUDGET_APRIL,
        builtin_role: "refunds",
        label: "Subskrypcja 1",
        planned_amount_minor: "900",
        planned_refund: true,
      });
      expect(items.get(ITEM_APRIL)).toMatchObject({
        category: "Podkategoria 2",
        planning_method: "historical_average",
        lookback_months: 3,
        note: "notatka 2",
        ...trace(null),
        planned_refund: false,
      });

      expect(outcome.report.budgets).toEqual({
        budgets: 3,
        items: 8,
        gatheredLabels: 1,
        labelsDropped: 1,
        plannedRefunds: 2,
        plannedRefundBudgets: 2,
      });
      const [entry] = await db.select().from(historyEntries);
      expect(entry.kind).toBe("legacy_data_migrated");
      expect(entry.details).toEqual({
        accounts: 2,
        categories: 8,
        transactions: LEGACY_TRANSACTIONS.length + LEGACY_REFUND_TRANSACTIONS.length,
        labelSpellingsUnified: 0,
        people: 0,
        builtinRenamed: false,
        openingBalances: LEGACY_BALANCE_SNAPSHOTS.length,
        budgets: 3,
        budgetItems: 8,
        plannedRefunds: 2,
        fixedItems: 0,
        skippedOccurrences: 0,
        pastOccurrencesMatched: 0,
        pastOccurrencesSkipped: 0,
        rules: 0,
        rulesDeleted: 0,
        ruleLabelsDropped: 0,
        counterparties: 1,
      });
      // Written after the budgets, so its UUIDv7 ID is past theirs.
      const order = await newPool.query<{ entry_is_latest: boolean }>(`
        SELECT (SELECT id FROM history_entries) >
               (SELECT id FROM budget_items ORDER BY id DESC LIMIT 1) AS entry_is_latest`);
      expect(order.rows[0].entry_is_latest).toBe(true);
    });

    it("gives the label of an item the spelling its category's parts end up with", async () => {
      // Two more parts spell the label of the labeled row in capitals, so the
      // parts end up with "ETYKIETA 1"; the item spells it in small letters.
      await legacyPool.query(
        `WITH copied AS (
           INSERT INTO transactions
           SELECT (jsonb_populate_record(NULL::transactions,
                     to_jsonb(t) || jsonb_build_object('id', gen_random_uuid()))).*
           FROM transactions t, generate_series(1, 2)
           WHERE t.id = $1
           RETURNING id
         )
         INSERT INTO transaction_splits
           (transaction_id, category_id, amount_minor, label, reporting_class, manually_approved,
            created_at, updated_at)
         SELECT c.id, $2, s.amount_minor, 'ETYKIETA 1', s.reporting_class, s.manually_approved,
                s.created_at, s.updated_at
         FROM copied c CROSS JOIN transaction_splits s
         WHERE s.transaction_id = $1`,
        [TX_SHEET_CASH, ROOT_C],
      );
      await legacyPool.query("UPDATE budget_allocations SET label = 'etykieta 1' WHERE id = $1", [
        ITEM_LABELED_PARTS,
      ]);

      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      expect((await migratedItems()).get(ITEM_LABELED_PARTS)?.label).toBe("ETYKIETA 1");
    });

    it("refuses a second run and leaves the budgets as they are", async () => {
      expect((await migrate()).status).toBe("migrated");
      const before = await rowCounts();
      expect(before.budget_items).toBe(LEGACY_BUDGET_ITEMS.length);

      const second = await migrate();
      expect(second.status).toBe("refused");
      expect(await rowCounts()).toEqual(before);
    });

    it("refuses when only a budget is in the database", async () => {
      await newPool.query("INSERT INTO budgets (month, currency) VALUES ('2024-01-01', 'PLN')");
      const before = await rowCounts();

      const outcome = await migrate();
      expect(outcome.status).toBe("refused");
      expect(await rowCounts()).toEqual(before);
    });

    it("writes nothing, accounts and transactions included, when a budget breaks a rule", async () => {
      // Without the "builtin" entry the write would not know the refunds.
      await writeFile(layoutFile, JSON.stringify({ ...LEGACY_LAYOUT, budget: BUDGET_LAYOUT.budget }));

      const outcome = await migrate();
      expect(outcome.status).toBe("invalid");
      if (outcome.status === "invalid") {
        expect(outcome.problems).toEqual([
          expect.stringContaining(`Budget item (old ID ${ITEM_REFUND_MARCH})`),
          expect.stringContaining(`Budget item (old ID ${ITEM_REFUND_APRIL})`),
        ]);
        // By old ID and field, never by an amount, a label or a note.
        expect(outcome.problems.join("\n")).not.toMatch(/1500|900|Subskrypcja|notatka/i);
      }
      expect(await rowCounts()).toEqual(NO_ROWS);
    });

    it("writes nothing when a negative expense item has no rule in the layout file", async () => {
      await writeFile(layoutFile, JSON.stringify(REFUNDS_LAYOUT));

      const outcome = await migrate();
      expect(outcome.status).toBe("invalid");
      if (outcome.status === "invalid") {
        expect(outcome.problems).toHaveLength(2);
        expect(outcome.problems[0]).toContain("need budget.plannedRefunds");
      }
      expect(await rowCounts()).toEqual(NO_ROWS);
    });
  });

  describe("with the recurring series of the old version", () => {
    beforeEach(async () => {
      await seedLegacyFixedItems(legacyPool);
    });

    /** The migrated fixed items with their terms, by old ID. */
    async function migratedFixedItems() {
      const rows = await newPool.query<Record<string, unknown>>(`
        SELECT m.legacy_id::text AS legacy_id, i.name, i.direction::text AS direction, i.currency,
               i.frequency::text AS frequency, i.interval, i.start_date::text AS start_date,
               i.end_date::text AS end_date, i.note, t.effective_from::text AS effective_from,
               t.amount_minor::text AS amount_minor, c.name AS category, t.label,
               t.reporting_class::text AS reporting_class, a.name AS account
        FROM fixed_plan_items i
        JOIN legacy_fixed_plan_item_map m ON m.item_id = i.id
        JOIN fixed_plan_item_terms t ON t.item_id = i.id
        JOIN categories c ON c.id = t.category_id
        LEFT JOIN accounts a ON a.id = t.account_id
        ORDER BY i.id`);
      return rows.rows;
    }

    it("moves the series as a fixed item with its terms and old ID, and leaves its occurrences out", async () => {
      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      if (outcome.status !== "migrated") {
        return;
      }

      expect(await rowCounts()).toMatchObject({
        fixed_items: 1,
        fixed_item_terms: 1,
        // The old occurrences are worked out from the item, never stored; the
        // three due before April 2024, which no transaction paid, are stored
        // skipped.
        fixed_occurrences: 3,
        fixed_item_map: 1,
        history_entries: 1,
      });
      expect(await migratedFixedItems()).toEqual([
        {
          legacy_id: SERIES_MONTHLY,
          name: "Subskrypcja",
          direction: "expense",
          currency: "PLN",
          frequency: "monthly",
          interval: 1,
          start_date: "2024-01-31",
          end_date: null,
          note: "notatka serii",
          effective_from: "2024-01-01",
          amount_minor: "4999",
          category: "Kategoria C",
          label: "Etykieta 1",
          reporting_class: "standard",
          account: "bank 1",
        },
      ]);
      expect(outcome.report.fixedItems).toEqual({
        fixedItems: 1,
        skippedOccurrences: LEGACY_PLANNED_TRANSACTIONS.length,
        labelsDropped: 0,
        pastOccurrencesMatched: 0,
        pastOccurrencesSkipped: 3,
      });

      const [entry] = await db.select().from(historyEntries);
      expect(entry.details).toEqual({
        accounts: 2,
        categories: 8,
        transactions: LEGACY_TRANSACTIONS.length,
        labelSpellingsUnified: 0,
        people: 0,
        builtinRenamed: false,
        openingBalances: LEGACY_BALANCE_SNAPSHOTS.length,
        budgets: 0,
        budgetItems: 0,
        plannedRefunds: 0,
        fixedItems: 1,
        skippedOccurrences: 3,
        pastOccurrencesMatched: 0,
        pastOccurrencesSkipped: 3,
        rules: 0,
        rulesDeleted: 0,
        ruleLabelsDropped: 0,
        counterparties: 1,
      });
      // Written after the fixed items, so its UUIDv7 ID is past theirs.
      const order = await newPool.query<{ entry_is_latest: boolean }>(`
        SELECT (SELECT id FROM history_entries) >
               (SELECT id FROM fixed_plan_items ORDER BY id DESC LIMIT 1) AS entry_is_latest`);
      expect(order.rows[0].entry_is_latest).toBe(true);
    });

    it("matches an occurrence before the month of the migration to the one transaction that paid it in full", async () => {
      await seedLegacySeriesPayments(legacyPool);
      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      if (outcome.status !== "migrated") {
        return;
      }

      // January: no payment; February: one, matched with the terms frozen;
      // March: two that may each pay it, so neither does.
      const occurrences = await newPool.query<Record<string, unknown>>(`
        SELECT o.due_date::text AS due_date, o.skipped, o.amount_override_minor,
               t.description, m.resolved_amount_minor::text AS amount, c.name AS category,
               m.resolved_label AS label, m.resolved_reporting_class::text AS reporting_class
        FROM fixed_plan_occurrences o
        LEFT JOIN fixed_plan_matches m ON m.item_id = o.item_id AND m.due_date = o.due_date
        LEFT JOIN transactions t ON t.id = m.transaction_id
        LEFT JOIN categories c ON c.id = m.resolved_category_id
        ORDER BY o.due_date`);
      expect(occurrences.rows).toEqual([
        {
          due_date: "2024-01-31",
          skipped: true,
          amount_override_minor: null,
          description: null,
          amount: null,
          category: null,
          label: null,
          reporting_class: null,
        },
        {
          due_date: "2024-02-29",
          skipped: false,
          amount_override_minor: null,
          description: "opis serii 1",
          amount: "4999",
          category: "Kategoria C",
          // The spelling the category's parts end up with, as in the terms.
          label: "ETYKIETA 1",
          reporting_class: "standard",
        },
        {
          due_date: "2024-03-31",
          skipped: true,
          amount_override_minor: null,
          description: null,
          amount: null,
          category: null,
          label: null,
          reporting_class: null,
        },
      ]);
      expect(outcome.report.fixedItems).toMatchObject({
        pastOccurrencesMatched: 1,
        pastOccurrencesSkipped: 2,
      });
      const [entry] = await db.select().from(historyEntries);
      expect(entry.details).toMatchObject({ pastOccurrencesMatched: 1, pastOccurrencesSkipped: 2 });
    });

    it("leaves the occurrences of the month of the migration and later to be worked out", async () => {
      const outcome = await migrate({ now: new Date("2024-01-20T10:00:00Z") });
      expect(outcome.status).toBe("migrated");
      expect(await rowCounts()).toMatchObject({ fixed_items: 1, fixed_occurrences: 0 });
    });

    it("gives the label of the terms the spelling its category's parts end up with", async () => {
      // Two more parts spell the label of the labeled row in capitals, so the
      // parts end up with "ETYKIETA 1"; the series spells it in small letters.
      await legacyPool.query(
        `WITH copied AS (
           INSERT INTO transactions
           SELECT (jsonb_populate_record(NULL::transactions,
                     to_jsonb(t) || jsonb_build_object('id', gen_random_uuid()))).*
           FROM transactions t, generate_series(1, 2)
           WHERE t.id = $1
           RETURNING id
         )
         INSERT INTO transaction_splits
           (transaction_id, category_id, amount_minor, label, reporting_class, manually_approved,
            created_at, updated_at)
         SELECT c.id, $2, s.amount_minor, 'ETYKIETA 1', s.reporting_class, s.manually_approved,
                s.created_at, s.updated_at
         FROM copied c CROSS JOIN transaction_splits s
         WHERE s.transaction_id = $1`,
        [TX_SHEET_CASH, ROOT_C],
      );

      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      expect((await migratedFixedItems())[0]?.label).toBe("ETYKIETA 1");
    });

    it("refuses a second run and leaves the fixed items as they are", async () => {
      expect((await migrate()).status).toBe("migrated");
      const before = await rowCounts();
      expect(before.fixed_items).toBe(LEGACY_RECURRING_EXPENSES.length);

      const second = await migrate();
      expect(second.status).toBe("refused");
      expect(await rowCounts()).toEqual(before);
    });

    it("refuses when only a fixed item is in the database", async () => {
      await newPool.query(
        `INSERT INTO fixed_plan_items (name, direction, currency, frequency, start_date)
         VALUES ('Czynsz testowy', 'expense', 'PLN', 'monthly', '2024-01-01')`,
      );
      const before = await rowCounts();

      const outcome = await migrate();
      expect(outcome.status).toBe("refused");
      expect(await rowCounts()).toEqual({ ...NO_ROWS, fixed_items: 1 });
      expect(before.fixed_items).toBe(1);
    });

    it("writes nothing, accounts and transactions included, when the series breaks a rule", async () => {
      await legacyPool.query("UPDATE recurring_expenses SET is_active = false WHERE id = $1", [
        SERIES_MONTHLY,
      ]);

      const outcome = await migrate();
      expect(outcome.status).toBe("invalid");
      if (outcome.status === "invalid") {
        expect(outcome.problems).toEqual([
          expect.stringContaining(`Recurring series (old ID ${SERIES_MONTHLY}), field "is_active"`),
        ]);
      }
      expect(await rowCounts()).toEqual(NO_ROWS);
    });

    it("writes nothing when an occurrence is not a faithful copy of its series", async () => {
      await legacyPool.query(
        "UPDATE planned_transactions SET amount_minor = -5000, description = 'opis 9' WHERE id = $1",
        [plannedTransactionId(2)],
      );

      const outcome = await migrate();
      expect(outcome.status).toBe("invalid");
      if (outcome.status === "invalid") {
        expect(outcome.problems).toEqual([
          expect.stringContaining(
            `Planned transaction (old ID ${plannedTransactionId(2)}), field "amount_minor"`,
          ),
          expect.stringContaining(
            `Planned transaction (old ID ${plannedTransactionId(2)}), field "description"`,
          ),
        ]);
        // By old ID and field, never by an amount or a description.
        expect(outcome.problems.join("\n")).not.toMatch(/5000|4999|opis 9|Subskrypcja/);
      }
      expect(await rowCounts()).toEqual(NO_ROWS);
    });
  });

  describe("with the classification rules of the old version", () => {
    beforeEach(async () => {
      await seedLegacyRefunds(legacyPool);
      await seedLegacyRules(legacyPool);
      await writeFile(layoutFile, JSON.stringify(REFUNDS_LAYOUT));
    });

    /** The migrated rules in the order of their IDs, by old ID, with names in place of IDs. */
    async function migratedRules() {
      const rows = await newPool.query<Record<string, unknown>>(`
        SELECT m.legacy_id::text AS legacy_id, r.kind::text AS kind, r.pattern,
               r.counterparty_name, c.name AS category, c.builtin_role::text AS builtin_role,
               r.label, r.reporting_class::text AS reporting_class, r.priority,
               r.direction::text AS direction, a.name AS account, r.origin::text AS origin,
               r.source_transaction_id, r.usage_count, r.last_used_at, r.deleted_at,
               r.created_at, r.updated_at
        FROM classification_rules r
        JOIN legacy_classification_rule_map m ON m.rule_id = r.id
        JOIN categories c ON c.id = r.category_id
        LEFT JOIN accounts a ON a.id = r.account_id
        ORDER BY r.id`);
      return rows.rows;
    }

    const day = (n: number) => new Date(Date.UTC(2024, 0, n, 12));
    const migratedRule = {
      kind: "description_pattern",
      pattern: null,
      counterparty_name: null,
      builtin_role: null,
      label: null,
      reporting_class: "standard",
      priority: 100,
      direction: null,
      account: null,
      origin: "legacy",
      source_transaction_id: null,
      usage_count: 0,
      last_used_at: null,
      deleted_at: null,
    };

    it("moves every rule with its target, narrowing and counters, the disabled ones as deleted", async () => {
      const outcome = await migrate();
      expect(outcome.status).toBe("migrated");
      if (outcome.status !== "migrated") {
        return;
      }

      // Inserted one by one in the order of their creation, so the IDs keep it.
      expect(await migratedRules()).toEqual([
        {
          ...migratedRule,
          legacy_id: RULE_LABELED,
          pattern: "^opis \\d+$",
          category: "Kategoria C",
          // The spelling the parts of the category use.
          label: "Etykieta 1",
          usage_count: 4,
          last_used_at: day(25),
          created_at: day(10),
          updated_at: day(11),
        },
        {
          ...migratedRule,
          legacy_id: RULE_MERCHANT_1,
          kind: "counterparty_exact",
          counterparty_name: "sprzedawca 1",
          category: "Podkategoria 2",
          priority: 50,
          direction: "expense",
          account: "bank 1",
          usage_count: 12,
          last_used_at: day(26),
          created_at: day(11),
          updated_at: day(12),
        },
        {
          ...migratedRule,
          legacy_id: RULE_MERCHANT_2,
          kind: "counterparty_exact",
          counterparty_name: "sprzedawca 2",
          category: "Podkategoria 1",
          reporting_class: "business_expense",
          created_at: day(12),
          updated_at: day(13),
        },
        {
          ...migratedRule,
          legacy_id: RULE_DISABLED,
          pattern: "opis",
          category: "Podkategoria 1",
          // Its label is dropped: the subcategory is not labeled.
          deleted_at: day(28),
          created_at: day(13),
          updated_at: day(28),
        },
        {
          ...migratedRule,
          legacy_id: RULE_GATHERED,
          pattern: "zwrot",
          category: "Zwroty",
          builtin_role: "refunds",
          // The label the layout file gives its old subcategory.
          label: "Refund 1",
          deleted_at: day(29),
          created_at: day(14),
          updated_at: day(29),
        },
      ]);
      expect(outcome.report.rules).toEqual({
        rules: LEGACY_RULES.length,
        active: 3,
        deleted: 2,
        counterpartyRules: 2,
        labeled: 2,
        labelsDropped: 1,
        counterparties: 2,
      });
      expect(await rowCounts()).toMatchObject({
        rules: LEGACY_RULES.length,
        rule_map: LEGACY_RULES.length,
        history_entries: 1,
      });

      // The name of the old merchant, trimmed, as the bank would give it.
      const named = await newPool.query<{ legacy_id: string; counterparty_name: string }>(`
        SELECT m.legacy_id::text AS legacy_id, t.counterparty_name
        FROM transactions t JOIN legacy_transaction_map m ON m.transaction_id = t.id
        WHERE t.counterparty_name IS NOT NULL ORDER BY 1`);
      expect(named.rows).toEqual([
        { legacy_id: TX_BANK_APPROVED, counterparty_name: "sprzedawca 1" },
        { legacy_id: TX_BANK_MERCHANT_2, counterparty_name: "sprzedawca   2" },
      ]);

      const [entry] = await db.select().from(historyEntries);
      expect(entry.details).toMatchObject({
        rules: 5,
        rulesDeleted: 2,
        ruleLabelsDropped: 1,
        counterparties: 2,
      });
      // No entry per rule, and written after the rules.
      expect(await db.select().from(historyEntrySubjects)).toEqual([]);
      const order = await newPool.query<{ entry_is_latest: boolean }>(`
        SELECT (SELECT id FROM history_entries) >
               (SELECT id FROM classification_rules ORDER BY id DESC LIMIT 1) AS entry_is_latest`);
      expect(order.rows[0].entry_is_latest).toBe(true);
    });

    it("suggests from the migrated rules without touching a transaction with migrated parts", async () => {
      expect((await migrate()).status).toBe("migrated");
      const state = async () =>
        (
          await newPool.query<{ legacy_id: string; updated_at: Date; parts: unknown }>(`
            SELECT m.legacy_id::text AS legacy_id, t.updated_at,
                   (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM transaction_parts p
                    WHERE p.transaction_id = t.id) AS parts
            FROM transactions t JOIN legacy_transaction_map m ON m.transaction_id = t.id
            WHERE EXISTS (SELECT 1 FROM transaction_parts p WHERE p.transaction_id = t.id)
            ORDER BY 1`)
        ).rows;
      const before = await state();
      expect(before.length).toBeGreaterThan(0);

      await applyCategorySuggestions(db, { scope: "all", trigger: "manual" });

      expect(await state()).toEqual(before);
      const suggested = await newPool.query<{
        legacy_id: string;
        source: string;
        category: string;
        rule: string;
      }>(`
        SELECT m.legacy_id::text AS legacy_id, s.source::text AS source, c.name AS category,
               rm.legacy_id::text AS rule
        FROM category_suggestions s
        JOIN legacy_transaction_map m ON m.transaction_id = s.transaction_id
        JOIN categories c ON c.id = s.category_id
        JOIN category_suggestion_rules sr ON sr.suggestion_id = s.id
        JOIN legacy_classification_rule_map rm ON rm.rule_id = sr.rule_id
        ORDER BY 1`);
      // The rule on the second merchant finds the transaction without parts.
      expect(suggested.rows).toEqual([
        {
          legacy_id: TX_BANK_MERCHANT_2,
          source: "counterparty_rule",
          category: "Podkategoria 1",
          rule: RULE_MERCHANT_2,
        },
      ]);
      const withParts = await newPool.query<{ count: number }>(`
        SELECT count(*)::int AS count FROM category_suggestions s
        WHERE EXISTS (SELECT 1 FROM transaction_parts p WHERE p.transaction_id = s.transaction_id)`);
      expect(withParts.rows[0].count).toBe(0);
    });

    it("refuses a second run and leaves the rules as they are", async () => {
      expect((await migrate()).status).toBe("migrated");
      const before = await rowCounts();
      expect(before.rules).toBe(LEGACY_RULES.length);

      const second = await migrate();
      expect(second.status).toBe("refused");
      expect(await rowCounts()).toEqual(before);
    });

    it("refuses when only a rule is in the database", async () => {
      const category = await insertRootCategory(db, { name: "Kategoria X", kind: "expense" });
      await db.insert(classificationRules).values({
        kind: "description_pattern",
        pattern: "sklep",
        categoryId: category,
        origin: "manual",
      });

      const outcome = await migrate();
      expect(outcome.status).toBe("refused");
      expect(await rowCounts()).toMatchObject({ rules: 1, transactions: 0, history_entries: 0 });
    });

    it("writes nothing, accounts and transactions included, when a rule or a merchant breaks a rule", async () => {
      const broken = (id: string, set: string) =>
        legacyPool.query(`UPDATE classification_rules SET ${set} WHERE id = $1`, [id]);
      await broken(RULE_LABELED, "target_label = NULL");
      await broken(RULE_MERCHANT_1, "pattern = '(', type = 'regex'");
      await broken(RULE_MERCHANT_2, "reporting_scope = 'business'");
      await broken(RULE_DISABLED, "currency = 'PLN', match_merchant_name = true");
      await broken(RULE_GATHERED, "target_category_id = '" + ROOT_A + "'");
      await legacyPool.query("UPDATE merchants SET name = '  ' WHERE id = $1", [MERCHANT_1]);

      const outcome = await migrate();
      expect(outcome.status).toBe("invalid");
      if (outcome.status === "invalid") {
        expect(outcome.problems).toEqual([
          expect.stringContaining(`Transaction (old ID ${TX_BANK_APPROVED}), field "merchant_id"`),
          expect.stringMatching(
            new RegExp(`rule \\(old ID ${RULE_LABELED}\\), field "target_label".*"Kategoria C"`),
          ),
          expect.stringContaining(`rule (old ID ${RULE_MERCHANT_1}), field "pattern"`),
          expect.stringContaining(`rule (old ID ${RULE_MERCHANT_2}), field "reporting_scope"`),
          expect.stringContaining(`rule (old ID ${RULE_DISABLED}), field "currency"`),
          expect.stringContaining(`rule (old ID ${RULE_DISABLED}), field "match_merchant_name"`),
          expect.stringContaining(`rule (old ID ${RULE_GATHERED}), field "target_category_id"`),
        ]);
        // By old ID and field, never by a pattern or a name.
        expect(outcome.problems.join("\n")).not.toMatch(/sprzedawca|opis|zwrot/);
      }
      expect(await rowCounts()).toEqual(NO_ROWS);
    });
  });
});
