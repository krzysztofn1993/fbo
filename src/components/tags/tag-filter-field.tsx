"use client";

// The field "Tagi" of the filters of the transaction list: it finds a tag by a
// fragment of its name, never makes one, and shows the chosen tags as chips
// under it, each with the button that takes it out of the filter. The filter
// changes with "Pokaż", like the other fields: the form sends each chosen tag
// in a hidden `tag` input, in ascending order, as the form sends its fields in
// the order of the page and the same tags must give one address
// (`tagsFilter`). The label with the term is drawn by the form around it.

import { useRef, useState } from "react";

import { tagTexts } from "@/i18n/pl";
import type { TagId } from "@/lib/ids";
import type { TagSummary } from "@/lib/tags/queries";
import { compareTags } from "@/lib/tags/tag-name";
import { tagsFilter } from "@/lib/transactions/filters";

import { TagChip } from "./tag-chip";
import { TagInput } from "./tag-input";

export function TagFilterField({
  id,
  tags,
  defaultIds = [],
}: {
  /** The ID of the field, which its label names. */
  id: string;
  /** Every tag there is. */
  tags: readonly TagSummary[];
  /** The tags the list is filtered by. */
  defaultIds?: readonly TagId[];
}) {
  const fieldRef = useRef<HTMLInputElement>(null);
  const [chosenIds, setChosenIds] = useState(defaultIds);
  const chosen = tags.filter((tag) => chosenIds.includes(tag.id)).sort(compareTags);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <TagInput
        ref={fieldRef}
        id={id}
        tags={tags}
        chosenIds={chosenIds}
        placeholder={tagTexts.filterPlaceholder}
        onPick={(tag) => setChosenIds([...chosenIds, tag.id])}
      />
      {chosen.length > 0 && (
        <ul aria-label={tagTexts.filterListName} className="flex flex-wrap gap-3">
          {chosen.map((tag) => (
            <li key={tag.id} className="flex max-w-full min-w-0">
              <TagChip
                tag={tag}
                removeName={tagTexts.removeFromFilter(tag.name)}
                onRemove={() => {
                  setChosenIds(chosenIds.filter((chosenId) => chosenId !== tag.id));
                  // The button goes away with its chip and would take the focus along.
                  fieldRef.current?.focus();
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {(tagsFilter(chosenIds) ?? []).map((tagId) => (
        <input key={tagId} type="hidden" name="tag" value={tagId} />
      ))}
    </div>
  );
}
