// What a move of transactions to another account changes, for its
// confirmation page. The page reads the selection once, grouped by what
// decides the outcome (`listMoveGroups` in `queries.ts`): the account and its
// currency, scope and person, whether the transaction has its own scope and
// person, and whether it is approved. The form then works out here, for the
// account chosen, how many transactions move, how many are on it already, and
// how many take another reporting scope or person from it, without asking the
// server again.
//
// Only the effective scope of an approved transaction changes the totals of
// the month overview: the account itself is no part of them, and a move keeps
// the currency.
//
// Loaded by the browser and the unit tests, so it imports only relative `.ts`
// paths, and only types.

import type { accounts } from "../db/schema.ts";
import type { AccountId, PersonId } from "../ids.ts";

type ReportingScope = (typeof accounts.$inferSelect)["reportingScope"];

/** Transactions of a selection that a move treats alike, and their number. */
export type MoveGroup = {
  accountId: AccountId;
  currency: string;
  accountScope: ReportingScope;
  accountPersonId: PersonId;
  /** A reporting scope set on the transaction by hand, which a move keeps. */
  ownScope: boolean;
  /** A person set on the transaction by hand, which a move keeps. */
  ownPerson: boolean;
  approved: boolean;
  count: number;
};

/** The account to move to, as far as a move needs it. */
export type MoveTarget = {
  id: AccountId;
  reportingScope: ReportingScope;
  personId: PersonId;
};

export type MoveImpact = {
  /** Every transaction of the selection. */
  total: number;
  /** Those not on the account yet, which the move moves. */
  moving: number;
  /** Those on the account already, which the move leaves as they are. */
  alreadyThere: number;
  /** The approved ones among those that move. */
  approved: number;
  /** Those that move and take another reporting scope from the account. */
  scopeChanges: number;
  /** The approved ones among them: their months change their totals. */
  approvedScopeChanges: number;
  /** Those that move and take another person from the account. */
  personChanges: number;
  /** Those that move and keep a scope set by hand. */
  ownScope: number;
  /** Those that move and keep a person set by hand. */
  ownPerson: number;
};

/** The number of transactions of the groups. */
export function groupTotal(groups: readonly MoveGroup[]): number {
  return groups.reduce((sum, group) => sum + group.count, 0);
}

/** The currencies of the groups, each once, in alphabetical order. */
export function groupCurrencies(groups: readonly MoveGroup[]): string[] {
  return [...new Set(groups.map((group) => group.currency))].sort();
}

/** What moving the transactions of `groups` to `target` changes. */
export function moveImpact(groups: readonly MoveGroup[], target: MoveTarget): MoveImpact {
  const impact: MoveImpact = {
    total: 0,
    moving: 0,
    alreadyThere: 0,
    approved: 0,
    scopeChanges: 0,
    approvedScopeChanges: 0,
    personChanges: 0,
    ownScope: 0,
    ownPerson: 0,
  };
  for (const group of groups) {
    impact.total += group.count;
    if (group.accountId === target.id) {
      impact.alreadyThere += group.count;
      continue;
    }
    impact.moving += group.count;
    if (group.approved) {
      impact.approved += group.count;
    }
    if (group.ownScope) {
      impact.ownScope += group.count;
    } else if (group.accountScope !== target.reportingScope) {
      impact.scopeChanges += group.count;
      if (group.approved) {
        impact.approvedScopeChanges += group.count;
      }
    }
    if (group.ownPerson) {
      impact.ownPerson += group.count;
    } else if (group.accountPersonId !== target.personId) {
      impact.personChanges += group.count;
    }
  }
  return impact;
}
