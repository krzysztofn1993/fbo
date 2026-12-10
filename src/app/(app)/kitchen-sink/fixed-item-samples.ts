// Made-up fixed items for the kitchen sink, on the made-up category tree of
// the page (`sampleTree` in page.tsx, whose IDs `categoryId` repeats) and its
// account "bank 1", seen on the day `SAMPLE_FIXED_TODAY`: active items of
// every frequency and both directions, one whose category became a transfer
// ("Do poprawy"), ended items, the occurrences of March 2026 in every state
// (with another amount, skipped, paid by a matched transaction, overdue with
// the transactions that may have paid it), the overdue ones of every month,
// an item with the history of its terms and its latest occurrences, the
// occurrence a transaction paid as its page shows it, and the answers of the
// forms.

import type { FixedItemActionState } from "@/lib/fixed-plan/fixed-item-action-state";
import {
  fixedItemErrorState,
  fixedItemInvalidState,
  fixedItemSavedState,
  occurrenceErrorState,
} from "@/lib/fixed-plan/fixed-item-action-state";
import {
  type CandidateTransaction,
  candidateOf,
  type MatchCandidate,
  rankCandidates,
} from "@/lib/fixed-plan/matching-rank";
import type { OccurrenceStatus } from "@/lib/fixed-plan/occurrences";
import {
  type DatedOccurrence,
  type FixedItemDetails,
  type FixedItemLists,
  fixedItemSummary,
  type FixedItemTermsView,
  type FixedTermCategory,
  type OccurrenceMatchView,
  termProblem,
  type TransactionFixedPlanMatch,
} from "@/lib/fixed-plan/queries";
import type { FixedPlanSchedule } from "@/lib/fixed-plan/recurrence";
import type { FixedPlanDirection } from "@/lib/fixed-plan/rules";
import { fixedItemMessages } from "@/i18n/pl";
import { labelKey } from "@/lib/catalog/labels";
import {
  type AccountId,
  AccountIdSchema,
  type CategoryId,
  CategoryIdSchema,
  type FixedPlanItemId,
  FixedPlanItemIdSchema,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";
import type { ReportingClass } from "@/lib/transactions/filters";

/** The day the samples are seen on. */
export const SAMPLE_FIXED_TODAY = "2026-03-17";

/** The IDs of the made-up items; `budget-samples.ts` links its occurrences to them. */
export const sampleFixedItemId = (n: number): FixedPlanItemId =>
  FixedPlanItemIdSchema.parse(`01900000-0000-7000-8000-0000000009${String(n).padStart(2, "0")}`);

/** The IDs of `sampleTree` in page.tsx. */
const categoryId = (n: number): CategoryId =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`);

/** "bank 1" and "bank 2" of `sampleAccounts` in page.tsx. */
const BANK_1: AccountId = AccountIdSchema.parse("01900000-0000-7000-8000-000000000101");
const BANK_2: AccountId = AccountIdSchema.parse("01900000-0000-7000-8000-000000000102");

/** The IDs of the made-up transactions matched to the occurrences, or offered for them. */
const sampleMatchTransactionId = (n: number): TransactionId =>
  TransactionIdSchema.parse(`01900000-0000-7000-8000-0000000008${String(n).padStart(2, "0")}`);

/** The categories of `sampleTree` the samples plan, by their number there. */
const sampleCategories: Record<number, FixedTermCategory> = {
  2: {
    parentId: categoryId(1),
    hasChildren: false,
    kind: "expense",
    type: "standard",
    path: "Kategoria A / Podkategoria 1",
    rootId: categoryId(1),
  },
  3: {
    parentId: categoryId(1),
    hasChildren: false,
    kind: "transfer",
    type: "standard",
    path: "Kategoria A / Podkategoria z bardzo długą nazwą, która musi się zawinąć w wąskiej kolumnie",
    rootId: categoryId(1),
  },
  4: {
    parentId: null,
    hasChildren: false,
    kind: "expense",
    type: "labeled",
    path: "Kategoria B",
    rootId: categoryId(4),
  },
  6: {
    parentId: categoryId(5),
    hasChildren: false,
    kind: "income",
    type: "standard",
    path: "Kategoria C / Podkategoria 2",
    rootId: categoryId(5),
  },
};

type SampleTerms = {
  from: string;
  amount: bigint;
  category: number;
  label?: string;
  reportingClass?: ReportingClass;
  account?: boolean;
};

function terms({
  from,
  amount,
  category,
  label,
  reportingClass = "standard",
  account = true,
}: SampleTerms): FixedItemTermsView {
  return {
    effectiveFrom: `${from}-01`,
    amountMinor: amount,
    categoryId: categoryId(category),
    label: label ?? null,
    labelKey: label === undefined ? null : labelKey(label),
    reportingClass,
    accountId: account ? BANK_1 : null,
    category: sampleCategories[category],
    accountName: account ? "bank 1" : null,
  };
}

type SampleItem = {
  number: number;
  name: string;
  direction: FixedPlanDirection;
  schedule: FixedPlanSchedule;
  terms: SampleTerms[];
  note?: string;
  eventCount?: number;
  lastMatchedDueDate?: string;
};

function item({
  number,
  name,
  direction,
  schedule,
  terms: itemTerms,
  note,
  eventCount = 0,
  lastMatchedDueDate,
}: SampleItem): FixedItemDetails {
  return {
    id: sampleFixedItemId(number),
    name,
    direction,
    currency: "PLN",
    schedule,
    note: note ?? null,
    version: "1774000000000000",
    terms: itemTerms.map(terms),
    eventCount,
    lastMatchedDueDate: lastMatchedDueDate ?? null,
  };
}

const monthly = (startDate: string, endDate: string | null = null): FixedPlanSchedule => ({
  frequency: "monthly",
  interval: 1,
  startDate,
  endDate,
});

/** The rent with the history of its terms: a raise from January. */
export const sampleFixedItem = item({
  number: 1,
  name: "Czynsz testowy",
  direction: "expense",
  schedule: monthly("2025-10-01"),
  terms: [
    { from: "2025-10", amount: 140000n, category: 2 },
    { from: "2026-01", amount: 150000n, category: 2 },
    { from: "2026-06", amount: 155000n, category: 2 },
  ],
  note: "Płatne do pierwszego dnia miesiąca",
  eventCount: 2,
  lastMatchedDueDate: "2026-02-01",
});

/** An item that starts next month: its schedule may still change and it may be deleted. */
export const sampleNewFixedItem = item({
  number: 8,
  name: "Pozycja od kwietnia",
  direction: "expense",
  schedule: { frequency: "weekly", interval: 2, startDate: "2026-04-06", endDate: null },
  terms: [{ from: "2026-04", amount: 12000n, category: 4, label: "Etykieta 1", account: false }],
});

/** An item whose category became a transfer. */
export const sampleFixedItemToFix = item({
  number: 5,
  name: "Pozycja w przelewie",
  direction: "expense",
  schedule: monthly("2025-12-15"),
  terms: [{ from: "2025-12", amount: 30000n, category: 3 }],
});

const sampleItems: FixedItemDetails[] = [
  sampleFixedItem,
  item({
    number: 2,
    name: "Wynagrodzenie testowe",
    direction: "income",
    schedule: monthly("2025-01-10"),
    terms: [{ from: "2025-01", amount: 800000n, category: 6 }],
  }),
  item({
    number: 3,
    name: "Abonament testowy",
    direction: "expense",
    schedule: monthly("2025-06-05"),
    terms: [{ from: "2025-06", amount: 4900n, category: 2, reportingClass: "business_expense" }],
  }),
  item({
    number: 4,
    name: "Subskrypcja",
    direction: "expense",
    schedule: monthly("2025-09-28"),
    terms: [{ from: "2025-09", amount: 4500n, category: 4, label: "Subskrypcja" }],
  }),
  sampleFixedItemToFix,
  item({
    number: 6,
    name: "Ubezpieczenie testowe",
    direction: "expense",
    schedule: { frequency: "yearly", interval: 1, startDate: "2025-02-01", endDate: "2026-01-31" },
    terms: [{ from: "2025-02", amount: 96000n, category: 2 }],
  }),
  item({
    number: 7,
    name: "Opłata jednorazowa",
    direction: "expense",
    schedule: { frequency: "once", interval: 1, startDate: "2026-02-20", endDate: null },
    terms: [{ from: "2026-02", amount: 25000n, category: 4, label: "Etykieta 2", account: false }],
  }),
  sampleNewFixedItem,
];

function listsOf(items: readonly FixedItemDetails[]): FixedItemLists {
  const lists: FixedItemLists = { active: [], ended: [] };
  for (const each of items) {
    const summary = fixedItemSummary(each, SAMPLE_FIXED_TODAY);
    if (summary !== null) {
      (summary.nextDueDate === null ? lists.ended : lists.active).push(summary);
    }
  }
  lists.active.sort((a, b) => (a.nextDueDate ?? "").localeCompare(b.nextDueDate ?? ""));
  return lists;
}

/** Active and ended items on the day `SAMPLE_FIXED_TODAY`. */
export const sampleFixedItemLists = listsOf(sampleItems);

export const sampleNoFixedItems: FixedItemLists = { active: [], ended: [] };

type SampleOccurrence = {
  item: FixedItemDetails;
  dueDate: string;
  status: OccurrenceStatus;
  /** Another amount for this occurrence. */
  amount?: bigint;
  /** The transaction that paid it, for a matched one. */
  match?: OccurrenceMatchView;
  /** The transactions that may have paid it, in any order. */
  candidates?: CandidateTransaction[];
};

function occurrence({
  item: of,
  dueDate,
  status,
  amount,
  match,
  candidates = [],
}: SampleOccurrence): DatedOccurrence {
  const itemTerms = of.terms.filter((each) => each.effectiveFrom <= dueDate).at(-1) ?? of.terms[0];
  const target = {
    itemId: of.id,
    dueDate,
    direction: of.direction,
    currency: of.currency,
    amountMinor: amount ?? itemTerms.amountMinor,
    accountId: itemTerms.accountId,
    categoryId: itemTerms.categoryId,
    label: itemTerms.label,
  };
  return {
    match: match ?? null,
    candidates: rankCandidates(
      candidates.map((each): MatchCandidate => candidateOf(target, each)),
    ),
    itemId: of.id,
    dueDate,
    amountMinor: amount ?? itemTerms.amountMinor,
    categoryId: itemTerms.categoryId,
    label: itemTerms.label,
    reportingClass: itemTerms.reportingClass,
    accountId: itemTerms.accountId,
    skipped: status === "skipped",
    overridden: amount !== undefined,
    matched: status === "matched",
    status,
    name: of.name,
    direction: of.direction,
    currency: of.currency,
    termsAmountMinor: itemTerms.amountMinor,
    labelKey: itemTerms.labelKey,
    category: itemTerms.category,
    accountName: itemTerms.accountName,
    termProblem: termProblem(of.direction, itemTerms.category),
  };
}

const byNumber = (n: number): FixedItemDetails => {
  const found = sampleItems.find((each) => each.id === sampleFixedItemId(n));
  if (found === undefined) {
    throw new Error(`No sample fixed item ${n}.`);
  }
  return found;
};

/** A made-up transaction that may pay an occurrence of the rent. */
function rentPayment(
  n: number,
  bookingDate: string,
  amountMinor: bigint,
  onBank1: boolean,
  inRentCategory: boolean,
): CandidateTransaction {
  return {
    id: sampleMatchTransactionId(n),
    bookingDate,
    amountMinor,
    description: `Przelew testowy ${n}`,
    accountId: onBank1 ? BANK_1 : BANK_2,
    accountName: onBank1 ? "bank 1" : "bank 2",
    currency: "PLN",
    parts: inRentCategory
      ? [{ categoryId: categoryId(2), categoryPath: "Kategoria A / Podkategoria 1", label: null }]
      : [],
  };
}

/** The transactions that may have paid the rent due on 1 March: the first is suggested. */
const sampleRentCandidates: CandidateTransaction[] = [
  rentPayment(2, "2026-02-26", -150000n, false, false),
  rentPayment(1, "2026-03-02", -152000n, true, true),
  rentPayment(3, "2026-03-09", -149000n, true, false),
];

/** The salary of March, paid a day late and a little more. */
const sampleSalaryPaid: OccurrenceMatchView = {
  transactionId: sampleMatchTransactionId(10),
  bookingDate: "2026-03-11",
  amountMinor: 805000n,
  description: "Wynagrodzenie testowe",
  accountName: "bank 1",
};

/** The occurrences of March 2026 in PLN on the day `SAMPLE_FIXED_TODAY`, in every state. */
export const sampleMonthOccurrences: DatedOccurrence[] = [
  occurrence({
    item: byNumber(1),
    dueDate: "2026-03-01",
    status: "overdue",
    candidates: sampleRentCandidates,
  }),
  occurrence({ item: byNumber(3), dueDate: "2026-03-05", status: "skipped" }),
  occurrence({
    item: byNumber(2),
    dueDate: "2026-03-10",
    status: "matched",
    match: sampleSalaryPaid,
  }),
  occurrence({ item: byNumber(5), dueDate: "2026-03-15", status: "expected" }),
  occurrence({ item: byNumber(4), dueDate: "2026-03-28", status: "expected", amount: 5900n }),
];

/** The overdue occurrences of every month in PLN on the day `SAMPLE_FIXED_TODAY`. */
export const sampleOverdueOccurrences: DatedOccurrence[] = [
  occurrence({ item: byNumber(1), dueDate: "2026-02-01", status: "overdue" }),
  occurrence({ item: byNumber(5), dueDate: "2026-02-15", status: "overdue" }),
  occurrence({ item: byNumber(1), dueDate: "2026-03-01", status: "overdue" }),
];

/** The latest occurrences of the rent on the day `SAMPLE_FIXED_TODAY`, the latest first. */
export const sampleItemOccurrences: DatedOccurrence[] = [
  occurrence({ item: sampleFixedItem, dueDate: "2026-03-01", status: "overdue" }),
  occurrence({
    item: sampleFixedItem,
    dueDate: "2026-02-01",
    status: "matched",
    match: {
      transactionId: sampleMatchTransactionId(11),
      bookingDate: "2026-02-01",
      amountMinor: -150000n,
      description: "Przelew testowy 11",
      accountName: "bank 1",
    },
  }),
  occurrence({ item: sampleFixedItem, dueDate: "2026-01-01", status: "skipped" }),
];

/** The rent due on 1 March with the transactions that may have paid it, for the list of the sheet. */
export const sampleRentOccurrence: DatedOccurrence = sampleMonthOccurrences[0];

/** The occurrence a transaction paid, as the card "Stała pozycja" of its page shows it. */
export const sampleTransactionFixedPlanMatch: TransactionFixedPlanMatch = {
  itemId: sampleFixedItemId(1),
  itemName: "Czynsz testowy",
  dueDate: "2026-03-01",
  currency: "PLN",
  amountMinor: 150000n,
  categoryId: categoryId(4),
  categoryPath: "Kategoria B",
  label: "Etykieta 1",
  reportingClass: "standard",
  transactionAmountMinor: -152000n,
  bookingDate: "2026-03-02",
};

/** The form of a new item refused at two fields. */
export const sampleFixedItemRefused: FixedItemActionState = fixedItemInvalidState(
  [
    { field: "amount", reason: "amount-invalid" },
    { field: "startDate", reason: "start-before-current-month" },
  ],
  "PLN",
);

/** A change saved. */
export const sampleFixedItemSaved: FixedItemActionState = fixedItemSavedState(
  fixedItemMessages.changed,
);

/** A change refused: the item changed meanwhile in another tab. */
export const sampleFixedItemStale: FixedItemActionState = fixedItemErrorState("stale");

/** A decision about an occurrence refused: the amount could not be read. */
export const sampleOccurrenceRefused = occurrenceErrorState("amount-invalid", "PLN");

/** A match refused: the transaction paid another occurrence meanwhile. */
export const sampleMatchRefused = occurrenceErrorState("transaction-taken", "PLN");
