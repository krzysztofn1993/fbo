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

/**
 * A category as an option of a choice field. With `unavailable`, the reason
 * it cannot be chosen, the field lists it with that reason and never takes it.
 */
export type CategoryOption = { id: CategoryId; label: string; unavailable?: string };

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

/** Why a root cannot take a subcategory, as the move of a category lists it. */
export type CategoryMoveBlock = "labeled" | "has-parts" | "has-plan-items";

/**
 * A root as a place of a move, with every reason it cannot take a
 * subcategory, always in the order labeled → has-parts → has-plan-items;
 * empty when it can.
 */
export type CategoryMoveParentOption = CategoryOption & {
  blockedBy: readonly CategoryMoveBlock[];
};

/**
 * The roots the category `category` could move under, as options in the order
 * of the tree: every root but itself and the root it is under now. A root that
 * cannot take a subcategory stays in the list with its reasons: it is labeled
 * (a labeled category takes labels, not subcategories), it holds parts
 * (`blocked.withParts`: its parts could no longer be chosen), or it holds items
 * of the plan (`blocked.withPlanItems`, items of a budget or terms of a fixed
 * item, which could no longer be chosen either). The level of the roots is no
 * option here; the move page offers it apart, to a subcategory.
 */
export function categoryMoveParentOptions(
  tree: readonly RootCategoryNode[],
  category: { id: CategoryId; parentId: CategoryId | null },
  blocked: {
    withParts: ReadonlySet<CategoryId>;
    withPlanItems: ReadonlySet<CategoryId>;
  },
): CategoryMoveParentOption[] {
  return tree.flatMap((root) => {
    if (root.id === category.id || root.id === category.parentId) {
      return [];
    }
    const blockedBy: CategoryMoveBlock[] = [
      ...(root.type === "labeled" ? (["labeled"] as const) : []),
      ...(blocked.withParts.has(root.id) ? (["has-parts"] as const) : []),
      ...(blocked.withPlanItems.has(root.id) ? (["has-plan-items"] as const) : []),
    ];
    return [{ id: root.id, label: root.name, blockedBy }];
  });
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
