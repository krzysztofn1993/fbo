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

const ALL = "all";
const ALL_LABEL = "Wszystkie kategorie";

type CategoryComboboxProps = {
  name: "category";
  /** The visible label of the field. */
  label: string;
  /** In the order of the tree, subcategories as "Root / Subcategory". */
  options: readonly CategoryOption[];
  defaultValue?: CategoryId;
};

/**
 * A category field with a search: typing a fragment narrows the list to the
 * categories that contain it anywhere, without case or Polish diacritics
 * (`matchesSearch`, not the fuzzy match of the command menu). The choice goes
 * with the form in a hidden field; "all categories" sends it empty.
 */
export function CategoryCombobox({ name, label, options, defaultValue }: CategoryComboboxProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<CategoryId | undefined>(defaultValue);
  const [search, setSearch] = useState("");

  const selectedLabel = options.find((option) => option.id === value)?.label ?? ALL_LABEL;
  const shown = [{ id: ALL, label: ALL_LABEL }, ...options].filter((option) =>
    matchesSearch(option.label, search),
  );

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) {
      setSearch("");
    }
  }

  function select(option: string) {
    setValue(options.find((candidate) => candidate.id === option)?.id);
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
          <Command shouldFilter={false} defaultValue={value ?? ALL} label="Szukaj kategorii">
            <CommandInput value={search} onValueChange={setSearch} placeholder="Fragment nazwy" />
            <CommandList label="Kategorie">
              <CommandEmpty>Nie ma takiej kategorii.</CommandEmpty>
              <CommandGroup>
                {shown.map((option) => (
                  <CommandItem
                    key={option.id}
                    value={option.id}
                    data-checked={option.id === (value ?? ALL)}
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
