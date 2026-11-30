// Made-up transactions for the details view in the kitchen sink: one with
// everything filled in and waiting for review (split parts, a long category
// path and label, a scope override, two possible duplicates), one approved, and
// one with nothing (no parts, description, operation date or source trace), in
// another currency.

import { TransactionIdSchema, TransactionPartIdSchema } from "@/lib/ids";
import type { TransactionDetails } from "@/lib/transactions/queries";

const transactionId = (n: number) =>
  TransactionIdSchema.parse(`01900000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`);
const partId = (n: number) =>
  TransactionPartIdSchema.parse(`01900000-0000-7000-8000-0000000002${String(n).padStart(2, "0")}`);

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
  parts: [
    {
      id: partId(1),
      categoryName: "Ubezpieczenie odpowiedzialności cywilnej",
      parentCategoryName: "Ubezpieczenia i zabezpieczenia długoterminowe",
      amountMinor: -150000n,
      label: "Przedpłata ubezpieczeniowa za cały rok z góry",
      reportingClass: "business_expense",
      approved: true,
    },
    {
      id: partId(2),
      categoryName: "Kategoria A",
      parentCategoryName: null,
      amountMinor: -80000n,
      label: null,
      reportingClass: "standard",
      approved: false,
    },
    {
      id: partId(3),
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
  parts: [
    {
      id: partId(4),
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
  parts: [],
  possibleDuplicates: [],
  hasPossibleDuplicate: false,
};
