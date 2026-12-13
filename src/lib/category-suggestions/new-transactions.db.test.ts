// The entry point of the suggestions after a write, on made-up data: it runs
// only for the transactions it is given, a failure of the run comes back as
// `{ failed: true }` with its code only and never as an error, and after the
// writes that move the version of a transaction (its settings saved, a merge
// of accounts) its suggestion is current again; after a change of the
// categories a suggestion its category no longer takes ends and comes back
// once the category takes it again.

import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { suggestForTransactions } from "@/lib/category-suggestions/new-transactions";
import { getCurrentCategorySuggestion } from "@/lib/category-suggestions/queries";
import { mergeAccounts } from "@/lib/catalog/account-merge-write";
import { createCategory, deleteCategory } from "@/lib/catalog/category-write";
import { previewAccountMerge } from "@/lib/catalog/merge-queries";
import { categorySuggestions, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, TransactionId } from "@/lib/ids";
import { containsPattern } from "@/lib/rules/pattern";
import { createRule } from "@/lib/rules/rule-write";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { AS_ACCOUNT, updateTransactionSettings } from "@/lib/transactions/settings-write";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 4 });
const db = drizzle({ client: pool });

/** A trigger that makes every new suggestion fail, as a database error would. */
const FAIL_TRIGGER = "category_suggestions_fail_test";

let accountId: AccountId;
let categoryId: CategoryId;

beforeEach(async () => {
  await truncateTables(pool);
  accountId = await insertAccount(db, { name: "konto 1" });
  categoryId = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
  const rule = await createRule(db, {
    pattern: containsPattern("kawiarnia"),
    categoryId,
    label: null,
    reportingClass: "standard",
    priority: 100,
    direction: null,
    accountId: null,
  });
  if (!rule.ok) {
    throw new Error(`The rule was refused: ${rule.reason}`);
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  await pool.query(`DROP TRIGGER IF EXISTS ${FAIL_TRIGGER} ON category_suggestions`);
  await pool.query(`DROP FUNCTION IF EXISTS ${FAIL_TRIGGER}()`);
});

afterAll(async () => {
  await pool.end();
});

async function insertTransaction(
  description: string,
  account: AccountId = accountId,
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: account,
      bookingDate: "2026-03-10",
      amountMinor: -1250n,
      description,
      origin: "manual",
    })
    .returning({ id: transactions.id });
  return row.id;
}

async function suggestionCount(id: TransactionId): Promise<number> {
  const rows = await db
    .select({ id: categorySuggestions.id })
    .from(categorySuggestions)
    .where(eq(categorySuggestions.transactionId, id));
  return rows.length;
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

async function failEveryNewSuggestion(): Promise<void> {
  await pool.query(
    `CREATE FUNCTION ${FAIL_TRIGGER}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'made-up failure'; END $$`,
  );
  await pool.query(
    `CREATE TRIGGER ${FAIL_TRIGGER} BEFORE INSERT ON category_suggestions FOR EACH ROW EXECUTE FUNCTION ${FAIL_TRIGGER}()`,
  );
}

describe("suggestForTransactions", () => {
  it("runs only for the transactions it is given", async () => {
    const given = await insertTransaction("kawiarnia na rogu");
    const other = await insertTransaction("kawiarnia w parku");

    const result = await suggestForTransactions(db, [given], "manual_entry");

    expect(result).toMatchObject({ created: 1, conflicts: 0 });
    expect(await suggestionCount(given)).toBe(1);
    expect(await suggestionCount(other)).toBe(0);
  });

  it("gives a failure as a result with its code, logged without data, and never throws", async () => {
    const id = await insertTransaction("kawiarnia na rogu");
    await failEveryNewSuggestion();
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await suggestForTransactions(db, [id], "manual_entry");

    // P0001: raise_exception of PL/pgSQL.
    expect(result).toEqual({ failed: true, code: "P0001" });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]).toEqual([
      "Suggesting categories failed: trigger=manual_entry code=P0001",
    ]);
    expect(await suggestionCount(id)).toBe(0);
  });

  it("after a change of the categories withdraws a suggestion its category no longer takes, and gives it back", async () => {
    const id = await insertTransaction("kawiarnia na rogu");
    expect(await suggestForTransactions(db, "all", "category_change")).toMatchObject({ created: 1 });
    const current = async () => (await getCurrentCategorySuggestion(db, id))?.status ?? null;
    expect(await current()).toBe("pending");

    // A subcategory under the category of the rule: the root takes no parts
    // any more, so the run after the change withdraws its suggestion.
    const sub = await createCategory(db, {
      parentId: categoryId,
      name: "Podkategoria 1",
      kind: "expense",
      labeled: false,
    });
    if (!sub.ok) {
      throw new Error(`The subcategory was refused: ${sub.reason}`);
    }
    expect(await suggestForTransactions(db, "all", "category_change")).toMatchObject({
      created: 0,
      withdrawn: 1,
    });
    expect(await current()).toBeNull();

    // Without its subcategory the root takes parts again: the rule suggests
    // again after that change, with no other write of the transaction.
    expect(await deleteCategory(db, { id: sub.id })).toMatchObject({ ok: true });
    expect(await suggestForTransactions(db, "all", "category_change")).toMatchObject({ created: 1 });
    expect(await current()).toBe("pending");
  });

  it("keeps the suggestion of a transaction current after its settings are saved", async () => {
    const id = await insertTransaction("kawiarnia na rogu");
    await suggestForTransactions(db, [id], "manual_entry");
    expect(await getCurrentCategorySuggestion(db, id)).not.toBeNull();

    const saved = await updateTransactionSettings(db, {
      transactionId: id,
      version: await versionOf(id),
      accountId,
      personOverrideId: AS_ACCOUNT,
      scopeOverride: AS_ACCOUNT,
      comment: "komentarz 1",
    });
    expect(saved).toEqual({ ok: true, unchanged: false });
    // The version moved on: the suggestion is out of date until the next run.
    expect(await getCurrentCategorySuggestion(db, id)).toBeNull();

    expect(await suggestForTransactions(db, [id], "settings")).toMatchObject({
      created: 0,
      refreshed: 1,
    });
    expect(await getCurrentCategorySuggestion(db, id)).toMatchObject({
      status: "pending",
      target: { categoryId },
    });
  });

  it("keeps the suggestions of the transactions of a merged account current", async () => {
    const source = await insertAccount(db, { name: "konto 2" });
    const ids = [
      await insertTransaction("kawiarnia na rogu", source),
      await insertTransaction("kawiarnia w parku", source),
    ];
    await suggestForTransactions(db, ids, "manual_entry");
    const preview = await previewAccountMerge(db, source, accountId);
    if (!preview.ok) {
      throw new Error(`The preview refused: ${preview.reason}`);
    }
    expect(
      await mergeAccounts(db, { sourceId: source, targetId: accountId, expected: preview.counts }),
    ).toMatchObject({ ok: true, transactions: 2 });
    for (const id of ids) {
      expect(await getCurrentCategorySuggestion(db, id)).toBeNull();
    }

    expect(await suggestForTransactions(db, "all", "account_merge")).toMatchObject({
      created: 0,
      refreshed: 2,
    });
    for (const id of ids) {
      expect(await getCurrentCategorySuggestion(db, id)).toMatchObject({ status: "pending" });
    }
  });
});
