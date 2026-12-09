// Made-up fixed items of the plan that the E2E global setup writes to the
// `_e2e` database, on the categories and accounts of `catalog.ts`, as plain
// rows with no history entries. Not taken from any instance.
//
// The server of the E2E tests has no test clock, while an occurrence is
// expected or overdue by the date of today. So every item here ends in the
// past and each of its occurrences is decided (skipped; matches come with the
// matching of transactions): its states never change with the day the tests
// run on. The states that depend on the day are shown by the kitchen sink
// with a given day, and the E2E tests check them on an item added in the test
// from the current month, which the test deletes at its end.
//
// "Czynsz testowy" plans "Kategoria B / Podkategoria 1" from January to March
// 2026, the months of the budget fixtures, so those budgets show the fixed
// part of their plan (nothing, every occurrence being skipped).

export type FixtureFixedItem = {
  name: string;
  direction: "income" | "expense";
  currency: string;
  frequency: "once" | "weekly" | "monthly" | "yearly";
  interval?: number;
  startDate: string;
  endDate: string | null;
  note?: string;
  terms: {
    /** `YYYY-MM-01`. */
    effectiveFrom: string;
    amountMinor: bigint;
    /** "Root" or "Root / Subcategory", as in `catalog.ts`. */
    category: string;
    label?: string;
    reportingClass?: "standard" | "business_tax" | "business_expense" | "savings_investment";
    /** The name of an account in `catalog.ts`. */
    account?: string;
  }[];
  /** The due dates skipped. */
  skipped: string[];
};

export const fixtureFixedItems: FixtureFixedItem[] = [
  {
    name: "Czynsz testowy",
    direction: "expense",
    currency: "PLN",
    frequency: "monthly",
    startDate: "2026-01-10",
    endDate: "2026-03-31",
    note: "Notatka 3",
    terms: [
      {
        effectiveFrom: "2026-01-01",
        amountMinor: 150000n,
        category: "Kategoria B / Podkategoria 1",
        account: "bank 1",
      },
    ],
    skipped: ["2026-01-10", "2026-02-10", "2026-03-10"],
  },
];
