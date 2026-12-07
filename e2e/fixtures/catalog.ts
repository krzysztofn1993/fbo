// Made-up people, accounts and categories that the E2E global setup writes to
// the `_e2e` database. Not taken from any instance.
//
// The people join the starter person "Wspólne" that every fresh database
// has; "osoba C" has no account, so it can be deleted.
//
// Accounts are listed out of order on purpose: the page sorts them by name in
// Polish ("Ć" after "C", before "D"). Category positions differ from the
// alphabetical order, and the global setup inserts the roots alphabetically,
// so only an order by position gives the expected tree. Root positions count
// from the first root after the built-in refunds category ("Zwroty"), which
// every fresh database has as its first root.

export type FixtureAccount = {
  name: string;
  type: "bank" | "cash" | "investment" | "liability" | "other";
  currency: string;
  reportingScope: "personal" | "business" | "excluded";
  /** A person of `fixturePeople`; the starter person when left out. */
  person?: string;
};

type Kind = "income" | "expense" | "transfer";

export type FixtureSubcategory = { name: string; kind: Kind; position: number };

export type FixtureRootCategory = {
  name: string;
  kind: Kind;
  type?: "labeled";
  position: number;
  children?: FixtureSubcategory[];
};

/** In addition to the starter person of the database. */
export const fixturePeople = ["osoba A", "osoba B", "osoba C"];

export const fixtureAccounts: FixtureAccount[] = [
  { name: "Dom", type: "cash", currency: "PLN", reportingScope: "personal" },
  {
    name: "Ćwiczebne konto",
    type: "investment",
    currency: "EUR",
    reportingScope: "business",
    person: "osoba B",
  },
  { name: "bank 1", type: "bank", currency: "PLN", reportingScope: "personal", person: "osoba A" },
  {
    name: "Cyfrowe konto",
    type: "liability",
    currency: "PLN",
    reportingScope: "excluded",
    person: "osoba A",
  },
];

export const fixtureCategories: FixtureRootCategory[] = [
  { name: "Kategoria A", kind: "expense", type: "labeled", position: 1 },
  {
    name: "Kategoria B",
    kind: "expense",
    position: 0,
    children: [
      { name: "Podkategoria 1", kind: "expense", position: 1 },
      { name: "Podkategoria 2", kind: "expense", position: 0 },
    ],
  },
  {
    name: "Kategoria C",
    kind: "income",
    position: 2,
    children: [{ name: "Podkategoria 3", kind: "income", position: 0 }],
  },
];
