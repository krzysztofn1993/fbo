// The one spelling a label gets in a category when its parts spell it in more
// ways than one ("paliwo", "Paliwo" and "PALIWO" are one label by `labelKey`):
// first every spelling takes a capital first letter (`capitalizeLabel`), and
// spellings that become equal add up their parts; then the spelling of the
// most parts wins, and of spellings with as many parts, the first in Polish
// order with upper case before lower case ("PayPal" before "Paypal"). The
// order is computed here, not by a collation of the database.
//
// A pure function that imports only `labels.ts`, so the database tests, plain
// `node` scripts and the browser can load it.

import { capitalizeLabel } from "./labels.ts";

/** A spelling of one label and the number of parts that have it. */
export type LabelSpelling = { label: string; parts: number };

/** Polish order with upper case first: "PayPal" before "Paypal", "Ś" before "ś". */
const upperFirst = new Intl.Collator("pl", { caseFirst: "upper" });

/**
 * The spelling the label of `spellings` (all of one key) gets: always with a
 * capital first letter. Throws for no spellings.
 */
export function chooseLabelSpelling(spellings: readonly LabelSpelling[]): string {
  const totals = new Map<string, number>();
  for (const { label, parts } of spellings) {
    const capitalized = capitalizeLabel(label);
    totals.set(capitalized, (totals.get(capitalized) ?? 0) + parts);
  }
  const ranked = [...totals].sort(
    ([a, aParts], [b, bParts]) =>
      bParts - aParts || upperFirst.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0),
  );
  if (ranked.length === 0) {
    throw new Error("A label has no spelling to choose from.");
  }
  return ranked[0][0];
}
