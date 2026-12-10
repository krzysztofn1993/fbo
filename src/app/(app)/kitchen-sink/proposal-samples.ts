// Made-up proposals of the chat for the kitchen sink: the open list (one of
// them stale), the finished list, the page of a current proposal, of one with
// approved transactions, of one stale because a transaction changed, of one
// whose category changed, and of an applied one; the turn of the chat that
// stored a proposal; and the marker of a transaction approved from one.
// Amounts, names and labels are made up.

import type { ChatTurn } from "@/lib/chat/conversation";
import type {
  ChatApproval,
  ProposalDetails,
  ProposalItem,
  ProposalListItem,
} from "@/lib/chat/proposal-queries";
import {
  CategoryIdSchema,
  ChatProposalIdSchema,
  HistoryBatchIdSchema,
  TransactionIdSchema,
} from "@/lib/ids";

const proposalId = (n: number) =>
  ChatProposalIdSchema.parse(`01900000-0000-7000-8000-000000000b${String(n).padStart(2, "0")}`);
const transactionId = (n: number) =>
  TransactionIdSchema.parse(`01900000-0000-7000-8000-000000000c${String(n).padStart(2, "0")}`);
const categoryId = (n: number) =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-000000000d${String(n).padStart(2, "0")}`);

const MODEL = "model-testowy";
const CREATED = new Date("2026-03-15T09:30:00Z");
const DECIDED = new Date("2026-03-15T10:05:00Z");

const subcategory = {
  categoryId: categoryId(1),
  categoryName: "Podkategoria 2",
  parentCategoryName: "Kategoria B",
  label: null,
};

const labeled = {
  categoryId: categoryId(2),
  categoryName: "Kategoria A",
  parentCategoryName: null,
  label: "Etykieta 1",
};

const current = { stale: false, staleReason: null } as const;

export const sampleOpenProposals: ProposalListItem[] = [
  {
    id: proposalId(1),
    status: "pending",
    ...subcategory,
    modelName: MODEL,
    itemCount: 3,
    approvedCount: 0,
    totals: [{ currency: "PLN", amountMinor: -18450n }],
    createdAt: CREATED,
    decidedAt: null,
    ...current,
  },
  {
    id: proposalId(2),
    status: "pending",
    ...labeled,
    modelName: MODEL,
    itemCount: 5,
    approvedCount: 2,
    totals: [
      { currency: "EUR", amountMinor: -4200n },
      { currency: "PLN", amountMinor: -62406n },
    ],
    createdAt: new Date("2026-03-14T18:12:00Z"),
    decidedAt: null,
    stale: true,
    staleReason: "items",
  },
];

export const sampleFinishedProposals: ProposalListItem[] = [
  {
    id: proposalId(3),
    status: "applied",
    ...subcategory,
    modelName: MODEL,
    itemCount: 2,
    approvedCount: 0,
    totals: [{ currency: "PLN", amountMinor: -12000n }],
    createdAt: CREATED,
    decidedAt: DECIDED,
    ...current,
  },
  {
    id: proposalId(4),
    status: "rejected",
    ...labeled,
    modelName: MODEL,
    itemCount: 1,
    approvedCount: 1,
    totals: [{ currency: "PLN", amountMinor: -3999n }],
    createdAt: new Date("2026-03-12T07:45:00Z"),
    decidedAt: new Date("2026-03-12T08:00:00Z"),
    ...current,
  },
  {
    id: proposalId(5),
    status: "superseded",
    ...subcategory,
    modelName: MODEL,
    itemCount: 4,
    approvedCount: 0,
    totals: [{ currency: "PLN", amountMinor: -25010n }],
    createdAt: new Date("2026-03-10T12:00:00Z"),
    decidedAt: new Date("2026-03-11T16:20:00Z"),
    ...current,
  },
];

const unclassifiedItem = (
  n: number,
  description: string | null,
  amountMinor: bigint,
  proposedReportingClass: ProposalItem["proposedReportingClass"] = "standard",
): ProposalItem => ({
  transactionId: transactionId(n),
  description,
  bookingDate: `2026-03-${String(n + 2).padStart(2, "0")}`,
  amountMinor,
  currency: "PLN",
  accountName: "Konto testowe",
  state: "unclassified",
  current: { kind: "none" },
  proposedReportingClass,
  wasApproved: false,
  changed: false,
});

const approvedItem: ProposalItem = {
  transactionId: transactionId(9),
  description: "Zakup w sklepie 2",
  bookingDate: "2026-03-11",
  amountMinor: -4550n,
  currency: "PLN",
  accountName: "Konto testowe",
  state: "approved",
  current: {
    kind: "part",
    categoryId: categoryId(3),
    categoryName: "Podkategoria 1",
    parentCategoryName: "Kategoria B",
    label: null,
    reportingClass: "business_expense",
  },
  proposedReportingClass: "business_expense",
  wasApproved: true,
  changed: false,
};

const currentItems: ProposalItem[] = [
  unclassifiedItem(1, "Zakup w sklepie 1", -6250n),
  unclassifiedItem(2, "Usługa firmowa", -9900n, "business_expense"),
  unclassifiedItem(3, null, -2300n),
];

const details = (
  list: ProposalListItem,
  items: ProposalItem[],
  extra: Partial<Pick<ProposalDetails, "appliedBatchId" | "supersededById">> = {},
): ProposalDetails => ({
  ...list,
  itemCount: items.length,
  approvedCount: items.filter((item) => item.wasApproved).length,
  proposedItemCount: items.length,
  supersededById: null,
  appliedBatchId: null,
  items,
  ...extra,
});

export const sampleCurrentProposal = details(sampleOpenProposals[0], currentItems);

export const sampleProposalWithApproved = details(
  { ...sampleOpenProposals[0], approvedCount: 1, totals: [{ currency: "PLN", amountMinor: -23000n }] },
  [...currentItems, approvedItem],
);

export const sampleStaleItemsProposal = details(sampleOpenProposals[1], [
  {
    ...unclassifiedItem(4, "Zakup w sklepie 3", -1500n),
    state: "approved",
    current: {
      kind: "part",
      categoryId: categoryId(3),
      categoryName: "Podkategoria 1",
      parentCategoryName: "Kategoria B",
      label: null,
      reportingClass: "standard",
    },
    changed: true,
  },
  unclassifiedItem(5, "Zakup w sklepie 4", -2700n),
  { ...unclassifiedItem(6, "Opłata w euro", -4200n), currency: "EUR" },
]);

export const sampleStaleCategoryProposal = details(
  { ...sampleOpenProposals[0], stale: true, staleReason: "category" },
  currentItems,
);

export const sampleAppliedProposal = details(
  sampleFinishedProposals[0],
  [
    {
      ...unclassifiedItem(7, "Zakup w sklepie 5", -7000n),
      state: "approved",
      current: {
        kind: "part",
        ...subcategory,
        reportingClass: "standard",
      },
    },
    {
      ...unclassifiedItem(8, "Usługa firmowa 2", -5000n, "business_expense"),
      state: "approved",
      current: {
        kind: "part",
        ...subcategory,
        reportingClass: "business_expense",
      },
    },
  ],
  {
    appliedBatchId: HistoryBatchIdSchema.parse("01900000-0000-7000-8000-000000000e01"),
  },
);

/** A question that made the chat store a proposal, with its card under the answer. */
export const sampleChatProposalTurn: ChatTurn[] = [
  {
    id: 1,
    question: "Zaproponuj kategorię dla niesklasyfikowanych zakupów z marca 2026.",
    status: "done",
    progress: { kind: "answer" },
    answer:
      "Zapisałem propozycję: 3 transakcje do kategorii Kategoria B / Podkategoria 2. Jedną pominąłem, bo jest podzielona na części. Zatwierdź ją na stronie Propozycje.",
    evidence: [],
    proposals: [
      {
        id: proposalId(1),
        categoryPath: "Kategoria B / Podkategoria 2",
        label: null,
        itemCount: 3,
        approvedCount: 1,
        skippedSplit: 1,
        skippedUnchanged: 2,
      },
    ],
    knownAmounts: [],
    amountMismatches: [],
  },
];

/** The marker of a transaction whose latest classification came from an applied proposal. */
export const sampleChatApproval: ChatApproval = {
  proposalId: proposalId(3),
  decidedAt: DECIDED,
};
