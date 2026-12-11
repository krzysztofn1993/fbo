// The decisions about a proposal of a rule out of the approved history
// (`proposals.ts`). Accepting one adds its rule "opis jest równy" the
// description, narrowed to its direction, with the usual priority and the
// origin `history_proposal`, through `createRule`, which checks its target
// under the lock of its category and appends `rule_created`; the caller runs
// the suggestions after it, as after any rule added. Dismissing one stores its
// key, so it does not come back; a proposal is no decision about data, so the
// dismissal appends no entry.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { historyText } from "../category-suggestions/history.ts";
import { ruleProposalDismissals } from "../db/schema.ts";
import { equalsPattern } from "./pattern.ts";
import { RULE_PRIORITY_DEFAULT } from "./priority.ts";
import { findRuleProposal, type RuleProposalKey } from "./proposals.ts";
import { createRule, type CreateRuleResult } from "./rule-write.ts";

export type AcceptRuleProposalResult = CreateRuleResult | { ok: false; reason: "not-found" };

/**
 * Adds the rule of the proposal `key`, worked out again from the data now:
 * refused as `not-found` when there is no such proposal any more (dismissed,
 * covered by a rule meanwhile, or the history changed), and with the refusal
 * of `createRule` when its target no longer fits its category.
 */
export async function acceptRuleProposal(
  db: NodePgDatabase,
  key: RuleProposalKey,
): Promise<AcceptRuleProposalResult> {
  const proposal = await findRuleProposal(db, key);
  if (proposal === null) {
    return { ok: false, reason: "not-found" };
  }
  return createRule(db, {
    pattern: equalsPattern(proposal.description),
    categoryId: proposal.target.categoryId,
    label: proposal.target.label,
    reportingClass: proposal.target.reportingClass,
    priority: RULE_PRIORITY_DEFAULT,
    direction: proposal.key.direction,
    accountId: null,
    origin: "history_proposal",
  });
}

export type DismissRuleProposalResult =
  | { ok: true; dismissed: boolean }
  | { ok: false; reason: "not-found" };

/**
 * Stores the dismissal of the proposal `key`, with its description as the
 * history compares it; a key dismissed already stays as it was
 * (`dismissed: false`), and a blank description is refused as `not-found`.
 */
export async function dismissRuleProposal(
  db: NodePgDatabase,
  key: RuleProposalKey,
): Promise<DismissRuleProposalResult> {
  const normalizedDescription = historyText(key.normalizedDescription);
  if (normalizedDescription === null) {
    return { ok: false, reason: "not-found" };
  }
  return db.transaction(async (tx): Promise<DismissRuleProposalResult> => {
    const inserted = await tx
      .insert(ruleProposalDismissals)
      .values({ normalizedDescription, direction: key.direction })
      .onConflictDoNothing()
      .returning({ direction: ruleProposalDismissals.direction });
    return { ok: true, dismissed: inserted.length > 0 };
  });
}
