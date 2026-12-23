// What the field of tags suggests for a typed text: the tags whose name
// contains it anywhere, without case and Polish diacritics, and the name of a
// new tag when no tag has that name yet. Pure functions, so the field runs
// them in the browser.
//
// Loaded by the browser and the unit tests, so it imports only packages and
// relative `.ts` paths.

import { matchesSearch } from "../catalog/category-options.ts";
import type { TagId } from "../ids.ts";
import { checkTagName, compareTags, tagNameKey } from "./tag-name.ts";

/** The most tags suggested at once; more typing narrows them. */
export const TAG_SUGGESTION_LIMIT = 8;

type NamedTag = { id: TagId; name: string };

/**
 * The suggestions for `text`: at most `TAG_SUGGESTION_LIMIT` of `tags` that
 * match it, in Polish order, without the chosen ones, and in `create` the
 * normalised name of a new tag, or null when the text is no valid name or a
 * tag (a chosen one too) has it, or it is among `chosenNames`, the new tags
 * chosen already. The tag with exactly the typed name is always among the
 * suggestions: it cannot be created, so it must be there to choose.
 */
export function tagSuggestionsFor<Tag extends NamedTag>(
  tags: readonly Tag[],
  chosenIds: readonly TagId[],
  text: string,
  chosenNames: readonly string[] = [],
): { tags: Tag[]; create: string | null } {
  // The key has its white space collapsed as the names have, unlike the text.
  const key = tagNameKey(text);
  const chosen = new Set(chosenIds);
  const matches = tags
    .filter((tag) => !chosen.has(tag.id) && matchesSearch(tag.name, key))
    .sort(compareTags);
  const shown = matches.slice(0, TAG_SUGGESTION_LIMIT);
  const exact = matches.find((tag) => tagNameKey(tag.name) === key);
  if (exact !== undefined && !shown.includes(exact)) {
    // It comes after all of them in the order, so the last place is its own.
    shown[shown.length - 1] = exact;
  }
  const name = checkTagName(text);
  const known = [...tags.map((tag) => tag.name), ...chosenNames];
  return {
    tags: shown,
    create: name.ok && !known.some((each) => tagNameKey(each) === key) ? name.name : null,
  };
}

/** Why the field has nothing to suggest for a typed text. */
export type NoTagSuggestion = "chosen" | "name-too-long" | "no-match";

/**
 * Why nothing is suggested for `text`: the tag of that name, there or new
 * (`chosenNames`), is chosen already, the text is too long for a new name, or
 * no other tag matches it. Null for a text without a name in it, which needs no
 * reason. Only for a text without suggestions.
 */
export function noTagSuggestionReason(
  tags: readonly NamedTag[],
  chosenIds: readonly TagId[],
  text: string,
  chosenNames: readonly string[] = [],
): NoTagSuggestion | null {
  const key = tagNameKey(text);
  if (key === "") {
    return null;
  }
  const chosen = [
    ...tags.filter((tag) => chosenIds.includes(tag.id)).map((tag) => tag.name),
    ...chosenNames,
  ];
  if (chosen.some((name) => tagNameKey(name) === key)) {
    return "chosen";
  }
  return checkTagName(text).ok ? "no-match" : "name-too-long";
}
