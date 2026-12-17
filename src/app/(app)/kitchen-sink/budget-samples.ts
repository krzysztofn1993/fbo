// Made-up budgets of a month for the kitchen sink, on the made-up category
// tree of the page (`sampleTree` in page.tsx, whose IDs `categoryId` repeats):
// a plan with execution on both sides, an overrun, an item planned from
// history with a class other than standard, execution outside the plan (also
// on a root next to its subcategories), and the items to fix: one in a
// transfer, one without the label its category needs. Then a month without a
// plan whose execution is all outside it, its income booked on a root alone (a
// group without a header, so without a fold), and the transactions of a month
// that are not approved. Last, for the editor of the plan: the labels its
// label fields suggest, a draft refused at two fields, and the answer to a
// save from a plan changed meanwhile. And the same month with fixed items:
// occurrences in lines planned by hand too, a line planned by a fixed item
// alone, a skipped occurrence and one in a category that became a transfer.
// And the execution of the 12 months before March 2026 the suggestions of the
// editor are worked out from, per line: steady income, an expense with a
// month of refunds, the labels of a labeled category apart (one of them
// without any), and months without execution; a draft after "Zastosuj do
// wszystkich" with its report. Last, the
// opening balances of the pool above the plan: every account with one, an
// account without one, a difference that waits for a decision, balances too
// low for the plan (what is left to share out below zero), and no account.
// And the forms of the balances in the pool, one account in each state, with
// the made-up states of its forms.

import type { PlanSeed } from "@/components/budget/budget-editor";
import type { ApplyAllReport } from "@/lib/budget/apply-suggestions";
import type { OpeningBalancePreviews } from "@/components/budget/opening-balance-form";
import type { BudgetPending } from "@/components/budget/budget-view";
import {
  type BudgetPlanActionState,
  budgetPlanErrorState,
  budgetPlanInvalidState,
} from "@/lib/budget/budget-action-state";
import type { BudgetFixedOccurrence, BudgetLine, MonthBudget } from "@/lib/budget/month-budget";
import { balanceErrorState, balanceSavedState } from "@/lib/balances/balance-action-state";
import type { CategoryHistory } from "@/lib/budget/suggestion-history";
import { suggestionLineKey } from "@/lib/budget/suggestions";
import type {
  OpeningBalanceRow,
  OpeningBalanceStatus,
  OpeningBalancesSummary,
} from "@/lib/balances/opening-balances";
import { addMonths } from "@/lib/reporting/month";
import {
  AccountIdSchema,
  BudgetIdSchema,
  BudgetItemIdSchema,
  type CategoryId,
  CategoryIdSchema,
} from "@/lib/ids";

import { sampleFixedItemId } from "./fixed-item-samples";

/** The IDs of `sampleTree` in page.tsx. */
const categoryId = (n: number): CategoryId =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`);

const itemId = (n: number) =>
  BudgetItemIdSchema.parse(`01900000-0000-7000-8000-0000000007${String(n).padStart(2, "0")}`);

type SampleLine = {
  category: number;
  root: number;
  kind: BudgetLine["categoryKind"];
  label?: string;
  /** Null for execution outside the plan. */
  planned: bigint | null;
  executed: bigint;
  item?: Partial<NonNullable<BudgetLine["item"]>>;
  problem?: BudgetLine["itemProblem"];
  /** Occurrences of fixed items: the number of the item, its name, due date, amount and state. */
  fixed?: [number, string, string, bigint, BudgetFixedOccurrence["status"]][];
};

let itemNumber = 0;

function line({
  category,
  root,
  kind,
  label,
  planned,
  executed,
  item,
  problem = null,
  fixed = [],
}: SampleLine): BudgetLine {
  const fixedOccurrences = fixed.map(
    ([number, name, dueDate, amountMinor, status]): BudgetFixedOccurrence => ({
      itemId: sampleFixedItemId(number),
      name,
      dueDate,
      amountMinor,
      status,
    }),
  );
  itemNumber += 1;
  return {
    categoryId: categoryId(category),
    rootCategoryId: categoryId(root),
    categoryKind: kind,
    labelKey: label === undefined ? null : label.toLocaleLowerCase("pl"),
    label: label ?? null,
    item:
      planned === null
        ? null
        : {
            id: itemId(itemNumber),
            label: label ?? null,
            plannedAmountMinor: planned,
            reportingClass: "standard",
            planningMethod: "manual",
            lookbackMonths: null,
            note: null,
            ...item,
          },
    itemProblem: problem,
    plannedManual: planned ?? 0n,
    plannedFixed: fixedOccurrences
      .filter((occurrence) => occurrence.status !== "skipped")
      .reduce((sum, occurrence) => sum + occurrence.amountMinor, 0n),
    fixedOccurrences,
    executed,
  };
}

export const sampleBudget: MonthBudget = {
  budget: {
    id: BudgetIdSchema.parse("01900000-0000-7000-8000-000000000801"),
    version: "1772300000000000",
  },
  lines: [
    // Income: planned below the execution, and a refund not received yet.
    line({ category: 6, root: 5, kind: "income", planned: 800000n, executed: 850000n }),
    line({
      category: 7,
      root: 7,
      kind: "income",
      label: "Subskrypcja 1",
      planned: 5000n,
      executed: 0n,
    }),
    // Expense: a subcategory planned from history, with a class; a part on its root.
    line({
      category: 2,
      root: 1,
      kind: "expense",
      planned: 120000n,
      executed: 98400n,
      item: {
        reportingClass: "business_expense",
        planningMethod: "historical_median",
        lookbackMonths: 12,
      },
    }),
    line({ category: 1, root: 1, kind: "expense", planned: null, executed: 2500n }),
    // The labeled root: an overrun, a label outside the plan, one not spent yet.
    line({
      category: 4,
      root: 4,
      kind: "expense",
      label: "Etykieta 1",
      planned: 100000n,
      executed: 123456n,
    }),
    line({
      category: 4,
      root: 4,
      kind: "expense",
      label: "Paliwo",
      planned: null,
      executed: 30000n,
    }),
    line({
      category: 4,
      root: 4,
      kind: "expense",
      label: "Etykieta 2",
      planned: 15000n,
      executed: 0n,
    }),
    // To fix: a transfer since a change of its kind, and a missing label.
    line({
      category: 3,
      root: 1,
      kind: "transfer",
      planned: 20000n,
      executed: 0n,
      problem: "category-not-plannable",
    }),
    line({
      category: 4,
      root: 4,
      kind: "expense",
      planned: 10000n,
      executed: 0n,
      problem: "label-required",
    }),
  ],
};

/** The month of `sampleBudget` with fixed items, on the day of `SAMPLE_FIXED_TODAY`. */
export const sampleBudgetWithFixed: MonthBudget = {
  budget: sampleBudget.budget,
  lines: [
    line({
      category: 6,
      root: 5,
      kind: "income",
      planned: null,
      executed: 850000n,
      fixed: [[2, "Wynagrodzenie testowe", "2026-03-10", 800000n, "matched"]],
    }),
    line({
      category: 2,
      root: 1,
      kind: "expense",
      planned: 20000n,
      executed: 158400n,
      fixed: [
        [1, "Czynsz testowy", "2026-03-01", 150000n, "overdue"],
        [3, "Abonament testowy", "2026-03-05", 4900n, "skipped"],
      ],
    }),
    line({ category: 1, root: 1, kind: "expense", planned: null, executed: 2500n }),
    line({
      category: 4,
      root: 4,
      kind: "expense",
      label: "Etykieta 1",
      planned: 100000n,
      executed: 23456n,
    }),
    line({
      category: 4,
      root: 4,
      kind: "expense",
      label: "Subskrypcja",
      planned: null,
      executed: 0n,
      fixed: [[4, "Subskrypcja", "2026-03-28", 5900n, "expected"]],
    }),
    line({
      category: 3,
      root: 1,
      kind: "transfer",
      planned: null,
      executed: 0n,
      problem: "category-not-plannable",
      fixed: [[5, "Pozycja w przelewie", "2026-03-15", 30000n, "expected"]],
    }),
  ],
};

/**
 * A month without a plan: its execution is all outside the plan, its income on
 * the root "Kategoria C" alone, a group of one row without a header.
 */
export const sampleBudgetWithoutPlan: MonthBudget = {
  budget: null,
  lines: [
    line({ category: 5, root: 5, kind: "income", planned: null, executed: 800000n }),
    line({ category: 2, root: 1, kind: "expense", planned: null, executed: 45000n }),
  ],
};

export const sampleBudgetEmpty: MonthBudget = { budget: null, lines: [] };

export const sampleBudgetPending: BudgetPending = {
  needsReviewCount: 1,
  unclassifiedCount: 2,
  pendingAmountMinor: 248800n,
};

export const sampleBudgetUnclassified: BudgetPending = {
  needsReviewCount: 0,
  unclassifiedCount: 1,
  pendingAmountMinor: -600n,
};

export const sampleBudgetNothingPending: BudgetPending = {
  needsReviewCount: 0,
  unclassifiedCount: 0,
  pendingAmountMinor: 0n,
};

/** The labels the label fields of the editor suggest, by category of `sampleTree`. */
export const sampleBudgetLabels: ReadonlyMap<CategoryId, readonly string[]> = new Map([
  [categoryId(4), ["Etykieta 1", "Paliwo", "Etykieta 2"]],
  [categoryId(7), ["Subskrypcja 1"]],
]);

/**
 * A draft of the editor refused by the save: an amount with too many decimal
 * places and a labeled item still without its label, each at its field.
 */
export const sampleRefusedDraft: PlanSeed[] = [
  {
    section: "income",
    categoryId: categoryId(6),
    label: "",
    amount: "8000,00",
    reportingClass: "standard",
    planningMethod: "manual",
    lookbackMonths: null,
    note: "",
  },
  {
    section: "expense",
    categoryId: categoryId(2),
    label: "",
    amount: "1 200,555",
    reportingClass: "business_expense",
    planningMethod: "manual",
    lookbackMonths: null,
    note: "Notatka 1",
  },
  {
    section: "expense",
    categoryId: categoryId(4),
    label: "",
    amount: "150,00",
    reportingClass: "standard",
    planningMethod: "manual",
    lookbackMonths: null,
    note: "",
  },
];

export const sampleRefusedDraftState: BudgetPlanActionState = budgetPlanInvalidState(
  [
    { index: 1, field: "amount", reason: "amount-too-precise" },
    { index: 2, field: "label", reason: "label-required" },
  ],
  "PLN",
);

export const sampleStaleState: BudgetPlanActionState = budgetPlanErrorState("stale");

/**
 * The execution of the 12 months before March 2026 by line, oldest first:
 * income of "Kategoria C / Podkategoria 2" every month, an expense of
 * "Kategoria A / Podkategoria 1" with a month of refunds above its spending
 * and months without any, and the labeled "Kategoria B" per label: "Etykieta
 * 1" and "Paliwo" with history, "Etykieta 2" without any. "Zwroty /
 * Subskrypcja 1" has none either.
 */
export const sampleBudgetHistory: CategoryHistory = {
  months: Array.from({ length: 12 }, (_, index) => addMonths("2026-03", index - 12)),
  byLine: new Map([
    [
      suggestionLineKey(categoryId(6), null),
      [
        780000n, 780000n, 800000n, 800000n, 800000n, 820000n, 820000n, 850000n, 850000n, 850000n,
        850000n, 900000n,
      ],
    ],
    [
      suggestionLineKey(categoryId(2), null),
      [
        0n, 0n, 0n, 0n, 0n, -3000n, 152000n, 168500n, 149900n, 171250n, 160000n, 158400n,
      ],
    ],
    [
      suggestionLineKey(categoryId(4), "etykieta 1"),
      [
        60000n, 80000n, 65000n, 90000n, 0n, 75000n, 68000n, 100000n, 71000n, 69500n, 110000n,
        93456n,
      ],
    ],
    [
      suggestionLineKey(categoryId(4), "paliwo"),
      [
        30000n, 30000n, 30000n, 30000n, 0n, 30000n, 30000n, 30000n, 30000n, 30000n, 30000n, 30000n,
      ],
    ],
  ]),
};

/**
 * The draft of `sampleBudgetWithFixed` after "Zastosuj do wszystkich" with an
 * average of 3 months: "Kategoria A / Podkategoria 1" took 1 632,17 zł of
 * history minus 1 500,00 zł of fixed items, "Kategoria B / Etykieta 1" took
 * its own history, without the fixed item of the label "Subskrypcja"; the
 * label "Etykieta 2" has no history and the last item no label yet, so both
 * kept their amounts (`sampleAppliedReport`).
 */
export const sampleAppliedDraft: PlanSeed[] = [
  {
    section: "expense",
    categoryId: categoryId(2),
    label: "",
    amount: "132,17",
    reportingClass: "standard",
    planningMethod: "historical_average",
    lookbackMonths: 3,
    note: "",
  },
  {
    section: "expense",
    categoryId: categoryId(4),
    label: "Etykieta 1",
    amount: "909,85",
    reportingClass: "standard",
    planningMethod: "historical_average",
    lookbackMonths: 3,
    note: "",
  },
  {
    section: "expense",
    categoryId: categoryId(4),
    label: "Etykieta 2",
    amount: "150,00",
    reportingClass: "standard",
    planningMethod: "manual",
    lookbackMonths: null,
    note: "",
  },
  {
    section: "expense",
    categoryId: categoryId(4),
    label: "",
    amount: "40,00",
    reportingClass: "standard",
    planningMethod: "manual",
    lookbackMonths: null,
    note: "",
  },
];

/** What "Zastosuj do wszystkich" did with `sampleAppliedDraft`. */
export const sampleAppliedReport: ApplyAllReport = {
  changed: 2,
  unchanged: 0,
  skipped: { noHistory: 1, noLabel: 1, noCategory: 0, toFix: 0 },
};

/** The accounts of the made-up accounts of page.tsx, whose IDs this repeats. */
const accountId = (n: number) => AccountIdSchema.parse(`01900000-0000-7000-8000-00000000010${n}`);

/** A balance of the pool; a difference is the stored balance against a computed one. */
function balance(
  n: number,
  name: string,
  status: OpeningBalanceStatus,
  amountMinor: bigint | null,
  difference?: { computed: bigint; kept: boolean },
): OpeningBalanceRow {
  return {
    accountId: accountId(n),
    accountName: name,
    status,
    amountMinor,
    computed:
      status === "computed" && amountMinor !== null
        ? { amountMinor, fromMonth: "2025-01" }
        : difference === undefined
          ? null
          : { amountMinor: difference.computed, fromMonth: "2026-01" },
    difference:
      difference === undefined || amountMinor === null ? null : amountMinor - difference.computed,
    differenceKept: difference?.kept ?? false,
    possibleDuplicateCount: 0,
  };
}

function balances(accounts: OpeningBalanceRow[]): OpeningBalancesSummary {
  return {
    accounts,
    total: accounts.reduce((sum, row) => sum + (row.amountMinor ?? 0n), 0n),
    missingCount: accounts.filter((row) => row.status === "missing").length,
    computedCount: accounts.filter((row) => row.status === "computed").length,
    unresolvedDifferenceCount: accounts.filter(
      (row) => row.difference !== null && row.difference !== 0n && !row.differenceKept,
    ).length,
  };
}

/** Every account with a balance: moved over with a kept difference, computed, and a debt entered by hand. */
export const samplePoolBalances: OpeningBalancesSummary = balances([
  balance(1, "bank 1", "migrated", 975000n, { computed: 971710n, kept: true }),
  balance(4, "Dom", "computed", 122940n),
  balance(6, "Karta kredytowa", "manual", -125000n),
]);

/** An account without a balance on the first day: what is left to share out is unknown. */
export const samplePoolMissingBalances: OpeningBalancesSummary = balances([
  balance(1, "bank 1", "migrated", 975000n),
  balance(5, "Gotówka w portfelu", "missing", null),
  balance(7, "Oszczędności osoby A z długą nazwą, która na telefonie się zawija", "missing", null),
]);

/**
 * The balances of the open editor: an account without a balance, whose field
 * is open in the pool of the draft, so what is left to share out is unknown.
 */
export const samplePoolEditorBalances: OpeningBalancesSummary = balances([
  balance(1, "bank 1", "migrated", 975000n, { computed: 971710n, kept: true }),
  balance(4, "Dom", "computed", 122940n),
  balance(5, "Gotówka w portfelu", "missing", null),
]);

/** A balance entered by hand that differs from the computed one, without a decision. */
export const samplePoolUnresolvedBalances: OpeningBalancesSummary = balances([
  balance(1, "bank 1", "manual", 1600000n, { computed: 1500000n, kept: false }),
  balance(4, "Dom", "computed", 122940n),
]);

/** A debt larger than the balances: with the plan of `sampleBudgetWithFixed`, below zero. */
export const samplePoolNegativeBalances: OpeningBalancesSummary = balances([
  balance(1, "bank 1", "computed", 25000n),
  balance(6, "Karta kredytowa", "manual", -900000n),
]);

/** A currency without accounts. */
export const samplePoolNoAccounts: OpeningBalancesSummary = balances([]);

/**
 * The balances of the pool with their forms, one account in each state:
 * without a balance (its field open), without one and its amount refused,
 * moved over with a kept difference and its correction just saved, computed
 * with possible duplicates in its period, entered by hand with its form open
 * and the question before a deletion, and entered by hand with a difference
 * that waits, its "Przyjmij wyliczone" refused as the computed balance
 * changed.
 */
export const samplePoolFormBalances: OpeningBalancesSummary = balances([
  balance(5, "Gotówka w portfelu", "missing", null),
  balance(3, "Cyfrowe konto", "missing", null),
  balance(1, "bank 1", "migrated", 975000n, { computed: 971710n, kept: true }),
  { ...balance(4, "Dom", "computed", 122940n), possibleDuplicateCount: 2 },
  balance(6, "Karta kredytowa", "manual", -125000n),
  balance(7, "Oszczędności osoby A z długą nazwą, która na telefonie się zawija", "manual", 1200000n, {
    computed: 1150000n,
    kept: false,
  }),
]);

/** The made-up states of the forms of `samplePoolFormBalances`, by account. */
export const samplePoolFormPreviews: OpeningBalancePreviews = {
  editors: {
    [accountId(3)]: { saveState: balanceErrorState("amount-invalid", { amount: "12,34,56" }) },
    [accountId(1)]: { saveState: balanceSavedState("set", "saved") },
    [accountId(6)]: { open: true, confirmingDelete: true },
  },
  decisions: { [accountId(7)]: balanceErrorState("stale") },
};
