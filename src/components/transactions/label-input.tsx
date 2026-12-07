"use client";

import { type ComponentProps, type KeyboardEvent, useId, useRef, useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { labelSuggestionsFor } from "@/lib/catalog/label-suggestions";
import { cn } from "@/lib/utils";

type LabelInputProps = Omit<
  ComponentProps<typeof Input>,
  "value" | "defaultValue" | "onChange" | "list" | "type" | "role"
> & {
  id: string;
  /** The labels the category already uses, the most used first. */
  labels: readonly string[] | undefined;
  /** The text, when the form keeps it; otherwise the field keeps its own. */
  value?: string;
  defaultValue?: string;
  /** Called on typing and on choosing a suggestion. */
  onValueChange: (text: string) => void;
  /**
   * Shows the suggestions open from the start, with the option `defaultActive`
   * marked as by the arrow keys, until the field loses the focus: for the open
   * states on the kitchen sink.
   */
  defaultOpen?: boolean;
  defaultActive?: number;
};

/**
 * The label field of a labeled category with the labels the category already
 * uses as suggestions. They open in the page under the field while it has the
 * focus, narrowed by what is typed, so the list works the same on a phone and
 * never covers the buttons below; any other text can still be typed. Unlike a
 * `<datalist>`, which most phone browsers show poorly or not at all.
 */
export function LabelInput({
  id,
  labels,
  value,
  defaultValue,
  onValueChange,
  defaultOpen = false,
  defaultActive,
  onFocus,
  onBlur,
  onKeyDown,
  className,
  ...props
}: LabelInputProps) {
  const listId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [ownText, setOwnText] = useState(defaultValue ?? "");
  const [open, setOpen] = useState(defaultOpen);
  const [active, setActive] = useState<number | null>(defaultActive ?? null);
  const text = value ?? ownText;
  const suggestions = open && labels !== undefined ? labelSuggestionsFor(labels, text) : [];
  const shown = suggestions.length > 0;

  const change = (next: string) => {
    setOwnText(next);
    setActive(null);
    onValueChange(next);
  };

  const choose = (label: string) => {
    // A field the form does not keep holds its text itself (and the form can
    // reset it to `defaultValue`), so the choice is written into it.
    if (value === undefined && field.current !== null) {
      field.current.value = label;
    }
    change(label);
    setOpen(false);
  };

  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) {
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (!shown) {
        return;
      }
      const last = suggestions.length - 1;
      setActive((current) => {
        if (event.key === "ArrowDown") {
          return current === null || current >= last ? 0 : current + 1;
        }
        return current === null || current <= 0 ? last : current - 1;
      });
    } else if (event.key === "Enter" && shown && active !== null) {
      event.preventDefault();
      choose(suggestions[active]);
    } else if (event.key === "Escape" && shown) {
      event.preventDefault();
      setOpen(false);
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
        className={className}
        ref={field}
        {...(value === undefined ? { defaultValue } : { value })}
        onChange={(event) => {
          change(event.target.value);
          setOpen(true);
        }}
        onFocus={(event) => {
          onFocus?.(event);
          // The form may have reset the field since the last typing.
          setOwnText(event.target.value);
          setOpen(true);
        }}
        onBlur={(event) => {
          onBlur?.(event);
          setOpen(false);
          setActive(null);
        }}
        onClick={() => setOpen(true)}
        onKeyDown={keyDown}
      />
      {shown && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Użyte etykiety"
          className="flex flex-col rounded-lg border border-border bg-card p-1"
        >
          {suggestions.map((label, index) => (
            <li
              key={label}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              // The option of the arrow keys as in the lists of `SearchCombobox`,
              // apart from the one under the pointer.
              className={cn(
                "fbo-label flex min-h-11 cursor-pointer items-center rounded-md px-3 text-sm md:min-h-10",
                index === active ? "bg-accent text-accent-foreground" : "hover:bg-muted",
              )}
              // Keeps the focus in the field, so it does not close the list
              // before the choice lands.
              onPointerDown={(event) => event.preventDefault()}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(label)}
            >
              {label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The label field with its suggestions open and `text` typed, the option
 * `active` marked as by the arrow keys, for the kitchen sink: a server page
 * cannot hand the field its callback. It belongs to no form.
 */
export function LabelInputPreview({
  labels,
  text = "",
  active,
}: {
  labels: readonly string[];
  text?: string;
  active?: number;
}) {
  const id = useId();
  return (
    <div className="flex w-72 flex-col gap-2">
      <Label htmlFor={id}>Etykieta</Label>
      <LabelInput
        id={id}
        labels={labels}
        defaultValue={text}
        onValueChange={() => undefined}
        defaultOpen
        defaultActive={active}
      />
    </div>
  );
}
