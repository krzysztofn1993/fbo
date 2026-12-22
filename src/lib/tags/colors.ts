// The palette of the tags: sixteen colours, each a token of
// `src/app/globals.css` (`tag_1` is `--tag-1`), and the choice of the colour of
// a new tag. The order is the order of assignment.
//
// Loaded by the browser, the unit tests and the writes, so it imports only
// packages and relative `.ts` paths.

import { tagColor } from "../db/schema.ts";

export type TagColor = (typeof tagColor.enumValues)[number];

/** The colours in the order a new tag takes them. */
export const TAG_COLORS: readonly TagColor[] = tagColor.enumValues;

/**
 * The colour of a new tag, by how many tags have each colour (`usage`; a colour
 * left out has none): the first colour with the smallest number, so a free
 * colour while there is one, and the least used one once all are taken.
 */
export function nextTagColor(usage: ReadonlyMap<TagColor, number>): TagColor {
  const count = (color: TagColor) => usage.get(color) ?? 0;
  return TAG_COLORS.reduce((best, color) => (count(color) < count(best) ? color : best));
}
