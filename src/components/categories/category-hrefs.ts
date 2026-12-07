// The addresses of the pages of a category, shared by the tree, the forms and
// the pages, on the server and in the browser.

import type { CategoryId } from "@/lib/ids";

/** The address of the edit page of a category. */
export function categoryEditHref(id: CategoryId): string {
  return `/categories/${id}/edit`;
}

/** The address of the page of the labels of a category, with a label to rename when chosen. */
export function categoryLabelsHref(id: CategoryId, query?: { label: string; to?: string }): string {
  const base = `/categories/${id}/labels`;
  return query === undefined ? base : `${base}?${new URLSearchParams(query)}`;
}

/** The address of the page of a new category: a root, or a subcategory under `parentId`. */
export function newCategoryHref(parentId?: CategoryId): string {
  return parentId === undefined
    ? "/categories/new"
    : `/categories/new?${new URLSearchParams({ parent: parentId })}`;
}
