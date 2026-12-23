// Made-up entries of the history of decisions for the kitchen sink: every kind
// of entry, one part and two, a label, the business tax class, an amount that
// changed, a suggestion approved, an approval withdrawn (of one part and of a
// split), a split saved, a category deleted since, a transaction deleted since (also with
// only its amount changed, and with a split), an entry this version cannot
// read and the data migration about no transaction. Then the current
// names of the categories they point at, and the transaction of a
// transaction filter. Last, entries about an account or a category instead of
// a transaction (also deleted since), entries of a batch, and the records and
// batches of the filter cards. Last of all, the entries about people: added,
// renamed and deleted, and about accounts: added, edited (its name, its scope
// and its person, the person before deleted since) and deleted. Then the
// settings of a transaction: its person set by hand and back to the account's,
// its scope, and its comment added, changed and removed. Then transactions
// added by hand, corrected and deleted. Last, the labels of categories given
// one spelling, two categories in a batch, and a migration that counted them.
// Then the tree of categories. Last of all, the decisions about opening
// balances: one entered, a migrated one corrected, a computed one accepted, a
// stored one kept and one deleted, a negative balance among them. Then the
// connections to banks: a bank connected, the accounts of its bank assigned
// (to an account, from a first day, not downloaded, moved to another account)
// and a merge of accounts that moved the assignment of a bank. Last, the
// decisions about transactions of banks that waited for one: each reason with
// each of its decisions, a transaction added by hand replaced (with the
// deletion of it in the same batch) and a change taken in for a transaction
// that is gone since. Last of all, the plan of a month saved: an item added
// in a labeled category with a class, one removed,
// one whose amount was typed in place of a median and its note changed, and
// one with only its note changed. Then the fixed items of the plan: one
// added with an account, changed from a month (with a later change replaced
// and a new name), its schedule changed, ended, an occurrence skipped and one
// given another amount, and one deleted since, named by the name its entry
// kept. Last, the classification rules: one added with a label and narrowed
// to an account and a direction, and one deleted since. Then the tags: one
// made, renamed, recoloured and deleted since, the tags of a transaction
// changed (one of them deleted since) and a transaction deleted with its tag.

import type { CategoryPaths } from "@/components/history/entry-change";
import type { PartSnapshot } from "@/lib/history/entries";
import type { HistorySubject } from "@/lib/history/kinds";
import type {
  HistoryBatch,
  HistoryListItem,
  HistoryTransaction,
  RuleSubjectName,
} from "@/lib/history/queries";
import {
  AccountIdSchema,
  BankConnectionAccountIdSchema,
  BankConnectionIdSchema,
  BankHeldRecordIdSchema,
  BankSyncRunIdSchema,
  BudgetIdSchema,
  CategoryIdSchema,
  ClassificationRuleIdSchema,
  FixedPlanItemIdSchema,
  HistoryBatchIdSchema,
  HistoryEntryIdSchema,
  PersonIdSchema,
  TagIdSchema,
  TransactionIdSchema,
} from "@/lib/ids";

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
const CATEGORY_B = categoryId(5);
// Merged into other categories since, so the map gives the path of each target.
const MERGED_INTO_SUBCATEGORY = categoryId(7);
const MERGED_INTO_LABELED = categoryId(8);
// Not in `sampleHistoryCategoryPaths`: deleted since the entry was recorded.
const DELETED_CATEGORY = categoryId(9);

export const sampleHistoryCategoryPaths: CategoryPaths = new Map([
  [CATEGORY_A, "Kategoria A"],
  [SUBCATEGORY_1, "Kategoria B / Podkategoria 1"],
  [SUBCATEGORY_2, "Kategoria B / Podkategoria 2"],
  [LABELED, "Kategoria z etykietami"],
  [CATEGORY_B, "Kategoria B"],
  [MERGED_INTO_SUBCATEGORY, "Kategoria B / Podkategoria 1"],
  [MERGED_INTO_LABELED, "Kategoria z etykietami"],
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

const accountId = (n: number) =>
  AccountIdSchema.parse(`01900000-0000-7000-8000-0000000007${String(n).padStart(2, "0")}`);
const batchId = (n: number) =>
  HistoryBatchIdSchema.parse(`01900000-0000-7000-8000-0000000008${String(n).padStart(2, "0")}`);

const SAMPLE_ACCOUNT = accountId(1);

/** An account the entries below are about, named "bank 1". */
export const sampleHistoryAccount: HistorySubject = { kind: "account", id: SAMPLE_ACCOUNT };
/** A category the entries below are about, "Kategoria B / Podkategoria 1". */
export const sampleHistoryCategory: HistorySubject = { kind: "category", id: SUBCATEGORY_1 };

/** A batch of three entries, all of them below. */
export const sampleHistoryBatch: HistoryBatch = { id: batchId(1), size: 3 };
/** A batch of five entries, one of them below. */
const LARGER_BATCH: HistoryBatch = { id: batchId(2), size: 5 };

const sampleBatchTransaction = (n: number, amountMinor: bigint): HistoryTransaction => ({
  id: transactionId(20 + n),
  bookingDate: `2026-02-0${n}`,
  amountMinor,
  accountName: "bank 1",
  currency: "PLN",
});

/** The entries of `sampleHistoryBatch`: suggestions approved together, at one moment. */
export const sampleBatchHistoryItems: HistoryListItem[] = [
  sampleBatchTransaction(1, -2500n),
  sampleBatchTransaction(2, -4100n),
  sampleBatchTransaction(3, 15000n),
].map((transaction, index): HistoryListItem => {
  const category = transaction.amountMinor < 0n ? SUBCATEGORY_2 : CATEGORY_A;
  return {
    id: entryId(30 + index),
    batch: sampleHistoryBatch,
    subjects: [],
    recordedAt: new Date("2026-02-10T09:00:00Z"),
    kind: "classification_approved",
    source: "manual",
    details: {
      before: [part(category, transaction.amountMinor, { approved: false })],
      after: [part(category, transaction.amountMinor)],
    },
    transactionId: transaction.id,
    transaction,
  };
});

/** The entry about `sampleHistoryAccount`, about no transaction. */
export const sampleAccountHistoryItem: HistoryListItem = {
  id: entryId(20),
  batch: null,
  subjects: [{ kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1" }],
  recordedAt: new Date("2026-02-12T11:30:00Z"),
  kind: "classification_changed",
  source: "manual",
  details: {
    before: [part(CATEGORY_A, -1000n)],
    after: [part(SUBCATEGORY_1, -1000n)],
  },
  transactionId: null,
  transaction: null,
};

/**
 * Entries about records instead of a transaction (an account and a category,
 * each also deleted since), entries of batches (also one this version cannot
 * read, which keeps its record and batch), and the data migration, about
 * nothing.
 */
export const sampleSubjectHistoryItems: HistoryListItem[] = [
  sampleAccountHistoryItem,
  {
    id: entryId(21),
    batch: null,
    // Deleted since: the query finds no name.
    subjects: [{ kind: "account", id: accountId(9), name: null }],
    recordedAt: new Date("2026-02-11T15:45:00Z"),
    kind: "classification_changed",
    source: "manual",
    details: { before: [part(SUBCATEGORY_2, -1000n)], after: [part(CATEGORY_A, -1000n)] },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(22),
    batch: null,
    subjects: [sampleHistoryCategory],
    recordedAt: new Date("2026-02-11T10:00:00Z"),
    kind: "classification_changed",
    source: "manual",
    details: { before: [part(SUBCATEGORY_1, -1000n)], after: [part(SUBCATEGORY_2, -1000n)] },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(23),
    batch: null,
    // Not in `sampleHistoryCategoryPaths`: deleted since.
    subjects: [{ kind: "category", id: DELETED_CATEGORY }],
    recordedAt: new Date("2026-02-10T18:20:00Z"),
    kind: "classification_changed",
    source: "manual",
    details: { before: [part(DELETED_CATEGORY, -1000n)], after: [part(CATEGORY_A, -1000n)] },
    transactionId: null,
    transaction: null,
  },
  ...sampleBatchHistoryItems,
  {
    // Written by a newer version, for example, and read after a rollback.
    id: entryId(24),
    batch: LARGER_BATCH,
    subjects: [{ kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1" }],
    recordedAt: new Date("2026-02-09T08:00:00Z"),
    kind: null,
    transactionId: null,
    transaction: null,
  },
  ...sampleHistoryItems.filter((item) => item.kind === "legacy_data_migrated"),
];

const personId = (n: number) =>
  PersonIdSchema.parse(`01900000-0000-7000-8000-0000000009${String(n).padStart(2, "0")}`);

const SAMPLE_PERSON = personId(1);
const DELETED_PERSON = personId(9);

/** A person the entries below are about, named "osoba A". */
export const sampleHistoryPerson: HistorySubject = { kind: "person", id: SAMPLE_PERSON };

/**
 * The entries about people: one added and renamed since, shown by the name
 * it has now, and one deleted, shown by the name its entry kept.
 */
export const samplePersonHistoryItems: HistoryListItem[] = [
  {
    id: entryId(42),
    batch: null,
    subjects: [{ kind: "person", id: DELETED_PERSON, name: null }],
    recordedAt: new Date("2026-03-02T10:15:00Z"),
    kind: "person_deleted",
    source: "manual",
    details: { personId: DELETED_PERSON, removedName: "osoba C" },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(41),
    batch: null,
    subjects: [{ kind: "person", id: SAMPLE_PERSON, name: "osoba A" }],
    recordedAt: new Date("2026-03-01T09:30:00Z"),
    kind: "person_renamed",
    source: "manual",
    details: { personId: SAMPLE_PERSON },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(40),
    batch: null,
    subjects: [{ kind: "person", id: SAMPLE_PERSON, name: "osoba A" }],
    recordedAt: new Date("2026-03-01T09:00:00Z"),
    kind: "person_created",
    source: "manual",
    details: { personId: SAMPLE_PERSON },
    transactionId: null,
    transaction: null,
  },
];

const OTHER_PERSON = personId(2);

/**
 * The entries about accounts: one added and edited twice since, shown by the
 * names its account and people have now, one deleted, shown by the name its
 * entry kept, and one merged into it, shown once, as the account it went into.
 */
export const sampleAccountEntryHistoryItems: HistoryListItem[] = [
  {
    id: entryId(54),
    batch: null,
    subjects: [{ kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1", mergedIds: [accountId(7)] }],
    recordedAt: new Date("2026-03-04T09:00:00Z"),
    kind: "account_merged",
    source: "manual",
    details: {
      sourceId: accountId(7),
      targetId: SAMPLE_ACCOUNT,
      removedName: "gotówka 3",
      transactions: 14,
      legacyMapRows: 1,
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(53),
    batch: null,
    subjects: [{ kind: "account", id: accountId(8), name: null }],
    recordedAt: new Date("2026-03-04T08:00:00Z"),
    kind: "account_deleted",
    source: "manual",
    details: { accountId: accountId(8), removedName: "gotówka 2" },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(52),
    batch: null,
    subjects: [
      { kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1" },
      { kind: "person", id: DELETED_PERSON, name: null },
      { kind: "person", id: OTHER_PERSON, name: "osoba B" },
    ],
    recordedAt: new Date("2026-03-03T12:00:00Z"),
    kind: "account_updated",
    source: "manual",
    details: {
      accountId: SAMPLE_ACCOUNT,
      nameChanged: false,
      before: { reportingScope: "personal", personId: DELETED_PERSON },
      after: { reportingScope: "business", personId: OTHER_PERSON },
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(51),
    batch: null,
    subjects: [{ kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1" }],
    recordedAt: new Date("2026-03-03T11:00:00Z"),
    kind: "account_updated",
    source: "manual",
    details: { accountId: SAMPLE_ACCOUNT, nameChanged: true, before: {}, after: {} },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(50),
    batch: null,
    subjects: [
      { kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1" },
      { kind: "person", id: DELETED_PERSON, name: null },
    ],
    recordedAt: new Date("2026-03-03T10:00:00Z"),
    kind: "account_created",
    source: "manual",
    details: {
      accountId: SAMPLE_ACCOUNT,
      type: "bank",
      currency: "PLN",
      reportingScope: "personal",
      personId: DELETED_PERSON,
    },
    transactionId: null,
    transaction: null,
  },
];

/**
 * The settings of `sampleHistoryTransaction`: a move to another account as one
 * of a batch, and one alone from an account deleted since; a person set by
 * hand and back to the account's (one of them deleted since), a scope set by
 * hand and changed, and a comment added, changed and removed, never with its
 * text.
 */
export const sampleTransactionSettingsHistoryItems: HistoryListItem[] = [
  {
    id: entryId(68),
    batch: LARGER_BATCH,
    subjects: [
      { kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1" },
      { kind: "account", id: accountId(2), name: "Dom" },
    ],
    recordedAt: new Date("2026-03-06T10:00:00Z"),
    kind: "transaction_account_changed",
    source: "manual",
    details: { fromAccountId: SAMPLE_ACCOUNT, toAccountId: accountId(2) },
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
  {
    id: entryId(67),
    batch: null,
    subjects: [
      { kind: "account", id: accountId(9), name: null },
      { kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1" },
    ],
    recordedAt: new Date("2026-03-05T13:00:00Z"),
    kind: "transaction_account_changed",
    source: "manual",
    details: { fromAccountId: accountId(9), toAccountId: SAMPLE_ACCOUNT },
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
  {
    id: entryId(66),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-03-05T12:00:00Z"),
    kind: "transaction_comment_changed",
    source: "manual",
    details: { change: "removed" },
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
  {
    id: entryId(65),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-03-05T11:00:00Z"),
    kind: "transaction_comment_changed",
    source: "manual",
    details: { change: "changed" },
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
  {
    id: entryId(64),
    batch: null,
    subjects: [{ kind: "person", id: DELETED_PERSON, name: null }],
    recordedAt: new Date("2026-03-05T10:00:00Z"),
    kind: "transaction_person_changed",
    source: "manual",
    details: { before: DELETED_PERSON, after: null },
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
  // An old entry with the retired scope `excluded`, which the history still reads.
  {
    id: entryId(63),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-03-04T10:00:00Z"),
    kind: "transaction_scope_changed",
    source: "manual",
    details: { before: "business", after: "excluded" },
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
  {
    id: entryId(62),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-03-04T09:00:02Z"),
    kind: "transaction_comment_changed",
    source: "manual",
    details: { change: "added" },
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
  {
    id: entryId(61),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-03-04T09:00:01Z"),
    kind: "transaction_scope_changed",
    source: "manual",
    details: { before: null, after: "business" },
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
  {
    id: entryId(60),
    batch: null,
    subjects: [{ kind: "person", id: OTHER_PERSON, name: "osoba B" }],
    recordedAt: new Date("2026-03-04T09:00:00Z"),
    kind: "transaction_person_changed",
    source: "manual",
    details: { before: null, after: OTHER_PERSON },
    transactionId: sampleHistoryTransaction.id,
    transaction: sampleHistoryTransaction,
  },
];

/** A transaction added by hand, of the entries below. */
const sampleManualHistoryTransaction: HistoryTransaction = {
  id: transactionId(9),
  bookingDate: "2026-03-08",
  amountMinor: -4550n,
  accountName: "Dom",
  currency: "PLN",
};

/**
 * Transactions added by hand: one with a category, then corrected (its date,
 * amount and description, never the text), one without a category, and one
 * deleted since with its parts, never with its description or comment.
 */
export const sampleManualTransactionHistoryItems: HistoryListItem[] = [
  {
    id: entryId(72),
    batch: null,
    subjects: [{ kind: "account", id: accountId(2), name: "Dom" }],
    recordedAt: new Date("2026-03-09T12:00:00Z"),
    kind: "transaction_deleted",
    source: "manual",
    details: {
      accountId: accountId(2),
      bookingDate: "2026-03-07",
      amountMinor: -12000n,
      currency: "PLN",
      parts: [part(SUBCATEGORY_1, -8000n), part(LABELED, -4000n, { label: "etykieta 1" })],
    },
    transactionId: transactionId(10),
    transaction: null,
  },
  {
    id: entryId(71),
    batch: null,
    subjects: [{ kind: "account", id: accountId(2), name: "Dom" }],
    recordedAt: new Date("2026-03-09T11:00:00Z"),
    kind: "transaction_created",
    source: "manual",
    details: {
      accountId: accountId(2),
      bookingDate: "2026-03-09",
      amountMinor: 20000n,
      currency: "PLN",
      parts: [],
    },
    transactionId: transactionId(11),
    transaction: null,
  },
  {
    id: entryId(70),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-03-09T10:00:00Z"),
    kind: "transaction_updated",
    source: "manual",
    details: {
      before: { bookingDate: "2026-03-09", amountMinor: -4500n },
      after: { bookingDate: "2026-03-08", amountMinor: -4550n },
      descriptionChanged: true,
      parts: {
        before: [part(SUBCATEGORY_1, -4500n)],
        after: [part(SUBCATEGORY_1, -4550n)],
      },
    },
    transactionId: sampleManualHistoryTransaction.id,
    transaction: sampleManualHistoryTransaction,
  },
  {
    id: entryId(69),
    batch: null,
    subjects: [{ kind: "account", id: accountId(2), name: "Dom" }],
    recordedAt: new Date("2026-03-09T09:00:00Z"),
    kind: "transaction_created",
    source: "manual",
    details: {
      accountId: accountId(2),
      bookingDate: "2026-03-09",
      amountMinor: -4500n,
      currency: "PLN",
      parts: [part(SUBCATEGORY_1, -4500n)],
    },
    transactionId: sampleManualHistoryTransaction.id,
    transaction: sampleManualHistoryTransaction,
  },
];

/** A batch of the two entries below. */
const LABELS_BATCH: HistoryBatch = { id: batchId(3), size: 2 };

/**
 * The labels of categories given one spelling: several old spellings of a
 * label and a small first letter alone, in a category with a name and in one
 * deleted since, as one batch; and a migration from the old version that gave
 * labels one spelling and counted them, with the budgets, their items and the
 * planned refunds it moved.
 */
export const sampleLabelSpellingsHistoryItems: HistoryListItem[] = [
  {
    id: entryId(75),
    batch: LABELS_BATCH,
    subjects: [{ kind: "category", id: LABELED }],
    recordedAt: new Date("2026-03-10T08:00:01Z"),
    kind: "label_spellings_unified",
    source: "migration",
    details: {
      categoryId: LABELED,
      labels: [
        { from: ["ETYKIETA 1", "etykieta 1"], to: "Etykieta 1", parts: 12 },
        { from: ["etykieta 2"], to: "Etykieta 2", parts: 1 },
      ],
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(74),
    batch: LABELS_BATCH,
    subjects: [{ kind: "category", id: DELETED_CATEGORY }],
    recordedAt: new Date("2026-03-10T08:00:00Z"),
    kind: "label_spellings_unified",
    source: "migration",
    details: {
      categoryId: DELETED_CATEGORY,
      labels: [{ from: ["Etykieta 3"], to: "EtykietA 3", parts: 2 }],
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(73),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-03-01T07:00:00Z"),
    kind: "legacy_data_migrated",
    source: "migration",
    details: {
      accounts: 4,
      categories: 12,
      transactions: 345,
      labelSpellingsUnified: 3,
      people: 2,
      builtinRenamed: true,
      openingBalances: 48,
      budgets: 6,
      budgetItems: 84,
      plannedRefunds: 2,
      fixedItems: 1,
      skippedOccurrences: 3,
      pastOccurrencesMatched: 2,
      pastOccurrencesSkipped: 1,
      rules: 9,
      rulesDeleted: 2,
      ruleLabelsDropped: 1,
      counterparties: 120,
    },
    transactionId: null,
    transaction: null,
  },
];

/**
 * Categories moved and merged: a subcategory moved under another root and one
 * made a root, a merge that changes the kind of the parts, and a merge into a
 * labeled category that gives labels and moves items of budgets (one summed
 * into an item of the target), terms and matches of fixed items; each merge
 * lists the target once, with the category merged away.
 */
export const sampleCategoryPlaceHistoryItems: HistoryListItem[] = [
  {
    id: entryId(87),
    batch: null,
    subjects: [{ kind: "category", id: LABELED, mergedIds: [MERGED_INTO_LABELED] }],
    recordedAt: new Date("2026-03-12T09:03:00Z"),
    kind: "category_merged",
    source: "manual",
    details: {
      sourceId: MERGED_INTO_LABELED,
      targetId: LABELED,
      removedName: "Kategoria E",
      parts: 14,
      legacyResults: 3,
      labelsAssigned: 12,
      labelsUnified: 2,
      kindChanged: null,
      budgetItems: 4,
      budgetItemsJoined: 1,
      fixedPlanTerms: 2,
      fixedPlanMatches: 1,
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(86),
    batch: null,
    subjects: [{ kind: "category", id: SUBCATEGORY_1, mergedIds: [MERGED_INTO_SUBCATEGORY] }],
    recordedAt: new Date("2026-03-12T09:02:00Z"),
    kind: "category_merged",
    source: "manual",
    details: {
      sourceId: MERGED_INTO_SUBCATEGORY,
      targetId: SUBCATEGORY_1,
      removedName: "Podkategoria 3",
      parts: 5,
      legacyResults: 0,
      labelsAssigned: 0,
      labelsUnified: 0,
      kindChanged: { before: "income", after: "expense" },
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(85),
    batch: null,
    subjects: [{ kind: "category", id: CATEGORY_A }],
    recordedAt: new Date("2026-03-12T09:01:00Z"),
    kind: "category_moved",
    source: "manual",
    details: { categoryId: CATEGORY_A, fromParentId: CATEGORY_B, toParentId: null },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(84),
    batch: null,
    subjects: [{ kind: "category", id: SUBCATEGORY_2 }],
    recordedAt: new Date("2026-03-12T09:00:00Z"),
    kind: "category_moved",
    source: "manual",
    details: { categoryId: SUBCATEGORY_2, fromParentId: CATEGORY_A, toParentId: CATEGORY_B },
    transactionId: null,
    transaction: null,
  },
];

/**
 * The category tree edited: a root added, a subcategory renamed with a new
 * kind, moved up, labels turned on (with items of budgets and terms of fixed
 * items) and off, a category deleted (only its name kept), and a label
 * renamed, alone and joined with another label (with items of budgets, one
 * summed; the columns without a change are not shown).
 */
export const sampleCategoryHistoryItems: HistoryListItem[] = [
  {
    id: entryId(83),
    batch: null,
    subjects: [{ kind: "category", id: LABELED }],
    recordedAt: new Date("2026-03-11T10:07:00Z"),
    kind: "label_renamed",
    source: "manual",
    details: {
      categoryId: LABELED,
      from: "ETYKIETA 1",
      to: "Etykieta 2",
      parts: 3,
      joined: { label: "Etykieta 2", parts: 1 },
      references: [
        { table: "budget_items", updated: 1, merged: 1 },
        { table: "fixed_plan_item_terms", updated: 0, merged: 0 },
        { table: "fixed_plan_matches", updated: 0, merged: 0 },
      ],
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(82),
    batch: null,
    subjects: [{ kind: "category", id: LABELED }],
    recordedAt: new Date("2026-03-11T10:06:00Z"),
    kind: "label_renamed",
    source: "manual",
    details: {
      categoryId: LABELED,
      from: "etykieta 3",
      to: "Etykieta 4",
      parts: 2,
      joined: null,
      references: [],
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(81),
    batch: null,
    subjects: [{ kind: "category", id: DELETED_CATEGORY }],
    recordedAt: new Date("2026-03-11T10:05:00Z"),
    kind: "category_deleted",
    source: "manual",
    details: { categoryId: DELETED_CATEGORY, removedName: "Kategoria D" },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(80),
    batch: null,
    subjects: [{ kind: "category", id: LABELED }],
    recordedAt: new Date("2026-03-11T10:04:00Z"),
    kind: "category_labels_disabled",
    source: "manual",
    details: { categoryId: LABELED, parts: 0 },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(79),
    batch: null,
    subjects: [{ kind: "category", id: LABELED }],
    recordedAt: new Date("2026-03-11T10:03:00Z"),
    kind: "category_labels_enabled",
    source: "manual",
    details: {
      categoryId: LABELED,
      parts: 7,
      references: [
        { table: "budget_items", updated: 2 },
        { table: "fixed_plan_item_terms", updated: 1 },
      ],
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(78),
    batch: null,
    subjects: [{ kind: "category", id: SUBCATEGORY_2 }],
    recordedAt: new Date("2026-03-11T10:02:00Z"),
    kind: "category_reordered",
    source: "manual",
    details: { categoryId: SUBCATEGORY_2, fromPosition: 1, toPosition: 0 },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(77),
    batch: null,
    subjects: [{ kind: "category", id: SUBCATEGORY_1 }],
    recordedAt: new Date("2026-03-11T10:01:00Z"),
    kind: "category_updated",
    source: "manual",
    details: {
      categoryId: SUBCATEGORY_1,
      nameChanged: true,
      before: { kind: "expense" },
      after: { kind: "transfer" },
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(76),
    batch: null,
    subjects: [{ kind: "category", id: CATEGORY_A }],
    recordedAt: new Date("2026-03-11T10:00:00Z"),
    kind: "category_created",
    source: "manual",
    details: { categoryId: CATEGORY_A, parentId: null, kind: "expense", type: "standard" },
    transactionId: null,
    transaction: null,
  },
];

/**
 * The decisions about opening balances, newest first: a balance entered for
 * the first time, a migrated one corrected by hand, a computed balance
 * accepted, a stored one kept at the computed balance of now, and a balance
 * entered by hand deleted (a negative one, on an account deleted since).
 */
export const sampleOpeningBalanceHistoryItems: HistoryListItem[] = [
  {
    id: entryId(92),
    batch: null,
    subjects: [{ kind: "account", id: accountId(9), name: null }],
    recordedAt: new Date("2026-03-12T10:04:00Z"),
    kind: "opening_balance_deleted",
    source: "manual",
    details: {
      accountId: accountId(9),
      month: "2026-02",
      currency: "PLN",
      before: { amountMinor: -250000n, source: "manual", keptComputedMinor: null },
      after: null,
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(91),
    batch: null,
    subjects: [{ kind: "account", id: accountId(2), name: "Dom" }],
    recordedAt: new Date("2026-03-12T10:03:00Z"),
    kind: "opening_balance_difference_kept",
    source: "manual",
    details: {
      accountId: accountId(2),
      month: "2026-03",
      currency: "PLN",
      before: { amountMinor: 512000n, source: "migrated", keptComputedMinor: 498000n },
      after: { amountMinor: 512000n, source: "migrated", keptComputedMinor: 503050n },
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(90),
    batch: null,
    subjects: [{ kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1" }],
    recordedAt: new Date("2026-03-12T10:02:00Z"),
    kind: "opening_balance_computed_accepted",
    source: "manual",
    details: {
      accountId: SAMPLE_ACCOUNT,
      month: "2026-03",
      currency: "PLN",
      before: { amountMinor: 1200000n, source: "manual", keptComputedMinor: 1180000n },
      after: { amountMinor: 1184550n, source: "manual", keptComputedMinor: null },
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(89),
    batch: null,
    subjects: [{ kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1" }],
    recordedAt: new Date("2026-03-12T10:01:00Z"),
    kind: "opening_balance_set",
    source: "manual",
    details: {
      accountId: SAMPLE_ACCOUNT,
      month: "2026-01",
      currency: "PLN",
      before: { amountMinor: 1000000n, source: "migrated", keptComputedMinor: null },
      after: { amountMinor: 1012345n, source: "manual", keptComputedMinor: null },
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(88),
    batch: null,
    subjects: [{ kind: "account", id: accountId(2), name: "Dom" }],
    recordedAt: new Date("2026-03-12T10:00:00Z"),
    kind: "opening_balance_set",
    source: "manual",
    details: {
      accountId: accountId(2),
      month: "2026-02",
      currency: "PLN",
      before: null,
      after: { amountMinor: 450000n, source: "manual", keptComputedMinor: 448000n },
    },
    transactionId: null,
    transaction: null,
  },
];

const SAMPLE_CONNECTION = BankConnectionIdSchema.parse("01900000-0000-7000-8000-000000000701");
const bankAccountId = (n: number) =>
  BankConnectionAccountIdSchema.parse(`01900000-0000-7000-8000-0000000007${String(10 + n)}`);

/**
 * The decisions about the connections to banks, newest first: a download
 * started with the button into two accounts, a merge of accounts that moved
 * the assignment of a bank to the target, the accounts of a bank assigned (one
 * to an account from a first day, one moved to another account, one not
 * downloaded), and the bank connected with a business account among its
 * accounts.
 */
export const sampleBankHistoryItems: HistoryListItem[] = [
  {
    id: entryId(96),
    batch: null,
    subjects: [
      { kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1" },
      { kind: "account", id: accountId(2), name: "Dom" },
    ],
    recordedAt: new Date("2026-03-15T08:00:00Z"),
    kind: "bank_sync_completed",
    source: "bank",
    details: {
      connectionId: SAMPLE_CONNECTION,
      runId: BankSyncRunIdSchema.parse("01900000-0000-7000-8000-000000000731"),
      trigger: "manual",
      inserted: 3,
      counterpartiesFilled: 1,
      held: 2,
      accountIds: [SAMPLE_ACCOUNT, accountId(2)],
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(95),
    batch: null,
    subjects: [{ kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1", mergedIds: [accountId(7)] }],
    recordedAt: new Date("2026-03-14T09:00:00Z"),
    kind: "account_merged",
    source: "manual",
    details: {
      sourceId: accountId(7),
      targetId: SAMPLE_ACCOUNT,
      removedName: "konto 4",
      transactions: 3,
      legacyMapRows: 0,
      openingBalancesSummed: 0,
      openingBalancesDropped: 0,
      bankMappingsMoved: 1,
      fixedPlanTerms: 1,
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(94),
    batch: null,
    subjects: [
      { kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1" },
      { kind: "account", id: accountId(2), name: "Dom" },
    ],
    recordedAt: new Date("2026-03-13T10:01:00Z"),
    kind: "bank_accounts_assigned",
    source: "manual",
    details: {
      connectionId: SAMPLE_CONNECTION,
      changes: [
        {
          connectionAccountId: bankAccountId(1),
          before: { mapping: "unassigned" },
          after: { mapping: "assigned", accountId: SAMPLE_ACCOUNT, fetchFrom: "2026-03-01" },
        },
        {
          connectionAccountId: bankAccountId(2),
          before: { mapping: "assigned", accountId: accountId(2) },
          after: { mapping: "ignored" },
        },
      ],
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(93),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-03-13T10:00:00Z"),
    kind: "bank_connected",
    source: "manual",
    details: { connectionId: SAMPLE_CONNECTION, accounts: 3, businessAccounts: 1 },
    transactionId: null,
    transaction: null,
  },
];

const heldRecordId = (n: number) =>
  BankHeldRecordIdSchema.parse(`01900000-0000-7000-8000-0000000007${String(40 + n)}`);

/** The batch of a transaction added by hand replaced by one of a bank: two entries. */
const REPLACE_BATCH: HistoryBatch = { id: batchId(4), size: 2 };

/** The part the transaction of a bank took from the one added by hand it replaced. */
const REPLACED_PART: PartSnapshot = {
  categoryId: SUBCATEGORY_1,
  amountMinor: -4250n,
  label: null,
  reportingClass: "standard",
  approved: true,
};

/** A transaction of "bank 1", which the decisions point at. */
function bankTransaction(n: number, bookingDate: string, amountMinor: bigint) {
  return {
    id: transactionId(n),
    bookingDate,
    amountMinor,
    accountName: "bank 1",
    currency: "PLN",
  };
}

const BANK_1_SUBJECT: HistorySubject & { name: string } = {
  kind: "account",
  id: SAMPLE_ACCOUNT,
  name: "bank 1",
};

/**
 * The decisions about transactions of banks that waited for one, newest first:
 * a transaction added by hand replaced (and its deletion, in the same batch),
 * a change of the bank taken in (a new date and amount, another description),
 * a transaction kept, an uncertain one added and one skipped, one like a
 * transaction added by hand skipped, and a change taken in for a transaction
 * that is gone since, whose amounts cannot be shown.
 */
export const sampleBankResolvedHistoryItems: HistoryListItem[] = [
  {
    id: entryId(32),
    batch: REPLACE_BATCH,
    subjects: [BANK_1_SUBJECT],
    recordedAt: new Date("2026-03-16T09:00:00Z"),
    kind: "bank_record_resolved",
    source: "manual",
    details: {
      heldRecordId: heldRecordId(1),
      reason: "manual_match",
      decision: "replace",
      accountId: SAMPLE_ACCOUNT,
      replacedTransactionId: transactionId(42),
      parts: { before: [], after: [REPLACED_PART] },
    },
    transactionId: transactionId(41),
    transaction: bankTransaction(41, "2026-03-11", -4250n),
  },
  {
    id: entryId(31),
    batch: REPLACE_BATCH,
    subjects: [BANK_1_SUBJECT],
    recordedAt: new Date("2026-03-16T09:00:00Z"),
    kind: "transaction_deleted",
    source: "manual",
    details: {
      accountId: SAMPLE_ACCOUNT,
      bookingDate: "2026-03-10",
      amountMinor: -4250n,
      currency: "PLN",
      parts: [REPLACED_PART],
    },
    transactionId: transactionId(42),
    transaction: null,
  },
  {
    id: entryId(30),
    batch: null,
    subjects: [BANK_1_SUBJECT],
    recordedAt: new Date("2026-03-16T08:50:00Z"),
    kind: "bank_record_resolved",
    source: "manual",
    details: {
      heldRecordId: heldRecordId(2),
      reason: "changed",
      decision: "apply",
      accountId: SAMPLE_ACCOUNT,
      change: {
        before: { bookingDate: "2026-02-27", amountMinor: -12000n },
        after: { bookingDate: "2026-03-02", amountMinor: -12500n },
        descriptionChanged: true,
        counterpartyChanged: false,
      },
    },
    transactionId: transactionId(43),
    transaction: bankTransaction(43, "2026-03-02", -12500n),
  },
  {
    id: entryId(29),
    batch: null,
    subjects: [BANK_1_SUBJECT],
    recordedAt: new Date("2026-03-16T08:45:00Z"),
    kind: "bank_record_resolved",
    source: "manual",
    details: {
      heldRecordId: heldRecordId(3),
      reason: "changed",
      decision: "keep",
      accountId: SAMPLE_ACCOUNT,
    },
    transactionId: transactionId(44),
    transaction: bankTransaction(44, "2026-03-04", -3999n),
  },
  {
    id: entryId(28),
    batch: null,
    subjects: [BANK_1_SUBJECT],
    recordedAt: new Date("2026-03-16T08:40:00Z"),
    kind: "bank_record_resolved",
    source: "manual",
    details: {
      heldRecordId: heldRecordId(4),
      reason: "uncertain",
      decision: "add",
      accountId: SAMPLE_ACCOUNT,
    },
    transactionId: transactionId(45),
    transaction: bankTransaction(45, "2026-02-20", -1500n),
  },
  {
    id: entryId(27),
    batch: null,
    subjects: [BANK_1_SUBJECT],
    recordedAt: new Date("2026-03-16T08:35:00Z"),
    kind: "bank_record_resolved",
    source: "manual",
    details: {
      heldRecordId: heldRecordId(5),
      reason: "uncertain",
      decision: "skip",
      accountId: SAMPLE_ACCOUNT,
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(26),
    batch: null,
    subjects: [BANK_1_SUBJECT],
    recordedAt: new Date("2026-03-16T08:30:00Z"),
    kind: "bank_record_resolved",
    source: "manual",
    details: {
      heldRecordId: heldRecordId(6),
      reason: "manual_match",
      decision: "skip",
      accountId: SAMPLE_ACCOUNT,
    },
    transactionId: transactionId(46),
    transaction: bankTransaction(46, "2026-03-08", -2000n),
  },
  {
    id: entryId(25),
    batch: null,
    subjects: [BANK_1_SUBJECT],
    recordedAt: new Date("2026-03-16T08:25:00Z"),
    kind: "bank_record_resolved",
    source: "manual",
    details: {
      heldRecordId: heldRecordId(7),
      reason: "changed",
      decision: "apply",
      accountId: SAMPLE_ACCOUNT,
      change: {
        before: { amountMinor: -800n },
        after: { amountMinor: -850n },
        descriptionChanged: false,
        counterpartyChanged: true,
      },
    },
    transactionId: transactionId(47),
    transaction: null,
  },
];

/**
 * A connection to "bank 1" removed, newest first: deleted after a retry, with
 * the name of its bank, and before it the first try, which the intermediary
 * did not confirm, so the connection was kept unused and no name was kept.
 * Both are about the accounts of the app its accounts were assigned to.
 */
export const sampleBankRemovedHistoryItems: HistoryListItem[] = [
  {
    id: entryId(34),
    batch: null,
    subjects: [BANK_1_SUBJECT, { kind: "account", id: accountId(2), name: "Dom" }],
    recordedAt: new Date("2026-03-17T09:05:00Z"),
    kind: "bank_connection_removed",
    source: "manual",
    details: {
      connectionId: SAMPLE_CONNECTION,
      consentRevoked: true,
      bankName: "bank 1",
      accountIds: [SAMPLE_ACCOUNT, accountId(2)],
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: entryId(33),
    batch: null,
    subjects: [BANK_1_SUBJECT, { kind: "account", id: accountId(2), name: "Dom" }],
    recordedAt: new Date("2026-03-17T09:00:00Z"),
    kind: "bank_connection_removed",
    source: "manual",
    details: {
      connectionId: SAMPLE_CONNECTION,
      consentRevoked: false,
      accountIds: [SAMPLE_ACCOUNT, accountId(2)],
    },
    transactionId: null,
    transaction: null,
  },
];

/**
 * The consent of the connection to "bank 1" renewed by a new sign-in: two
 * accounts of the bank kept their choices, one came for the first time and
 * one the bank no longer gives; about the accounts of the app assigned.
 */
export const sampleBankRenewedHistoryItems: HistoryListItem[] = [
  {
    id: entryId(35),
    batch: null,
    subjects: [BANK_1_SUBJECT, { kind: "account", id: accountId(2), name: "Dom" }],
    recordedAt: new Date("2026-03-16T08:30:00Z"),
    kind: "bank_connection_renewed",
    source: "manual",
    details: {
      connectionId: SAMPLE_CONNECTION,
      accountsKept: 2,
      accountsNew: 1,
      accountsMissing: 1,
      accountIds: [SAMPLE_ACCOUNT, accountId(2)],
    },
    transactionId: null,
    transaction: null,
  },
];

/**
 * The plan of March 2026 saved: an item added
 * with its label and class, one removed, one typed by hand in place of the
 * median of 12 months with its note changed, and one whose note alone
 * changed; about the categories of the items.
 */
export const sampleBudgetSavedHistoryItems: HistoryListItem[] = [
  {
    id: entryId(97),
    batch: null,
    subjects: [
      { kind: "category", id: LABELED },
      { kind: "category", id: CATEGORY_B },
      { kind: "category", id: SUBCATEGORY_1 },
      { kind: "category", id: CATEGORY_A },
    ],
    recordedAt: new Date("2026-03-02T09:15:00Z"),
    kind: "budget_saved",
    source: "manual",
    details: {
      budgetId: BudgetIdSchema.parse("01900000-0000-7000-8000-000000000801"),
      month: "2026-03",
      currency: "PLN",
      created: false,
      added: [
        {
          categoryId: LABELED,
          label: "Etykieta 1",
          amountMinor: 100000n,
          reportingClass: "business_expense",
          planningMethod: "manual",
          lookbackMonths: null,
        },
      ],
      removed: [
        {
          categoryId: CATEGORY_B,
          label: null,
          amountMinor: 30000n,
          reportingClass: "standard",
          planningMethod: "manual",
          lookbackMonths: null,
        },
      ],
      changed: [
        {
          before: {
            categoryId: SUBCATEGORY_1,
            label: null,
            amountMinor: 120000n,
            reportingClass: "standard",
            planningMethod: "historical_median",
            lookbackMonths: 12,
          },
          after: {
            categoryId: SUBCATEGORY_1,
            label: null,
            amountMinor: 135000n,
            reportingClass: "standard",
            planningMethod: "manual",
            lookbackMonths: null,
          },
          noteChanged: true,
        },
        {
          before: {
            categoryId: CATEGORY_A,
            label: null,
            amountMinor: 5000n,
            reportingClass: "standard",
            planningMethod: "manual",
            lookbackMonths: null,
          },
          after: {
            categoryId: CATEGORY_A,
            label: null,
            amountMinor: 5000n,
            reportingClass: "standard",
            planningMethod: "manual",
            lookbackMonths: null,
          },
          noteChanged: true,
        },
      ],
    },
    transactionId: null,
    transaction: null,
  },
];

/** IDs of the entries about fixed items, apart from those above. */
const fixedEntryId = (n: number) =>
  HistoryEntryIdSchema.parse(`01900000-0000-7000-8000-0000000a00${String(n).padStart(2, "0")}`);

const FIXED_ITEM = FixedPlanItemIdSchema.parse("01900000-0000-7000-8000-000000000901");
// Deleted since: its entries keep the name it had.
const DELETED_FIXED_ITEM = FixedPlanItemIdSchema.parse("01900000-0000-7000-8000-000000000902");

/** A fixed item the entries below are about, named "Czynsz testowy". */
export const sampleHistoryFixedItem: HistorySubject = { kind: "fixed_plan_item", id: FIXED_ITEM };

const FIXED_ITEM_SUBJECT = { kind: "fixed_plan_item", id: FIXED_ITEM, name: "Czynsz testowy" } as const;
const FIXED_ACCOUNT_SUBJECT = { kind: "account", id: SAMPLE_ACCOUNT, name: "bank 1" } as const;

/** The terms of the fixed item: 1 500,00 zł a month in a subcategory, from the account. */
const FIXED_TERMS = {
  effectiveFrom: "2026-01-01",
  amountMinor: 150000n,
  categoryId: SUBCATEGORY_1,
  label: null,
  reportingClass: "standard",
  accountId: SAMPLE_ACCOUNT,
} as const;

/** The matched transaction of the rent of May, still there. */
const RENT_PAYMENT = {
  id: transactionId(60),
  bookingDate: "2026-05-11",
  amountMinor: -152000n,
  accountName: "bank 1",
  currency: "PLN",
} as const;

/**
 * The decisions about fixed items, newest first: a transaction added by hand
 * deleted, which broke the match of an occurrence, the match of an occurrence
 * confirmed, one undone and a candidate turned down, an occurrence given
 * another amount and one skipped, the item ended, changed from April (another
 * amount and a labeled category, a later change replaced, a new name), its
 * schedule changed before its first occurrence, added, and one item deleted
 * since.
 */
export const sampleFixedItemHistoryItems: HistoryListItem[] = [
  {
    id: fixedEntryId(11),
    batch: null,
    subjects: [FIXED_ACCOUNT_SUBJECT, FIXED_ITEM_SUBJECT],
    recordedAt: new Date("2026-06-02T10:00:00Z"),
    kind: "transaction_deleted",
    source: "manual",
    details: {
      accountId: SAMPLE_ACCOUNT,
      bookingDate: "2026-06-01",
      amountMinor: -150000n,
      currency: "PLN",
      parts: [],
      fixedPlanMatch: { itemId: FIXED_ITEM, dueDate: "2026-06-01" },
    },
    transactionId: transactionId(61),
    transaction: null,
  },
  {
    id: fixedEntryId(10),
    batch: null,
    subjects: [FIXED_ITEM_SUBJECT, { kind: "category", id: LABELED }],
    recordedAt: new Date("2026-05-12T09:15:00Z"),
    kind: "fixed_occurrence_matched",
    source: "manual",
    details: {
      itemId: FIXED_ITEM,
      dueDate: "2026-05-10",
      currency: "PLN",
      resolved: {
        amountMinor: 162050n,
        categoryId: LABELED,
        label: "Etykieta 1",
        reportingClass: "business_expense",
      },
    },
    transactionId: RENT_PAYMENT.id,
    transaction: RENT_PAYMENT,
  },
  {
    id: fixedEntryId(9),
    batch: null,
    subjects: [FIXED_ITEM_SUBJECT, { kind: "category", id: LABELED }],
    recordedAt: new Date("2026-05-12T09:10:00Z"),
    kind: "fixed_occurrence_unmatched",
    source: "manual",
    details: {
      itemId: FIXED_ITEM,
      dueDate: "2026-05-10",
      currency: "PLN",
      resolved: {
        amountMinor: 162050n,
        categoryId: LABELED,
        label: "Etykieta 1",
        reportingClass: "business_expense",
      },
    },
    transactionId: transactionId(62),
    transaction: null,
  },
  {
    id: fixedEntryId(8),
    batch: null,
    subjects: [FIXED_ITEM_SUBJECT, { kind: "category", id: LABELED }],
    recordedAt: new Date("2026-05-12T09:05:00Z"),
    kind: "fixed_candidate_dismissed",
    source: "manual",
    details: { itemId: FIXED_ITEM, dueDate: "2026-05-10", categoryId: LABELED },
    transactionId: transactionId(63),
    transaction: {
      id: transactionId(63),
      bookingDate: "2026-05-08",
      amountMinor: -4500n,
      accountName: "bank 1",
      currency: "PLN",
    },
  },
  {
    id: fixedEntryId(1),
    batch: null,
    subjects: [FIXED_ITEM_SUBJECT, { kind: "category", id: LABELED }, FIXED_ACCOUNT_SUBJECT],
    recordedAt: new Date("2026-05-04T08:30:00Z"),
    kind: "fixed_occurrence_set",
    source: "manual",
    details: {
      itemId: FIXED_ITEM,
      currency: "PLN",
      dueDate: "2026-05-10",
      before: { skipped: false, amountMinor: null },
      after: { skipped: false, amountMinor: 162050n },
      categoryId: LABELED,
      accountId: SAMPLE_ACCOUNT,
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: fixedEntryId(2),
    batch: null,
    subjects: [FIXED_ITEM_SUBJECT, { kind: "category", id: SUBCATEGORY_1 }, FIXED_ACCOUNT_SUBJECT],
    recordedAt: new Date("2026-03-28T17:05:00Z"),
    kind: "fixed_occurrence_set",
    source: "manual",
    details: {
      itemId: FIXED_ITEM,
      currency: "PLN",
      dueDate: "2026-03-10",
      before: { skipped: false, amountMinor: null },
      after: { skipped: true, amountMinor: null },
      categoryId: SUBCATEGORY_1,
      accountId: SAMPLE_ACCOUNT,
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: fixedEntryId(3),
    batch: null,
    subjects: [FIXED_ITEM_SUBJECT, { kind: "category", id: LABELED }, FIXED_ACCOUNT_SUBJECT],
    recordedAt: new Date("2026-03-20T12:00:00Z"),
    kind: "fixed_item_ended",
    source: "manual",
    details: {
      itemId: FIXED_ITEM,
      endDate: { before: null, after: "2026-12-31" },
      removedEvents: 2,
      categoryId: LABELED,
      accountId: SAMPLE_ACCOUNT,
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: fixedEntryId(4),
    batch: null,
    subjects: [
      FIXED_ITEM_SUBJECT,
      { kind: "category", id: SUBCATEGORY_1 },
      FIXED_ACCOUNT_SUBJECT,
      { kind: "category", id: LABELED },
    ],
    recordedAt: new Date("2026-03-15T10:20:00Z"),
    kind: "fixed_item_changed",
    source: "manual",
    details: {
      itemId: FIXED_ITEM,
      currency: "PLN",
      fromMonth: "2026-04",
      before: FIXED_TERMS,
      after: {
        ...FIXED_TERMS,
        effectiveFrom: "2026-04-01",
        amountMinor: 162000n,
        categoryId: LABELED,
        label: "Etykieta 1",
        reportingClass: "business_expense",
      },
      replacedLaterTerms: 1,
      nameChanged: true,
      noteChanged: false,
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: fixedEntryId(5),
    batch: null,
    subjects: [FIXED_ITEM_SUBJECT, { kind: "category", id: SUBCATEGORY_1 }, FIXED_ACCOUNT_SUBJECT],
    recordedAt: new Date("2025-12-20T09:00:00Z"),
    kind: "fixed_item_changed",
    source: "manual",
    details: {
      itemId: FIXED_ITEM,
      currency: "PLN",
      fromMonth: "2026-01",
      before: FIXED_TERMS,
      after: FIXED_TERMS,
      replacedLaterTerms: 0,
      nameChanged: false,
      noteChanged: true,
      schedule: {
        before: { frequency: "monthly", interval: 1, startDate: "2026-01-31", endDate: null },
        after: { frequency: "monthly", interval: 3, startDate: "2026-01-10", endDate: null },
      },
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: fixedEntryId(6),
    batch: null,
    subjects: [FIXED_ITEM_SUBJECT, { kind: "category", id: SUBCATEGORY_1 }, FIXED_ACCOUNT_SUBJECT],
    recordedAt: new Date("2025-12-18T15:45:00Z"),
    kind: "fixed_item_created",
    source: "manual",
    details: {
      itemId: FIXED_ITEM,
      direction: "expense",
      currency: "PLN",
      schedule: { frequency: "monthly", interval: 1, startDate: "2026-01-31", endDate: null },
      terms: FIXED_TERMS,
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: fixedEntryId(7),
    batch: null,
    subjects: [
      {
        kind: "fixed_plan_item",
        id: DELETED_FIXED_ITEM,
        name: null,
        removedName: "Subskrypcja",
      },
      { kind: "category", id: CATEGORY_A },
    ],
    recordedAt: new Date("2025-12-10T11:10:00Z"),
    kind: "fixed_item_deleted",
    source: "manual",
    details: {
      itemId: DELETED_FIXED_ITEM,
      removedName: "Subskrypcja",
      terms: [
        {
          effectiveFrom: "2026-02-01",
          amountMinor: 4999n,
          categoryId: CATEGORY_A,
          label: null,
          reportingClass: "standard",
          accountId: null,
        },
      ],
    },
    transactionId: null,
    transaction: null,
  },
];

/** IDs of the entries about classification rules, apart from those above. */
const ruleEntryId = (n: number) =>
  HistoryEntryIdSchema.parse(`01900000-0000-7000-8000-0000000b00${String(n).padStart(2, "0")}`);

const RULE = ClassificationRuleIdSchema.parse("01900000-0000-7000-8000-000000000e01");
// Deleted since: hidden, so its row still names it by what it matched.
const DELETED_RULE = ClassificationRuleIdSchema.parse("01900000-0000-7000-8000-000000000e02");

/** A rule the entries below are about: "opis zawiera „Sklep 1”" in the labeled category. */
export const sampleHistoryRule: HistorySubject = { kind: "classification_rule", id: RULE };

/** What the rule matches and suggests, as its filter card names it. */
export const sampleHistoryRuleName: RuleSubjectName = {
  match: { mode: "contains", text: "Sklep 1" },
  categoryId: LABELED,
  label: "Etykieta 1",
};

const RULE_SUBJECT = {
  kind: "classification_rule",
  id: RULE,
  name: sampleHistoryRuleName,
} as const;

/**
 * The decisions about rules, newest first: a rule of an expression deleted,
 * and one added with a label, the business class, a priority and narrowed to
 * expenses of one account.
 */
export const sampleRuleHistoryItems: HistoryListItem[] = [
  {
    id: ruleEntryId(2),
    batch: null,
    subjects: [
      {
        kind: "classification_rule",
        id: DELETED_RULE,
        name: {
          match: { mode: "regex", text: "^przelew .* czynsz$" },
          categoryId: SUBCATEGORY_1,
          label: null,
        },
      },
      { kind: "category", id: SUBCATEGORY_1 },
    ],
    recordedAt: new Date("2026-04-02T08:30:00Z"),
    kind: "rule_deleted",
    source: "manual",
    details: {
      ruleId: DELETED_RULE,
      kind: "description_pattern",
      categoryId: SUBCATEGORY_1,
      label: null,
      reportingClass: "standard",
      priority: 100,
      direction: null,
      accountId: null,
      origin: "manual",
    },
    transactionId: null,
    transaction: null,
  },
  {
    id: ruleEntryId(1),
    batch: null,
    subjects: [RULE_SUBJECT, { kind: "category", id: LABELED }, FIXED_ACCOUNT_SUBJECT],
    recordedAt: new Date("2026-04-01T10:00:00Z"),
    kind: "rule_created",
    source: "manual",
    details: {
      ruleId: RULE,
      kind: "description_pattern",
      categoryId: LABELED,
      label: "Etykieta 1",
      reportingClass: "business_expense",
      priority: 50,
      direction: "expense",
      accountId: SAMPLE_ACCOUNT,
      origin: "manual",
    },
    transactionId: null,
    transaction: null,
  },
];

/** Approvals taken from a suggestion: of a rule of the description, and of another source. */
export const sampleSuggestionHistoryItems: HistoryListItem[] = [
  {
    id: ruleEntryId(4),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-04-03T09:15:00Z"),
    kind: "classification_assigned",
    source: "manual",
    details: {
      before: [],
      after: [part(SUBCATEGORY_1, -4590n)],
      suggestion: { source: "description_rule" },
    },
    transactionId: transactionId(40),
    transaction: {
      id: transactionId(40),
      bookingDate: "2026-04-02",
      amountMinor: -4590n,
      accountName: "bank 1",
      currency: "PLN",
    },
  },
  {
    id: ruleEntryId(3),
    batch: null,
    subjects: [],
    recordedAt: new Date("2026-04-03T09:10:00Z"),
    kind: "classification_assigned",
    source: "manual",
    details: {
      before: [],
      after: [part(LABELED, -2000n, { label: "Etykieta 1" })],
      suggestion: { source: "exact_history" },
    },
    transactionId: transactionId(41),
    transaction: null,
  },
];

const tagEntryId = (n: number) =>
  HistoryEntryIdSchema.parse(`01900000-0000-7000-8000-0000000c00${String(n).padStart(2, "0")}`);
const tagId = (n: number) =>
  TagIdSchema.parse(`01900000-0000-7000-8000-000000000d${String(n).padStart(2, "0")}`);

const TAG = tagId(1);
const OTHER_TAG = tagId(2);
// Deleted since: named by the name the entry of its deletion kept.
const DELETED_TAG = tagId(3);

/** A tag the entries below are about. */
export const sampleHistoryTag: HistorySubject = { kind: "tag", id: TAG };

const TAG_SUBJECT = { kind: "tag", id: TAG, name: "remont" } as const;
const OTHER_TAG_SUBJECT = { kind: "tag", id: OTHER_TAG, name: "wyjazd B" } as const;
const DELETED_TAG_SUBJECT = {
  kind: "tag",
  id: DELETED_TAG,
  name: null,
  removedName: "wyjazd A",
} as const;

/**
 * The decisions about tags, newest first: a transaction added by hand deleted
 * with its tags, a tag deleted, the tags of a transaction changed, a tag given
 * another colour and another name, and one made.
 */
export const sampleTagHistoryItems: HistoryListItem[] = [
  {
    id: tagEntryId(6),
    batch: null,
    subjects: [FIXED_ACCOUNT_SUBJECT, TAG_SUBJECT, DELETED_TAG_SUBJECT],
    recordedAt: new Date("2026-04-06T12:00:00Z"),
    kind: "transaction_deleted",
    source: "manual",
    details: {
      accountId: SAMPLE_ACCOUNT,
      bookingDate: "2026-04-02",
      amountMinor: -3000n,
      currency: "PLN",
      parts: [],
      tagIds: [TAG, DELETED_TAG],
    },
    transactionId: transactionId(52),
    transaction: null,
  },
  {
    id: tagEntryId(5),
    batch: null,
    subjects: [DELETED_TAG_SUBJECT],
    recordedAt: new Date("2026-04-06T11:00:00Z"),
    kind: "tag_deleted",
    source: "manual",
    details: { tagId: DELETED_TAG, removedName: "wyjazd A", transactions: 12 },
    transactionId: null,
    transaction: null,
  },
  {
    id: tagEntryId(4),
    batch: null,
    subjects: [TAG_SUBJECT, OTHER_TAG_SUBJECT, DELETED_TAG_SUBJECT],
    recordedAt: new Date("2026-04-05T10:30:00Z"),
    kind: "transaction_tags_changed",
    source: "manual",
    details: { added: [TAG, OTHER_TAG], removed: [DELETED_TAG] },
    transactionId: transactionId(51),
    transaction: {
      id: transactionId(51),
      bookingDate: "2026-04-01",
      amountMinor: -12000n,
      accountName: "bank 1",
      currency: "PLN",
    },
  },
  {
    id: tagEntryId(3),
    batch: null,
    subjects: [TAG_SUBJECT],
    recordedAt: new Date("2026-04-04T09:20:00Z"),
    kind: "tag_recolored",
    source: "manual",
    details: { tagId: TAG, before: "tag_1", after: "tag_12" },
    transactionId: null,
    transaction: null,
  },
  {
    id: tagEntryId(2),
    batch: null,
    subjects: [TAG_SUBJECT],
    recordedAt: new Date("2026-04-04T09:10:00Z"),
    kind: "tag_renamed",
    source: "manual",
    details: { tagId: TAG },
    transactionId: null,
    transaction: null,
  },
  {
    id: tagEntryId(1),
    batch: null,
    subjects: [TAG_SUBJECT],
    recordedAt: new Date("2026-04-04T09:00:00Z"),
    kind: "tag_created",
    source: "manual",
    details: { tagId: TAG, color: "tag_1" },
    transactionId: null,
    transaction: null,
  },
];
