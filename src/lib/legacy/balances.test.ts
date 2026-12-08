import { describe, expect, it } from "vitest";

import {
  LegacyAccountIdSchema,
  LegacyBalanceSnapshotIdSchema,
  LegacySourceFileIdSchema,
} from "@/lib/ids";
import type { NewAccount } from "@/lib/legacy/accounts-categories";
import {
  type LegacyBalanceSnapshotRow,
  translateBalances,
} from "@/lib/legacy/balances";

const BANK = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000001");
/** Merged into BANK by the layout file. */
const BANK_MERGED = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000002");
const CASH = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000003");
const NOT_MIGRATED_ACCOUNT = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000009");
const SOURCE_FILE = LegacySourceFileIdSchema.parse("f1000000-0000-4000-8000-000000000001");

function account(key: typeof BANK, legacyIds: (typeof BANK)[], name: string, currency: string): NewAccount {
  return {
    key,
    legacyIds,
    name,
    type: "bank",
    currency,
    reportingScope: "personal",
    person: null,
    createdAt: new Date("2024-01-01T12:00:00Z"),
    updatedAt: new Date("2024-01-01T12:00:00Z"),
  };
}

/** Cash in EUR first, so the order of the plan differs from the order of the old IDs. */
const PLAN = {
  accounts: [
    account(CASH, [CASH], "cash 1", "EUR"),
    account(BANK, [BANK, BANK_MERGED], "Konto wspólne", "PLN"),
  ],
};

const snapshotId = (n: number) =>
  LegacyBalanceSnapshotIdSchema.parse(`b0000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

function snapshot(
  n: number,
  accountId: typeof BANK,
  balanceDate: string,
  balanceMinor: bigint,
  values: Partial<LegacyBalanceSnapshotRow> = {},
): LegacyBalanceSnapshotRow {
  return {
    id: snapshotId(n),
    accountId,
    balanceDate,
    balanceMinor,
    currency: accountId === CASH ? "EUR" : "PLN",
    sourceFileId: SOURCE_FILE,
    sourceSheet: "Arkusz 1",
    sourceCell: `C${n}`,
    ...values,
  };
}

function translate(rows: LegacyBalanceSnapshotRow[]) {
  return translateBalances({ snapshot: { balanceSnapshots: rows }, plan: PLAN });
}

describe("translateBalances", () => {
  it("moves each snapshot of an account that is not merged as one balance with its trace", () => {
    const result = translate([
      snapshot(2, CASH, "2024-04-01", 5_000n, { sourceFileId: null, sourceSheet: null, sourceCell: null }),
      snapshot(1, CASH, "2024-03-01", -1_250n),
    ]);

    expect(result).toEqual({
      ok: true,
      balances: [
        {
          accountKey: CASH,
          monthStart: "2024-03-01",
          amountMinor: -1_250n,
          sources: [
            {
              legacyId: snapshotId(1),
              legacyAccountId: CASH,
              amountMinor: -1_250n,
              legacySourceFileId: SOURCE_FILE,
              sourceSheet: "Arkusz 1",
              sourceCell: "C1",
            },
          ],
        },
        {
          accountKey: CASH,
          monthStart: "2024-04-01",
          amountMinor: 5_000n,
          sources: [
            {
              legacyId: snapshotId(2),
              legacyAccountId: CASH,
              amountMinor: 5_000n,
              legacySourceFileId: null,
              sourceSheet: null,
              sourceCell: null,
            },
          ],
        },
      ],
      report: {
        migrated: 2,
        accounts: 1,
        months: { from: "2024-03", to: "2024-04" },
        skippedPartialMerges: [],
      },
    });
  });

  it("adds up the snapshots of merged accounts on one day, keeping each as a trace", () => {
    const result = translate([
      snapshot(1, BANK, "2024-03-01", 10_000n),
      snapshot(2, BANK_MERGED, "2024-03-01", 2_500n),
    ]);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.balances).toHaveLength(1);
    expect(result.balances[0]).toMatchObject({
      accountKey: BANK,
      monthStart: "2024-03-01",
      amountMinor: 12_500n,
    });
    expect(result.balances[0].sources.map((source) => [source.legacyId, source.legacyAccountId])).toEqual([
      [snapshotId(1), BANK],
      [snapshotId(2), BANK_MERGED],
    ]);
  });

  it("skips a day on which only some of the merged accounts have a snapshot and names the account and months", () => {
    const result = translate([
      snapshot(1, BANK, "2024-03-01", 10_000n),
      snapshot(2, BANK_MERGED, "2024-03-01", 2_500n),
      snapshot(3, BANK, "2024-05-01", 9_000n),
      snapshot(4, BANK_MERGED, "2024-04-01", 3_000n),
      snapshot(5, CASH, "2024-04-01", 700n),
    ]);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    // In the order of the plan: cash first, then the merged account.
    expect(result.balances.map((balance) => [balance.accountKey, balance.monthStart])).toEqual([
      [CASH, "2024-04-01"],
      [BANK, "2024-03-01"],
    ]);
    expect(result.report).toEqual({
      migrated: 2,
      accounts: 2,
      months: { from: "2024-03", to: "2024-04" },
      skippedPartialMerges: [{ account: "Konto wspólne", months: ["2024-04", "2024-05"] }],
    });
    // Names and months only, never an amount.
    const reported = JSON.stringify(result.report);
    for (const amount of ["9000", "3000"]) {
      expect(reported).not.toContain(amount);
    }
  });

  it("gives an empty report without snapshots", () => {
    expect(translate([])).toEqual({
      ok: true,
      balances: [],
      report: { migrated: 0, accounts: 0, months: null, skippedPartialMerges: [] },
    });
  });

  it("reports every snapshot that breaks a rule by its old ID and field, never its amount", () => {
    const result = translate([
      snapshot(1, BANK, "2024-03-15", 123_456n),
      snapshot(2, CASH, "2024-03-01", 234_567n, { currency: "PLN" }),
      snapshot(3, NOT_MIGRATED_ACCOUNT, "2024-03-01", 345_678n),
      snapshot(4, BANK_MERGED, "2024-04-01", 456_789n),
      snapshot(5, BANK_MERGED, "2024-04-01", 567_890n),
      // The same day on two merged old accounts is no problem.
      snapshot(6, BANK, "2024-04-01", 678_901n),
    ]);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.problems).toEqual([
      `Balance snapshot (old ID ${snapshotId(1)}), field "balance_date": 2024-03-15 is not the first day of a month.`,
      `Balance snapshot (old ID ${snapshotId(2)}), field "currency": it is in PLN, but its account is in EUR.`,
      `Balance snapshot (old ID ${snapshotId(3)}), field "account_id": account ${NOT_MIGRATED_ACCOUNT} is not migrated.`,
      `Balance snapshot (old ID ${snapshotId(5)}), field "balance_date": balance snapshot (old ID ${snapshotId(4)}) is of the same old account on the same day 2024-04-01.`,
    ]);
    const text = result.problems.join("\n");
    for (const amount of ["123456", "234567", "345678", "456789", "567890", "678901"]) {
      expect(text).not.toContain(amount);
    }
  });

  it("does not depend on the order of the snapshots", () => {
    const rows = [
      snapshot(1, BANK, "2024-03-01", 10_000n),
      snapshot(2, BANK_MERGED, "2024-03-01", 2_500n),
      snapshot(3, CASH, "2024-02-01", 700n),
      snapshot(4, CASH, "2024-01-01", 600n),
    ];
    expect(translate([...rows].reverse())).toEqual(translate(rows));
  });
});
