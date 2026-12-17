"use client";

import { type LabelTone, SearchCombobox, type SearchListTexts } from "@/components/search-combobox";
import type { CategoryOption } from "@/lib/catalog/category-options";
import type { CategoryId } from "@/lib/ids";
import type { SearchGroup } from "@/lib/search-options";

/** The texts of the list of a category field. */
export const categoryListTexts: SearchListTexts = {
  searchLabel: "Szukaj kategorii",
  searchPlaceholder: "Fragment nazwy",
  listLabel: "Kategorie",
  noResult: "Nie ma takiej kategorii.",
};

/**
 * The categories as the one plain list of a category field, an unavailable
 * one with its reason; a preview of the open list builds the same rows.
 */
export function categorySearchGroups(options: readonly CategoryOption[]): SearchGroup[] {
  return [
    {
      options: options.map((option) => ({
        value: option.id,
        label: option.label,
        ...(option.unavailable === undefined ? {} : { unavailable: option.unavailable }),
      })),
    },
  ];
}

type CategoryComboboxProps<Option extends CategoryOption> = {
  /** The name of the hidden form field. */
  name: string;
  /** The visible label of the field. */
  label: string;
  /** Muted in a bar of filters, as its other labels; as every form label otherwise. */
  labelTone?: LabelTone;
  /**
   * In the order of the tree, subcategories as "Root / Subcategory"; an option
   * with `unavailable` is listed with its reason and never chosen.
   */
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
 * (`SearchCombobox` with one plain list). The choice goes with the form in a
 * hidden field; the empty choice sends it empty.
 */
export function CategoryCombobox<Option extends CategoryOption>({
  options,
  defaultValue,
  onValueChange,
  ...field
}: CategoryComboboxProps<Option>) {
  return (
    <SearchCombobox
      {...field}
      groups={categorySearchGroups(options)}
      defaultValue={defaultValue}
      onValueChange={(value) =>
        onValueChange?.(options.find((candidate) => candidate.id === value))
      }
      {...categoryListTexts}
    />
  );
}
