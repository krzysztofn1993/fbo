// What a rule (and later a suggestion) puts a transaction in: a category, a
// label in a labeled category and a reporting class. Two targets are the same
// target when they have the same category and class and labels with the same
// `labelKey`, the one rule of the catalog for the same label; nothing compares
// labels in another way.
//
// Imports only relative `.ts` paths, so the browser, plain `node` scripts and
// the database tests can all load it.

import { labelKey } from "../catalog/labels.ts";
import type { CategoryId } from "../ids.ts";
import type { ReportingClass } from "../transactions/filters.ts";

export type Target = {
  categoryId: CategoryId;
  label: string | null;
  reportingClass: ReportingClass;
};

/** Whether `a` and `b` put a transaction in the same place ("Etykieta A" and " etykieta a " are one label). */
export function sameTarget(a: Target, b: Target): boolean {
  return (
    a.categoryId === b.categoryId &&
    a.reportingClass === b.reportingClass &&
    (a.label === null || b.label === null
      ? a.label === b.label
      : labelKey(a.label) === labelKey(b.label))
  );
}
