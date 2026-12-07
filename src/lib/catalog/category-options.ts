// Categories as options of a choice field, and the text match of its search.
// Pure functions over the tree of `listCategoryTree`, so the browser can load
// them too. Imports only packages and relative `.ts` paths.

import type { CategoryId } from "../ids.ts";
import {
  type CategoryKind,
  type CategoryType,
  isSelectableCategory,
} from "../transactions/classification-approval.ts";
import type { RootCategoryNode } from "./queries.ts";

export type CategoryOption = { id: CategoryId; label: string };

/**
 * A category a part can be approved in, with its type (a `labeled` one needs a
 * label) and its kind (the kinds of a split must agree, and an expense
 * category for income may be a refund). A labeled category may carry the
 * labels its approved parts use, which its label field suggests.
 */
export type CategoryApprovalOption = CategoryOption & {
  type: CategoryType;
  kind: CategoryKind;
  labels?: readonly string[];
};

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
 * The categories a part can be put in when it is approved, in the order of the
 * tree, by `isSelectableCategory`: a root without subcategories as "Root", the
 * subcategories of a root as "Root / Subcategory", and a root with
 * subcategories left out. Each keeps its own type and kind, and a labeled one
 * the labels `labels` gives for it (`listLabeledCategoryLabels`), if any.
 */
export function categoryApprovalOptions(
  tree: readonly RootCategoryNode[],
  labels?: ReadonlyMap<CategoryId, readonly string[]>,
): CategoryApprovalOption[] {
  return tree.flatMap((root) => {
    // A subcategory has a parent, so it is always selectable.
    const children = root.children.map((child) => ({
      id: child.id,
      label: `${root.name} / ${child.name}`,
      type: child.type,
      kind: child.kind,
    }));
    // Only a root can be labeled.
    const rootLabels = root.type === "labeled" ? labels?.get(root.id) : undefined;
    return isSelectableCategory({ parentId: null, hasChildren: children.length > 0 })
      ? [
          {
            id: root.id,
            label: root.name,
            type: root.type,
            kind: root.kind,
            ...(rootLabels === undefined ? {} : { labels: rootLabels }),
          },
          ...children,
        ]
      : children;
  });
}

/**
 * The roots the category `category` can move under, as options in the order
 * of the tree: every root but itself and the root it is under now, leaving out
 * a labeled root (a labeled category takes labels, not subcategories) and a
 * root that holds parts (`rootsWithParts`: its parts could no longer be
 * chosen). The level of the roots is no option here; the move page offers it
 * apart, to a subcategory.
 */
export function categoryMoveParentOptions(
  tree: readonly RootCategoryNode[],
  category: { id: CategoryId; parentId: CategoryId | null },
  rootsWithParts: ReadonlySet<CategoryId>,
): CategoryOption[] {
  return tree.flatMap((root) =>
    root.id === category.id ||
    root.id === category.parentId ||
    root.type === "labeled" ||
    rootsWithParts.has(root.id)
      ? []
      : [{ id: root.id, label: root.name }],
  );
}

/**
 * The categories the category `source` can merge into, in the order of the
 * tree: those a part can be in (a subcategory, or a root without
 * subcategories, `categoryApprovalOptions`) but itself, and for a labeled
 * source only labeled ones, whose labels its parts keep.
 */
export function categoryMergeTargetOptions(
  tree: readonly RootCategoryNode[],
  source: { id: CategoryId; type: CategoryType },
): CategoryOption[] {
  return categoryApprovalOptions(tree).flatMap((option) =>
    option.id === source.id || (source.type === "labeled" && option.type !== "labeled")
      ? []
      : [{ id: option.id, label: option.label }],
  );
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
