// Made-up entries of the history of decisions for the kitchen sink: every kind
// of entry, one part and two, a label, the business tax class, an amount that
// changed, a suggestion approved, an approval withdrawn (of one part and of a
// split), a split saved, a category deleted since, a transaction deleted since (also with
// only its amount changed, and with a split), an entry this version cannot
// read and the data migration about no transaction. Then the current
// names of the categories they point at, and the transaction of a
// transaction filter.

import type { CategoryPaths } from "@/components/history/entry-change";
import type { PartSnapshot } from "@/lib/history/entries";
import type { HistoryListItem, HistoryTransaction } from "@/lib/history/queries";
import { CategoryIdSchema, HistoryEntryIdSchema, TransactionIdSchema } from "@/lib/ids";

const entryId = (n: number) =>
  HistoryEntryIdSchema.parse(`01900000-0000-7000-8000-0000000004${String(n).padStart(2, "0")}`);
const transactionId = (n: number) =>
  TransactionIdSchema.parse(`01900000-0000-7000-8000-0000000005${String(n).padStart(2, "0")}`);
const categoryId = (n: number) =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000006${String(n).padStart(2, "0")}`);

const CATEGORY_A = categoryId(1);
const SUBCATEGORY_1 = categoryId(2);
const SUBCATEGORY_2 = categoryId(3);
const LABELED = categoryId(4);
// Not in `sampleHistoryCategoryPaths`: deleted since the entry was recorded.
const DELETED_CATEGORY = categoryId(9);

export const sampleHistoryCategoryPaths: CategoryPaths = new Map([
  [CATEGORY_A, "Kategoria A"],
  [SUBCATEGORY_1, "Kategoria B / Podkategoria 1"],
  [SUBCATEGORY_2, "Kategoria B / Podkategoria 2"],
  [LABELED, "Kategoria z etykietami"],
]);

/** The transaction most entries below are about, and of the transaction filter. */
export const sampleHistoryTransaction: HistoryTransaction = {
  id: transactionId(1),
  bookingDate: "2026-01-14",
  amountMinor: -7700n,
  accountName: "bank 1",
  currency: "PLN",
};

const part = (
  category: PartSnapshot["categoryId"],
  amountMinor: bigint,
  more: Partial<PartSnapshot> = {},
): PartSnapshot => ({
  categoryId: category,
  amountMinor,
  label: null,
  reportingClass: "standard",
  approved: true,
  ...more,
});

export const sampleHistoryItems: HistoryListItem[] = [
  {
    id: entryId(8),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-22T10:15:00Z"),
    kind: "approval_withdrawn",
    source: "manual",
    details: {
      before: [part(SUBCATEGORY_1, -7700n)],
      after: [part(SUBCATEGORY_1, -7700n, { approved: false })],
    },
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
  {
    id: entryId(9),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-21T19:40:00Z"),
    kind: "approval_withdrawn",
    source: "manual",
    details: {
      before: [
        part(LABELED, -6000n, { label: "etykieta 3" }),
        part(CATEGORY_A, -2500n, { reportingClass: "savings_investment" }),
      ],
      after: [
        part(LABELED, -6000n, { label: "etykieta 3", approved: false }),
        part(CATEGORY_A, -2500n, { reportingClass: "savings_investment", approved: false }),
      ],
    },
    transactionId: transactionId(6),
    transaction: {
      id: transactionId(6),
      bookingDate: "2026-01-19",
      amountMinor: -8500n,
      accountName: "bank 1",
      currency: "PLN",
    },
  },
  {
    id: entryId(1),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-20T14:05:00Z"),
    kind: "classification_changed",
    source: "manual",
    details: {
      before: [part(SUBCATEGORY_2, -7700n)],
      after: [part(SUBCATEGORY_1, -7700n)],
    },
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
  {
    id: entryId(2),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-18T09:30:00Z"),
    kind: "classification_approved",
    source: "manual",
    details: {
      before: [part(SUBCATEGORY_2, -7700n, { approved: false })],
      after: [part(SUBCATEGORY_2, -7700n)],
    },
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
  {
    id: entryId(13),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-17T12:10:00Z"),
    kind: "split_saved",
    source: "manual",
    // One part to review split into two approved ones, one with the business tax class.
    details: {
      before: [part(CATEGORY_A, -10000n, { approved: false })],
      after: [
        part(CATEGORY_A, -7000n),
        part(LABELED, -3000n, { label: "etykieta 4", reportingClass: "business_tax" }),
      ],
    },
    transactionId: transactionId(8),
    transaction: {
      id: transactionId(8),
      bookingDate: "2026-01-16",
      amountMinor: -10000n,
      accountName: "bank 1",
      currency: "PLN",
    },
  },
  {
    id: entryId(3),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-16T22:45:00Z"),
    kind: "classification_changed",
    source: "manual",
    details: {
      before: [part(LABELED, -123456n, { label: "etykieta 2" })],
      after: [
        part(LABELED, -123456n, {
          label: "etykieta z bardzo długim opisem, który musi się zawinąć w wąskiej kolumnie",
        }),
      ],
    },
    transactionId: transactionId(2),
    transaction: {
      id: transactionId(2),
      bookingDate: "2026-01-12",
      amountMinor: -123456n,
      accountName: "Oszczędności i inwestycje osoby A",
      currency: "PLN",
    },
  },
  {
    id: entryId(4),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-15T11:00:00Z"),
    kind: "classification_changed",
    source: "manual",
    details: {
      before: [part(SUBCATEGORY_1, -40000n, { approved: false })],
      after: [part(SUBCATEGORY_1, -30000n, { reportingClass: "business_tax" })],
    },
    transactionId: transactionId(3),
    transaction: {
      id: transactionId(3),
      bookingDate: "2026-01-11",
      amountMinor: -30000n,
      accountName: "bank 1",
      currency: "PLN",
    },
  },
  {
    id: entryId(5),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-14T08:20:00Z"),
    kind: "classification_approved",
    source: "manual",
    details: {
      before: [
        part(SUBCATEGORY_1, -3000n, { approved: false }),
        part(DELETED_CATEGORY, -2000n, { approved: false }),
      ],
      after: [part(SUBCATEGORY_1, -3000n), part(DELETED_CATEGORY, -2000n)],
    },
    transactionId: transactionId(4),
    transaction: {
      id: transactionId(4),
      bookingDate: "2026-01-10",
      amountMinor: -5000n,
      accountName: "Dom",
      currency: "EUR",
    },
  },
  {
    id: entryId(6),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-13T17:10:00Z"),
    kind: "classification_assigned",
    source: "manual",
    details: { before: [], after: [part(CATEGORY_A, 250000n)] },
    transactionId: transactionId(5),
    // Deleted since, for example as a duplicate.
    transaction: null,
  },
  {
    id: entryId(10),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-12T16:30:00Z"),
    kind: "classification_changed",
    source: "manual",
    // Only the amount changed; the transaction is gone, so it cannot be shown.
    details: {
      before: [part(CATEGORY_A, -4000n)],
      after: [part(CATEGORY_A, -3500n)],
    },
    transactionId: transactionId(7),
    transaction: null,
  },
  {
    id: entryId(11),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-12T16:20:00Z"),
    kind: "classification_changed",
    source: "manual",
    details: {
      before: [part(CATEGORY_A, -4000n)],
      after: [part(CATEGORY_A, -2500n), part(SUBCATEGORY_2, -1500n)],
    },
    transactionId: transactionId(7),
    transaction: null,
  },
  {
    // Written by a newer version, for example, and read after a rollback.
    id: entryId(12),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-08T12:00:00Z"),
    kind: null,
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
  {
    id: entryId(7),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-01-05T07:00:00Z"),
    kind: "legacy_data_migrated",
    source: "migration",
    details: { accounts: 4, categories: 12, transactions: 345 },
    transactionId: null,
    transaction: null,
  },
];

/** The entries about `sampleHistoryTransaction`. */
export const sampleTransactionHistoryItems: HistoryListItem[] = sampleHistoryItems.filter(
  (item) => item.transactionId === sampleHistoryTransaction.id,
);
