// The options of a choice field with a search (`SearchCombobox`), in groups,
// and how a search narrows them. Pure functions, so the browser can load them
// and a unit test can check the narrowing without a page. Imports only
// packages and relative `.ts` paths.

import { matchesSearch } from "./catalog/category-options.ts";

export type SearchOption = {
  /** What the form sends; unique in the field. */
  value: string;
  /** What the list shows. */
  label: string;
  /** The text a search is matched against; the label when left out. */
  searchText?: string;
  /** What the field shows once the option is chosen; the label when left out. */
  chosenLabel?: string;
  /**
   * Why the option cannot be chosen. With it, the list shows the option with
   * this reason under its label, and the field never takes it; a search does
   * not match the reason.
   */
  unavailable?: string;
};

/** Options under a heading, or without one. */
export type SearchGroup = { heading?: string; options: readonly SearchOption[] };

/**
 * The groups with `empty` first: in the first group when it has no heading
 * (one plain list), otherwise in a group of its own before the others.
 */
export function withEmptyOption(
  groups: readonly SearchGroup[],
  empty: SearchOption,
): SearchGroup[] {
  const [first, ...rest] = groups;
  if (first !== undefined && first.heading === undefined) {
    return [{ options: [empty, ...first.options] }, ...rest];
  }
  return [{ options: [empty] }, ...groups];
}

/**
 * The options that contain `query` anywhere in their search text, without
 * case or Polish diacritics (`matchesSearch`), in their groups; a group with
 * no such option is left out with its heading. An empty query keeps every
 * option. An unavailable option is matched like any other, by its search
 * text, never by its reason.
 */
export function searchGroups(groups: readonly SearchGroup[], query: string): SearchGroup[] {
  return groups.flatMap((group) => {
    const options = group.options.filter((option) =>
      matchesSearch(option.searchText ?? option.label, query),
    );
    return options.length === 0 ? [] : [{ ...group, options }];
  });
}

/** The option with `value` in any group. */
export function findSearchOption(
  groups: readonly SearchGroup[],
  value: string | undefined,
): SearchOption | undefined {
  if (value === undefined) {
    return undefined;
  }
  for (const group of groups) {
    const option = group.options.find((candidate) => candidate.value === value);
    if (option !== undefined) {
      return option;
    }
  }
  return undefined;
}
