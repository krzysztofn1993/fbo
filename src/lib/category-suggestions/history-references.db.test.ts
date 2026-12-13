// The references of the history layers on made-up data: only a transaction
// with one approved part of its whole amount and a description teaches, and
// not one from a sheet of the old version; they are kept by currency and
// direction, newest first, and a part whose target no longer fits its
// category teaches nothing.

import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  HISTORY_REFERENCE_LIMIT,
  historyReferencesFor,
  loadHistoryReferences,
} from "@/lib/category-suggestions/history-references";
import { legacyTransactionSources, transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import {
  insertAccount,
  insertRootCategory,
  insertSubcategory,
} from "@/lib/db/test-rows";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

let account: AccountId;
let euroAccount: AccountId;
let categoryA: CategoryId;
let categoryB: CategoryId;

beforeEach(async () => {
  await truncateTables(pool);
  account = await insertAccount(db);
  euroAccount = await insertAccount(db, { name: "bank 2", currency: "EUR" });
  categoryA = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
  categoryB = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
});

afterAll(async () => {
  await pool.end();
});

type Part = { categoryId: CategoryId; amountMinor: bigint; approved?: boolean; label?: string };

async function insertTransaction(
  description: string | null,
  input: {
    amountMinor?: bigint;
    accountId?: AccountId;
    bookingDate?: string;
    parts?: (amountMinor: bigint) => Part[];
  } = {},
): Promise<TransactionId> {
  const amountMinor = input.amountMinor ?? -1250n;
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: input.accountId ?? account,
      bookingDate: input.bookingDate ?? "2026-03-10",
      amountMinor,
      description,
      origin: "manual",
    })
    .returning({ id: transactions.id });
  const parts = input.parts?.(amountMinor) ?? [{ categoryId: categoryA, amountMinor }];
  if (parts.length > 0) {
    await db.insert(transactionParts).values(
      parts.map((part) => ({
        transactionId: row.id,
        categoryId: part.categoryId,
        amountMinor: part.amountMinor,
        label: part.label ?? null,
        approved: part.approved ?? true,
      })),
    );
  }
  return row.id;
}

async function expenseReferenceIds() {
  return historyReferencesFor(await loadHistoryReferences(db), "PLN", "expense").map(
    (reference) => reference.transactionId,
  );
}

describe("loadHistoryReferences", () => {
  it("reads a transaction with one approved part of its amount, normalised, with its words", async () => {
    const id = await insertTransaction("  sklep 1  zakupy ");
    const sets = await loadHistoryReferences(db);

    expect(historyReferencesFor(sets, "PLN", "expense")).toEqual([
      {
        transactionId: id,
        normalizedDescription: "SKLEP 1 ZAKUPY",
        tokens: new Set(["SKLEP", "ZAKUPY"]),
        target: { categoryId: categoryA, label: null, reportingClass: "standard" },
      },
    ]);
    expect(historyReferencesFor(sets, "PLN", "income")).toEqual([]);
    expect(historyReferencesFor(sets, "PLN", null)).toEqual([]);
  });

  it("leaves out split, unapproved, partial and sheet transactions and those without a description", async () => {
    const kept = await insertTransaction("Sklep 1");
    await insertTransaction("Sklep 1 podzielona", {
      parts: (amount) => [
        { categoryId: categoryA, amountMinor: amount / 2n },
        { categoryId: categoryB, amountMinor: amount - amount / 2n },
      ],
    });
    await insertTransaction("Sklep 1 niezatwierdzona", {
      parts: (amount) => [{ categoryId: categoryA, amountMinor: amount, approved: false }],
    });
    await insertTransaction("Sklep 1 częściowa", {
      parts: (amount) => [{ categoryId: categoryA, amountMinor: amount + 1n }],
    });
    await insertTransaction("Sklep 1 bez części", { parts: () => [] });
    await insertTransaction(null);
    await insertTransaction("   ");
    await insertTransaction("Sklep 1 zero", { amountMinor: 0n });
    const sheet = await insertTransaction("Sklep 1 z arkusza");
    await db.insert(legacyTransactionSources).values({ transactionId: sheet, sourceKind: "legacy_excel" });
    const bank = await insertTransaction("Sklep 1 ze starego banku");
    await db.insert(legacyTransactionSources).values({ transactionId: bank, sourceKind: "bank_api" });

    expect((await expenseReferenceIds()).sort()).toEqual([kept, bank].sort());
  });

  it("keeps the currencies and the directions apart", async () => {
    const expense = await insertTransaction("Sklep 1");
    const income = await insertTransaction("Zwrot 1", { amountMinor: 1250n });
    const euro = await insertTransaction("Sklep 1", { accountId: euroAccount });
    const sets = await loadHistoryReferences(db);

    const ids = (currency: string, direction: "income" | "expense") =>
      historyReferencesFor(sets, currency, direction).map((reference) => reference.transactionId);
    expect(ids("PLN", "expense")).toEqual([expense]);
    expect(ids("PLN", "income")).toEqual([income]);
    expect(ids("EUR", "expense")).toEqual([euro]);
    expect(ids("EUR", "income")).toEqual([]);
  });

  it("orders the newest first, by booking date and then by ID", async () => {
    const older = await insertTransaction("Sklep 1", { bookingDate: "2026-03-01" });
    const first = await insertTransaction("Sklep 2", { bookingDate: "2026-03-20" });
    const second = await insertTransaction("Sklep 3", { bookingDate: "2026-03-20" });

    expect(await expenseReferenceIds()).toEqual([second, first, older]);
  });

  it("keeps the newest 1000 of a currency and direction", async () => {
    await db.insert(transactions).values(
      Array.from({ length: HISTORY_REFERENCE_LIMIT + 1 }, (_, index) => ({
        accountId: account,
        // The first one inserted is the oldest.
        bookingDate: index === 0 ? "2025-01-01" : "2026-01-01",
        amountMinor: -100n,
        description: `Sklep ${index}`,
        origin: "manual" as const,
      })),
    );
    await db.execute(
      sql`INSERT INTO transaction_parts (transaction_id, category_id, amount_minor, approved)
        SELECT id, ${categoryA}, amount_minor, true FROM transactions`,
    );
    const descriptions = historyReferencesFor(await loadHistoryReferences(db), "PLN", "expense").map(
      (reference) => reference.normalizedDescription,
    );

    expect(descriptions).toHaveLength(HISTORY_REFERENCE_LIMIT);
    expect(descriptions).not.toContain("SKLEP 0");
  });

  it("leaves out a part whose target no longer fits its category", async () => {
    const kept = await insertTransaction("Sklep 1", {
      parts: (amount) => [{ categoryId: categoryB, amountMinor: amount }],
    });
    await insertTransaction("Sklep 2");
    // A root with a subcategory takes no part: its old part teaches nothing.
    await insertSubcategory(db, categoryA, { name: "Podkategoria 1", kind: "expense" });

    expect(await expenseReferenceIds()).toEqual([kept]);
  });
});
