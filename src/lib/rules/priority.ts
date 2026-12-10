// The priority of a classification rule: a whole number from 0 to 10000, the
// lower the stronger, as `classification_rules_priority_check` allows it.
//
// Imports nothing, so the browser, plain `node` scripts and the database tests
// can all load it.

/** The lowest and the highest priority; the lower, the stronger. */
export const RULE_PRIORITY_MIN = 0;
export const RULE_PRIORITY_MAX = 10000;

/** The priority of a new rule unless another is given. */
export const RULE_PRIORITY_DEFAULT = 100;

/** Whether `priority` is a whole number a rule can have. */
export function isRulePriority(priority: number): boolean {
  return (
    Number.isInteger(priority) && priority >= RULE_PRIORITY_MIN && priority <= RULE_PRIORITY_MAX
  );
}
