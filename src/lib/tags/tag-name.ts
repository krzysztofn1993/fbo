// The rule of the name of a tag, one for the browser and the write: Unicode in
// its composed form (NFC), trimmed, each run of white space inside made one
// space, 1 to `TAG_NAME_MAX_LENGTH` characters, kept in the case it was typed
// in. Two names that differ only in case or Polish diacritics are one tag:
// they have the same key (`tagNameKey`), which the database keeps unique.
//
// Loaded by the browser, the unit tests and the writes, so it imports only
// packages and relative `.ts` paths.

import { foldForSearch } from "../catalog/category-options.ts";

/** The longest name of a tag, in characters as PostgreSQL counts them (code points). */
export const TAG_NAME_MAX_LENGTH = 60;

/** Why a text cannot be the name of a tag. */
export type TagNameProblem = "name-required" | "name-too-long";

function normalizeTagName(text: string): string {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ");
}

/** What two names of one tag share: the normalised name without case and Polish diacritics. */
export function tagNameKey(name: string): string {
  return foldForSearch(normalizeTagName(name));
}

/**
 * The text as the name of a tag, normalised, or why it cannot be one. A text
 * whose key is empty (blank, or combining marks alone) is no name.
 */
export function checkTagName(
  text: string,
): { ok: true; name: string } | { ok: false; reason: TagNameProblem } {
  const name = normalizeTagName(text);
  if (tagNameKey(name) === "") {
    return { ok: false, reason: "name-required" };
  }
  if ([...name].length > TAG_NAME_MAX_LENGTH) {
    return { ok: false, reason: "name-too-long" };
  }
  return { ok: true, name };
}

const polishOrder = new Intl.Collator("pl");

/** The order the tags are shown in: by name in Polish order, then by ID. */
export function compareTags(
  a: { id: string; name: string },
  b: { id: string; name: string },
): number {
  return polishOrder.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
