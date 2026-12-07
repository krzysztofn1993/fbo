// The rules of a label of a part. Two labels are the same label when they
// differ only in the case of their letters or in spaces at their ends ("vat"
// and " VAT " are one label): `labelKey` recognises them, in TypeScript, and
// its twin in SQL (`labelKeySql` in `label-sql.ts`) in the database. What is
// saved is another matter: a label always starts with a capital letter
// (`capitalizeLabel`), and in one category a label has one spelling, the one
// already used there (`canonicalLabel` in `label-canonical.ts`), so "paliwo"
// typed in a category that has "Paliwo" saves "Paliwo".
//
// Imports nothing, so the browser, plain `node` scripts and the database tests
// can all load it.

/**
 * The label the parts without one get when their category becomes labeled,
 * and the only label that turning the labels of a category off again clears.
 * A value of the data, in Polish, rather than a name of the translation file:
 * the write needs it and cannot load that file, which re-exports it for the
 * views.
 */
export const UNLABELED_PART_LABEL = "Bez etykiety";

/** The key two labels share when they are the same label: trimmed, in lower case (Polish rules). */
export function labelKey(label: string): string {
  return label.trim().toLocaleLowerCase("pl");
}

/**
 * The label with a capital first letter: the first character after any
 * spaces at the start in upper case (Polish rules), the rest as it is
 * ("paliwo" → "Paliwo", "payPal" → "PayPal"). A label that starts with a
 * digit or a sign stays as it is, and so does a letter whose capital would
 * not give it back in lower case ("ß" → "SS"), so `labelKey` never changes.
 */
export function capitalizeLabel(label: string): string {
  const start = label.length - label.trimStart().length;
  const first = label.codePointAt(start);
  if (first === undefined) {
    return label;
  }
  const char = String.fromCodePoint(first);
  const upper = char.toLocaleUpperCase("pl");
  if (upper.toLocaleLowerCase("pl") !== char.toLocaleLowerCase("pl")) {
    return label;
  }
  return `${label.slice(0, start)}${upper}${label.slice(start + char.length)}`;
}
