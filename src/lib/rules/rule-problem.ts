// Whether the target of a rule still fits its category: a change of the
// catalog (a first subcategory under the category, a move, its labels turned
// on or off) is never refused for a rule. The rule is marked "Do poprawy"
// instead, and suggests nothing until it is fixed.
//
// Imports only relative `.ts` paths, so the browser, plain `node` scripts and
// the database tests can all load it.

import {
  type CategoryType,
  isSelectableCategory,
  type SelectableCategoryInput,
} from "../transactions/classification-approval.ts";

/** What is wrong with the target of a rule. */
export type RuleProblem = "category-not-selectable" | "label-missing" | "label-not-allowed";

/**
 * Why the target of a rule with the label `rule.label` no longer fits its
 * category, or null when it does: a category with subcategories cannot be
 * chosen, a labeled one needs a label, a standard one takes none.
 */
export function ruleProblem(
  rule: { label: string | null },
  category: SelectableCategoryInput & { type: CategoryType },
): RuleProblem | null {
  if (!isSelectableCategory(category)) {
    return "category-not-selectable";
  }
  if (category.type === "labeled" && rule.label === null) {
    return "label-missing";
  }
  if (category.type === "standard" && rule.label !== null) {
    return "label-not-allowed";
  }
  return null;
}
