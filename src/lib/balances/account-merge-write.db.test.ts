import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { mergeOpeningBalances } from "@/lib/balances/account-merge-write";
import { isUnresolved, openingBalances } from "@/lib/balances/opening-balances";
import { mergeAccounts } from "@/lib/catalog/account-merge-write";
import { previewAccountMerge } from "@/lib/catalog/merge-queries";
import {
  accounts,
  legacyOpeningBalanceSources,
  openingBalances as storedBalances,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount } from "@/lib/db/test-rows";
import { type AccountId, LegacyAccountIdSchema, LegacyBalanceSnapshotIdSchema } from "@/lib/ids";

// The stored opening balances in a merge of accounts, through the merge itself
// (`mergeAccounts`), which calls `mergeOpeningBalances` by the registry of
// references. Made-up accounts and amounts only.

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

/** Stores the opening balance of `accountId` on the first day of `month` (`YYYY-MM`). */
async function store(accountId: AccountId, month: string, balance: Stored): Promise<void> {
  await db.insert(storedBalances).values({
    accountId,
    monthStart: `${month}-01`,
    amountMinor: balance.amountMinor,
    source: balance.source ?? "manual",
    keptComputedMinor: balance.keptComputedMinor ?? null,
  });
}

/** Books a transaction of `amountMinor` on the account. */
async function book(accountId: AccountId, bookingDate: string, amountMinor: bigint) {
  await db
    .insert(transactions)
    .values({ accountId, bookingDate, amountMinor, origin: "legacy_migration" });
}

const updatedAtMicros = sql<string>`(extract(epoch from ${storedBalances.updatedAt}) * 1000000)::bigint::text`;

/** The stored balances of the account by month, with `updated_at` in microseconds. */
async function balancesOf(accountId: AccountId) {
  return db
    .select({
      monthStart: storedBalances.monthStart,
      amountMinor: storedBalances.amountMinor,
      source: storedBalances.source,
      keptComputedMinor: storedBalances.keptComputedMinor,
      updatedAt: updatedAtMicros,
    })
    .from(storedBalances)
    .where(eq(storedBalances.accountId, accountId))
    .orderBy(asc(storedBalances.monthStart));
}

/** Merges `sourceId` into `targetId` with the numbers of its preview; throws on a refusal. */
async function merge(sourceId: AccountId, targetId: AccountId) {
  const preview = await previewAccountMerge(db, sourceId, targetId);
  if (!preview.ok) {
    throw new Error(`The preview refused: ${preview.reason}`);
  }
  const result = await mergeAccounts(db, { sourceId, targetId, expected: preview.counts });
  if (!result.ok) {
    throw new Error(`The merge refused: ${result.reason}`);
  }
  return preview.counts;
}

/** The row of `accountId` among the personal PLN balances of `month`. */
async function rowOf(accountId: AccountId, month: string) {
  const summary = await openingBalances(db, { month, currency: "PLN", view: "personal" });
  return summary.accounts.find((row) => row.accountId === accountId);
}

describe("mergeOpeningBalances", () => {
  it("sums the balances of a month both accounts have, moved over only when both were", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    await store(target, "2026-01", { amountMinor: 1_000n, source: "migrated", keptComputedMinor: 900n });
    await store(source, "2026-01", { amountMinor: 250n, source: "migrated", keptComputedMinor: 200n });
    await store(target, "2026-02", { amountMinor: 1_000n, source: "migrated" });
    await store(source, "2026-02", { amountMinor: -300n, source: "manual" });
    await store(target, "2026-03", { amountMinor: 1_000n, source: "manual", keptComputedMinor: 5n });
    await store(source, "2026-03", { amountMinor: 400n, source: "migrated" });
    await store(target, "2026-04", { amountMinor: -1_000n, source: "manual" });
    await store(source, "2026-04", { amountMinor: -500n, source: "manual" });
    const before = await balancesOf(target);

    expect(await merge(source, target)).toMatchObject({
      openingBalancesSummed: 4,
      openingBalancesDropped: 0,
    });

    const after = await balancesOf(target);
    expect(
      after.map(({ monthStart, amountMinor, source, keptComputedMinor }) => ({
        monthStart,
        amountMinor,
        source,
        keptComputedMinor,
      })),
    ).toEqual([
      { monthStart: "2026-01-01", amountMinor: 1_250n, source: "migrated", keptComputedMinor: null },
      { monthStart: "2026-02-01", amountMinor: 700n, source: "manual", keptComputedMinor: null },
      { monthStart: "2026-03-01", amountMinor: 1_400n, source: "manual", keptComputedMinor: null },
      { monthStart: "2026-04-01", amountMinor: -1_500n, source: "manual", keptComputedMinor: null },
    ]);
    // Each summed balance is a new version of the balance of the target.
    for (const [index, balance] of after.entries()) {
      expect(BigInt(balance.updatedAt)).toBeGreaterThan(BigInt(before[index].updatedAt));
    }
    expect(await db.select().from(storedBalances)).toHaveLength(4);
  });

  it("deletes a balance of the source alone and leaves one of the target alone as it was", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    const other = await insertAccount(db, { name: "bank 3" });
    await store(source, "2026-05", { amountMinor: 700n, source: "migrated" });
    await store(target, "2026-06", { amountMinor: 900n, source: "migrated", keptComputedMinor: 800n });
    await store(other, "2026-05", { amountMinor: 100n });
    const targetBefore = await balancesOf(target);
    const otherBefore = await balancesOf(other);

    expect(await merge(source, target)).toMatchObject({
      openingBalancesSummed: 0,
      openingBalancesDropped: 1,
    });

    expect(await balancesOf(target)).toEqual(targetBefore);
    expect(await balancesOf(other)).toEqual(otherBefore);
    expect(
      await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, source)),
    ).toEqual([]);
  });

  it("gives the number of balances the target took, leaving none on the source", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    await store(source, "2026-01", { amountMinor: 100n });
    await store(source, "2026-02", { amountMinor: 200n });
    await store(source, "2026-03", { amountMinor: 300n });
    await store(target, "2026-02", { amountMinor: 1_000n });

    expect(
      await db.transaction((tx) => mergeOpeningBalances(tx, { sourceId: source, targetId: target })),
    ).toBe(1);
    expect(await balancesOf(source)).toEqual([]);
    expect((await balancesOf(target)).map((balance) => balance.amountMinor)).toEqual([1_200n]);
  });

  it("brings back a kept difference of a balance of the target alone once the source's transactions count", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    // The target: 10 000 in January, -500 booked: 9 500 computed in February,
    // where 9 000 is stored with the difference kept.
    await store(target, "2026-01", { amountMinor: 10_000n });
    await book(target, "2026-01-10", -500n);
    await store(target, "2026-02", { amountMinor: 9_000n, keptComputedMinor: 9_500n });
    // The source: no balance, -1 000 booked in January.
    await book(source, "2026-01-20", -1_000n);
    expect(await rowOf(target, "2026-02")).toMatchObject({
      status: "manual",
      difference: -500n,
      differenceKept: true,
    });

    await merge(source, target);

    const row = await rowOf(target, "2026-02");
    expect(row).toMatchObject({
      status: "manual",
      amountMinor: 9_000n,
      computed: { amountMinor: 8_500n, fromMonth: "2026-01" },
      difference: 500n,
      differenceKept: false,
    });
    expect(row !== undefined && isUnresolved(row)).toBe(true);
    expect(
      (await openingBalances(db, { month: "2026-02", currency: "PLN", view: "personal" }))
        .unresolvedDifferenceCount,
    ).toBe(1);
  });

  it("moves the trace of migrated balances to the target", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    await store(source, "2026-01", { amountMinor: 300n, source: "migrated" });
    await store(target, "2026-01", { amountMinor: 700n, source: "migrated" });
    const trace = (legacyId: string, accountId: AccountId, amountMinor: bigint) => ({
      legacyId: LegacyBalanceSnapshotIdSchema.parse(legacyId),
      accountId,
      monthStart: "2026-01-01",
      legacyAccountId: LegacyAccountIdSchema.parse(legacyId.replace(/1$/, "2")),
      amountMinor,
      sourceSheet: "arkusz 1",
      sourceCell: "B2",
    });
    await db
      .insert(legacyOpeningBalanceSources)
      .values([
        trace("6f1c2a7e-0d3b-4c8a-9e21-3b5d7f9a1c01", source, 300n),
        trace("6f1c2a7e-0d3b-4c8a-9e21-3b5d7f9a1d01", target, 700n),
      ]);

    await merge(source, target);

    expect(
      await db
        .select({
          accountId: legacyOpeningBalanceSources.accountId,
          amountMinor: legacyOpeningBalanceSources.amountMinor,
        })
        .from(legacyOpeningBalanceSources)
        .orderBy(asc(legacyOpeningBalanceSources.legacyId)),
    ).toEqual([
      { accountId: target, amountMinor: 300n },
      { accountId: target, amountMinor: 700n },
    ]);
    expect(await balancesOf(target)).toMatchObject([
      { monthStart: "2026-01-01", amountMinor: 1_000n, source: "migrated" },
    ]);
  });
});
