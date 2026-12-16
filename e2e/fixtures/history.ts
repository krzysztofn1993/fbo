// Made-up entries of the history of decisions that the E2E global setup writes
// to the `_e2e` database, after the transactions. Not taken from any instance.
//
// The database gives the IDs, so an entry names its transaction by its
// description in `transactions.ts` and its categories as "Root" or "Root /
// Subcategory", as in `catalog.ts`, and the records it is about besides its
// transaction by their names too; the global setup turns them into IDs. The
// entries of one batch share a batch name, for which the setup takes one ID
// from the database. Each entry has a fixed time, which the application never
// gives (the database does), so the screenshots of the history do not follow
// the clock. The entries of "Duplikat z banku" lead to its parts in
// `transactions.ts`. The entries up to the one of "Lokata" are in January
// 2026; that one falls on 1 February in Poland, though on 31 January in UTC,
// so a January period leaves it out. The entries after it, from 10 February
// (a batch and an entry about an account instead of a transaction), are
// outside the January period of the history screenshot as well.

import type { LegacyDataMigratedDetails } from "../../src/lib/history/entries.ts";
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

/** A record an entry is about, by its name in `catalog.ts`. */
export type FixtureHistorySubject =
  | { kind: "account"; account: string }
  | {
      kind: "category";
      /** "Root" or "Root / Subcategory". */
      category: string;
    };

/** What any entry may have besides its kind and details. */
type FixtureHistoryEntryBase = {
  /** An ISO timestamp with its offset. */
  recordedAt: string;
  /** The same name for every entry of one batch; none for an entry of no batch. */
  batch?: string;
  /** The records the entry is about besides its transaction; none when left out. */
  subjects?: FixtureHistorySubject[];
};

export type FixtureHistoryEntry = FixtureHistoryEntryBase &
  (
    | {
        kind: "classification_assigned" | "classification_changed" | "classification_approved";
        source: "manual";
        /** The description of a transaction in `transactions.ts`; null for none. */
        transaction: string | null;
        before: FixturePartSnapshot[];
        after: FixturePartSnapshot[];
      }
    | {
        kind: "legacy_data_migrated";
        source: "migration";
        transaction: null;
        /** The counts of the migration; the later ones (rules, counterparties…) are optional. */
        details: LegacyDataMigratedDetails;
      }
  );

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
    before: [{ category: "Kategoria A", amountMinor: -123456n, label: "Etykieta 2", approved: true }],
    after: [{ category: "Kategoria A", amountMinor: -123456n, label: "Etykieta 1", approved: true }],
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
  // Two suggestions approved together, at one moment, as one batch.
  {
    kind: "classification_approved",
    source: "manual",
    transaction: "Pensja",
    recordedAt: "2026-02-10T09:00:00Z",
    batch: "approved together",
    before: [{ category: "Kategoria C / Podkategoria 3", amountMinor: 800000n, approved: false }],
    after: [{ category: "Kategoria C / Podkategoria 3", amountMinor: 800000n, approved: true }],
  },
  {
    kind: "classification_approved",
    source: "manual",
    transaction: "Zwrot za zakupy",
    recordedAt: "2026-02-10T09:00:00Z",
    batch: "approved together",
    before: [{ category: "Kategoria B / Podkategoria 2", amountMinor: 1200n, approved: false }],
    after: [{ category: "Kategoria B / Podkategoria 2", amountMinor: 1200n, approved: true }],
  },
  // About an account instead of a transaction. Made up: no area writes entries
  // about accounts yet, so it stands for the first one that will.
  {
    kind: "classification_changed",
    source: "manual",
    transaction: null,
    recordedAt: "2026-02-12T11:30:00Z",
    subjects: [{ kind: "account", account: "bank 1" }],
    before: [{ category: "Kategoria A", amountMinor: -1000n, approved: true }],
    after: [{ category: "Kategoria B / Podkategoria 1", amountMinor: -1000n, approved: true }],
  },
];
