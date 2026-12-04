// The reporting class of a part being edited, in the split editor and in the
// quick form of the parts card, and how the tax class suggestion may change
// it. Until the user picks a class, a label that has the business tax class
// in its category (`suggestsBusinessTax`) sets that class, and a label that no
// longer matches restores the class from before; once the user picks a class,
// the suggestion leaves it alone. An approved part starts as picked: its class
// was chosen when it was approved, so editing its label or choosing its
// category again never changes that class by itself.
//
// Pure functions without React, so the unit tests cover every step. Imports
// only relative `.ts` paths and uses erasable TypeScript only.

import type { ReportingClass } from "./filters.ts";

export type ClassChoice = {
  reportingClass: ReportingClass;
  /** Picked by the user, or approved: the suggestion no longer changes it. */
  picked: boolean;
  /** The class before the suggestion set the business tax class; null while it has not. */
  beforeSuggestion: ReportingClass | null;
};

/** The class the user picked. */
export function pickClass(reportingClass: ReportingClass): ClassChoice {
  return { reportingClass, picked: true, beforeSuggestion: null };
}

/**
 * The class after the category or the label changed, `suggests` telling
 * whether they match a label with the business tax class.
 */
export function suggestClass(choice: ClassChoice, suggests: boolean): ClassChoice {
  if (choice.picked) {
    return choice;
  }
  if (suggests && choice.beforeSuggestion === null && choice.reportingClass !== "business_tax") {
    return { ...choice, reportingClass: "business_tax", beforeSuggestion: choice.reportingClass };
  }
  if (!suggests && choice.beforeSuggestion !== null) {
    return { ...choice, reportingClass: choice.beforeSuggestion, beforeSuggestion: null };
  }
  return choice;
}

/**
 * The class a part starts with: an approved part keeps its class as picked;
 * any other part (one to review, a new one, one typed before a refused save)
 * takes the suggestion when its category and label match.
 */
export function startClassChoice(
  reportingClass: ReportingClass,
  start: { approved: boolean; suggests: boolean },
): ClassChoice {
  if (start.approved) {
    return pickClass(reportingClass);
  }
  return suggestClass({ reportingClass, picked: false, beforeSuggestion: null }, start.suggests);
}
