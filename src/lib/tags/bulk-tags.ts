// The change of the tags of many chosen transactions, as its confirmation page
// and its write share it: what it does (puts tags on or takes them off), how
// many tags it takes, which tags each of the two offers, and what is chosen of
// them. Pure functions, so the form runs them in the browser.
//
// Loaded by the browser, the unit tests and the write, so it imports only
// packages and relative `.ts` paths.

import type { TagId } from "../ids.ts";
import type { TagSummary } from "./queries.ts";
import { compareTags, tagNameKey } from "./tag-name.ts";

/** What a change of many transactions does with the chosen tags. */
export const BULK_TAG_CHANGES = ["add", "remove"] as const;
export type BulkTagChange = (typeof BULK_TAG_CHANGES)[number];

/** The most tags of one change of many transactions, the new ones among them. */
export const TAG_CHANGE_LIMIT = 20;

/** A tag with the number of the chosen transactions that have it. */
export type SelectionTag = TagSummary & { selectedCount: number };

/** The tags chosen in the form: some there are, and the names of new ones. */
export type BulkTagChoice = { tagIds: readonly TagId[]; newNames: readonly string[] };

/** The tags `change` can take: every one to put on, those the chosen transactions have to take off. */
export function offeredTags(
  change: BulkTagChange,
  tags: readonly SelectionTag[],
): readonly SelectionTag[] {
  return change === "add" ? tags : tags.filter((tag) => tag.selectedCount > 0);
}

/**
 * What of `choice` the change takes, which the form shows and sends: only tags
 * it offers, in Polish order, and new names only to put on. What it leaves out
 * stays in `choice`, so it is back once the other change is chosen again. A
 * new name that one of `tags` has by now is that tag.
 */
export function chosenForChange(
  change: BulkTagChange,
  choice: BulkTagChoice,
  tags: readonly SelectionTag[],
): { tags: SelectionTag[]; newNames: string[] } {
  const ids = new Set(choice.tagIds);
  const newKeys = new Set(choice.newNames.map(tagNameKey));
  const knownKeys = new Set(tags.map((tag) => tagNameKey(tag.name)));
  return {
    tags: offeredTags(change, tags)
      .filter((tag) => ids.has(tag.id) || newKeys.has(tagNameKey(tag.name)))
      .sort(compareTags),
    newNames:
      change === "add" ? choice.newNames.filter((name) => !knownKeys.has(tagNameKey(name))) : [],
  };
}

/** `choice` without the tag or the new name called `name`. */
export function withoutTag(choice: BulkTagChoice, tag: { id?: TagId; name: string }): BulkTagChoice {
  const key = tagNameKey(tag.name);
  return {
    tagIds: choice.tagIds.filter((id) => id !== tag.id),
    newNames: choice.newNames.filter((name) => tagNameKey(name) !== key),
  };
}
