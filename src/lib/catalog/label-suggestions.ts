// The suggestions under the label field of a labeled category. A pure
// function, so the browser can load it and a unit test can check it without a
// page. Imports only packages and relative `.ts` paths.

import { matchesSearch } from "./category-options.ts";

/** The most suggestions shown at once; typing narrows the rest. */
export const MAX_LABEL_SUGGESTIONS = 8;

/**
 * The labels to suggest for `text`: those that contain it anywhere, without
 * case or Polish diacritics (`matchesSearch`), in their order (the most used
 * first), leaving out the label already typed in full, at most
 * `MAX_LABEL_SUGGESTIONS`. An empty text keeps every label.
 */
export function labelSuggestionsFor(labels: readonly string[], text: string): string[] {
  const typed = text.trim().toLocaleLowerCase("pl");
  return labels
    .filter((label) => label.toLocaleLowerCase("pl") !== typed && matchesSearch(label, text))
    .slice(0, MAX_LABEL_SUGGESTIONS);
}
