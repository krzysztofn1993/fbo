// The one rule for recognising a label: two labels are the same label when
// they differ only in the case of their letters or in spaces at their ends
// ("vat" and " VAT " are one label). It is for recognising a label (such as
// one that has the business tax class in a category), not for what is saved:
// a label is stored as it was typed, trimmed.
//
// Imports nothing, so the browser, plain `node` scripts and the database tests
// can all load it.

/** The key two labels share when they are the same label: trimmed, in lower case (Polish rules). */
export function labelKey(label: string): string {
  return label.trim().toLocaleLowerCase("pl");
}
