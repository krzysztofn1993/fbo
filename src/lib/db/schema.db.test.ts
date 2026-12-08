import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  accounts,
  bankConnectionAccounts,
  bankConnections,
  bankHeldRecords,
  bankSyncRuns,
  budgetItems,
  budgets,
  categories,
  fixedPlanItems,
  fixedPlanItemTerms,
  fixedPlanOccurrences,
  historyEntries,
  legacyAccountMap,
  legacyBudgetItems,
  legacyBudgetMap,
  legacyCategoryMap,
  legacyClassificationResults,
  legacyFixedPlanItemMap,
  legacyTransactionMap,
  legacyTransactionSources,
  persons,
  possibleDuplicates,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertPerson, type TestAccountFields } from "@/lib/db/test-rows";
import {
  LegacyAccountIdSchema,
  LegacyBudgetAllocationIdSchema,
  LegacyBudgetIdSchema,
  LegacyCategoryIdSchema,
  LegacyClassificationResultIdSchema,
  LegacyRecurringExpenseIdSchema,
  LegacyTransactionIdSchema,
} from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const LEGACY_ID_1 = "6f1c2a7e-0d3b-4c8a-9e21-3b5d7f9a1c01";
const LEGACY_ID_2 = "6f1c2a7e-0d3b-4c8a-9e21-3b5d7f9a1c02";
// The same old IDs, with the brand each map requires.
const LEGACY_ACCOUNT_ID_1 = LegacyAccountIdSchema.parse(LEGACY_ID_1);
const LEGACY_ACCOUNT_ID_2 = LegacyAccountIdSchema.parse(LEGACY_ID_2);
const LEGACY_CATEGORY_ID_1 = LegacyCategoryIdSchema.parse(LEGACY_ID_1);
const LEGACY_CATEGORY_ID_2 = LegacyCategoryIdSchema.parse(LEGACY_ID_2);
const LEGACY_TRANSACTION_ID_1 = LegacyTransactionIdSchema.parse(LEGACY_ID_1);
const LEGACY_TRANSACTION_ID_2 = LegacyTransactionIdSchema.parse(LEGACY_ID_2);
const LEGACY_RESULT_ID_1 = LegacyClassificationResultIdSchema.parse(LEGACY_ID_1);

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

type Violation = { code: string | undefined; constraint: string | undefined };

/** Awaits a statement that must fail and returns the PostgreSQL error code and constraint. */
async function violation(statement: PromiseLike<unknown>): Promise<Violation> {
  try {
    await statement;
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    if (cause instanceof pg.DatabaseError) {
      return { code: cause.code, constraint: cause.constraint };
    }
    throw error;
  }
  throw new Error("expected the statement to be rejected");
}

const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
// Raised by ON DELETE RESTRICT; NO ACTION would raise 23503 instead.
const RESTRICT_VIOLATION = "23001";

/** Inserts an account (see `insertAccount`) and gives the whole row. */
async function insertAccountRow(fields: TestAccountFields = {}) {
  const id = await insertAccount(db, fields);
  const [row] = await db.select().from(accounts).where(eq(accounts.id, id));
  return row;
}

/**
 * A root category at `position`; a fresh database has the built-in refunds at
 * position 0, so the tests start at 1.
 */
async function insertRoot(
  name: string,
  position: number,
  type: (typeof categories.$inferInsert)["type"] = "standard",
) {
  const [row] = await db
    .insert(categories)
    .values({ name, kind: "expense", type, position })
    .returning();
  return row;
}

describe("accounts", () => {
  it("gets a UUIDv7 ID and timestamps from the database", async () => {
    const first = await insertAccountRow();
    const second = await insertAccountRow({ name: "bank 2" });

    expect(first.id).toMatch(UUID_V7);
    expect(second.id).toMatch(UUID_V7);
    expect(second.id).not.toBe(first.id);
    expect(first.createdAt).toBeInstanceOf(Date);
    expect(first.updatedAt).toBeInstanceOf(Date);
  });

  it("accepts a three-letter currency code in capitals only", async () => {
    await insertAccount(db, { currency: "EUR" });

    for (const currency of ["pln", "PLNX", "PL", "PL1"]) {
      expect(await violation(insertAccount(db, { currency }))).toEqual({
        code: CHECK_VIOLATION,
        constraint: "accounts_currency_check",
      });
    }
  });
});

describe("persons", () => {
  it("does not delete a person an account has", async () => {
    const personId = await insertPerson(db, "osoba A");
    await insertAccount(db, { personId });

    expect(await violation(db.delete(persons).where(eq(persons.id, personId)))).toEqual({
      code: RESTRICT_VIOLATION,
      constraint: "accounts_person_id_persons_id_fk",
    });
  });

  it("rejects a name another person has in another case", async () => {
    await insertPerson(db, "osoba A");

    expect(await violation(insertPerson(db, "OSOBA A"))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "persons_lower_name_key",
    });
  });
});

describe("categories", () => {
  it("gets a UUIDv7 ID and the standard type by default", async () => {
    const root = await insertRoot("Kategoria A", 1);

    expect(root.id).toMatch(UUID_V7);
    expect(root.type).toBe("standard");
    expect(root.parentId).toBeNull();
  });

  it("allows the labeled type only on a root category", async () => {
    const root = await insertRoot("Kategoria A", 1, "labeled");
    expect(root.type).toBe("labeled");

    const parent = await insertRoot("Kategoria B", 2);
    expect(
      await violation(
        db.insert(categories).values({
          parentId: parent.id,
          name: "Podkategoria 1",
          kind: "expense",
          type: "labeled",
          position: 0,
        }),
      ),
    ).toEqual({ code: CHECK_VIOLATION, constraint: "categories_labeled_root_check" });
  });

  it("rejects names that differ only in case under one parent", async () => {
    const parent = await insertRoot("Kategoria A", 1);
    await db
      .insert(categories)
      .values({ parentId: parent.id, name: "Łąka Ćma", kind: "expense", position: 0 });

    for (const name of ["łąka ćma", "ŁĄKA ĆMA"]) {
      expect(
        await violation(
          db.insert(categories).values({ parentId: parent.id, name, kind: "expense", position: 1 }),
        ),
      ).toEqual({ code: UNIQUE_VIOLATION, constraint: "categories_parent_id_lower_name_key" });
    }
  });

  it("rejects root category names that differ only in case", async () => {
    await insertRoot("Kategoria A", 1);

    expect(await violation(insertRoot("kategoria a", 2))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "categories_parent_id_lower_name_key",
    });
  });

  it("allows the same name under different parents", async () => {
    const first = await insertRoot("Kategoria A", 1);
    const second = await insertRoot("Kategoria B", 2);

    await db.insert(categories).values([
      { parentId: first.id, name: "Podkategoria 1", kind: "expense", position: 0 },
      { parentId: second.id, name: "podkategoria 1", kind: "expense", position: 0 },
    ]);
    const rows = await db.select().from(categories);
    // With the built-in refunds of a fresh database.
    expect(rows).toHaveLength(5);
  });

  it("requires a position from 0 that is unique among siblings, roots included", async () => {
    expect(await violation(insertRoot("Kategoria A", -1))).toEqual({
      code: CHECK_VIOLATION,
      constraint: "categories_position_check",
    });

    const parent = await insertRoot("Kategoria A", 1);
    expect(await violation(insertRoot("Kategoria B", 1))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "categories_parent_id_position_key",
    });

    await db
      .insert(categories)
      .values({ parentId: parent.id, name: "Podkategoria 1", kind: "expense", position: 0 });
    expect(
      await violation(
        db
          .insert(categories)
          .values({ parentId: parent.id, name: "Podkategoria 2", kind: "expense", position: 0 }),
      ),
    ).toEqual({ code: UNIQUE_VIOLATION, constraint: "categories_parent_id_position_key" });
  });

  it("has the built-in refunds once: a labeled income root, by its role", async () => {
    const [refunds] = await db
      .select()
      .from(categories)
      .where(eq(categories.builtinRole, "refunds"));
    expect(refunds).toMatchObject({
      name: "Zwroty",
      kind: "income",
      type: "labeled",
      parentId: null,
      position: 0,
    });

    expect(
      await violation(
        db.insert(categories).values({
          name: "Kategoria A",
          kind: "income",
          type: "labeled",
          position: 1,
          builtinRole: "refunds",
        }),
      ),
    ).toEqual({ code: UNIQUE_VIOLATION, constraint: "categories_builtin_role_key" });
  });

  it("keeps a built-in refunds category a labeled income root", async () => {
    await db.delete(categories).where(eq(categories.builtinRole, "refunds"));
    const parent = await insertRoot("Kategoria A", 1);
    const builtin = { name: "Kategoria B", builtinRole: "refunds" } as const;
    for (const values of [
      { ...builtin, kind: "expense", type: "labeled", position: 2 },
      { ...builtin, kind: "income", type: "standard", position: 2 },
      { ...builtin, kind: "income", type: "standard", position: 0, parentId: parent.id },
    ] as const) {
      expect(await violation(db.insert(categories).values(values))).toEqual({
        code: CHECK_VIOLATION,
        constraint: "categories_builtin_refunds_check",
      });
    }
  });

  it("does not delete a category that still has subcategories", async () => {
    const parent = await insertRoot("Kategoria A", 1);
    await db
      .insert(categories)
      .values({ parentId: parent.id, name: "Podkategoria 1", kind: "expense", position: 0 });

    expect(await violation(db.delete(categories).where(eq(categories.id, parent.id)))).toEqual({
      code: RESTRICT_VIOLATION,
      constraint: "categories_parent_id_categories_id_fk",
    });
  });
});

describe("legacy maps", () => {
  it("rejects the same old account ID twice", async () => {
    const first = await insertAccountRow();
    const second = await insertAccountRow({ name: "bank 2" });
    await db.insert(legacyAccountMap).values({ legacyId: LEGACY_ACCOUNT_ID_1, accountId: first.id });

    expect(
      await violation(
        db.insert(legacyAccountMap).values({ legacyId: LEGACY_ACCOUNT_ID_1, accountId: second.id }),
      ),
    ).toEqual({ code: UNIQUE_VIOLATION, constraint: "legacy_account_map_pkey" });
  });

  it("lets several old accounts point at one merged account", async () => {
    const merged = await insertAccountRow();
    await db.insert(legacyAccountMap).values([
      { legacyId: LEGACY_ACCOUNT_ID_1, accountId: merged.id },
      { legacyId: LEGACY_ACCOUNT_ID_2, accountId: merged.id },
    ]);

    const rows = await db
      .select()
      .from(legacyAccountMap)
      .where(eq(legacyAccountMap.accountId, merged.id));
    expect(rows).toHaveLength(2);
  });

  it("rejects the same old category ID twice", async () => {
    const first = await insertRoot("Kategoria A", 1);
    const second = await insertRoot("Kategoria B", 2);
    await db.insert(legacyCategoryMap).values({ legacyId: LEGACY_CATEGORY_ID_1, categoryId: first.id });

    expect(
      await violation(
        db.insert(legacyCategoryMap).values({ legacyId: LEGACY_CATEGORY_ID_1, categoryId: second.id }),
      ),
    ).toEqual({ code: UNIQUE_VIOLATION, constraint: "legacy_category_map_pkey" });
  });

  it("lets several old categories point at one merged category", async () => {
    const merged = await insertRoot("Kategoria A", 1);
    await db.insert(legacyCategoryMap).values([
      { legacyId: LEGACY_CATEGORY_ID_1, categoryId: merged.id },
      { legacyId: LEGACY_CATEGORY_ID_2, categoryId: merged.id },
    ]);

    const rows = await db
      .select()
      .from(legacyCategoryMap)
      .where(eq(legacyCategoryMap.categoryId, merged.id));
    expect(rows).toHaveLength(2);
    expect(rows[0].migratedAt).toBeInstanceOf(Date);
  });

  it("does not delete an account or a category that a map row points at", async () => {
    const mapped = await insertAccountRow();
    const category = await insertRoot("Kategoria A", 1);
    await db.insert(legacyAccountMap).values({ legacyId: LEGACY_ACCOUNT_ID_1, accountId: mapped.id });
    await db.insert(legacyCategoryMap).values({ legacyId: LEGACY_CATEGORY_ID_1, categoryId: category.id });

    expect(await violation(db.delete(accounts).where(eq(accounts.id, mapped.id)))).toEqual({
      code: RESTRICT_VIOLATION,
      constraint: "legacy_account_map_account_id_accounts_id_fk",
    });
    expect(await violation(db.delete(categories).where(eq(categories.id, category.id)))).toEqual({
      code: RESTRICT_VIOLATION,
      constraint: "legacy_category_map_category_id_categories_id_fk",
    });
  });
});

async function insertTransaction(overrides: Partial<typeof transactions.$inferInsert> = {}) {
  const accountId = overrides.accountId ?? (await insertAccount(db));
  const [row] = await db
    .insert(transactions)
    .values({
      accountId,
      bookingDate: "2025-01-15",
      amountMinor: -1250n,
      origin: "legacy_migration",
      ...overrides,
    })
    .returning();
  return row;
}

describe("transactions", () => {
  it("gets a UUIDv7 ID and timestamps from the database", async () => {
    const first = await insertTransaction();
    const second = await insertTransaction({ accountId: first.accountId });

    expect(first.id).toMatch(UUID_V7);
    expect(second.id).toMatch(UUID_V7);
    expect(second.id).not.toBe(first.id);
    expect(first.createdAt).toBeInstanceOf(Date);
    expect(first.updatedAt).toBeInstanceOf(Date);
  });

  it("returns the amount as an exact bigint and the dates as YYYY-MM-DD", async () => {
    // Beyond Number.MAX_SAFE_INTEGER, so a number would lose the last digit.
    const amountMinor = -(2n ** 53n + 1n);
    const inserted = await insertTransaction({
      bookingDate: "2025-01-05",
      operationDate: "2024-12-31",
      amountMinor,
    });

    const [row] = await db.select().from(transactions).where(eq(transactions.id, inserted.id));
    expect(row.amountMinor).toBe(amountMinor);
    expect(row.bookingDate).toBe("2025-01-05");
    expect(row.operationDate).toBe("2024-12-31");
    expect(row.reportingScopeOverride).toBeNull();
    expect(row.description).toBeNull();
  });

  it("does not delete an account that still has transactions", async () => {
    const transaction = await insertTransaction();

    expect(
      await violation(db.delete(accounts).where(eq(accounts.id, transaction.accountId))),
    ).toEqual({ code: RESTRICT_VIOLATION, constraint: "transactions_account_id_accounts_id_fk" });
  });
});

describe("transaction parts", () => {
  it("gets a UUIDv7 ID, the standard reporting class and no approval by default", async () => {
    const transaction = await insertTransaction();
    const category = await insertRoot("Kategoria A", 1);

    const [part] = await db
      .insert(transactionParts)
      .values({ transactionId: transaction.id, categoryId: category.id, amountMinor: -1250n })
      .returning();

    expect(part.id).toMatch(UUID_V7);
    expect(part.amountMinor).toBe(-1250n);
    expect(part.reportingClass).toBe("standard");
    expect(part.approved).toBe(false);
    expect(part.label).toBeNull();
  });

  it("does not delete a category that parts point at", async () => {
    const transaction = await insertTransaction();
    const category = await insertRoot("Kategoria A", 1);
    await db
      .insert(transactionParts)
      .values({ transactionId: transaction.id, categoryId: category.id, amountMinor: -1250n });

    expect(await violation(db.delete(categories).where(eq(categories.id, category.id)))).toEqual({
      code: RESTRICT_VIOLATION,
      constraint: "transaction_parts_category_id_categories_id_fk",
    });
  });
});

describe("deleting a transaction", () => {
  it("deletes its parts, source, old classification results and duplicate pairs", async () => {
    const transaction = await insertTransaction();
    const other = await insertTransaction({ accountId: transaction.accountId });
    const third = await insertTransaction({ accountId: transaction.accountId });
    const category = await insertRoot("Kategoria A", 1);

    await db
      .insert(transactionParts)
      .values({ transactionId: transaction.id, categoryId: category.id, amountMinor: -1250n });
    await db
      .insert(legacyTransactionSources)
      .values({ transactionId: transaction.id, sourceKind: "legacy_excel" });
    await db.insert(legacyClassificationResults).values({
      legacyId: LEGACY_RESULT_ID_1,
      transactionId: transaction.id,
      categoryId: category.id,
      legacyRuleIds: [],
      classifierType: "regex_rule",
      classifierVersion: "1",
      provenance: {},
      status: "suggested",
      createdAt: new Date("2025-01-16T10:00:00Z"),
      updatedAt: new Date("2025-01-16T10:00:00Z"),
    });
    // The transaction on either side of a pair.
    await db.insert(possibleDuplicates).values([
      { firstTransactionId: transaction.id, secondTransactionId: other.id, dayDifference: 0 },
      { firstTransactionId: third.id, secondTransactionId: transaction.id, dayDifference: 2 },
      { firstTransactionId: other.id, secondTransactionId: third.id, dayDifference: 1 },
    ]);

    await db.delete(transactions).where(eq(transactions.id, transaction.id));

    expect(await db.select().from(transactionParts)).toEqual([]);
    expect(await db.select().from(legacyTransactionSources)).toEqual([]);
    expect(await db.select().from(legacyClassificationResults)).toEqual([]);
    const pairs = await db.select().from(possibleDuplicates);
    expect(pairs.map((pair) => [pair.firstTransactionId, pair.secondTransactionId])).toEqual([
      [other.id, third.id],
    ]);
  });

  it("is refused while the transaction map points at it", async () => {
    const transaction = await insertTransaction();
    await db
      .insert(legacyTransactionMap)
      .values({ legacyId: LEGACY_TRANSACTION_ID_1, transactionId: transaction.id });

    expect(
      await violation(db.delete(transactions).where(eq(transactions.id, transaction.id))),
    ).toEqual({
      code: RESTRICT_VIOLATION,
      constraint: "legacy_transaction_map_transaction_id_transactions_id_fk",
    });
  });
});

describe("legacy transaction map", () => {
  it("maps one old transaction to one transaction", async () => {
    const transaction = await insertTransaction();
    await db
      .insert(legacyTransactionMap)
      .values({ legacyId: LEGACY_TRANSACTION_ID_1, transactionId: transaction.id });

    expect(
      await violation(
        db
          .insert(legacyTransactionMap)
          .values({ legacyId: LEGACY_TRANSACTION_ID_2, transactionId: transaction.id }),
      ),
    ).toEqual({ code: UNIQUE_VIOLATION, constraint: "legacy_transaction_map_transaction_id_key" });
  });
});

describe("legacy classification results", () => {
  it("has an index led by each foreign key, for cascades, restrict checks and lookups", async () => {
    const result = await pool.query<{ column: string }>(`
      SELECT a.attname AS column
      FROM pg_index i
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
      WHERE i.indrelid = 'legacy_classification_results'::regclass`);
    expect(result.rows.map((row) => row.column)).toEqual(
      expect.arrayContaining(["transaction_id", "category_id"]),
    );
  });
});

describe("possible duplicates", () => {
  it("rejects a pair of a transaction with itself", async () => {
    const transaction = await insertTransaction();

    expect(
      await violation(
        db.insert(possibleDuplicates).values({
          firstTransactionId: transaction.id,
          secondTransactionId: transaction.id,
          dayDifference: 0,
        }),
      ),
    ).toEqual({ code: CHECK_VIOLATION, constraint: "possible_duplicates_distinct_check" });
  });

  it("rejects a negative day difference", async () => {
    const first = await insertTransaction();
    const second = await insertTransaction({ accountId: first.accountId });

    expect(
      await violation(
        db.insert(possibleDuplicates).values({
          firstTransactionId: first.id,
          secondTransactionId: second.id,
          dayDifference: -1,
        }),
      ),
    ).toEqual({ code: CHECK_VIOLATION, constraint: "possible_duplicates_day_difference_check" });
  });
});

describe("history entries", () => {
  it("get a UUIDv7 ID and the time from the database", async () => {
    const [entry] = await db
      .insert(historyEntries)
      .values({
        kind: "legacy_data_migrated",
        source: "migration",
        details: { accounts: 0, categories: 0, transactions: 0 },
      })
      .returning();

    expect(entry.id).toMatch(UUID_V7);
    expect(entry.recordedAt).toBeInstanceOf(Date);
    expect(entry.transactionId).toBeNull();
    expect(entry.batchId).toBeNull();
  });

  it("outlive their transaction: the transaction ID has no foreign key", async () => {
    const transaction = await insertTransaction();
    await db.insert(historyEntries).values({
      kind: "classification_assigned",
      source: "manual",
      transactionId: transaction.id,
      details: { before: [], after: [] },
    });

    await db.delete(transactions).where(eq(transactions.id, transaction.id));

    const rows = await db.select().from(historyEntries);
    expect(rows.map((row) => row.transactionId)).toEqual([transaction.id]);
  });
});

/** A connection to "bank 1" in `status`. */
async function insertConnection(status: (typeof bankConnections.$inferInsert)["status"] = "active") {
  const [row] = await db
    .insert(bankConnections)
    .values({
      provider: "enable_banking",
      aspspName: "bank 1",
      aspspCountry: "PL",
      psuType: "personal",
      sessionId: status === "deleted" ? null : "session-1",
      status,
      consentValidUntil: new Date("2026-09-01T00:00:00Z"),
      authorizedAt: new Date("2026-03-01T00:00:00Z"),
      deletedAt: status === "deleted" ? new Date("2026-04-01T00:00:00Z") : null,
    })
    .returning();
  return row;
}

describe("connections to banks", () => {
  it("allow one connection per bank that is not deleted, besides any deleted ones", async () => {
    await insertConnection("deleted");
    await insertConnection("deleted");
    await insertConnection("active");

    expect(await violation(insertConnection("reconnect_required"))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "bank_connections_bank_key",
    });
  });

  it("point an account of a bank at an account exactly when it is assigned, and never a business one", async () => {
    const connection = await insertConnection();
    const accountId = await insertAccount(db);
    let n = 0;
    const insertBankAccount = (fields: Partial<typeof bankConnectionAccounts.$inferInsert>) =>
      db.insert(bankConnectionAccounts).values({
        connectionId: connection.id,
        identificationHash: `hash-${(n += 1)}`,
        currency: "PLN",
        usage: "private",
        ...fields,
      });

    await insertBankAccount({});
    await insertBankAccount({ mapping: "assigned", accountId });
    await insertBankAccount({ mapping: "ignored", usage: "business" });
    expect(await violation(insertBankAccount({ mapping: "assigned" }))).toEqual({
      code: CHECK_VIOLATION,
      constraint: "bank_connection_accounts_assigned_check",
    });
    expect(await violation(insertBankAccount({ mapping: "ignored", accountId }))).toEqual({
      code: CHECK_VIOLATION,
      constraint: "bank_connection_accounts_assigned_check",
    });
    expect(
      await violation(insertBankAccount({ mapping: "assigned", accountId, usage: "business" })),
    ).toEqual({ code: CHECK_VIOLATION, constraint: "bank_connection_accounts_business_check" });
    // An account a bank downloads into is not deleted from under it.
    expect(await violation(db.delete(accounts).where(eq(accounts.id, accountId)))).toEqual({
      code: RESTRICT_VIOLATION,
      constraint: "bank_connection_accounts_account_id_accounts_id_fk",
    });
  });

  it("keep at most one open version of a held transaction of a bank", async () => {
    const connection = await insertConnection();
    const accountId = await insertAccount(db);
    const [bankAccount] = await db
      .insert(bankConnectionAccounts)
      .values({
        connectionId: connection.id,
        identificationHash: "hash-1",
        currency: "PLN",
        usage: "private",
        mapping: "assigned",
        accountId,
      })
      .returning();
    const [run] = await db
      .insert(bankSyncRuns)
      .values({ connectionId: connection.id, trigger: "manual" })
      .returning();
    const insertHeld = (versionHash: string, status: (typeof bankHeldRecords.$inferInsert)["status"]) =>
      db.insert(bankHeldRecords).values({
        accountId,
        connectionAccountId: bankAccount.id,
        entryHash: "entry-1",
        versionHash,
        reason: "uncertain",
        status,
        bookingDate: "2025-03-03",
        amountMinor: -4200n,
        description: "opis 1",
        metadata: { direction: "DBIT", status: "BOOK", merchantCategoryCode: null },
        firstSeenRunId: run.id,
        lastSeenRunId: run.id,
      });

    await insertHeld("version-1", "superseded");
    await insertHeld("version-2", "rejected");
    await insertHeld("version-3", "open");
    expect(await violation(insertHeld("version-4", "open"))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "bank_held_records_open_key",
    });
    expect(await violation(insertHeld("version-3", "rejected"))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "bank_held_records_account_id_entry_hash_version_hash_key",
    });
  });
});

describe("budgets", () => {
  async function insertBudget(month = "2026-03-01", currency = "PLN") {
    const [row] = await db.insert(budgets).values({ month, currency }).returning();
    return row;
  }

  it("keep one budget per month and currency, on the first day of the month", async () => {
    const budget = await insertBudget();
    await insertBudget("2026-03-01", "EUR");
    await insertBudget("2026-04-01");

    expect(budget.id).toMatch(UUID_V7);
    expect(budget.month).toBe("2026-03-01");
    expect(await violation(insertBudget())).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "budgets_month_currency_key",
    });
    expect(await violation(insertBudget("2026-03-02"))).toEqual({
      code: CHECK_VIOLATION,
      constraint: "budgets_month_check",
    });
    expect(await violation(insertBudget("2026-05-01", "pln"))).toEqual({
      code: CHECK_VIOLATION,
      constraint: "budgets_currency_check",
    });
  });

  it("keep one item per category and label key, labels compared without case and spaces at their ends", async () => {
    const budget = await insertBudget();
    const other = await insertBudget("2026-04-01");
    const labeled = await insertRoot("Kategoria A", 1, "labeled");
    const standard = await insertRoot("Kategoria B", 2);
    const insertItem = (fields: Partial<typeof budgetItems.$inferInsert>) =>
      db.insert(budgetItems).values({
        budgetId: budget.id,
        categoryId: labeled.id,
        plannedAmountMinor: 100n,
        ...fields,
      });

    await insertItem({ label: "Subskrypcja" });
    await insertItem({ label: "Basen" });
    await insertItem({ label: "Subskrypcja", budgetId: other.id });
    await insertItem({ categoryId: standard.id });
    // Every character `String.prototype.trim` removes, as `labelKey` trims.
    const trimmed = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter(
      (char) => char.trim() === "",
    );
    expect(trimmed).toHaveLength(25);
    const sameKey = ["subskrypcja", "SUBSKRYPCJA", ...trimmed.map((char) => `${char}Subskrypcja${char}`)];
    for (const label of sameKey) {
      expect(await violation(insertItem({ label })), JSON.stringify(label)).toEqual({
        code: UNIQUE_VIOLATION,
        constraint: "budget_items_budget_id_category_id_label_key",
      });
    }
    // Two items without a label in one category are the same item too.
    expect(await violation(insertItem({ categoryId: standard.id }))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "budget_items_budget_id_category_id_label_key",
    });
  });

  it("refuse a negative amount, a blank or long label or note, and months of history that do not fit the method", async () => {
    const budget = await insertBudget();
    const category = await insertRoot("Kategoria A", 1, "labeled");
    let n = 0;
    const insertItem = (fields: Partial<typeof budgetItems.$inferInsert>) =>
      db.insert(budgetItems).values({
        budgetId: budget.id,
        categoryId: category.id,
        label: `Etykieta ${(n += 1)}`,
        plannedAmountMinor: 0n,
        ...fields,
      });

    const [item] = await insertItem({}).returning();
    expect(item).toMatchObject({
      reportingClass: "standard",
      planningMethod: "manual",
      lookbackMonths: null,
      note: null,
    });
    await insertItem({ planningMethod: "historical_median", lookbackMonths: 12 });
    await insertItem({ label: "a".repeat(200), note: "b".repeat(1000) });
    const refusals: [Partial<typeof budgetItems.$inferInsert>, string][] = [
      [{ plannedAmountMinor: -1n }, "budget_items_planned_amount_check"],
      [{ label: " " }, "budget_items_label_check"],
      [{ label: "a".repeat(201) }, "budget_items_label_check"],
      [{ note: "  " }, "budget_items_note_check"],
      [{ note: "b".repeat(1001) }, "budget_items_note_check"],
      [{ lookbackMonths: 3 }, "budget_items_lookback_months_check"],
      [{ planningMethod: "historical_average" }, "budget_items_lookback_months_check"],
      [
        { planningMethod: "historical_average", lookbackMonths: 25 },
        "budget_items_lookback_months_check",
      ],
      [
        { planningMethod: "historical_average", lookbackMonths: 0 },
        "budget_items_lookback_months_check",
      ],
    ];
    for (const [fields, constraint] of refusals) {
      expect(await violation(insertItem(fields)), constraint).toEqual({
        code: CHECK_VIOLATION,
        constraint,
      });
    }
  });

  it("let two traces of the old version point at one item, and go with the item and its budget", async () => {
    const budget = await insertBudget();
    const category = await insertRoot("Kategoria A", 1);
    const [item] = await db
      .insert(budgetItems)
      .values({ budgetId: budget.id, categoryId: category.id, plannedAmountMinor: 100n })
      .returning();
    await db.insert(legacyBudgetItems).values([
      { legacyId: LegacyBudgetAllocationIdSchema.parse(LEGACY_ID_1), budgetItemId: item.id },
      {
        legacyId: LegacyBudgetAllocationIdSchema.parse(LEGACY_ID_2),
        budgetItemId: item.id,
        plannedRefund: true,
      },
    ]);

    // The category of an item is not deleted from under it.
    expect(await violation(db.delete(categories).where(eq(categories.id, category.id)))).toEqual({
      code: RESTRICT_VIOLATION,
      constraint: "budget_items_category_id_categories_id_fk",
    });
    await db.delete(budgets).where(eq(budgets.id, budget.id));
    expect(await db.select().from(budgetItems)).toEqual([]);
    expect(await db.select().from(legacyBudgetItems)).toEqual([]);
  });

  it("keep the budget an old budget became", async () => {
    const budget = await insertBudget();
    await db
      .insert(legacyBudgetMap)
      .values({ legacyId: LegacyBudgetIdSchema.parse(LEGACY_ID_1), budgetId: budget.id });

    expect(
      await violation(
        db
          .insert(legacyBudgetMap)
          .values({ legacyId: LegacyBudgetIdSchema.parse(LEGACY_ID_1), budgetId: budget.id }),
      ),
    ).toEqual({ code: UNIQUE_VIOLATION, constraint: "legacy_budget_map_pkey" });
    expect(await violation(db.delete(budgets).where(eq(budgets.id, budget.id)))).toEqual({
      code: RESTRICT_VIOLATION,
      constraint: "legacy_budget_map_budget_id_budgets_id_fk",
    });
  });
});

describe("fixed items of the plan", () => {
  async function insertItem(fields: Partial<typeof fixedPlanItems.$inferInsert> = {}) {
    const [row] = await db
      .insert(fixedPlanItems)
      .values({
        name: "Czynsz testowy",
        direction: "expense",
        currency: "PLN",
        frequency: "monthly",
        startDate: "2026-01-31",
        ...fields,
      })
      .returning();
    return row;
  }

  it("refuse a blank or long name, a bad currency, interval, end or note", async () => {
    const item = await insertItem();
    expect(item.id).toMatch(UUID_V7);
    expect(item).toMatchObject({ interval: 1, endDate: null, note: null });
    await insertItem({ frequency: "weekly", interval: 120, endDate: "2026-01-31" });
    await insertItem({ frequency: "once", name: "a".repeat(200), note: "b".repeat(1000) });
    const refusals: [Partial<typeof fixedPlanItems.$inferInsert>, string][] = [
      [{ name: " " }, "fixed_plan_items_name_check"],
      [{ name: "a".repeat(201) }, "fixed_plan_items_name_check"],
      [{ currency: "pln" }, "fixed_plan_items_currency_check"],
      [{ interval: 0 }, "fixed_plan_items_interval_check"],
      [{ interval: 121 }, "fixed_plan_items_interval_check"],
      [{ frequency: "once", interval: 2 }, "fixed_plan_items_interval_check"],
      [{ endDate: "2026-01-30" }, "fixed_plan_items_end_date_check"],
      [{ frequency: "once", endDate: "2026-02-28" }, "fixed_plan_items_end_date_check"],
      [{ note: "  " }, "fixed_plan_items_note_check"],
      [{ note: "b".repeat(1001) }, "fixed_plan_items_note_check"],
    ];
    for (const [fields, constraint] of refusals) {
      expect(await violation(insertItem(fields)), constraint).toEqual({
        code: CHECK_VIOLATION,
        constraint,
      });
    }
  });

  it("keep terms per item and month, above zero, and their category and account from a delete", async () => {
    const item = await insertItem();
    const category = await insertRoot("Kategoria A", 1, "labeled");
    const account = await insertAccountRow();
    const insertTerms = (fields: Partial<typeof fixedPlanItemTerms.$inferInsert>) =>
      db.insert(fixedPlanItemTerms).values({
        itemId: item.id,
        effectiveFrom: "2026-01-01",
        amountMinor: 100n,
        categoryId: category.id,
        label: "Etykieta 1",
        ...fields,
      });

    await insertTerms({ accountId: account.id });
    await insertTerms({ effectiveFrom: "2026-06-01", label: null });
    expect(await violation(insertTerms({}))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "fixed_plan_item_terms_item_id_effective_from_pk",
    });
    const refusals: [Partial<typeof fixedPlanItemTerms.$inferInsert>, string][] = [
      [{ effectiveFrom: "2026-02-02" }, "fixed_plan_item_terms_effective_from_check"],
      [{ effectiveFrom: "2026-02-01", amountMinor: 0n }, "fixed_plan_item_terms_amount_check"],
      [{ effectiveFrom: "2026-02-01", label: " " }, "fixed_plan_item_terms_label_check"],
    ];
    for (const [fields, constraint] of refusals) {
      expect(await violation(insertTerms(fields)), constraint).toEqual({
        code: CHECK_VIOLATION,
        constraint,
      });
    }
    expect(await violation(db.delete(categories).where(eq(categories.id, category.id)))).toEqual({
      code: RESTRICT_VIOLATION,
      constraint: "fixed_plan_item_terms_category_id_categories_id_fk",
    });
    expect(await violation(db.delete(accounts).where(eq(accounts.id, account.id)))).toEqual({
      code: RESTRICT_VIOLATION,
      constraint: "fixed_plan_item_terms_account_id_accounts_id_fk",
    });
  });

  it("keep one decision per occurrence, never a skip with another amount, and drop them all with the item", async () => {
    const item = await insertItem();
    const category = await insertRoot("Kategoria A", 1);
    await db
      .insert(fixedPlanItemTerms)
      .values({ itemId: item.id, effectiveFrom: "2026-01-01", amountMinor: 100n, categoryId: category.id });
    const insertOccurrence = (fields: Partial<typeof fixedPlanOccurrences.$inferInsert>) =>
      db.insert(fixedPlanOccurrences).values({ itemId: item.id, dueDate: "2026-02-28", ...fields });

    await insertOccurrence({ skipped: true });
    await insertOccurrence({ dueDate: "2026-03-31", amountOverrideMinor: 150n });
    expect(await violation(insertOccurrence({ skipped: true }))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "fixed_plan_occurrences_item_id_due_date_pk",
    });
    expect(
      await violation(insertOccurrence({ dueDate: "2026-04-30", amountOverrideMinor: 0n })),
    ).toEqual({ code: CHECK_VIOLATION, constraint: "fixed_plan_occurrences_amount_override_check" });
    expect(
      await violation(
        insertOccurrence({ dueDate: "2026-04-30", skipped: true, amountOverrideMinor: 150n }),
      ),
    ).toEqual({
      code: CHECK_VIOLATION,
      constraint: "fixed_plan_occurrences_skipped_or_amount_check",
    });
    await db
      .insert(legacyFixedPlanItemMap)
      .values({ legacyId: LegacyRecurringExpenseIdSchema.parse(LEGACY_ID_1), itemId: item.id });
    expect(
      await violation(
        db
          .insert(legacyFixedPlanItemMap)
          .values({ legacyId: LegacyRecurringExpenseIdSchema.parse(LEGACY_ID_2), itemId: item.id }),
      ),
    ).toEqual({ code: UNIQUE_VIOLATION, constraint: "legacy_fixed_plan_item_map_item_id_key" });

    await db.delete(fixedPlanItems).where(eq(fixedPlanItems.id, item.id));
    expect(await db.select().from(fixedPlanItemTerms)).toEqual([]);
    expect(await db.select().from(fixedPlanOccurrences)).toEqual([]);
    expect(await db.select().from(legacyFixedPlanItemMap)).toEqual([]);
  });
});
