// Made-up entries of the history of decisions that the E2E global setup writes
// to the `_e2e` database, after the transactions. Not taken from any instance.
//
// The database gives the IDs, so an entry names its transaction by its
// description in `transactions.ts` and its categories as "Root" or "Root /
// Subcategory", as in `catalog.ts`; the global setup turns them into IDs. Each
// entry has a fixed time in January 2026, which the application never gives
// (the database does), so the screenshots of the history do not follow the
// clock. The entries of "Duplikat z banku" lead to its parts in
// `transactions.ts`; the last entry falls on 1 February in Poland, though on
// 31 January in UTC, so a January period leaves it out.

import { fixtureAccounts, fixtureCategories } from "./catalog.ts";
import { fixtureTransactions } from "./transactions.ts";

export type FixturePartSnapshot = {
  /** "Root" or "Root / Subcategory", as in `catalog.ts`. */
  category: string;
  amountMinor: bigint;
  label?: string;
  reportingClass?: "standard" | "business_tax" | "business_expense" | "savings_investment";
  approved: boolean;
};

export type FixtureHistoryEntry =
  | {
      kind: "classification_assigned" | "classification_changed" | "classification_approved";
      source: "manual";
      /** The description of a transaction in `transactions.ts`. */
      transaction: string;
      /** An ISO timestamp with its offset. */
      recordedAt: string;
      before: FixturePartSnapshot[];
      after: FixturePartSnapshot[];
    }
  | {
      kind: "legacy_data_migrated";
      source: "migration";
      transaction: null;
      recordedAt: string;
      details: { accounts: number; categories: number; transactions: number };
    };

const categoryCount = fixtureCategories.reduce(
  (sum, root) => sum + 1 + (root.children?.length ?? 0),
  0,
);

export const fixtureHistoryEntries: FixtureHistoryEntry[] = [
  {
    kind: "legacy_data_migrated",
    source: "migration",
    transaction: null,
    recordedAt: "2026-01-05T07:00:00Z",
    details: {
      accounts: fixtureAccounts.length,
      categories: categoryCount,
      transactions: fixtureTransactions.length,
    },
  },
  {
    kind: "classification_assigned",
    source: "manual",
    transaction: "Podatek firmowy",
    recordedAt: "2026-01-09T10:15:00Z",
    before: [],
    after: [
      {
        category: "Kategoria B / Podkategoria 1",
        amountMinor: -30000n,
        reportingClass: "business_tax",
        approved: true,
      },
    ],
  },
  {
    kind: "classification_approved",
    source: "manual",
    transaction: "Zakupy podzielone",
    recordedAt: "2026-01-12T08:40:00Z",
    before: [
      { category: "Kategoria B / Podkategoria 1", amountMinor: -3000n, approved: false },
      { category: "Kategoria B / Podkategoria 2", amountMinor: -2000n, approved: false },
    ],
    after: [
      { category: "Kategoria B / Podkategoria 1", amountMinor: -3000n, approved: true },
      { category: "Kategoria B / Podkategoria 2", amountMinor: -2000n, approved: true },
    ],
  },
  {
    kind: "classification_approved",
    source: "manual",
    transaction: "Duplikat z banku",
    recordedAt: "2026-01-14T09:30:00Z",
    before: [{ category: "Kategoria B / Podkategoria 2", amountMinor: -7700n, approved: false }],
    after: [{ category: "Kategoria B / Podkategoria 2", amountMinor: -7700n, approved: true }],
  },
  {
    kind: "classification_changed",
    source: "manual",
    transaction: "Wypłata z etykietą",
    recordedAt: "2026-01-16T16:05:00Z",
    before: [{ category: "Kategoria A", amountMinor: -123456n, label: "etykieta 2", approved: true }],
    after: [{ category: "Kategoria A", amountMinor: -123456n, label: "etykieta 1", approved: true }],
  },
  {
    kind: "classification_changed",
    source: "manual",
    transaction: "Duplikat z banku",
    // 23:30 on 20 January in Poland.
    recordedAt: "2026-01-20T22:30:00Z",
    before: [{ category: "Kategoria B / Podkategoria 2", amountMinor: -7700n, approved: true }],
    after: [{ category: "Kategoria B / Podkategoria 1", amountMinor: -7700n, approved: true }],
  },
  {
    kind: "classification_changed",
    source: "manual",
    transaction: "Lokata",
    // 00:30 on 1 February in Poland: outside a January period.
    recordedAt: "2026-01-31T23:30:00Z",
    before: [{ category: "Kategoria B / Podkategoria 2", amountMinor: -40000n, approved: true }],
    after: [
      {
        category: "Kategoria B / Podkategoria 2",
        amountMinor: -40000n,
        reportingClass: "savings_investment",
        approved: true,
      },
    ],
  },
];
