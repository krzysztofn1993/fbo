import { describe, expect, it } from "vitest";

import { AccountIdSchema, PersonIdSchema } from "@/lib/ids";
import {
  groupCurrencies,
  groupTotal,
  type MoveGroup,
  moveImpact,
} from "@/lib/transactions/move-impact";

const account = (n: number) => AccountIdSchema.parse(`019a1b2c-3d4e-7f00-8a00-0000000000a${n}`);
const person = (n: number) => PersonIdSchema.parse(`019a1b2c-3d4e-7f00-8a00-0000000000e${n}`);

/** A group of approved transactions of a personal PLN account of person 1, following it. */
function group(fields: Partial<MoveGroup>): MoveGroup {
  return {
    accountId: account(1),
    currency: "PLN",
    accountScope: "personal",
    accountPersonId: person(1),
    ownScope: false,
    ownPerson: false,
    approved: true,
    count: 1,
    ...fields,
  };
}

const GROUPS: MoveGroup[] = [
  group({ count: 5 }),
  group({ approved: false, count: 2 }),
  group({ ownScope: true, count: 1 }),
  group({ ownPerson: true, approved: false, count: 1 }),
  group({ accountId: account(2), accountScope: "business", accountPersonId: person(2), count: 3 }),
];

describe("moveImpact", () => {
  it("counts what a move to an account of another scope and person changes", () => {
    expect(
      moveImpact(GROUPS, { id: account(3), reportingScope: "business", personId: person(2) }),
    ).toEqual({
      total: 12,
      moving: 12,
      alreadyThere: 0,
      approved: 9,
      // Account 2 is business already; the one with its own scope keeps it.
      scopeChanges: 8,
      approvedScopeChanges: 5,
      // Account 2 has person 2 already; the one with its own person keeps it.
      personChanges: 8,
      ownScope: 1,
      ownPerson: 1,
    });
  });

  it("leaves the transactions on the account apart", () => {
    expect(
      moveImpact(GROUPS, { id: account(2), reportingScope: "business", personId: person(2) }),
    ).toMatchObject({ total: 12, moving: 9, alreadyThere: 3, approved: 6, scopeChanges: 8 });
  });

  it("changes no totals for an account of the same scope", () => {
    expect(
      moveImpact(GROUPS.slice(0, 4), {
        id: account(3),
        reportingScope: "personal",
        personId: person(1),
      }),
    ).toMatchObject({ moving: 9, scopeChanges: 0, approvedScopeChanges: 0, personChanges: 0 });
  });
});

describe("groupTotal and groupCurrencies", () => {
  it("count the transactions and name each currency once", () => {
    const groups = [...GROUPS, group({ currency: "EUR", count: 4 })];
    expect(groupTotal(groups)).toBe(16);
    expect(groupCurrencies(groups)).toEqual(["EUR", "PLN"]);
    expect(groupTotal([])).toBe(0);
  });
});
