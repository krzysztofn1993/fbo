// The lines of the budget of a month (`readMonthBudget`) as the budget page
// shows them: a section for income and one for expense, in each a group per
// root category in the order of the category tree with the sums of the group,
// and apart from them the items to fix, whose category can no longer be
// planned or which lack the label their category requires. The items to fix
// count in no section and no sum: until they are fixed, the side they plan is
// not certain.
//
// In a group the root comes first, then its subcategories in the order of
// the tree; the lines of one category go without a label first, then by
// label in Polish order. "Left" is the plan minus the execution; an expense
// line with an item that is executed beyond its plan is an overrun. A line
// without an item is execution outside the plan.
//
// Pure: takes the lines and the tree, reads nothing. Imports only relative
// `.ts` paths, like the query it orders.

import type { CategoryTreeRoot } from "../catalog/queries.ts";
import type { CategoryId } from "../ids.ts";
import type { BudgetItemProblem, BudgetLine } from "./month-budget.ts";

export type BudgetSide = "income" | "expense";

export type BudgetRow = {
  line: BudgetLine;
  /** The name of its category in the group: of the subcategory, or of the root itself; null if unknown. */
  categoryName: string | null;
  /** The category is the root of its group, not one of its subcategories. */
  isRoot: boolean;
  /** Execution without an item. */
  outsidePlan: boolean;
  /** `plannedManual − executed`. */
  left: bigint;
  /** An expense item executed beyond its plan. */
  overrun: boolean;
};

export type BudgetGroup = {
  rootCategoryId: CategoryId;
  /** Null for a root that is not in the tree any more. */
  rootName: string | null;
  rows: BudgetRow[];
  planned: bigint;
  executed: bigint;
  left: bigint;
};

export type BudgetSection = {
  side: BudgetSide;
  groups: BudgetGroup[];
  planned: bigint;
  executed: bigint;
  left: bigint;
};

export type BudgetFixRow = {
  line: BudgetLine;
  problem: BudgetItemProblem;
  /** "Root / Subcategory", or the root alone; null if unknown. */
  categoryPath: string | null;
};

export type BudgetSections = {
  income: BudgetSection;
  expense: BudgetSection;
  toFix: BudgetFixRow[];
  /** Whether the month has an item entered by hand, in a section or to fix. */
  hasPlan: boolean;
};

type CategoryPlace = {
  rootId: CategoryId;
  rootName: string;
  name: string;
  isRoot: boolean;
  /** The place of the root among the roots, then of the category under its root (the root −1). */
  rootIndex: number;
  childIndex: number;
};

function categoryPlaces(tree: readonly CategoryTreeRoot[]): Map<CategoryId, CategoryPlace> {
  const places = new Map<CategoryId, CategoryPlace>();
  tree.forEach((root, rootIndex) => {
    places.set(root.id, {
      rootId: root.id,
      rootName: root.name,
      name: root.name,
      isRoot: true,
      rootIndex,
      childIndex: -1,
    });
    root.children.forEach((child, childIndex) => {
      places.set(child.id, {
        rootId: root.id,
        rootName: root.name,
        name: child.name,
        isRoot: false,
        rootIndex,
        childIndex,
      });
    });
  });
  return places;
}

const polishOrder = new Intl.Collator("pl");

function compareLabels(a: string | null, b: string | null): number {
  if (a === null || b === null) {
    return a === b ? 0 : a === null ? -1 : 1;
  }
  return polishOrder.compare(a, b);
}

function emptySection(side: BudgetSide): BudgetSection {
  return { side, groups: [], planned: 0n, executed: 0n, left: 0n };
}

/** The lines of a month in sections and groups, and the items to fix. */
export function budgetSections(
  lines: readonly BudgetLine[],
  tree: readonly CategoryTreeRoot[],
): BudgetSections {
  const places = categoryPlaces(tree);
  const unknownIndex = tree.length;
  const sections = { income: emptySection("income"), expense: emptySection("expense") };
  const toFix: BudgetFixRow[] = [];

  // A category missing from the tree (added since the tree was read) goes
  // after the known ones of its root, or after every root when its root is
  // missing too, in the order of the query.
  const order = (line: BudgetLine): [number, number] => {
    const place = places.get(line.categoryId);
    if (place !== undefined) {
      return [place.rootIndex, place.childIndex];
    }
    return [places.get(line.rootCategoryId)?.rootIndex ?? unknownIndex, Number.MAX_SAFE_INTEGER];
  };
  const placed = [...lines].sort((a, b) => {
    const [rootA, childA] = order(a);
    const [rootB, childB] = order(b);
    return (
      rootA - rootB ||
      a.rootCategoryId.localeCompare(b.rootCategoryId) ||
      childA - childB ||
      a.categoryId.localeCompare(b.categoryId) ||
      compareLabels(a.label, b.label)
    );
  });

  for (const line of placed) {
    const place = places.get(line.categoryId);
    if (line.itemProblem !== null) {
      toFix.push({
        line,
        problem: line.itemProblem,
        categoryPath:
          place === undefined
            ? null
            : place.isRoot
              ? place.name
              : `${place.rootName} / ${place.name}`,
      });
      continue;
    }
    // Only an item can be in a transfer, and it then has a problem.
    const side: BudgetSide = line.categoryKind === "income" ? "income" : "expense";
    const section = sections[side];
    const left = line.plannedManual - line.executed;
    const row: BudgetRow = {
      line,
      categoryName: place?.name ?? null,
      isRoot: place?.isRoot ?? line.categoryId === line.rootCategoryId,
      outsidePlan: line.item === null,
      left,
      overrun: side === "expense" && line.item !== null && left < 0n,
    };
    let group = section.groups.at(-1);
    if (group === undefined || group.rootCategoryId !== line.rootCategoryId) {
      group = {
        rootCategoryId: line.rootCategoryId,
        rootName: places.get(line.rootCategoryId)?.name ?? null,
        rows: [],
        planned: 0n,
        executed: 0n,
        left: 0n,
      };
      section.groups.push(group);
    }
    group.rows.push(row);
    group.planned += line.plannedManual;
    group.executed += line.executed;
    group.left += left;
    section.planned += line.plannedManual;
    section.executed += line.executed;
    section.left += left;
  }

  return {
    ...sections,
    toFix,
    hasPlan: lines.some((line) => line.item !== null),
  };
}
