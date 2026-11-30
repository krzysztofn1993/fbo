// Categories as options of a choice field, and the text match of its search.
// Pure functions over the tree of `listCategoryTree`, so the browser can load
// them too. Imports only packages and relative `.ts` paths.

import type { CategoryId } from "../ids.ts";
import type { RootCategoryNode } from "./queries.ts";

export type CategoryOption = { id: CategoryId; label: string };

/**
 * Every category of the tree for the list filter, in the order of the tree: a
 * root, then its subcategories as "Root / Subcategory". A root is an option
 * whether or not it has subcategories, and as a filter it covers them.
 */
export function categoryFilterOptions(tree: readonly RootCategoryNode[]): CategoryOption[] {
  return tree.flatMap((root) => [
    { id: root.id, label: root.name },
    ...root.children.map((child) => ({ id: child.id, label: `${root.name} / ${child.name}` })),
  ]);
}

/**
 * The text without case and Polish diacritics: NFD drops the combining marks
 * (ó → o, ż → z), and ł, which has none, becomes l.
 */
export function foldForSearch(text: string): string {
  return text.toLocaleLowerCase("pl").normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");
}

/** Whether `query` occurs anywhere in `label`, ignoring case and diacritics; an empty query matches all. */
export function matchesSearch(label: string, query: string): boolean {
  return foldForSearch(label).includes(foldForSearch(query.trim()));
}
