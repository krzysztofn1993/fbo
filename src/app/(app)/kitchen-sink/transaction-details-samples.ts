// Made-up transactions for the details view in the kitchen sink: one with
// everything filled in and waiting for review (split parts, a long category
// path and label, a scope and a person set by hand, a comment of two lines,
// two possible duplicates, the trace of a bank sync), one approved with the trace of a spreadsheet row (a long file
// name and raw value), one entered by hand in the old version (a trace with no
// fields), and one with nothing (no parts, description, operation date or
// source trace), in another currency, and one downloaded from a bank through
// an active connection. Then the categories their parts can be
// approved in, and transactions for the approval form alone: one part waiting
// for review, one in a labeled category, a split that does not sum to its
// amount, an approved split, and an approved transaction whose approval cannot
// be withdrawn. Last, the rows of the split editor in each of its states, a
// part whose label suggests the business tax class, and an approved part that
// two equal parts were merged into.

import type { ClassificationTransaction } from "@/components/transactions/classification-form";
import type { SplitRowDraft } from "@/components/transactions/split-editor";
import {
  type CategoryApprovalOption,
  categoryApprovalOptions,
} from "@/lib/catalog/category-options";
import type { RootCategoryNode } from "@/lib/catalog/queries";
import {
  AccountIdSchema,
  CategoryIdSchema,
  PersonIdSchema,
  TransactionIdSchema,
  TransactionPartIdSchema,
} from "@/lib/ids";
import { taxLabelKey } from "@/lib/transactions/classification-approval";
import type { TransactionDetails } from "@/lib/transactions/queries";

const transactionId = (n: number) =>
  TransactionIdSchema.parse(`01900000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`);
const partId = (n: number) =>
  TransactionPartIdSchema.parse(`01900000-0000-7000-8000-0000000002${String(n).padStart(2, "0")}`);
const categoryId = (n: number) =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000003${String(n).padStart(2, "0")}`);
/** The made-up accounts of the kitchen sink (`sampleAccounts` there, 1–4) and of these transactions. */
export const sampleAccountId = (n: number) =>
  AccountIdSchema.parse(`01900000-0000-7000-8000-00000000010${n}`);
/** The made-up people of the kitchen sink (`samplePeople` there). */
export const samplePersonId = (n: number) =>
  PersonIdSchema.parse(`01900000-0000-7000-8000-00000000020${n}`);

/** The person fields of a transaction that takes the person of its account. */
function asAccountPerson(n: number, name: string) {
  return {
    personOverrideId: null,
    personId: samplePersonId(n),
    personName: name,
    accountPersonName: name,
  };
}

export const sampleTransactionDetails: TransactionDetails = {
  id: transactionId(1),
  bookingDate: "2026-03-06",
  operationDate: "2026-03-05",
  description: "Zakupy podzielone na trzy części, z długim opisem, który musi się zawinąć",
  amountMinor: -250000n,
  origin: "legacy_migration",
  accountId: sampleAccountId(5),
  accountName: "Oszczędności i inwestycje osoby A",
  accountReportingScope: "business",
  reportingScopeOverride: "personal",
  personOverrideId: samplePersonId(2),
  personId: samplePersonId(2),
  personName: "osoba B",
  accountPersonName: "osoba A",
  comment: "Zwrot części kosztów od osoby B w kwietniu.\nDruga linia komentarza zostaje pod pierwszą.",
  counterpartyName: null,
  currency: "PLN",
  state: "needs_review",
  sourceKind: "bank_api",
  sourceTrace: {
    sourceFileName: null,
    sourceSheet: null,
    sourceCell: null,
    sourceRecordIndex: null,
    rawSourceValue: null,
    importerType: null,
    importerVersion: null,
    bankName: "bank 1",
    bankProvider: "provider 1",
    bankCountry: "PL",
    bankSyncStartedAt: new Date("2026-03-06T23:15:00Z"),
  },
  bankSource: null,
  parts: [
    {
      id: partId(1),
      categoryId: categoryId(1),
      categoryType: "standard",
      categoryKind: "expense",
      categorySelectable: true,
      categoryName: "Ubezpieczenie odpowiedzialności cywilnej",
      parentCategoryName: "Ubezpieczenia i zabezpieczenia długoterminowe",
      amountMinor: -150000n,
      label: "Przedpłata ubezpieczeniowa za cały rok z góry",
      reportingClass: "business_expense",
      approved: true,
    },
    {
      id: partId(2),
      categoryId: categoryId(2),
      categoryType: "standard",
      categoryKind: "expense",
      categorySelectable: true,
      categoryName: "Kategoria A",
      parentCategoryName: null,
      amountMinor: -80000n,
      label: null,
      reportingClass: "standard",
      approved: false,
    },
    {
      id: partId(3),
      categoryId: categoryId(3),
      categoryType: "standard",
      categoryKind: "expense",
      categorySelectable: true,
      categoryName: "Podkategoria 3",
      parentCategoryName: "Kategoria C",
      amountMinor: -20000n,
      label: null,
      reportingClass: "savings_investment",
      approved: false,
    },
  ],
  possibleDuplicates: [
    {
      id: transactionId(2),
      bookingDate: "2026-03-05",
      amountMinor: -250000n,
      currency: "PLN",
      description: "Zakupy z arkusza",
      origin: "legacy_migration",
      sourceKind: "legacy_excel",
    },
    {
      id: transactionId(3),
      bookingDate: "2026-03-06",
      amountMinor: -250000n,
      currency: "PLN",
      description: null,
      origin: "legacy_migration",
      sourceKind: null,
    },
  ],
  hasPossibleDuplicate: true,
  categorySuggestion: null,
  version: "1771000000000000",
};

export const sampleApprovedTransactionDetails: TransactionDetails = {
  id: transactionId(5),
  bookingDate: "2026-03-10",
  operationDate: "2026-03-10",
  description: "Wynagrodzenie za marzec",
  amountMinor: 900000n,
  origin: "legacy_migration",
  accountId: sampleAccountId(6),
  accountName: "Konto osoby A",
  accountReportingScope: "personal",
  reportingScopeOverride: null,
  ...asAccountPerson(1, "osoba A"),
  comment: null,
  counterpartyName: null,
  currency: "PLN",
  state: "approved",
  sourceKind: "legacy_excel",
  sourceTrace: {
    sourceFileName: "plik_1_zestawienie_wydatkow_domowych_za_caly_rok_2026_wersja_ostateczna.xlsx",
    sourceSheet: "Arkusz 1",
    sourceCell: "B12",
    sourceRecordIndex: 11,
    rawSourceValue:
      "Wynagrodzenie za marzec;9000,00;10.03.2026;przelew_przychodzacy_na_konto_osoby_A_bez_spacji",
    importerType: "importer 1",
    importerVersion: "1.0",
    bankName: null,
    bankProvider: null,
    bankCountry: null,
    bankSyncStartedAt: null,
  },
  bankSource: null,
  parts: [
    {
      id: partId(4),
      categoryId: categoryId(8),
      categoryType: "standard",
      categoryKind: "income",
      categorySelectable: true,
      categoryName: "Kategoria G",
      parentCategoryName: null,
      amountMinor: 900000n,
      label: null,
      reportingClass: "standard",
      approved: true,
    },
  ],
  possibleDuplicates: [],
  hasPossibleDuplicate: false,
  categorySuggestion: null,
  version: "1772000000000000",
};

export const sampleManualTransactionDetails: TransactionDetails = {
  id: transactionId(6),
  bookingDate: "2026-03-09",
  operationDate: null,
  description: "Wpisana ręcznie",
  amountMinor: -3500n,
  origin: "legacy_migration",
  accountId: sampleAccountId(6),
  accountName: "Konto osoby A",
  accountReportingScope: "personal",
  reportingScopeOverride: null,
  ...asAccountPerson(1, "osoba A"),
  comment: null,
  counterpartyName: null,
  currency: "PLN",
  state: "approved",
  sourceKind: "manual",
  sourceTrace: {
    sourceFileName: null,
    sourceSheet: null,
    sourceCell: null,
    sourceRecordIndex: null,
    rawSourceValue: null,
    importerType: null,
    importerVersion: null,
    bankName: null,
    bankProvider: null,
    bankCountry: null,
    bankSyncStartedAt: null,
  },
  bankSource: null,
  parts: [
    {
      id: partId(5),
      categoryId: categoryId(4),
      categoryType: "standard",
      categoryKind: "expense",
      categorySelectable: true,
      categoryName: "Kategoria D",
      parentCategoryName: null,
      amountMinor: -3500n,
      label: null,
      reportingClass: "standard",
      approved: true,
    },
  ],
  possibleDuplicates: [],
  hasPossibleDuplicate: false,
  categorySuggestion: null,
  version: "1773000000000000",
};

export const sampleBareTransactionDetails: TransactionDetails = {
  id: transactionId(4),
  bookingDate: "2026-03-12",
  operationDate: null,
  description: null,
  amountMinor: 4200n,
  origin: "legacy_migration",
  accountId: sampleAccountId(2),
  accountName: "Ćwiczebne konto",
  accountReportingScope: "excluded",
  reportingScopeOverride: null,
  ...asAccountPerson(1, "osoba A"),
  comment: null,
  counterpartyName: null,
  currency: "EUR",
  state: "unclassified",
  sourceKind: null,
  sourceTrace: null,
  bankSource: null,
  parts: [],
  possibleDuplicates: [],
  hasPossibleDuplicate: false,
  categorySuggestion: null,
  version: "1774000000000000",
};

/**
 * A transaction downloaded from a bank through a connection that is active,
 * not classified yet, with the name of the other party the bank gave and the
 * trace of its first download.
 */
export const sampleBankTransactionDetails: TransactionDetails = {
  id: transactionId(18),
  bookingDate: "2026-03-14",
  operationDate: "2026-03-13",
  description: "zakupy 1 · sklep 1",
  amountMinor: -4250n,
  origin: "bank",
  accountId: sampleAccountId(6),
  accountName: "Konto osoby A",
  accountReportingScope: "personal",
  reportingScopeOverride: null,
  ...asAccountPerson(1, "osoba A"),
  comment: null,
  counterpartyName: "sklep 1",
  currency: "PLN",
  state: "unclassified",
  sourceKind: null,
  sourceTrace: null,
  bankSource: {
    bankName: "bank 1",
    bankCountry: "PL",
    provider: "enable_banking",
    firstSyncedAt: new Date("2026-03-15T07:00:00Z"),
    connectionStatus: "active",
    connectionDeletedAt: null,
  },
  parts: [],
  possibleDuplicates: [],
  hasPossibleDuplicate: false,
  categorySuggestion: null,
  version: "1775000000000000",
};

/**
 * A transaction downloaded from a bank through a connection deleted since:
 * its trace names the day the connection was deleted.
 */
export const sampleDeletedConnectionTransactionDetails: TransactionDetails = {
  ...sampleBankTransactionDetails,
  id: transactionId(19),
  bankSource: {
    bankName: "bank 1",
    bankCountry: "PL",
    provider: "enable_banking",
    firstSyncedAt: new Date("2026-03-15T07:00:00Z"),
    connectionStatus: "deleted",
    connectionDeletedAt: new Date("2026-03-17T09:05:00Z"),
  },
  version: "1775000000000001",
};

/** A cash payment added by hand: its date, amount and description can be corrected. */
export const sampleAddedByHandTransactionDetails: TransactionDetails = {
  id: transactionId(17),
  bookingDate: "2026-03-14",
  operationDate: null,
  description: "Wydatek gotówką",
  amountMinor: -4550n,
  origin: "manual",
  accountId: sampleAccountId(4),
  accountName: "Dom",
  accountReportingScope: "personal",
  reportingScopeOverride: null,
  ...asAccountPerson(1, "osoba A"),
  comment: "Komentarz do wydatku gotówką.",
  counterpartyName: null,
  currency: "PLN",
  state: "approved",
  sourceKind: null,
  sourceTrace: null,
  bankSource: null,
  parts: [
    {
      id: partId(6),
      categoryId: categoryId(4),
      categoryType: "standard",
      categoryKind: "expense",
      categorySelectable: true,
      categoryName: "Kategoria D",
      parentCategoryName: null,
      amountMinor: -4550n,
      label: null,
      reportingClass: "standard",
      approved: true,
    },
  ],
  possibleDuplicates: [],
  hasPossibleDuplicate: false,
  categorySuggestion: null,
  version: "1782000000000000",
};

// The categories of the parts above, plus a labeled one, as a tree: the roots
// with subcategories cannot take a part, so they are no option.
const sampleApprovalTree: RootCategoryNode[] = [
  {
    id: categoryId(10),
    name: "Ubezpieczenia i zabezpieczenia długoterminowe",
    kind: "expense",
    type: "standard",
    children: [
      {
        id: categoryId(1),
        name: "Ubezpieczenie odpowiedzialności cywilnej",
        kind: "expense",
        type: "standard",
      },
    ],
  },
  { id: categoryId(2), name: "Kategoria A", kind: "expense", type: "standard", children: [] },
  { id: categoryId(5), name: "Kategoria B", kind: "expense", type: "labeled", children: [] },
  {
    id: categoryId(11),
    name: "Kategoria C",
    kind: "expense",
    type: "standard",
    children: [{ id: categoryId(3), name: "Podkategoria 3", kind: "expense", type: "standard" }],
  },
  { id: categoryId(4), name: "Kategoria D", kind: "expense", type: "standard", children: [] },
  { id: categoryId(6), name: "Kategoria E", kind: "expense", type: "labeled", children: [] },
  { id: categoryId(7), name: "Kategoria F", kind: "transfer", type: "standard", children: [] },
  { id: categoryId(8), name: "Kategoria G", kind: "income", type: "standard", children: [] },
  { id: categoryId(12), name: "Zwroty", kind: "income", type: "labeled", children: [] },
];

/** The labels the labeled categories use, which their label fields suggest. */
const sampleCategoryLabels = new Map([
  [categoryId(5), ["Etykieta 1", "Etykieta 2", "Etykieta z bardzo długą nazwą"]],
  [categoryId(12), ["Zwrot 1"]],
]);

export const sampleApprovalOptions: CategoryApprovalOption[] = categoryApprovalOptions(
  sampleApprovalTree,
  sampleCategoryLabels,
);

/** One part waiting for review, its amount the whole amount. */
export const sampleNeedsReviewClassification: ClassificationTransaction = {
  id: transactionId(7),
  state: "needs_review",
  amountMinor: -4500n,
  currency: "PLN",
  version: "1775000000000000",
  parts: [
    {
      categoryId: categoryId(3),
      categoryType: "standard",
      categoryKind: "expense",
      categorySelectable: true,
      categoryName: "Podkategoria 3",
      parentCategoryName: "Kategoria C",
      label: null,
      amountMinor: -4500n,
      reportingClass: "standard",
      approved: false,
    },
  ],
};

/** One part waiting for review in a labeled category. */
export const sampleLabeledClassification: ClassificationTransaction = {
  id: transactionId(8),
  state: "needs_review",
  amountMinor: -12000n,
  currency: "PLN",
  version: "1776000000000000",
  parts: [
    {
      categoryId: categoryId(5),
      categoryType: "labeled",
      categoryKind: "expense",
      categorySelectable: true,
      categoryName: "Kategoria B",
      parentCategoryName: null,
      label: "etykieta 1",
      amountMinor: -12000n,
      reportingClass: "standard",
      approved: false,
    },
  ],
};

/**
 * One part waiting for review in a labeled category, its label from the old
 * version longer than a label may be: no "Approve", a word on why.
 */
export const sampleLongLabelClassification: ClassificationTransaction = {
  ...sampleLabeledClassification,
  id: transactionId(10),
  version: "1776500000000000",
  parts: sampleLabeledClassification.parts.map((part) => ({
    ...part,
    label: "bardzo długa etykieta ze starej wersji ".repeat(6).trim(),
  })),
};

/** A split whose parts do not sum to the amount: nothing to approve here. */
export const sampleUnapprovableSplitClassification: ClassificationTransaction = {
  id: transactionId(9),
  state: "needs_review",
  amountMinor: -10000n,
  currency: "PLN",
  version: "1777000000000000",
  parts: [
    {
      categoryId: categoryId(2),
      categoryType: "standard",
      categoryKind: "expense",
      categorySelectable: true,
      categoryName: "Kategoria A",
      parentCategoryName: null,
      label: null,
      amountMinor: -6000n,
      reportingClass: "standard",
      approved: false,
    },
    {
      categoryId: categoryId(4),
      categoryType: "standard",
      categoryKind: "expense",
      categorySelectable: true,
      categoryName: "Kategoria D",
      parentCategoryName: null,
      label: null,
      amountMinor: -3000n,
      reportingClass: "standard",
      approved: false,
    },
  ],
};

/** An approved split: its approval can be withdrawn, the split stays. */
export const sampleApprovedSplitClassification: ClassificationTransaction = {
  id: transactionId(11),
  state: "approved",
  amountMinor: -10000n,
  currency: "PLN",
  version: "1778000000000000",
  parts: sampleUnapprovableSplitClassification.parts.map((part, index) => ({
    ...part,
    amountMinor: index === 0 ? -7000n : -3000n,
    approved: true,
  })),
};

/**
 * One approved part in a root category that has subcategories (from the old
 * version): it could not be approved again unchanged, so its approval cannot
 * be withdrawn; a word on why.
 */
export const sampleUnwithdrawableClassification: ClassificationTransaction = {
  id: transactionId(12),
  state: "approved",
  amountMinor: -6400n,
  currency: "PLN",
  version: "1779000000000000",
  parts: [
    {
      categoryId: categoryId(11),
      categoryType: "standard",
      categoryKind: "expense",
      categorySelectable: false,
      categoryName: "Kategoria C",
      parentCategoryName: null,
      label: null,
      amountMinor: -6400n,
      reportingClass: "standard",
      approved: true,
    },
  ],
};

/** An expense without parts, split in the editor samples below. */
export const sampleSplitClassification: ClassificationTransaction = {
  id: transactionId(13),
  state: "unclassified",
  amountMinor: -10000n,
  currency: "PLN",
  version: "1780000000000000",
  parts: [],
};

/** An inflow without parts, for the refund warning. */
export const sampleSplitInflowClassification: ClassificationTransaction = {
  ...sampleSplitClassification,
  id: transactionId(14),
  amountMinor: 10000n,
  version: "1781000000000000",
};

/**
 * The rows of the split editor of `sampleSplitClassification` (100,00 zł),
 * in categories that are no `mixed` ones: an expense standard category, an
 * expense subcategory, a labeled expense category and a transfer category.
 */
export const sampleSplitRows = {
  /** 25,00 zł left to split. */
  remaining: [
    { categoryId: categoryId(2), amount: "40,00" },
    { categoryId: categoryId(3), amount: "35", reportingClass: "savings_investment" },
  ],
  /** The whole amount split: the save is offered. */
  complete: [
    { categoryId: categoryId(2), amount: "70,00" },
    { categoryId: categoryId(6), amount: "30,00", label: "etykieta 2" },
  ],
  /** 10,00 zł too much. */
  exceeded: [
    { categoryId: categoryId(2), amount: "80,00" },
    { categoryId: categoryId(3), amount: "30,00" },
  ],
  /** No category on the first part, no label on the second. */
  missing: [
    { categoryId: null, amount: "60,00" },
    { categoryId: categoryId(6), amount: "40,00" },
  ],
  /** An expense with a transfer. */
  kindsMixed: [
    { categoryId: categoryId(2), amount: "60,00" },
    { categoryId: categoryId(7), amount: "40,00" },
  ],
  /** An inflow in an expense category. */
  refund: [{ categoryId: categoryId(2), amount: "100,00" }],
  /** The first and the third part with the same category, label and class. */
  duplicates: [
    { categoryId: categoryId(2), amount: "50,00" },
    { categoryId: categoryId(3), amount: "20,00" },
    { categoryId: categoryId(2), amount: "30,00" },
  ],
} satisfies Record<string, SplitRowDraft[]>;

/** One part to review whose label has the business tax class in its category. */
export const sampleTaxLabelClassification: ClassificationTransaction = {
  id: transactionId(15),
  state: "needs_review",
  amountMinor: -23000n,
  currency: "PLN",
  version: "1782000000000000",
  parts: [
    {
      categoryId: categoryId(6),
      categoryType: "labeled",
      categoryKind: "expense",
      categorySelectable: true,
      categoryName: "Kategoria E",
      parentCategoryName: null,
      label: "podatek 1",
      amountMinor: -23000n,
      reportingClass: "standard",
      approved: false,
    },
  ],
};

/** The labels with the business tax class: the one of `sampleTaxLabelClassification`. */
export const sampleTaxLabels: string[] = [taxLabelKey(categoryId(6), "podatek 1")];

/** One approved part that two equal parts were merged into. */
export const sampleMergedClassification: ClassificationTransaction = {
  id: transactionId(16),
  state: "approved",
  amountMinor: -10000n,
  currency: "PLN",
  version: "1783000000000000",
  parts: [
    {
      categoryId: categoryId(2),
      categoryType: "standard",
      categoryKind: "expense",
      categorySelectable: true,
      categoryName: "Kategoria A",
      parentCategoryName: null,
      label: null,
      amountMinor: -10000n,
      reportingClass: "standard",
      approved: true,
    },
  ],
};

/**
 * A payment added by hand, not classified yet, that paid an occurrence of a
 * fixed item: its page shows the card "Stała pozycja", and its approval form
 * starts at the category, label and class the occurrence plans.
 */
export const sampleMatchedTransactionDetails: TransactionDetails = {
  id: transactionId(40),
  bookingDate: "2026-03-02",
  operationDate: null,
  description: "Przelew za czynsz",
  amountMinor: -152000n,
  origin: "manual",
  accountId: sampleAccountId(1),
  accountName: "bank 1",
  accountReportingScope: "personal",
  reportingScopeOverride: null,
  ...asAccountPerson(1, "osoba A"),
  comment: null,
  counterpartyName: null,
  currency: "PLN",
  state: "unclassified",
  sourceKind: null,
  sourceTrace: null,
  bankSource: null,
  parts: [],
  possibleDuplicates: [],
  hasPossibleDuplicate: false,
  categorySuggestion: null,
  version: "1783000000000000",
};

/** The occurrence `sampleMatchedTransactionDetails` paid, in the labeled "Kategoria B". */
export const sampleMatchedTransactionSuggestion = {
  categoryId: categoryId(5),
  label: "Etykieta 1",
  reportingClass: "standard",
} as const;
