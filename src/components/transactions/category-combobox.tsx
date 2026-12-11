"use client";

import { type LabelTone, SearchCombobox } from "@/components/search-combobox";
import type { CategoryOption } from "@/lib/catalog/category-options";
import type { CategoryId } from "@/lib/ids";

type CategoryComboboxProps<Option extends CategoryOption> = {
  /** The name of the hidden form field. */
  name: string;
  /** The visible label of the field. */
  label: string;
  /** Muted in a bar of filters, as its other labels; as every form label otherwise. */
  labelTone?: LabelTone;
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
      groups={[{ options: options.map((option) => ({ value: option.id, label: option.label })) }]}
      defaultValue={defaultValue}
      onValueChange={(value) =>
        onValueChange?.(options.find((candidate) => candidate.id === value))
      }
      searchLabel="Szukaj kategorii"
      searchPlaceholder="Fragment nazwy"
      listLabel="Kategorie"
      noResult="Nie ma takiej kategorii."
    />
  );
}
