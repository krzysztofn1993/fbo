import { describe, expect, it } from "vitest";

import {
  type CandidateTransaction,
  candidateOf,
  candidatesFor,
  fitsOccurrence,
  type MatchTarget,
  matchWindow,
  rankCandidates,
  suggestedMatch,
} from "@/lib/fixed-plan/matching-rank";
import {
  AccountIdSchema,
  CategoryIdSchema,
  FixedPlanItemIdSchema,
  TransactionIdSchema,
} from "@/lib/ids";

// Which transactions may pay an occurrence of a fixed item and in which order
// they are offered, on made-up data.

const ACCOUNT = AccountIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000a1");
const OTHER_ACCOUNT = AccountIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000a2");
const CATEGORY = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");
const OTHER_CATEGORY = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c2");
const ITEM = FixedPlanItemIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000f1");
const id = (n: number) =>
  TransactionIdSchema.parse(`019a1b2c-3d4e-7f00-8a00-0000000001${String(n).padStart(2, "0")}`);

/** The rent: 1 500,00 zł going out on 10 March from the account, in a labeled category. */
const RENT: MatchTarget = {
  itemId: ITEM,
  dueDate: "2026-03-10",
  direction: "expense",
  currency: "PLN",
  amountMinor: 150_000n,
  accountId: ACCOUNT,
  categoryId: CATEGORY,
  label: "Czynsz",
};

function transaction(
  n: number,
  fields: Partial<Omit<CandidateTransaction, "id">> = {},
): CandidateTransaction {
  return {
    id: id(n),
    bookingDate: "2026-03-10",
    amountMinor: -150_000n,
    description: `Przelew ${n}`,
    accountId: ACCOUNT,
    accountName: "bank 1",
    currency: "PLN",
    parts: [],
    ...fields,
  };
}

describe("matchWindow and fitsOccurrence", () => {
  it("takes 14 days on each side of the due date, both ends included", () => {
    expect(matchWindow("2026-03-10")).toEqual({ from: "2026-02-24", to: "2026-03-24" });
    expect(fitsOccurrence(RENT, transaction(1, { bookingDate: "2026-02-24" }))).toBe(true);
    expect(fitsOccurrence(RENT, transaction(1, { bookingDate: "2026-03-24" }))).toBe(true);
    expect(fitsOccurrence(RENT, transaction(1, { bookingDate: "2026-02-23" }))).toBe(false);
    expect(fitsOccurrence(RENT, transaction(1, { bookingDate: "2026-03-25" }))).toBe(false);
  });

  it("wants the currency and the direction of the item, with any amount and account", () => {
    expect(fitsOccurrence(RENT, transaction(1, { currency: "EUR" }))).toBe(false);
    expect(fitsOccurrence(RENT, transaction(1, { amountMinor: 150_000n }))).toBe(false);
    expect(fitsOccurrence(RENT, transaction(1, { amountMinor: -1n }))).toBe(true);
    expect(fitsOccurrence(RENT, transaction(1, { accountId: OTHER_ACCOUNT }))).toBe(true);
    const salary: MatchTarget = { ...RENT, direction: "income" };
    expect(fitsOccurrence(salary, transaction(1, { amountMinor: 150_000n }))).toBe(true);
    expect(fitsOccurrence(salary, transaction(1))).toBe(false);
  });
});

describe("candidateOf", () => {
  it("gives the differences of amount and days, with their signs", () => {
    expect(
      candidateOf(RENT, transaction(1, { amountMinor: -152_000n, bookingDate: "2026-03-12" })),
    ).toMatchObject({ amountDifferenceMinor: 2_000n, dayDifference: 2 });
    expect(
      candidateOf(RENT, transaction(1, { amountMinor: -149_000n, bookingDate: "2026-03-07" })),
    ).toMatchObject({ amountDifferenceMinor: -1_000n, dayDifference: -3 });
  });

  it("finds the category and label of the occurrence in a part, the label in any case", () => {
    const part = (categoryId = CATEGORY, label: string | null = " czynsz ") => ({
      categoryId,
      categoryPath: "Kategoria 1",
      label,
    });
    expect(candidateOf(RENT, transaction(1, { parts: [part()] })).sameCategory).toBe(true);
    expect(candidateOf(RENT, transaction(1, { parts: [part(CATEGORY, null)] })).sameCategory).toBe(
      false,
    );
    expect(candidateOf(RENT, transaction(1, { parts: [part(OTHER_CATEGORY)] })).sameCategory).toBe(
      false,
    );
    expect(candidateOf({ ...RENT, accountId: null }, transaction(1)).sameAccount).toBe(false);
  });
});

describe("rankCandidates and suggestedMatch", () => {
  it("puts the account first, then the category, the amount, the days and the ID", () => {
    const inCategory = [{ categoryId: CATEGORY, categoryPath: "Kategoria 1", label: "Czynsz" }];
    const ranked = rankCandidates(
      [
        // Exact, yet on another account.
        transaction(1, { accountId: OTHER_ACCOUNT }),
        // On the account, in the category, but 50,00 zł more.
        transaction(2, { amountMinor: -155_000n, parts: inCategory }),
        // On the account, not in the category, exact.
        transaction(3),
        // On the account, in the category, 10,00 zł less, 5 days off.
        transaction(4, { amountMinor: -149_000n, bookingDate: "2026-03-15", parts: inCategory }),
        // The same as 4, a day off.
        transaction(6, { amountMinor: -149_000n, bookingDate: "2026-03-09", parts: inCategory }),
        // The same as 6, a later ID.
        transaction(7, { amountMinor: -149_000n, bookingDate: "2026-03-11", parts: inCategory }),
      ].map((each) => candidateOf(RENT, each)),
    );
    expect(ranked.map((candidate) => candidate.id)).toEqual([
      id(6),
      id(7),
      id(4),
      id(2),
      id(3),
      id(1),
    ]);
    expect(suggestedMatch(ranked)?.id).toBe(id(6));
    expect(suggestedMatch([])).toBeNull();
  });
});

describe("candidatesFor", () => {
  it("leaves out those that do not fit and those turned down for the occurrence", () => {
    const found = candidatesFor(
      RENT,
      [
        transaction(1),
        transaction(2, { currency: "EUR" }),
        transaction(3, { bookingDate: "2026-04-01" }),
        transaction(4, { amountMinor: -150_500n }),
      ],
      new Set([id(1)]),
    );
    expect(found.map((candidate) => candidate.id)).toEqual([id(4)]);
  });
});
