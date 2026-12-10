import { describe, expect, it } from "vitest";

import type {
  OpeningBalanceRow,
  OpeningBalanceStatus,
  OpeningBalancesSummary,
} from "@/lib/balances/opening-balances";
import { budgetPool, type PoolLine } from "@/lib/budget/pool";
import { AccountIdSchema } from "@/lib/ids";

// The pool of a month on made-up balances and lines, amounts in minor units.

const accountId = (n: number) =>
  AccountIdSchema.parse(`01900000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`);

function balance(
  n: number,
  name: string,
  status: OpeningBalanceStatus,
  amountMinor: bigint | null,
  difference: { computed: bigint; kept: boolean } | null = null,
): OpeningBalanceRow {
  return {
    accountId: accountId(n),
    accountName: name,
    status,
    amountMinor,
    computed:
      status === "computed" && amountMinor !== null
        ? { amountMinor, fromMonth: "2026-01" }
        : difference === null
          ? null
          : { amountMinor: difference.computed, fromMonth: "2026-01" },
    difference:
      difference === null || amountMinor === null ? null : amountMinor - difference.computed,
    differenceKept: difference?.kept ?? false,
    possibleDuplicateCount: 0,
  };
}

/** A summary as `openingBalances` gives it: a missing balance counts as 0 in `total`. */
function summary(
  accounts: OpeningBalanceRow[],
  unresolvedDifferenceCount = 0,
): OpeningBalancesSummary {
  return {
    accounts,
    total: accounts.reduce((sum, row) => sum + (row.amountMinor ?? 0n), 0n),
    missingCount: accounts.filter((row) => row.status === "missing").length,
    computedCount: accounts.filter((row) => row.status === "computed").length,
    unresolvedDifferenceCount,
  };
}

function line(
  categoryKind: PoolLine["categoryKind"],
  plannedManual: bigint,
  plannedFixed = 0n,
  itemProblem: PoolLine["itemProblem"] = null,
): PoolLine {
  return { categoryKind, itemProblem, plannedManual, plannedFixed };
}

const lines: PoolLine[] = [
  line("income", 800000n),
  line("income", 0n, 50000n),
  line("expense", 120000n, 30000n),
  line("expense", 25000n),
  // Execution outside the plan plans nothing.
  line("expense", 0n),
];

describe("budgetPool", () => {
  it("adds the planned income to the balances and takes the planned expense away", () => {
    const pool = budgetPool({
      balances: summary([
        balance(1, "bank 1", "migrated", 500000n),
        balance(2, "Dom", "manual", 20000n),
      ]),
      lines,
    });
    expect(pool).toEqual({
      openingTotal: 520000n,
      missingAccounts: [],
      accounts: [
        { accountId: accountId(1), name: "bank 1", status: "migrated", amountMinor: 500000n },
        { accountId: accountId(2), name: "Dom", status: "manual", amountMinor: 20000n },
      ],
      unresolvedDifferenceCount: 0,
      plannedIncome: 850000n,
      plannedExpense: 175000n,
      // 5 200,00 + 8 500,00 − 1 750,00
      toAllocate: 1195000n,
    });
  });

  it("counts a computed balance like a stored one", () => {
    const pool = budgetPool({
      balances: summary([
        balance(1, "bank 1", "computed", 300000n),
        balance(2, "Dom", "manual", -10000n),
      ]),
      lines,
    });
    expect(pool.openingTotal).toBe(290000n);
    expect(pool.accounts.map((account) => account.status)).toEqual(["computed", "manual"]);
    expect(pool.toAllocate).toBe(290000n + 850000n - 175000n);
  });

  it("leaves the total unknown when an account has no balance, and still plans", () => {
    const pool = budgetPool({
      balances: summary([
        balance(1, "bank 1", "migrated", 500000n),
        balance(2, "Dom", "missing", null),
        balance(3, "Konto 3", "missing", null),
      ]),
      lines,
    });
    // `total` of the summary counts the missing balances as 0; the pool does not.
    expect(pool.openingTotal).toBeNull();
    expect(pool.toAllocate).toBeNull();
    expect(pool.missingAccounts).toEqual([
      { accountId: accountId(2), name: "Dom" },
      { accountId: accountId(3), name: "Konto 3" },
    ]);
    expect(pool.plannedIncome).toBe(850000n);
    expect(pool.plannedExpense).toBe(175000n);
  });

  it("counts from the stored balance of an unresolved difference and says how many there are", () => {
    const pool = budgetPool({
      balances: summary(
        [
          balance(1, "bank 1", "manual", 1600000n, { computed: 1500000n, kept: false }),
          balance(2, "Dom", "migrated", 100000n, { computed: 90000n, kept: true }),
        ],
        1,
      ),
      lines: [],
    });
    expect(pool.unresolvedDifferenceCount).toBe(1);
    expect(pool.openingTotal).toBe(1700000n);
    expect(pool.toAllocate).toBe(1700000n);
  });

  it("goes below zero when the planned expense is more than the balances and the income", () => {
    const pool = budgetPool({
      balances: summary([balance(1, "bank 1", "migrated", 10000n)]),
      lines: [line("income", 5000n), line("expense", 40000n, 2500n)],
    });
    expect(pool.toAllocate).toBe(10000n + 5000n - 42500n);
    expect(pool.toAllocate).toBeLessThan(0n);
  });

  it("leaves the items to fix out of both sides, as the sums of the sections do", () => {
    const pool = budgetPool({
      balances: summary([balance(1, "bank 1", "migrated", 0n)]),
      lines: [
        line("transfer", 70000n, 0n, "category-not-plannable"),
        line("expense", 30000n, 0n, "label-required"),
        line("income", 0n, 20000n, "category-not-plannable"),
        line("expense", 10000n),
      ],
    });
    expect(pool.plannedIncome).toBe(0n);
    expect(pool.plannedExpense).toBe(10000n);
    expect(pool.toAllocate).toBe(-10000n);
  });

  it("has a total of 0 without accounts", () => {
    const pool = budgetPool({ balances: summary([]), lines: [line("income", 1000n)] });
    expect(pool.accounts).toEqual([]);
    expect(pool.openingTotal).toBe(0n);
    expect(pool.toAllocate).toBe(1000n);
  });
});
