// Made-up budgets that the E2E global setup writes to the `_e2e` database, on
// the categories of `catalog.ts`, as plain rows with no history entries. Not
// taken from any instance.
//
// The budget of PLN in March 2026, the month of the screenshots, plans an
// item in a subcategory (with a class other than standard) and two labels of
// the labeled "Kategoria A": "Etykieta 1", which the transactions of the
// month overspend, and "Etykieta 2", which only the budget uses. Its income
// is planned below the execution, and "Kategoria B / Podkategoria 2" has
// execution outside the plan. February 2026 has a smaller budget of its own.
// Both are only read by the tests; a test that saves a budget uses a month
// no other spec opens. April 2025 has a budget only for the copy of the plan
// of the month before into May 2025, which budget.spec.ts saves; no other
// spec opens either month, and its items use no label, so no rename preview
// of a label counts them.

export type FixtureBudgetItem = {
  /** "Root" or "Root / Subcategory", as in `catalog.ts`. */
  category: string;
  label?: string;
  plannedAmountMinor: bigint;
  reportingClass?: "standard" | "business_tax" | "business_expense" | "savings_investment";
  planningMethod?: "manual" | "historical_average" | "historical_median";
  lookbackMonths?: number;
  note?: string;
};

export type FixtureBudget = {
  /** `YYYY-MM`. */
  month: string;
  currency: string;
  items: FixtureBudgetItem[];
};

export const fixtureBudgets: FixtureBudget[] = [
  {
    month: "2026-03",
    currency: "PLN",
    items: [
      { category: "Kategoria C / Podkategoria 3", plannedAmountMinor: 800000n },
      {
        category: "Kategoria B / Podkategoria 1",
        plannedAmountMinor: 120000n,
        reportingClass: "business_expense",
      },
      { category: "Kategoria A", label: "Etykieta 1", plannedAmountMinor: 100000n },
      {
        category: "Kategoria A",
        label: "Etykieta 2",
        plannedAmountMinor: 15000n,
        planningMethod: "historical_median",
        lookbackMonths: 12,
        note: "Notatka 1",
      },
    ],
  },
  {
    month: "2026-02",
    currency: "PLN",
    items: [
      { category: "Kategoria C / Podkategoria 3", plannedAmountMinor: 500000n },
      { category: "Kategoria B / Podkategoria 2", plannedAmountMinor: 30000n },
    ],
  },
  {
    month: "2025-04",
    currency: "PLN",
    items: [
      { category: "Kategoria C / Podkategoria 3", plannedAmountMinor: 600000n },
      {
        category: "Kategoria B / Podkategoria 2",
        plannedAmountMinor: 25000n,
        planningMethod: "historical_average",
        lookbackMonths: 6,
        note: "Notatka 2",
      },
    ],
  },
];
