import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  acceptComputedBalance,
  deleteOpeningBalance,
  keepStoredBalance,
  setOpeningBalance,
} from "@/lib/balances/opening-balance-write";
import { openingBalances } from "@/lib/balances/opening-balances";
import {
  historyEntries,
  historyEntrySubjects,
  legacyOpeningBalanceSources,
  openingBalances as storedBalances,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount } from "@/lib/db/test-rows";
import { parseHistoryDetails } from "@/lib/history/entries";
import {
  type AccountId,
  AccountIdSchema,
  LegacyAccountIdSchema,
  LegacyBalanceSnapshotIdSchema,
  type TransactionId,
} from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** A made-up account ID that no row has. */
const missingAccount = AccountIdSchema.parse("0190a000-0000-7000-8000-0000000000a9");

type Stored = {
  amountMinor: bigint;
  source?: "migrated" | "manual";
  keptComputedMinor?: bigint | null;
};

/** Stores the opening balance of `accountId` on the first day of `month`, as a fixture. */
async function store(accountId: AccountId, month: string, balance: Stored): Promise<void> {
  await db.insert(storedBalances).values({
    accountId,
    monthStart: `${month}-01`,
    amountMinor: balance.amountMinor,
    source: balance.source ?? "manual",
    keptComputedMinor: balance.keptComputedMinor ?? null,
  });
}

/** Inserts a transaction of `accountId` booked on `bookingDate`. */
async function book(
  accountId: AccountId,
  bookingDate: string,
  amountMinor: bigint,
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, bookingDate, amountMinor, origin: "legacy_migration" })
    .returning({ id: transactions.id });
  return row.id;
}

const updatedAtMicros = sql<string>`(extract(epoch from ${storedBalances.updatedAt}) * 1000000)::bigint::text`;

/** The stored balance of `accountId` in `month`, with `updated_at` in microseconds; undefined for none. */
async function storedOf(accountId: AccountId, month: string) {
  const [row] = await db
    .select({
      amountMinor: storedBalances.amountMinor,
      source: storedBalances.source,
      keptComputedMinor: storedBalances.keptComputedMinor,
      updatedAt: updatedAtMicros,
    })
    .from(storedBalances)
    .where(
      sql`${storedBalances.accountId} = ${accountId} AND ${storedBalances.monthStart} = ${`${month}-01`}::date`,
    );
  return row;
}

/** Every history entry in the order it was written, with its details read back. */
async function historyOf() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    batchId: row.batchId,
    details: parseHistoryDetails(row.kind, row.details),
  }));
}

/** Everything a write may change, to show that a refused one changed nothing. */
async function everything() {
  return {
    balances: await db
      .select()
      .from(storedBalances)
      .orderBy(asc(storedBalances.accountId), asc(storedBalances.monthStart)),
    history: await historyOf(),
  };
}

/** The row of `accountId` among the personal PLN balances of `month`. */
async function rowOf(accountId: AccountId, month: string) {
  const summary = await openingBalances(db, { month, currency: "PLN", view: "personal" });
  return summary.accounts.find((row) => row.accountId === accountId);
}

async function unresolved(month: string): Promise<number> {
  return (await openingBalances(db, { month, currency: "PLN", view: "personal" }))
    .unresolvedDifferenceCount;
}

/** An account with a balance of 10 000 in January and -2 000 booked in it: 8 000 computed in February. */
async function accountWithChain(): Promise<{ account: AccountId; transaction: TransactionId }> {
  const account = await insertAccount(db);
  await store(account, "2026-01", { amountMinor: 10_000n, source: "migrated" });
  const transaction = await book(account, "2026-01-10", -2_000n);
  return { account, transaction };
}

/** The entry a decision about the balance of `account` in February leaves. */
function entry(
  kind:
    | "opening_balance_set"
    | "opening_balance_computed_accepted"
    | "opening_balance_difference_kept"
    | "opening_balance_deleted",
  account: AccountId,
  before: Stored | null,
  after: Stored | null,
) {
  const snapshot = (balance: Stored | null) =>
    balance === null
      ? null
      : {
          amountMinor: balance.amountMinor,
          source: balance.source ?? "manual",
          keptComputedMinor: balance.keptComputedMinor ?? null,
        };
  return {
    kind,
    source: "manual",
    transactionId: null,
    batchId: null,
    details: {
      accountId: account,
      month: "2026-02",
      currency: "PLN",
      before: snapshot(before),
      after: snapshot(after),
    },
  };
}

describe("setOpeningBalance", () => {
  it("enters a new balance by hand with the computed balance of now remembered, and records it", async () => {
    const { account } = await accountWithChain();

    expect(
      await setOpeningBalance(db, {
        accountId: account,
        month: "2026-02",
        amountMinor: 7_500n,
        currency: "PLN",
      }),
    ).toEqual({ ok: true, outcome: "saved" });

    expect(await storedOf(account, "2026-02")).toMatchObject({
      amountMinor: 7_500n,
      source: "manual",
      keptComputedMinor: 8_000n,
    });
    expect(await rowOf(account, "2026-02")).toMatchObject({
      status: "manual",
      difference: -500n,
      differenceKept: true,
    });
    expect(await unresolved("2026-02")).toBe(0);
    expect(await historyOf()).toEqual([
      entry("opening_balance_set", account, null, {
        amountMinor: 7_500n,
        keptComputedMinor: 8_000n,
      }),
    ]);
    expect(
      await db
        .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
        .from(historyEntrySubjects),
    ).toEqual([{ kind: "account", id: account }]);
  });

  it("makes a difference unresolved once a transaction changes after the balance was entered", async () => {
    const { account, transaction } = await accountWithChain();
    await setOpeningBalance(db, {
      accountId: account,
      month: "2026-02",
      amountMinor: 7_500n,
      currency: "PLN",
    });

    await db
      .update(transactions)
      .set({ amountMinor: -2_100n })
      .where(eq(transactions.id, transaction));

    expect(await rowOf(account, "2026-02")).toMatchObject({
      computed: { amountMinor: 7_900n },
      difference: -400n,
      differenceKept: false,
    });
    expect(await unresolved("2026-02")).toBe(1);
  });

  it("enters a balance without an earlier one with nothing remembered, also a negative one", async () => {
    const account = await insertAccount(db);

    await setOpeningBalance(db, {
      accountId: account,
      month: "2026-02",
      amountMinor: -12_345n,
      currency: "PLN",
    });

    expect(await storedOf(account, "2026-02")).toMatchObject({
      amountMinor: -12_345n,
      source: "manual",
      keptComputedMinor: null,
    });
    expect(await rowOf(account, "2026-03")).toMatchObject({
      status: "computed",
      amountMinor: -12_345n,
      computed: { fromMonth: "2026-02" },
    });
  });

  it("corrects a migrated balance into one entered by hand and keeps its trace", async () => {
    const { account } = await accountWithChain();
    await db.insert(legacyOpeningBalanceSources).values({
      legacyId: LegacyBalanceSnapshotIdSchema.parse("6f1c2a7e-0d3b-4c8a-9e21-3b5d7f9a1c01"),
      accountId: account,
      monthStart: "2026-01-01",
      legacyAccountId: LegacyAccountIdSchema.parse("6f1c2a7e-0d3b-4c8a-9e21-3b5d7f9a1c02"),
      amountMinor: 10_000n,
      sourceSheet: "arkusz 1",
      sourceCell: "B2",
    });

    expect(
      await setOpeningBalance(db, {
        accountId: account,
        month: "2026-01",
        amountMinor: 11_000n,
        currency: "PLN",
      }),
    ).toEqual({ ok: true, outcome: "saved" });

    expect(await storedOf(account, "2026-01")).toMatchObject({
      amountMinor: 11_000n,
      source: "manual",
      keptComputedMinor: null,
    });
    expect(await db.select().from(legacyOpeningBalanceSources)).toHaveLength(1);
    expect((await historyOf())[0].details).toMatchObject({
      month: "2026-01",
      before: { amountMinor: 10_000n, source: "migrated", keptComputedMinor: null },
      after: { amountMinor: 11_000n, source: "manual", keptComputedMinor: null },
    });
  });

  it("writes nothing for the same amount, source and computed balance, not even updated_at", async () => {
    const { account } = await accountWithChain();
    await setOpeningBalance(db, {
      accountId: account,
      month: "2026-02",
      amountMinor: 7_500n,
      currency: "PLN",
    });
    const before = { ...(await everything()), row: await storedOf(account, "2026-02") };

    expect(
      await setOpeningBalance(db, {
        accountId: account,
        month: "2026-02",
        amountMinor: 7_500n,
        currency: "PLN",
      }),
    ).toEqual({ ok: true, outcome: "unchanged" });

    expect({ ...(await everything()), row: await storedOf(account, "2026-02") }).toEqual(before);
  });

  it("records a correction with the balance before and after and moves updated_at", async () => {
    const { account } = await accountWithChain();
    await setOpeningBalance(db, {
      accountId: account,
      month: "2026-02",
      amountMinor: 7_500n,
      currency: "PLN",
    });
    const first = await storedOf(account, "2026-02");

    await setOpeningBalance(db, {
      accountId: account,
      month: "2026-02",
      amountMinor: 8_100n,
      currency: "PLN",
    });

    const second = await storedOf(account, "2026-02");
    expect(second).toMatchObject({ amountMinor: 8_100n, keptComputedMinor: 8_000n });
    expect(BigInt(second?.updatedAt ?? "0")).toBeGreaterThan(BigInt(first?.updatedAt ?? "0"));
    expect((await historyOf())[1]).toEqual(
      entry(
        "opening_balance_set",
        account,
        { amountMinor: 7_500n, keptComputedMinor: 8_000n },
        { amountMinor: 8_100n, keptComputedMinor: 8_000n },
      ),
    );
  });

  it("refuses an account that is not there and writes nothing", async () => {
    const before = await everything();
    expect(
      await setOpeningBalance(db, {
        accountId: missingAccount,
        month: "2026-02",
        amountMinor: 1n,
        currency: "PLN",
      }),
    ).toEqual({ ok: false, reason: "account_not_found" });
    expect(await everything()).toEqual(before);
  });

  it("refuses an amount read in a currency the account no longer has and writes nothing", async () => {
    const { account } = await accountWithChain();
    const before = await everything();
    expect(
      await setOpeningBalance(db, {
        accountId: account,
        month: "2026-02",
        amountMinor: 7_500n,
        currency: "EUR",
      }),
    ).toEqual({ ok: false, reason: "currency_changed" });
    expect(await everything()).toEqual(before);
  });

  it("writes no balance when the history entry cannot be inserted", async () => {
    const { account } = await accountWithChain();
    await store(account, "2026-02", { amountMinor: 7_000n, keptComputedMinor: 8_000n });
    const before = await everything();

    await pool.query(`
      CREATE FUNCTION fail_history_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'injected history failure';
      END
      $$`);
    await pool.query(`
      CREATE TRIGGER fail_history_insert BEFORE INSERT ON history_entries
      FOR EACH STATEMENT EXECUTE FUNCTION fail_history_insert()`);
    try {
      await expect(
        setOpeningBalance(db, {
          accountId: account,
          month: "2026-02",
          amountMinor: 1n,
          currency: "PLN",
        }),
      ).rejects.toThrow();
      await expect(
        setOpeningBalance(db, {
          accountId: account,
          month: "2026-03",
          amountMinor: 1n,
          currency: "PLN",
        }),
      ).rejects.toThrow();
      await expect(
        acceptComputedBalance(db, {
          accountId: account,
          month: "2026-02",
          expectedComputedMinor: 8_000n,
        }),
      ).rejects.toThrow();
      await expect(deleteOpeningBalance(db, { accountId: account, month: "2026-02" })).rejects.toThrow();
      expect(await everything()).toEqual(before);
    } finally {
      await pool.query("DROP TRIGGER fail_history_insert ON history_entries");
      await pool.query("DROP FUNCTION fail_history_insert()");
    }
  });
});

describe("acceptComputedBalance", () => {
  it("takes the computed balance as one entered by hand, with nothing remembered", async () => {
    const { account } = await accountWithChain();
    await store(account, "2026-02", { amountMinor: 7_000n, source: "migrated", keptComputedMinor: 7_900n });
    expect(await unresolved("2026-02")).toBe(1);

    expect(
      await acceptComputedBalance(db, {
        accountId: account,
        month: "2026-02",
        expectedComputedMinor: 8_000n,
      }),
    ).toEqual({ ok: true, outcome: "saved" });

    expect(await storedOf(account, "2026-02")).toMatchObject({
      amountMinor: 8_000n,
      source: "manual",
      keptComputedMinor: null,
    });
    expect(await rowOf(account, "2026-02")).toMatchObject({ difference: 0n });
    expect(await unresolved("2026-02")).toBe(0);
    expect(await historyOf()).toEqual([
      entry(
        "opening_balance_computed_accepted",
        account,
        { amountMinor: 7_000n, source: "migrated", keptComputedMinor: 7_900n },
        { amountMinor: 8_000n },
      ),
    ]);
  });

  it("refuses a computed balance that changed since the page was shown, writing nothing", async () => {
    const { account, transaction } = await accountWithChain();
    await store(account, "2026-02", { amountMinor: 7_000n });
    // The page showed 8 000; then the transaction changed.
    await db
      .update(transactions)
      .set({ amountMinor: -2_100n })
      .where(eq(transactions.id, transaction));
    const before = await everything();

    const input = { accountId: account, month: "2026-02", expectedComputedMinor: 8_000n };
    expect(await acceptComputedBalance(db, input)).toEqual({ ok: false, reason: "stale" });
    expect(await keepStoredBalance(db, input)).toEqual({ ok: false, reason: "stale" });
    expect(await everything()).toEqual(before);
  });

  it("refuses a month without a stored balance, without a computed one and an unknown account", async () => {
    const { account } = await accountWithChain();
    const before = await everything();

    for (const write of [acceptComputedBalance, keepStoredBalance]) {
      expect(
        await write(db, { accountId: account, month: "2026-02", expectedComputedMinor: 8_000n }),
      ).toEqual({ ok: false, reason: "no_stored_balance" });
      expect(
        await write(db, { accountId: account, month: "2026-01", expectedComputedMinor: 0n }),
      ).toEqual({ ok: false, reason: "no_computed_balance" });
      expect(
        await write(db, {
          accountId: missingAccount,
          month: "2026-02",
          expectedComputedMinor: 0n,
        }),
      ).toEqual({ ok: false, reason: "account_not_found" });
    }
    expect(await everything()).toEqual(before);
  });

  it("writes nothing when the stored balance already is the computed one with nothing remembered", async () => {
    const { account } = await accountWithChain();
    await store(account, "2026-02", { amountMinor: 8_000n });
    const before = await everything();

    expect(
      await acceptComputedBalance(db, {
        accountId: account,
        month: "2026-02",
        expectedComputedMinor: 8_000n,
      }),
    ).toEqual({ ok: true, outcome: "unchanged" });
    expect(await everything()).toEqual(before);
  });
});

describe("keepStoredBalance", () => {
  it("remembers only the computed balance with a migrated balance, which stays migrated", async () => {
    const { account, transaction } = await accountWithChain();
    await store(account, "2026-02", { amountMinor: 7_000n, source: "migrated", keptComputedMinor: 7_900n });

    expect(
      await keepStoredBalance(db, {
        accountId: account,
        month: "2026-02",
        expectedComputedMinor: 8_000n,
      }),
    ).toEqual({ ok: true, outcome: "saved" });

    expect(await storedOf(account, "2026-02")).toMatchObject({
      amountMinor: 7_000n,
      source: "migrated",
      keptComputedMinor: 8_000n,
    });
    expect(await rowOf(account, "2026-02")).toMatchObject({
      difference: -1_000n,
      differenceKept: true,
    });
    expect(await unresolved("2026-02")).toBe(0);
    expect(await historyOf()).toEqual([
      entry(
        "opening_balance_difference_kept",
        account,
        { amountMinor: 7_000n, source: "migrated", keptComputedMinor: 7_900n },
        { amountMinor: 7_000n, source: "migrated", keptComputedMinor: 8_000n },
      ),
    ]);

    // A later change of an older transaction brings the difference back.
    await db
      .update(transactions)
      .set({ amountMinor: -1_000n })
      .where(eq(transactions.id, transaction));
    expect(await unresolved("2026-02")).toBe(1);
  });

  it("writes nothing for a difference already kept at this computed balance", async () => {
    const { account } = await accountWithChain();
    await store(account, "2026-02", { amountMinor: 7_000n, keptComputedMinor: 8_000n });
    const before = await everything();

    expect(
      await keepStoredBalance(db, {
        accountId: account,
        month: "2026-02",
        expectedComputedMinor: 8_000n,
      }),
    ).toEqual({ ok: true, outcome: "unchanged" });
    expect(await everything()).toEqual(before);
  });
});

describe("deleteOpeningBalance", () => {
  it("deletes a balance entered by hand: the month is computed again and later ones from the earlier anchor", async () => {
    const { account } = await accountWithChain();
    await setOpeningBalance(db, {
      accountId: account,
      month: "2026-02",
      amountMinor: 5_000n,
      currency: "PLN",
    });
    await book(account, "2026-02-10", -300n);
    expect(await rowOf(account, "2026-03")).toMatchObject({
      amountMinor: 4_700n,
      computed: { fromMonth: "2026-02" },
    });

    expect(await deleteOpeningBalance(db, { accountId: account, month: "2026-02" })).toEqual({
      ok: true,
      outcome: "saved",
    });

    expect(await storedOf(account, "2026-02")).toBeUndefined();
    expect(await rowOf(account, "2026-02")).toMatchObject({
      status: "computed",
      amountMinor: 8_000n,
      computed: { fromMonth: "2026-01" },
    });
    expect(await rowOf(account, "2026-03")).toMatchObject({
      amountMinor: 7_700n,
      computed: { fromMonth: "2026-01" },
    });
    expect((await historyOf())[1]).toEqual(
      entry(
        "opening_balance_deleted",
        account,
        { amountMinor: 5_000n, keptComputedMinor: 8_000n },
        null,
      ),
    );
  });

  it("leaves a month without an earlier balance with none", async () => {
    const account = await insertAccount(db);
    await setOpeningBalance(db, {
      accountId: account,
      month: "2026-02",
      amountMinor: 100n,
      currency: "PLN",
    });

    await deleteOpeningBalance(db, { accountId: account, month: "2026-02" });

    expect(await rowOf(account, "2026-02")).toMatchObject({ status: "missing", amountMinor: null });
  });

  it("refuses a migrated balance nobody corrected and a month without a stored balance", async () => {
    const { account } = await accountWithChain();
    const before = await everything();

    expect(await deleteOpeningBalance(db, { accountId: account, month: "2026-01" })).toEqual({
      ok: false,
      reason: "migrated_balance",
    });
    expect(await deleteOpeningBalance(db, { accountId: account, month: "2026-02" })).toEqual({
      ok: false,
      reason: "no_stored_balance",
    });
    expect(
      await deleteOpeningBalance(db, { accountId: missingAccount, month: "2026-02" }),
    ).toEqual({ ok: false, reason: "account_not_found" });
    expect(await everything()).toEqual(before);
  });

  it("deletes a corrected migrated balance and keeps the trace of the migration", async () => {
    const { account } = await accountWithChain();
    await db.insert(legacyOpeningBalanceSources).values({
      legacyId: LegacyBalanceSnapshotIdSchema.parse("6f1c2a7e-0d3b-4c8a-9e21-3b5d7f9a1c01"),
      accountId: account,
      monthStart: "2026-01-01",
      legacyAccountId: LegacyAccountIdSchema.parse("6f1c2a7e-0d3b-4c8a-9e21-3b5d7f9a1c02"),
      amountMinor: 10_000n,
    });
    await setOpeningBalance(db, {
      accountId: account,
      month: "2026-01",
      amountMinor: 9_000n,
      currency: "PLN",
    });

    expect(await deleteOpeningBalance(db, { accountId: account, month: "2026-01" })).toEqual({
      ok: true,
      outcome: "saved",
    });

    expect(await storedOf(account, "2026-01")).toBeUndefined();
    expect(await db.select().from(legacyOpeningBalanceSources)).toEqual([
      expect.objectContaining({ accountId: account, monthStart: "2026-01-01", amountMinor: 10_000n }),
    ]);
    expect((await historyOf()).map((item) => item.kind)).toEqual([
      "opening_balance_set",
      "opening_balance_deleted",
    ]);
  });
});
