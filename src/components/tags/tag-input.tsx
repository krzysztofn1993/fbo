"use client";

// The field that finds a tag by a fragment of its name, and makes a new one
// where that is allowed: for the editor of the tags of a transaction, and for
// any form that takes several tags. A combobox like the label field of a part
// (`LabelInput`): its list opens in the page under it, the same on a phone,
// and never covers what is below. It departs from it in four ways:
// - the list opens on typing, a click or the down arrow, never on the focus
//   alone, so it stays closed when a panel or a finished save puts the focus
//   in the field;
// - a choice empties the field, which keeps the focus for the next one. The
//   list closes before `onPick` or `onCreate` is called, as the form may
//   disable the field while it saves;
// - Escape closes the list also when something handled the key before it: a
//   side panel around the field stays open on that Escape and prevents the
//   event. `onOpenChange` tells the panel, and only a list with something in
//   it is open, so an Escape never goes unanswered;
// - Enter never sends the form around the field while it holds a text. The
//   first option is active then, the tags before the new one, so Enter on a
//   fragment picks the tag it finds and makes no tag by accident.
// The field has no `name`: a typed text never goes with the form.

import { Plus } from "lucide-react";
import { type ComponentProps, type KeyboardEvent, useEffect, useId, useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { tagTexts } from "@/i18n/pl";
import type { TagId } from "@/lib/ids";
import type { TagSummary } from "@/lib/tags/queries";
import { TAG_NAME_MAX_LENGTH } from "@/lib/tags/tag-name";
import { noTagSuggestionReason, tagSuggestionsFor } from "@/lib/tags/tag-suggestions";
import { cn } from "@/lib/utils";

import { TagChip } from "./tag-chip";

type TagInputProps = Pick<
  ComponentProps<typeof Input>,
  "ref" | "disabled" | "placeholder" | "className" | "aria-invalid" | "aria-describedby"
> & {
  id: string;
  /** Every tag there is. */
  tags: readonly TagSummary[];
  /** The tags chosen already, which are not suggested. */
  chosenIds: readonly TagId[];
  /** The names of new tags chosen already, which are not offered again. */
  chosenNames?: readonly string[];
  /** Called with the chosen tag, after the field was emptied and its list closed. */
  onPick: (tag: TagSummary) => void;
  /** Offers to make a tag of a name no tag has, and calls `onCreate` with it. */
  allowCreate?: boolean;
  onCreate?: (name: string) => void;
  /** Called when a list with at least one option opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** The text and the list the field starts with, for the open states on the kitchen sink. */
  defaultText?: string;
  defaultOpen?: boolean;
};

type Option = { kind: "tag"; tag: TagSummary } | { kind: "create"; name: string };

/** Why there is nothing to choose, in place of the list. */
function emptyListNote(
  tags: readonly TagSummary[],
  chosenIds: readonly TagId[],
  chosenNames: readonly string[],
  text: string,
): string | null {
  switch (noTagSuggestionReason(tags, chosenIds, text, chosenNames)) {
    case "chosen":
      return tagTexts.alreadyChosen;
    case "name-too-long":
      return tagTexts.nameTooLong(TAG_NAME_MAX_LENGTH);
    case "no-match":
      return tagTexts.noMatch;
    case null:
      return null;
  }
}

export function TagInput({
  id,
  tags,
  chosenIds,
  chosenNames = [],
  onPick,
  allowCreate = false,
  onCreate,
  onOpenChange,
  defaultText = "",
  defaultOpen = false,
  ...props
}: TagInputProps) {
  const listId = useId();
  const [text, setText] = useState(defaultText);
  const [open, setOpen] = useState(defaultOpen);
  /** The option the arrow keys moved to, until the text changes. */
  const [moved, setMoved] = useState<number | null>(null);

  const found = tagSuggestionsFor(tags, chosenIds, text, chosenNames);
  const options: Option[] = [
    ...found.tags.map((tag): Option => ({ kind: "tag", tag })),
    ...(allowCreate && found.create !== null
      ? [{ kind: "create", name: found.create } as const]
      : []),
  ];
  const shown = open && options.length > 0;
  const active =
    moved !== null && moved < options.length ? moved : text.trim() !== "" ? 0 : null;
  const note = open && !shown ? emptyListNote(tags, chosenIds, chosenNames, text) : null;

  useEffect(() => {
    onOpenChange?.(shown);
  }, [shown, onOpenChange]);

  const choose = (option: Option) => {
    setText("");
    setMoved(null);
    setOpen(false);
    if (option.kind === "tag") {
      onPick(option.tag);
    } else {
      onCreate?.(option.name);
    }
  };

  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        if (!shown) {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
          return;
        }
        event.preventDefault();
        const last = options.length - 1;
        setMoved(
          event.key === "ArrowDown"
            ? active === null || active >= last
              ? 0
              : active + 1
            : active === null || active <= 0
              ? last
              : active - 1,
        );
        return;
      }
      case "Enter":
        if (shown && active !== null) {
          event.preventDefault();
          choose(options[active]);
        } else if (text !== "") {
          event.preventDefault();
          setOpen(true);
        }
        return;
      case "Escape":
        // Whether or not a panel around the field prevented the event.
        if (shown) {
          event.preventDefault();
        }
        setOpen(false);
        setMoved(null);
        return;
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Input
        {...props}
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-activedescendant={shown && active !== null ? `${listId}-${active}` : undefined}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setMoved(null);
          setOpen(true);
        }}
        onClick={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setMoved(null);
        }}
        onKeyDown={keyDown}
      />
      {shown && (
        <ul
          id={listId}
          role="listbox"
          aria-label={tagTexts.suggestionsName}
          className="flex flex-col rounded-lg border border-border bg-card p-1"
        >
          {options.map((option, index) => (
            <li
              key={option.kind === "tag" ? option.tag.id : "create"}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-3 py-1 text-sm md:min-h-10",
                index === active ? "bg-accent text-accent-foreground" : "hover:bg-muted",
              )}
              // Keeps the focus in the field, so it does not close the list
              // before the choice lands.
              onPointerDown={(event) => event.preventDefault()}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
            >
              {option.kind === "tag" ? (
                <TagChip tag={option.tag} />
              ) : (
                <>
                  <Plus aria-hidden="true" className="size-4 shrink-0" />
                  <span className="kn-label">{tagTexts.create(option.name)}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {/* Always in the page, so a screen reader hears what changes in it: the
          number of suggestions, or why there are none, which everyone sees. */}
      <p
        role="status"
        className={note === null ? "sr-only" : "py-1 text-sm text-muted-foreground"}
      >
        {shown ? tagTexts.suggestionCount(options.length) : note}
      </p>
    </div>
  );
}

const noop = () => undefined;

/**
 * The field with `text` typed and its list open or closed, for the kitchen
 * sink: a server page cannot hand the field its callbacks. It belongs to no
 * form.
 */
export function TagInputPreview({
  tags,
  chosenIds = [],
  text = "",
  open = false,
  allowCreate = false,
}: {
  tags: readonly TagSummary[];
  chosenIds?: readonly TagId[];
  text?: string;
  open?: boolean;
  allowCreate?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex w-full max-w-sm flex-col gap-2">
      <Label htmlFor={id}>{tagTexts.addLabel}</Label>
      <TagInput
        id={id}
        tags={tags}
        chosenIds={chosenIds}
        placeholder={tagTexts.addPlaceholder}
        allowCreate={allowCreate}
        onPick={noop}
        onCreate={noop}
        defaultText={text}
        defaultOpen={open}
      />
    </div>
  );
}
