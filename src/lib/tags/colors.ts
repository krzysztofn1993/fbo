// The palette of the tags: sixteen colours, each a token of
// `src/app/globals.css` (`tag_1` is `--tag-1`), and the choice of the colour of
// a new tag and of another colour for a tag. The order is the order of
// assignment.
//
// Loaded by the browser, the unit tests and the writes, so it imports only
// packages and relative `.ts` paths.

import { tagColor } from "../db/schema.ts";
import type { TagId } from "../ids.ts";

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

/** The colours some tag has. */
type UsedColors = { has: (color: TagColor) => boolean };

/** Whether every colour of the palette is one of `usage`, so none is free. */
export function noTagColorFree(usage: UsedColors): boolean {
  return TAG_COLORS.every((color) => usage.has(color));
}

/**
 * Whether a tag may be given the colour `color`, when the tags have the colours
 * of `usage`: only one no tag has, or any once none is free. The rule of the
 * write (`recolorTag`) and of the choice on the page of a tag.
 */
export function canTakeTagColor(usage: UsedColors, color: TagColor): boolean {
  return !usage.has(color) || noTagColorFree(usage);
}

/** A colour of the palette as the page of a tag offers it. */
export type TagColorChoice = {
  color: TagColor;
  /** The names of the other tags that have it. */
  takenBy: string[];
  /** Whether it can be chosen; the colour the tag has always can. */
  available: boolean;
};

/** The whole palette, in its order, as the choice of the colour of `tag` among `tags`. */
export function tagColorChoices(
  tag: { id: TagId; color: TagColor },
  tags: readonly { id: TagId; name: string; color: TagColor }[],
): TagColorChoice[] {
  const usage = new Set([tag.color, ...tags.map((each) => each.color)]);
  return TAG_COLORS.map((color) => ({
    color,
    takenBy: tags
      .filter((other) => other.id !== tag.id && other.color === color)
      .map((other) => other.name),
    available: color === tag.color || canTakeTagColor(usage, color),
  }));
}
