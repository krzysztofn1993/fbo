"use client";

import { ChevronsUpDown } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { type CategoryOption, matchesSearch } from "@/lib/catalog/category-options";
import type { CategoryId } from "@/lib/ids";

// The value of the empty choice in the list; the form sends it as "".
const EMPTY = "all";

type CategoryComboboxProps<Option extends CategoryOption> = {
  /** The name of the hidden form field. */
  name: string;
  /** The visible label of the field. */
  label: string;
  /** In the order of the tree, subcategories as "Root / Subcategory". */
  options: readonly Option[];
  defaultValue?: CategoryId;
  /** What the field shows without a category: "all categories" in a filter. */
  emptyLabel: string;
  /**
   * Whether the empty choice is in the list, as "all categories" in a filter.
   * Without it, the empty choice is only where the field starts.
   */
  emptyChoosable?: boolean;
  /** Marks the field invalid; `describedBy` names the element that says why. */
  invalid?: boolean;
  describedBy?: string;
  /** Called with the chosen option, or undefined for the empty choice. */
  onValueChange?: (option: Option | undefined) => void;
};

/**
 * A category field with a search: typing a fragment narrows the list to the
 * categories that contain it anywhere, without case or Polish diacritics
 * (`matchesSearch`, not the fuzzy match of the command menu). The choice goes
 * with the form in a hidden field; the empty choice sends it empty.
 */
export function CategoryCombobox<Option extends CategoryOption>({
  name,
  label,
  options,
  defaultValue,
  emptyLabel,
  emptyChoosable = true,
  invalid = false,
  describedBy,
  onValueChange,
}: CategoryComboboxProps<Option>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<CategoryId | undefined>(defaultValue);
  const [search, setSearch] = useState("");

  const selectedLabel = options.find((option) => option.id === value)?.label ?? emptyLabel;
  const choices: readonly { id: string; label: string }[] = emptyChoosable
    ? [{ id: EMPTY, label: emptyLabel }, ...options]
    : options;
  const shown = choices.filter((option) => matchesSearch(option.label, search));

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) {
      setSearch("");
    }
  }

  function select(option: string) {
    const chosen = options.find((candidate) => candidate.id === option);
    setValue(chosen?.id);
    onValueChange?.(chosen);
    changeOpen(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <Label id={`${id}-label`} htmlFor={id} className="leading-snug text-muted-foreground">
        {label}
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
          {/* The label names the search field; the list is named on its own. */}
          <Command
            shouldFilter={false}
            defaultValue={value ?? (emptyChoosable ? EMPTY : undefined)}
            label="Szukaj kategorii"
          >
            <CommandInput value={search} onValueChange={setSearch} placeholder="Fragment nazwy" />
            <CommandList label="Kategorie">
              <CommandEmpty>Nie ma takiej kategorii.</CommandEmpty>
              <CommandGroup>
                {shown.map((option) => (
                  <CommandItem
                    key={option.id}
                    value={option.id}
                    data-checked={option.id === (value ?? EMPTY)}
                    onSelect={select}
                    className="fbo-label"
                  >
                    {option.label}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <input type="hidden" name={name} value={value ?? ""} />
    </div>
  );
}
