// The pool of a month of the budget: what there is to share out over the
// month. It is the opening balance of the accounts of the currency on the
// first day of the month, plus the planned income, minus the planned expense
// ("do rozdzielenia"). The budget page shows it above the plan, and the
// editor of the plan works it out again while typing, from the draft in
// place of the items saved.
//
// The rules:
// - The balances are those of `openingBalances` in the view `all`, so the
//   excluded accounts are already left out. A stored balance counts as it is
//   stored, also with a difference from the computed one that waits for a
//   decision (the month overview counts it the same way); the pool then only
//   counts how many accounts have one.
// - The opening total is known only when every account has a balance: a
//   missing one makes the total, and what is left to share out, unknown
//   (null), never a sum that takes it as 0. The planned income and expense
//   are still worked out.
// - The plan of a line is what was planned by hand plus what the
//   occurrences of fixed items plan. A line with a problem (the group "Do
//   poprawy") counts in no side, as it counts in no sum of a section of the
//   page: the pool is the sum of the section "Wpływy" against the sum of the
//   section "Wydatki".
//
// Pure: takes the balances and the lines, reads nothing. Imports only
// relative `.ts` paths, like the queries it reads the results of.

import type { OpeningBalanceStatus, OpeningBalancesSummary } from "../balances/opening-balances.ts";
import type { AccountId } from "../ids.ts";
import type { BudgetLine } from "./month-budget.ts";

/** What the pool needs of a line of the budget: a line of the month, or one of a draft. */
export type PoolLine = Pick<
  BudgetLine,
  "categoryKind" | "itemProblem" | "plannedManual" | "plannedFixed"
>;

export type PoolAccount = {
  accountId: AccountId;
  name: string;
  status: OpeningBalanceStatus;
  /** Null without a balance. */
  amountMinor: bigint | null;
};

export type BudgetPool = {
  /** The sum of the balances on the first day; null when an account has none. */
  openingTotal: bigint | null;
  /** The accounts without a balance on the first day. */
  missingAccounts: { accountId: AccountId; name: string }[];
  /** Every account of the currency in the view `all`, in the order of the list of accounts. */
  accounts: PoolAccount[];
  /** The accounts whose stored balance differs from the computed one, without a decision. */
  unresolvedDifferenceCount: number;
  plannedIncome: bigint;
  plannedExpense: bigint;
  /** `openingTotal + plannedIncome − plannedExpense`; null when the opening total is unknown. */
  toAllocate: bigint | null;
};

export function budgetPool({
  balances,
  lines,
}: {
  balances: OpeningBalancesSummary;
  lines: readonly PoolLine[];
}): BudgetPool {
  let plannedIncome = 0n;
  let plannedExpense = 0n;
  for (const line of lines) {
    if (line.itemProblem !== null) {
      continue;
    }
    // As the sections of the page: what is not income is expense (a
    // transfer can only hold a plan with a problem).
    const planned = line.plannedManual + line.plannedFixed;
    if (line.categoryKind === "income") {
      plannedIncome += planned;
    } else {
      plannedExpense += planned;
    }
  }
  const openingTotal = balances.missingCount === 0 ? balances.total : null;
  return {
    openingTotal,
    missingAccounts: balances.accounts
      .filter((row) => row.status === "missing")
      .map((row) => ({ accountId: row.accountId, name: row.accountName })),
    accounts: balances.accounts.map((row) => ({
      accountId: row.accountId,
      name: row.accountName,
      status: row.status,
      amountMinor: row.amountMinor,
    })),
    unresolvedDifferenceCount: balances.unresolvedDifferenceCount,
    plannedIncome,
    plannedExpense,
    toAllocate: openingTotal === null ? null : openingTotal + plannedIncome - plannedExpense,
  };
}
