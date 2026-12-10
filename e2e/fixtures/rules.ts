// Made-up classification rules that the E2E global setup writes to the `_e2e`
// database, on the categories and accounts of `catalog.ts`, as plain rows with
// no history entries. Not taken from any instance.
//
// Their patterns match no description of `transactions.ts`, so they change no
// preview of a test that adds its own transactions. The first rule suggests a
// label in the built-in "Zwroty", whose page refuses a delete as built-in
// anyway; the second suggests the root "Kategoria B", which has
// subcategories, so it is "Do poprawy"; the third is narrowed to expenses of
// "bank 1" and keeps "Kategoria B / Podkategoria 2" from being deleted.

export type FixtureRule = {
  pattern: string;
  /** "Root" or "Root / Subcategory", as in `catalog.ts`. */
  category: string;
  label?: string;
  reportingClass?: "standard" | "business_tax" | "business_expense" | "savings_investment";
  priority?: number;
  direction?: "income" | "expense";
  /** The name of an account in `catalog.ts`. */
  account?: string;
};

export const fixtureRules: FixtureRule[] = [
  {
    pattern: "zwrot reguły testowej",
    category: "Zwroty",
    label: "Etykieta reguły",
    priority: 50,
  },
  { pattern: "^usługa reguły testowej$", category: "Kategoria B" },
  {
    pattern: "sklep reguły testowej",
    category: "Kategoria B / Podkategoria 2",
    reportingClass: "business_expense",
    direction: "expense",
    account: "bank 1",
  },
];
