import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { storedOpeningBalanceChain } from "@/lib/balances/opening-balance-chain-sql";
import {
  computedOpeningBalance,
  type OpeningBalanceRow,
  openingBalances,
} from "@/lib/balances/opening-balances";
import {
  openingBalances as storedBalances,
  possibleDuplicates,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type { AccountId, TransactionId } from "@/lib/ids";
import type { ReportingView } from "@/lib/reporting/month-totals";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { moveTransactionsToAccount } from "@/lib/transactions/account-move-write";
import {
  createManualTransaction,
  deleteManualTransaction,
} from "@/lib/transactions/manual-write";
import { updateTransactionSettings } from "@/lib/transactions/settings-write";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

type Stored = {
  amountMinor: bigint;
  source?: "migrated" | "manual";
  keptComputedMinor?: bigint | null;
};

/** Stores the opening balance of `accountId` on the first day of `month`. */
async function store(accountId: AccountId, month: string, balance: Stored): Promise<void> {
  await db.insert(storedBalances).values({
    accountId,
    monthStart: `${month}-01`,
    amountMinor: balance.amountMinor,
    source: balance.source ?? "manual",
    keptComputedMinor: balance.keptComputedMinor ?? null,
  });
}

/** Inserts a transaction of `accountId` booked on `bookingDate`, without parts. */
async function book(
  accountId: AccountId,
  bookingDate: string,
  amountMinor: bigint,
  fields: Partial<typeof transactions.$inferInsert> = {},
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate, amountMinor, origin: "legacy_migration", ...fields })
    .returning({ id: transactions.id });
  return row.id;
}

async function select(month: string, view: ReportingView = "personal", currency = "PLN") {
  return openingBalances(db, { month, currency, view });
}

/** The row of `accountId` in the selection. */
async function rowOf(
  accountId: AccountId,
  month: string,
  view: ReportingView = "personal",
): Promise<OpeningBalanceRow | undefined> {
  return (await select(month, view)).accounts.find((row) => row.accountId === accountId);
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

/** The stored balances, to show that no write of a transaction changes them. */
async function storedRows() {
  return db
    .select({
      accountId: storedBalances.accountId,
      monthStart: storedBalances.monthStart,
      amountMinor: storedBalances.amountMinor,
      source: storedBalances.source,
      keptComputedMinor: storedBalances.keptComputedMinor,
    })
    .from(storedBalances)
    .orderBy(asc(storedBalances.accountId), asc(storedBalances.monthStart));
}

describe("openingBalances", () => {
  it("computes the months after a stored balance from it and the transactions in between", async () => {
    const account = await insertAccount(db);
    await store(account, "2026-01", { amountMinor: 10_000n });
    await book(account, "2026-01-01", -2_000n);
    await book(account, "2026-02-28", 500n);
    await book(account, "2026-03-31", -100n);

    expect(await rowOf(account, "2026-02")).toEqual({
      accountId: account,
      accountName: "bank 1",
      status: "computed",
      amountMinor: 8_000n,
      computed: { amountMinor: 8_000n, fromMonth: "2026-01" },
      difference: null,
      differenceKept: false,
      possibleDuplicateCount: 0,
    });
    expect(await rowOf(account, "2026-03")).toMatchObject({
      status: "computed",
      amountMinor: 8_500n,
      computed: { amountMinor: 8_500n, fromMonth: "2026-01" },
    });
    expect(await rowOf(account, "2026-04")).toMatchObject({
      status: "computed",
      amountMinor: 8_400n,
      computed: { amountMinor: 8_400n, fromMonth: "2026-01" },
    });
  });

  it("starts the chain again at a stored balance in the middle and shows its difference", async () => {
    const account = await insertAccount(db);
    await store(account, "2026-01", { amountMinor: 10_000n, source: "migrated" });
    await book(account, "2026-01-10", -2_000n);
    await book(account, "2026-02-10", 500n);
    await store(account, "2026-03", { amountMinor: 9_000n });
    await book(account, "2026-03-10", -100n);

    expect(await rowOf(account, "2026-01")).toMatchObject({
      status: "migrated",
      amountMinor: 10_000n,
      computed: null,
      difference: null,
    });
    expect(await rowOf(account, "2026-03")).toMatchObject({
      status: "manual",
      amountMinor: 9_000n,
      computed: { amountMinor: 8_500n, fromMonth: "2026-01" },
      difference: 500n,
      differenceKept: false,
    });
    expect(await rowOf(account, "2026-04")).toMatchObject({
      status: "computed",
      amountMinor: 8_900n,
      computed: { amountMinor: 8_900n, fromMonth: "2026-03" },
    });
  });

  it("has no balance for an account without any stored balance, nor before its first one", async () => {
    const without = await insertAccount(db, { name: "bank 1" });
    const later = await insertAccount(db, { name: "bank 2" });
    await book(without, "2026-01-10", -2_000n);
    await store(later, "2026-03", { amountMinor: 1_000n });

    const summary = await select("2026-02");
    expect(summary.accounts.map((row) => [row.accountName, row.status, row.amountMinor])).toEqual([
      ["bank 1", "missing", null],
      ["bank 2", "missing", null],
    ]);
    expect(summary).toMatchObject({
      total: 0n,
      missingCount: 2,
      computedCount: 0,
      unresolvedDifferenceCount: 0,
    });
  });

  it("keeps a difference resolved while the computed balance is the one kept, and not after a change", async () => {
    const account = await insertAccount(db);
    await store(account, "2026-01", { amountMinor: 10_000n });
    const transaction = await book(account, "2026-01-10", -2_000n);
    await store(account, "2026-02", { amountMinor: 7_000n, keptComputedMinor: 8_000n });

    expect(await rowOf(account, "2026-02")).toMatchObject({
      difference: -1_000n,
      differenceKept: true,
    });
    expect((await select("2026-02")).unresolvedDifferenceCount).toBe(0);

    await db
      .update(transactions)
      .set({ amountMinor: -2_500n })
      .where(eq(transactions.id, transaction));

    expect(await rowOf(account, "2026-02")).toMatchObject({
      amountMinor: 7_000n,
      computed: { amountMinor: 7_500n },
      difference: -500n,
      differenceKept: false,
    });
    expect((await select("2026-02")).unresolvedDifferenceCount).toBe(1);
  });

  it("counts no difference of zero as unresolved, kept or not", async () => {
    const account = await insertAccount(db);
    await store(account, "2026-01", { amountMinor: 10_000n });
    await book(account, "2026-01-10", -2_000n);
    await store(account, "2026-02", { amountMinor: 8_000n });

    expect(await rowOf(account, "2026-02")).toMatchObject({ difference: 0n, differenceKept: false });
    expect((await select("2026-02")).unresolvedDifferenceCount).toBe(0);
  });

  it("counts every transaction of the account: unclassified, to review, transfers, any scope set by hand", async () => {
    const account = await insertAccount(db);
    const transfer = await insertRootCategory(db, { name: "Przelewy", kind: "transfer" });
    const expense = await insertRootCategory(db, { name: "Jedzenie", kind: "expense" });
    await store(account, "2026-01", { amountMinor: 0n });
    await book(account, "2026-01-05", -100n);
    const moved = await book(account, "2026-01-06", -1_000n);
    await db
      .insert(transactionParts)
      .values({ transactionId: moved, categoryId: transfer, amountMinor: -1_000n, approved: true });
    const toReview = await book(account, "2026-01-07", -20n);
    await db
      .insert(transactionParts)
      .values({ transactionId: toReview, categoryId: expense, amountMinor: -20n, approved: false });
    await book(account, "2026-01-08", -3n, { reportingScopeOverride: "excluded" });
    await book(account, "2026-01-09", -4n, { reportingScopeOverride: "business" });

    expect((await rowOf(account, "2026-02"))?.amountMinor).toBe(-1_127n);
    expect(await rowOf(account, "2026-02", "business")).toBeUndefined();
  });

  it("takes the accounts of the view by their own scope and of the currency only", async () => {
    const personal = await insertAccount(db, { name: "bank 1", reportingScope: "personal" });
    const business = await insertAccount(db, { name: "bank 2", reportingScope: "business" });
    const excluded = await insertAccount(db, { name: "bank 3", reportingScope: "excluded" });
    const euro = await insertAccount(db, { name: "bank 4", currency: "EUR" });
    for (const account of [personal, business, excluded, euro]) {
      await store(account, "2026-01", { amountMinor: 100n });
    }

    const names = async (view: ReportingView, currency = "PLN") =>
      (await select("2026-01", view, currency)).accounts.map((row) => row.accountName);
    expect(await names("personal")).toEqual(["bank 1"]);
    expect(await names("business")).toEqual(["bank 2"]);
    expect(await names("all")).toEqual(["bank 1", "bank 2"]);
    expect(await names("all", "EUR")).toEqual(["bank 4"]);
    expect((await select("2026-01", "all")).total).toBe(200n);
  });

  it("lists the accounts by name in Polish alphabetical order", async () => {
    for (const name of ["Dom", "Ćma", "Cebula"]) {
      await insertAccount(db, { name });
    }
    expect((await select("2026-01")).accounts.map((row) => row.accountName)).toEqual([
      "Cebula",
      "Ćma",
      "Dom",
    ]);
  });

  it("sums the known balances and counts the computed and missing ones", async () => {
    const stored = await insertAccount(db, { name: "bank 1" });
    const computed = await insertAccount(db, { name: "bank 2" });
    await insertAccount(db, { name: "bank 3" });
    await store(stored, "2026-03", { amountMinor: 1_000n });
    await store(computed, "2026-01", { amountMinor: -500n });
    await book(computed, "2026-02-01", -250n);

    expect(await select("2026-03")).toMatchObject({
      total: 250n,
      missingCount: 1,
      computedCount: 1,
      unresolvedDifferenceCount: 0,
    });
  });

  it("counts the transactions with a possible duplicate in the period of the computed balance", async () => {
    const account = await insertAccount(db);
    const other = await insertAccount(db, { name: "bank 2" });
    await store(account, "2026-01", { amountMinor: 0n });
    const first = await book(account, "2026-01-10", -100n);
    const second = await book(account, "2026-02-10", -100n);
    const third = await book(other, "2026-02-10", -100n);
    // Before the anchor and in the month itself: outside the period.
    const before = await book(account, "2025-12-10", -100n);
    const inMonth = await book(account, "2026-03-10", -100n);
    await db.insert(possibleDuplicates).values([
      { firstTransactionId: first, secondTransactionId: second, dayDifference: 31 },
      { firstTransactionId: third, secondTransactionId: inMonth, dayDifference: 28 },
      { firstTransactionId: before, secondTransactionId: third, dayDifference: 62 },
    ]);

    expect((await rowOf(account, "2026-03"))?.possibleDuplicateCount).toBe(2);
    expect((await rowOf(account, "2026-01"))?.possibleDuplicateCount).toBe(0);
  });

  it("keeps every digit of balances beyond Number.MAX_SAFE_INTEGER", async () => {
    const account = await insertAccount(db);
    const large = 2n ** 62n;
    await store(account, "2026-01", { amountMinor: large });
    await book(account, "2026-01-10", large - 1n);
    await store(account, "2026-02", { amountMinor: 1n, keptComputedMinor: 2n * large - 1n });

    expect(await rowOf(account, "2026-02")).toMatchObject({
      amountMinor: 1n,
      computed: { amountMinor: 2n * large - 1n },
      difference: 1n - (2n * large - 1n),
      differenceKept: true,
    });
    expect((await select("2026-01")).total).toBe(large);
  });

  it("gives the same computed balance of a stored one in both forms of the chain", async () => {
    const first = await insertAccount(db, { name: "bank 1" });
    const second = await insertAccount(db, { name: "bank 2" });
    await store(first, "2025-11", { amountMinor: 5_000n, source: "migrated" });
    await book(first, "2025-11-30", -1_000n);
    await book(first, "2025-12-01", 250n);
    await store(first, "2026-01", { amountMinor: 4_000n });
    await book(first, "2026-01-15", -40n);
    await book(first, "2026-03-31", -7n);
    await store(first, "2026-04", { amountMinor: 3_000n });
    await store(second, "2026-02", { amountMinor: 10n });
    await book(second, "2026-02-01", 1n);
    await store(second, "2026-05", { amountMinor: 20n });

    const chain = sql`${storedOpeningBalanceChain()} AS chain`;
    const rows = await db
      .select({
        accountId: sql<AccountId>`chain.account_id`,
        month: sql<string>`to_char(chain.month_start, 'YYYY-MM')`,
        fromMonth: sql<string | null>`to_char(chain.from_month_start, 'YYYY-MM')`,
        computed: sql`chain.computed_minor::text`.mapWith(BigInt),
      })
      .from(chain);
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      const computed = await computedOpeningBalance(db, row.accountId, row.month);
      expect(
        row.computed === null ? null : { amountMinor: row.computed, fromMonth: row.fromMonth },
        `${row.accountId} ${row.month}`,
      ).toEqual(computed);
    }
    const byMonth = Object.fromEntries(
      rows.filter((row) => row.accountId === first).map((row) => [row.month, row.computed]),
    );
    expect(byMonth).toEqual({ "2025-11": null, "2026-01": 4_250n, "2026-04": 3_953n });
  });
});

describe("openingBalances after the writes that change the transactions of an account", () => {
  /** An account with a balance in January, one kept in March, and a transaction in February. */
  async function keptChain(name: string) {
    const account = await insertAccount(db, { name });
    await store(account, "2026-01", { amountMinor: 10_000n });
    const transaction = await book(account, "2026-02-10", -1_000n);
    await store(account, "2026-03", { amountMinor: 8_000n, keptComputedMinor: 9_000n });
    return { account, transaction };
  }

  it("moves the computed balance of both accounts in the next month when a transaction moves", async () => {
    const from = await keptChain("bank 1");
    const to = await keptChain("bank 2");
    const stored = await storedRows();

    expect(
      await moveTransactionsToAccount(db, {
        selection: { ids: [from.transaction] },
        targetAccountId: to.account,
        expectedCount: 1,
      }),
    ).toMatchObject({ ok: true, moved: 1 });

    expect(await rowOf(from.account, "2026-03")).toMatchObject({
      amountMinor: 8_000n,
      computed: { amountMinor: 10_000n },
      differenceKept: false,
    });
    expect(await rowOf(to.account, "2026-03")).toMatchObject({
      amountMinor: 8_000n,
      computed: { amountMinor: 8_000n },
      difference: 0n,
    });
    expect((await select("2026-03")).unresolvedDifferenceCount).toBe(1);
    expect(await storedRows()).toEqual(stored);
  });

  it("moves the computed balance when a transaction is added or deleted by hand", async () => {
    const { account } = await keptChain("bank 1");
    const stored = await storedRows();

    const added = await createManualTransaction(db, {
      accountId: account,
      bookingDate: "2026-02-20",
      direction: "expense",
      amount: "5,00",
      description: "",
      comment: "",
      category: null,
    });
    if (!added.ok) {
      throw new Error(added.reason);
    }
    expect(await rowOf(account, "2026-03")).toMatchObject({
      computed: { amountMinor: 8_500n },
      differenceKept: false,
    });
    expect((await select("2026-03")).unresolvedDifferenceCount).toBe(1);

    expect(
      await deleteManualTransaction(db, {
        transactionId: added.id,
        version: await versionOf(added.id),
      }),
    ).toEqual({ ok: true });
    expect(await rowOf(account, "2026-03")).toMatchObject({
      computed: { amountMinor: 9_000n },
      differenceKept: true,
    });
    expect(await storedRows()).toEqual(stored);
  });

  it("moves the computed balance when the amount or the date of a transaction added by hand changes", async () => {
    const { account } = await keptChain("bank 1");
    const added = await createManualTransaction(db, {
      accountId: account,
      bookingDate: "2026-03-05",
      direction: "expense",
      amount: "5,00",
      description: "",
      comment: "",
      category: null,
    });
    if (!added.ok) {
      throw new Error(added.reason);
    }
    // The month of the balance itself: outside its period.
    expect(await rowOf(account, "2026-03")).toMatchObject({ differenceKept: true });
    const stored = await storedRows();
    const settings = {
      transactionId: added.id,
      accountId: account,
      personOverrideId: "account",
      scopeOverride: "account",
      comment: "",
    } as const;

    expect(
      await updateTransactionSettings(db, {
        ...settings,
        version: await versionOf(added.id),
        manual: {
          bookingDate: "2026-02-05",
          direction: "expense",
          amount: "5,00",
          description: "",
        },
      }),
    ).toEqual({ ok: true, unchanged: false });
    expect(await rowOf(account, "2026-03")).toMatchObject({
      computed: { amountMinor: 8_500n },
      differenceKept: false,
    });

    expect(
      await updateTransactionSettings(db, {
        ...settings,
        version: await versionOf(added.id),
        manual: {
          bookingDate: "2026-02-05",
          direction: "income",
          amount: "7,00",
          description: "",
        },
      }),
    ).toEqual({ ok: true, unchanged: false });
    expect(await rowOf(account, "2026-03")).toMatchObject({
      computed: { amountMinor: 9_700n },
      differenceKept: false,
    });
    expect((await select("2026-03")).unresolvedDifferenceCount).toBe(1);
    expect(await storedRows()).toEqual(stored);
  });
});
