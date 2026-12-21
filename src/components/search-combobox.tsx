"use client";

import { ChevronsUpDown } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Term } from "@/components/ui/term";
import type { TermKey } from "@/i18n/pl";
import {
  findSearchOption,
  type SearchGroup,
  searchGroups,
  withEmptyOption,
} from "@/lib/search-options";
import { cn } from "@/lib/utils";

// The value of the empty choice in the list; the form sends it as "".
const EMPTY = "all";
// The highlight of a list shown still in the page: no option, see `SearchList`.
const NO_HIGHLIGHT = "none";

/** The texts of the list that opens under the field. */
export type SearchListTexts = {
  /** Names the search field, such as "Szukaj kategorii". */
  searchLabel: string;
  /** What the empty search field suggests, such as "Fragment nazwy". */
  searchPlaceholder: string;
  /** Names the list, such as "Kategorie". */
  listLabel: string;
  /** Said when nothing matches the search, such as "Nie ma takiej kategorii.". */
  noResult: string;
};

type SearchListProps = SearchListTexts & {
  /** Every option, the empty choice included when it can be chosen. */
  groups: readonly SearchGroup[];
  value: string | undefined;
  emptyChoosable: boolean;
  search: string;
  onSearchChange: (search: string) => void;
  onSelect: (value: string) => void;
  /**
   * Shown in the page rather than in a popover. The command menu scrolls its
   * highlighted option into view when it mounts, which would scroll the page
   * to the list, so nothing is highlighted when it starts.
   */
  still?: boolean;
};

/**
 * The search field and the options that contain its text, in their groups
 * (`searchGroups`, not the fuzzy match of the command menu).
 */
function SearchList({
  groups,
  value,
  emptyChoosable,
  search,
  onSearchChange,
  onSelect,
  searchLabel,
  searchPlaceholder,
  listLabel,
  noResult,
  still = false,
}: SearchListProps) {
  const shown = searchGroups(groups, search);
  const highlight = still
    ? { value: NO_HIGHLIGHT, onValueChange: () => undefined }
    : { defaultValue: value ?? (emptyChoosable ? EMPTY : undefined) };
  return (
    // The label names the search field; the list is named on its own.
    <Command shouldFilter={false} {...highlight} label={searchLabel}>
      <CommandInput value={search} onValueChange={onSearchChange} placeholder={searchPlaceholder} />
      <CommandList label={listLabel}>
        {/* Shown by the search itself, not by the command menu's own empty row, which
            counts the options only after hydration: so the page from the server
            does not say "nothing found" above a list that has options. Same
            element, attributes and classes as that row. */}
        {shown.length === 0 && (
          <div
            data-slot="command-empty"
            cmdk-empty=""
            role="presentation"
            className="py-6 text-center text-sm text-muted-foreground"
          >
            {noResult}
          </div>
        )}
        {/* Without a match the list keeps its one empty group, as a plain list always has. */}
        {(shown.length === 0 ? [{ options: [] }] : shown).map((group, index) => (
          <CommandGroup key={group.heading ?? index} heading={group.heading}>
            {group.options.map((option) =>
              option.unavailable === undefined ? (
                <CommandItem
                  key={option.value}
                  value={option.value}
                  data-checked={option.value === (value ?? EMPTY)}
                  onSelect={onSelect}
                  className="fbo-label"
                >
                  {option.label}
                </CommandItem>
              ) : (
                // Listed but never chosen: the command menu sends no select for it
                // and its arrow keys skip it. The reason is a second line, and part
                // of the name a screen reader announces.
                <CommandItem
                  key={option.value}
                  value={option.value}
                  disabled
                  aria-label={`${option.label}: ${option.unavailable}`}
                  className="fbo-label"
                >
                  <span className="flex min-w-0 flex-col">
                    <span>{option.label}</span>
                    <span className="text-xs text-muted-foreground">{option.unavailable}</span>
                  </span>
                </CommandItem>
              ),
            )}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}

/** The colour of the label of a choice field: as every form label, or muted in a bar of filters. */
export type LabelTone = "default" | "muted";

type SearchComboboxProps = SearchListTexts & {
  /** The name of the hidden form field. */
  name: string;
  /** The visible label of the field. */
  label: string;
  /**
   * For a label that is a term of the app's own: the key of its explanation,
   * which makes the label text the term (the label sits next to the field).
   */
  term?: TermKey;
  /**
   * The colour of the label: that of every other form label, or muted as the
   * other labels of a bar of filters.
   */
  labelTone?: LabelTone;
  /** The options in their groups; a group without a heading is a plain list. */
  groups: readonly SearchGroup[];
  /** The value the field starts with; an unavailable option leaves it empty. */
  defaultValue?: string;
  /** What the field shows without a choice: "all categories" in a filter. */
  emptyLabel: string;
  /**
   * Whether the empty choice is in the list, as "all categories" in a filter.
   * Without it, the empty choice is only where the field starts.
   */
  emptyChoosable?: boolean;
  /** Marks the field invalid; `describedBy` names the element that says why. */
  invalid?: boolean;
  describedBy?: string;
  /** Called with the chosen value, or undefined for the empty choice. */
  onValueChange?: (value: string | undefined) => void;
};

/** The options with the empty choice first, when it can be chosen. */
function allGroups(
  groups: readonly SearchGroup[],
  emptyLabel: string,
  emptyChoosable: boolean,
): readonly SearchGroup[] {
  return emptyChoosable ? withEmptyOption(groups, { value: EMPTY, label: emptyLabel }) : groups;
}

/**
 * A choice field with a search: typing a fragment narrows the list to the
 * options that contain it anywhere, without case or Polish diacritics, and
 * hides the groups left without one. The choice goes with the form in a
 * hidden field; the empty choice sends it empty. Without JavaScript the list
 * does not open, and the form sends the value the field started with.
 */
export function SearchCombobox({
  name,
  label,
  term,
  labelTone = "default",
  groups,
  defaultValue,
  emptyLabel,
  emptyChoosable = true,
  invalid = false,
  describedBy,
  onValueChange,
  ...texts
}: SearchComboboxProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // An unavailable option is never the value, not even the one the field starts with.
  const [value, setValue] = useState<string | undefined>(() =>
    findSearchOption(groups, defaultValue)?.unavailable === undefined ? defaultValue : undefined,
  );
  const [search, setSearch] = useState("");

  const chosen = findSearchOption(groups, value);
  const selectedLabel = chosen === undefined ? emptyLabel : (chosen.chosenLabel ?? chosen.label);

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) {
      setSearch("");
    }
  }

  function select(option: string) {
    const picked = findSearchOption(groups, option);
    if (picked?.unavailable !== undefined) {
      return;
    }
    setValue(picked?.value);
    onValueChange?.(picked?.value);
    changeOpen(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <Label
        id={`${id}-label`}
        htmlFor={id}
        className={cn("leading-snug", labelTone === "muted" && "text-muted-foreground")}
      >
        {term === undefined ? label : <Term term={term}>{label}</Term>}
      </Label>
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverTrigger asChild>
          {/* Looks like the selects next to it; named by the label and the choice, so a screen reader announces both. */}
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-labelledby={`${id}-label ${id}-value`}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            className="w-full justify-between border-input px-3 text-base font-normal md:text-sm dark:bg-input/30"
          >
            <span id={`${id}-value`} className="min-w-0 truncate">
              {selectedLabel}
            </span>
            <ChevronsUpDown aria-hidden="true" className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-0">
          <SearchList
            groups={allGroups(groups, emptyLabel, emptyChoosable)}
            value={value}
            emptyChoosable={emptyChoosable}
            search={search}
            onSearchChange={setSearch}
            onSelect={select}
            {...texts}
          />
        </PopoverContent>
      </Popover>
      {/* A starting value that is no option (gone since) is still sent, until another choice. */}
      <input type="hidden" name={name} value={value ?? ""} />
    </div>
  );
}

/**
 * The list of a `SearchCombobox` shown open in the page rather than under its
 * field, with `defaultSearch` already typed, so the kitchen sink can show the
 * open states side by side. It chooses nothing and belongs to no form.
 */
export function SearchListPreview({
  groups,
  defaultValue,
  emptyLabel,
  defaultSearch = "",
  ...texts
}: SearchListTexts & {
  groups: readonly SearchGroup[];
  defaultValue?: string;
  emptyLabel: string;
  defaultSearch?: string;
}) {
  const [search, setSearch] = useState(defaultSearch);
  return (
    // The frame of the popover the list opens in.
    <div className="w-72 rounded-lg border bg-popover shadow-md">
      <SearchList
        groups={allGroups(groups, emptyLabel, true)}
        value={defaultValue}
        emptyChoosable
        search={search}
        onSearchChange={setSearch}
        onSelect={() => undefined}
        still
        {...texts}
      />
    </div>
  );
}
