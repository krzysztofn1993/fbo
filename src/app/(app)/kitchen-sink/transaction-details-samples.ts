// Made-up transactions for the details view in the kitchen sink: one with
// everything filled in and waiting for review (split parts, a long category
// path and label, a scope override, two possible duplicates, the trace of a
// bank sync), one approved with the trace of a spreadsheet row (a long file
// name and raw value), one entered by hand in the old version (a trace with no
// fields), and one with nothing (no parts, description, operation date or
// source trace), in another currency. Then the categories their parts can be
// approved in, and transactions for the approval form alone: one part waiting
// for review, one in a labeled category, a split that does not sum to its
// amount, an approved split, and an approved transaction whose approval cannot
// be withdrawn.

import type { ClassificationTransaction } from "@/components/transactions/classification-form";
import {
  type CategoryApprovalOption,
  categoryApprovalOptions,
} from "@/lib/catalog/category-options";
import type { RootCategoryNode } from "@/lib/catalog/queries";
import { CategoryIdSchema, TransactionIdSchema, TransactionPartIdSchema } from "@/lib/ids";
import type { TransactionDetails } from "@/lib/transactions/queries";

const transactionId = (n: number) =>
  TransactionIdSchema.parse(`01900000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`);
const partId = (n: number) =>
  TransactionPartIdSchema.parse(`01900000-0000-7000-8000-0000000002${String(n).padStart(2, "0")}`);
const categoryId = (n: number) =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000003${String(n).padStart(2, "0")}`);

export const sampleTransactionDetails: TransactionDetails = {
  id: transactionId(1),
  bookingDate: "2026-03-06",
  operationDate: "2026-03-05",
  description: "Zakupy podzielone na trzy części, z długim opisem, który musi się zawinąć",
  amountMinor: -250000n,
  accountName: "Oszczędności i inwestycje osoby A",
  accountReportingScope: "business",
  reportingScopeOverride: "personal",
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
      sourceKind: "legacy_excel",
    },
    {
      id: transactionId(3),
      bookingDate: "2026-03-06",
      amountMinor: -250000n,
      currency: "PLN",
      description: null,
      sourceKind: null,
    },
  ],
  hasPossibleDuplicate: true,
  version: "1771000000000000",
};

export const sampleApprovedTransactionDetails: TransactionDetails = {
  id: transactionId(5),
  bookingDate: "2026-03-10",
  operationDate: "2026-03-10",
  description: "Wynagrodzenie za marzec",
  amountMinor: 900000n,
  accountName: "Konto osoby A",
  accountReportingScope: "personal",
  reportingScopeOverride: null,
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
  parts: [
    {
      id: partId(4),
      categoryId: categoryId(4),
      categoryType: "standard",
      categoryKind: "mixed",
      categorySelectable: true,
      categoryName: "Kategoria D",
      parentCategoryName: null,
      amountMinor: 900000n,
      label: null,
      reportingClass: "standard",
      approved: true,
    },
  ],
  possibleDuplicates: [],
  hasPossibleDuplicate: false,
  version: "1772000000000000",
};

export const sampleManualTransactionDetails: TransactionDetails = {
  id: transactionId(6),
  bookingDate: "2026-03-09",
  operationDate: null,
  description: "Wpisana ręcznie",
  amountMinor: -3500n,
  accountName: "Konto osoby A",
  accountReportingScope: "personal",
  reportingScopeOverride: null,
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
  parts: [
    {
      id: partId(5),
      categoryId: categoryId(4),
      categoryType: "standard",
      categoryKind: "mixed",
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
  version: "1773000000000000",
};

export const sampleBareTransactionDetails: TransactionDetails = {
  id: transactionId(4),
  bookingDate: "2026-03-12",
  operationDate: null,
  description: null,
  amountMinor: 4200n,
  accountName: "Ćwiczebne konto",
  accountReportingScope: "excluded",
  reportingScopeOverride: null,
  currency: "EUR",
  state: "unclassified",
  sourceKind: null,
  sourceTrace: null,
  parts: [],
  possibleDuplicates: [],
  hasPossibleDuplicate: false,
  version: "1774000000000000",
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
  { id: categoryId(5), name: "Kategoria B", kind: "mixed", type: "labeled", children: [] },
  {
    id: categoryId(11),
    name: "Kategoria C",
    kind: "expense",
    type: "standard",
    children: [{ id: categoryId(3), name: "Podkategoria 3", kind: "expense", type: "standard" }],
  },
  { id: categoryId(4), name: "Kategoria D", kind: "mixed", type: "standard", children: [] },
];

export const sampleApprovalOptions: CategoryApprovalOption[] =
  categoryApprovalOptions(sampleApprovalTree);

/** One part waiting for review, its amount the whole amount. */
export const sampleNeedsReviewClassification: ClassificationTransaction = {
  id: transactionId(7),
  state: "needs_review",
  amountMinor: -4500n,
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
  version: "1776000000000000",
  parts: [
    {
      categoryId: categoryId(5),
      categoryType: "labeled",
      categoryKind: "mixed",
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
      categoryKind: "mixed",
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
