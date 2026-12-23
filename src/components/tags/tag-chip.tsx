// A tag as a chip: its name, always, on the colour of the palette it has. A
// plain element, not a `Badge`: a badge explains a term of the app, while the
// name of a tag is the user's own. The chip can lead somewhere (`href`) and
// carry the button that takes the tag away (`onRemove`). A new tag, chosen but
// not made yet, has no colour (`color: null`): its chip is neutral with a dashed
// border and says it is new.
//
// No "use client": a server page draws a chip without a handler, a form of the
// browser one with it.

import { X } from "lucide-react";
import Link from "next/link";

import { tagTexts } from "@/i18n/pl";
import type { TagColor } from "@/lib/tags/colors";
import { cn } from "@/lib/utils";

/** The fill of each colour, whole class names, so Tailwind finds them. */
export const tagColorClasses: Record<TagColor, string> = {
  tag_1: "bg-tag-1",
  tag_2: "bg-tag-2",
  tag_3: "bg-tag-3",
  tag_4: "bg-tag-4",
  tag_5: "bg-tag-5",
  tag_6: "bg-tag-6",
  tag_7: "bg-tag-7",
  tag_8: "bg-tag-8",
  tag_9: "bg-tag-9",
  tag_10: "bg-tag-10",
  tag_11: "bg-tag-11",
  tag_12: "bg-tag-12",
  tag_13: "bg-tag-13",
  tag_14: "bg-tag-14",
  tag_15: "bg-tag-15",
  tag_16: "bg-tag-16",
};

/**
 * The chip of `tag`. With `onRemove` it is 32 px high and its button reaches
 * 6 px above and below it and 12 px past its end on a phone, 44 × 44 px in
 * all, so such chips stand at least 12 px apart (`gap-3`). The link of such a
 * chip has the same height there, and is at least 44 px wide.
 */
export function TagChip({
  tag,
  href,
  onRemove,
  removeName = tagTexts.remove(tag.name),
  disabled = false,
}: {
  tag: { name: string; color: TagColor | null };
  href?: string;
  onRemove?: () => void;
  /** The accessible name of the button, when it does not take the tag off a transaction. */
  removeName?: string;
  /** Holds the button of `onRemove` while a write runs. */
  disabled?: boolean;
}) {
  const nameClassName = "kn-label flex items-center px-2 py-0.5";
  const isNew = tag.color === null;
  return (
    <span
      data-slot="tag-chip"
      className={cn(
        "inline-flex max-w-full items-stretch rounded-sm text-sm font-medium",
        tag.color === null
          ? "border border-dashed border-border bg-muted text-foreground"
          : cn("text-tag-foreground", tagColorClasses[tag.color]),
        onRemove === undefined ? "min-h-6" : "min-h-8",
      )}
    >
      {href === undefined ? (
        <span className={nameClassName}>{tag.name}</span>
      ) : (
        <Link
          href={href}
          className={cn(
            nameClassName,
            "underline-offset-4 hover:underline",
            onRemove !== undefined &&
              "relative min-w-11 after:absolute after:inset-x-0 after:-inset-y-1.5 md:min-w-0 md:after:hidden",
          )}
        >
          {tag.name}
        </Link>
      )}
      {isNew && (
        <span className="flex shrink-0 items-center pr-2 font-normal text-muted-foreground">
          {tagTexts.newTag}
        </span>
      )}
      {onRemove !== undefined && (
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled}
          aria-label={removeName}
          className={cn(
            "relative flex w-8 shrink-0 cursor-pointer items-center justify-center rounded-r-sm after:absolute after:-inset-y-1.5 after:-right-3 after:left-0 disabled:pointer-events-none disabled:opacity-50 md:after:hidden",
            isNew ? "hover:bg-foreground/15" : "hover:bg-tag-foreground/15",
          )}
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      )}
    </span>
  );
}
