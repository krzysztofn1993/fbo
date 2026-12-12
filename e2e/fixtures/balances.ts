// Made-up opening balances that the E2E global setup writes to the `_e2e`
// database, on the accounts of `catalog.ts`. Not taken from any instance.
//
// The global setup writes them in this order, which is the order of the
// months of each account, so a balance whose computed balance is kept
// (`keptComputed: "computed"`, as the migration from the old version leaves a
// balance it moves over) is kept at the balance computed from those before it.
//
// - Every account that a view of PLN or EUR shows has a balance from before
//   the months the other specs open (2025-07…2026-04 and the current month),
//   so their "Wymaga uwagi" has no item about a missing balance. "Dom" has
//   one only in 2025-01, the month "bank 1" has one too: the preview of a
//   merge of "Dom" into "bank 1" sums it.
// - "bank 1" on 1 March 2026, the month of the screenshots, is moved over
//   with a difference from its computed balance that is kept: the section of
//   the balances shows it, "Wymaga uwagi" does not.
// - The balances of "bank 1" after April 2026, in months no other spec
//   opens, are for the decisions in the pool of e2e/opening-balances.spec.ts: a difference
//   to keep (2026-06), one to accept (2026-08) and a balance to delete
//   (2026-10). No stored balance comes after them, so what the tests change
//   moves no difference of another month.

export type FixtureOpeningBalance = {
  /** The name of an account in `catalog.ts`. */
  account: string;
  /** `YYYY-MM`. */
  month: string;
  amountMinor: bigint;
  source: "migrated" | "manual";
  /**
   * The computed balance remembered with the stored one: `"computed"` for the
   * one computed when it is written, a made-up amount for a difference that
   * waits for a decision.
   */
  keptComputed: "computed" | bigint;
};

export const fixtureOpeningBalances: FixtureOpeningBalance[] = [
  {
    account: "Dom",
    month: "2025-01",
    amountMinor: 150000n,
    source: "migrated",
    keptComputed: "computed",
  },
  {
    account: "bank 1",
    month: "2025-01",
    amountMinor: 1000000n,
    source: "migrated",
    keptComputed: "computed",
  },
  // Computed from 2025-01: 10 000,00 zł and the fillers of "bank 1" in
  // January and February 2026, -282,90 zł, so 9 717,10 zł: a difference of
  // 32,90 zł.
  {
    account: "bank 1",
    month: "2026-03",
    amountMinor: 975000n,
    source: "migrated",
    keptComputed: "computed",
  },
  {
    account: "Ćwiczebne konto",
    month: "2026-02",
    amountMinor: 50000n,
    source: "migrated",
    keptComputed: "computed",
  },
  // Computed from 2026-03: 9 750,00 zł and the transactions of "bank 1" in
  // March and April 2026, 6 741,44 zł, so 16 491,44 zł.
  {
    account: "bank 1",
    month: "2026-06",
    amountMinor: 1600000n,
    source: "manual",
    keptComputed: 1500000n,
  },
  // Computed from 2026-06: 16 000,00 zł.
  {
    account: "bank 1",
    month: "2026-08",
    amountMinor: 1700000n,
    source: "manual",
    keptComputed: 1650000n,
  },
  {
    account: "bank 1",
    month: "2026-10",
    amountMinor: 1500000n,
    source: "manual",
    keptComputed: "computed",
  },
];
