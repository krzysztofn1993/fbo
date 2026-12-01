// Made-up transactions for the details view in the kitchen sink: one with
// everything filled in and waiting for review (split parts, a long category
// path and label, a scope override, two possible duplicates, the trace of a
// bank sync), one approved with the trace of a spreadsheet row (a long file
// name and raw value), one entered by hand in the old version (a trace with no
// fields), and one with nothing (no parts, description, operation date or
// source trace), in another currency.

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
