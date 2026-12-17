import { describe, expect, it } from "vitest";

import {
  BUDGET_FOLDS_COOKIE,
  BUDGET_FOLDS_MAX,
  type BudgetFoldKey,
  budgetFoldsCookie,
  parseBudgetFolds,
  readBudgetFoldsCookie,
  rootFoldKey,
  serializeBudgetFolds,
  toggleBudgetFold,
} from "@/lib/budget/folds";
import { CategoryIdSchema } from "@/lib/ids";

// The cookie of the folds of the budget page, on made-up category IDs.

/** A made-up UUIDv7 of a category, numbered. */
function categoryId(number: number) {
  return CategoryIdSchema.parse(
    `01900000-0000-7000-8000-${number.toString().padStart(12, "0")}`,
  );
}

const rootA = rootFoldKey(categoryId(1));
const rootB = rootFoldKey(categoryId(2));

describe("parseBudgetFolds", () => {
  it("folds nothing without a value or with an empty one", () => {
    expect(parseBudgetFolds(undefined)).toEqual([]);
    expect(parseBudgetFolds("")).toEqual([]);
  });

  it("reads the known keys in their order", () => {
    expect(parseBudgetFolds(`pool.suggestions.fixed.${rootA}`)).toEqual([
      "pool",
      "suggestions",
      "fixed",
      rootA,
    ]);
  });

  it("drops malformed entries and unknown keys", () => {
    expect(parseBudgetFolds("..pool..")).toEqual(["pool"]);
    expect(parseBudgetFolds("Pool.groups.pool ;x=1")).toEqual([]);
    expect(parseBudgetFolds("%%%")).toEqual([]);
    expect(parseBudgetFolds("suggestions.history")).toEqual(["suggestions"]);
  });

  it("drops a root key that does not hold a category ID", () => {
    expect(parseBudgetFolds("root-.root-abc.root-1234")).toEqual([]);
    // A UUID of another version is no category ID either.
    expect(parseBudgetFolds("root-01900000-0000-4000-8000-000000000001")).toEqual([]);
    expect(parseBudgetFolds(`${rootA}x.fixed`)).toEqual(["fixed"]);
  });

  it("keeps each key once, at its newest place", () => {
    expect(parseBudgetFolds(`pool.${rootA}.pool.fixed.${rootA}`)).toEqual([
      "pool",
      "fixed",
      rootA,
    ]);
  });

  it(`keeps at most ${BUDGET_FOLDS_MAX} root keys, the newest`, () => {
    const keys = Array.from({ length: BUDGET_FOLDS_MAX + 5 }, (_, index) =>
      rootFoldKey(categoryId(index + 1)),
    );
    const parsed = parseBudgetFolds(keys.join("."));
    expect(parsed).toHaveLength(BUDGET_FOLDS_MAX);
    expect(parsed).toEqual(keys.slice(5));
  });

  it("keeps the named keys however many roots are folded after them", () => {
    const keys = Array.from({ length: BUDGET_FOLDS_MAX + 5 }, (_, index) =>
      rootFoldKey(categoryId(index + 1)),
    );
    const value = ["pool", "suggestions", "fixed", ...keys].join(".");
    expect(parseBudgetFolds(value)).toEqual(["pool", "suggestions", "fixed", ...keys.slice(5)]);
  });

  it("counts the cap after dropping invalid and repeated entries", () => {
    const keys = Array.from({ length: BUDGET_FOLDS_MAX }, (_, index) =>
      rootFoldKey(categoryId(index + 1)),
    );
    const value = [rootFoldKey(categoryId(999)), ...keys.flatMap((key) => [key, "junk", key])].join(
      ".",
    );
    expect(parseBudgetFolds(value)).toEqual(keys);
  });
});

describe("toggleBudgetFold", () => {
  it("moves a folded key to the end and leaves an unfolded one out", () => {
    expect(toggleBudgetFold(["pool", rootA, "fixed"], "pool", true)).toEqual([
      rootA,
      "fixed",
      "pool",
    ]);
    expect(toggleBudgetFold(["pool", rootA, "fixed"], rootA, false)).toEqual(["pool", "fixed"]);
    expect(toggleBudgetFold([], "suggestions", false)).toEqual([]);
  });

  it(`keeps the list in the browser under the cap of the cookie`, () => {
    const keys = Array.from({ length: BUDGET_FOLDS_MAX }, (_, index) =>
      rootFoldKey(categoryId(index + 1)),
    );
    const next = toggleBudgetFold(["pool", ...keys], rootFoldKey(categoryId(500)), true);
    expect(next).toEqual(["pool", ...keys.slice(1), rootFoldKey(categoryId(500))]);
  });

  it("applies one change to what another tab wrote meanwhile", () => {
    // This tab read only the pool; another tab folded root A since.
    const stored = readBudgetFoldsCookie(`other=1; ${BUDGET_FOLDS_COOKIE}=pool.${rootA}`);
    expect(toggleBudgetFold(stored, rootB, true)).toEqual(["pool", rootA, rootB]);
  });
});

describe("readBudgetFoldsCookie", () => {
  it("reads the cookie of the folds among the others", () => {
    expect(readBudgetFoldsCookie(`a=b; ${BUDGET_FOLDS_COOKIE}=fixed.${rootB}; c=d`)).toEqual([
      "fixed",
      rootB,
    ]);
  });

  it("folds nothing without the cookie or with a cookie of a similar name", () => {
    expect(readBudgetFoldsCookie("")).toEqual([]);
    expect(readBudgetFoldsCookie(`x${BUDGET_FOLDS_COOKIE}=pool; a=b`)).toEqual([]);
  });
});

describe("serializeBudgetFolds", () => {
  it("joins the keys with a dot and reads back the same", () => {
    const keys: BudgetFoldKey[] = ["suggestions", rootB, "pool", "fixed", rootA];
    const value = serializeBudgetFolds(keys);
    expect(value).toBe(`suggestions.${rootB}.pool.fixed.${rootA}`);
    expect(parseBudgetFolds(value)).toEqual(keys);
  });

  it("writes nothing for no keys", () => {
    expect(serializeBudgetFolds([])).toBe("");
  });

  it("applies the rules of the parser, so a write never grows past the cap", () => {
    const keys = Array.from({ length: BUDGET_FOLDS_MAX + 1 }, (_, index) =>
      rootFoldKey(categoryId(index + 1)),
    );
    expect(parseBudgetFolds(serializeBudgetFolds(keys))).toEqual(keys.slice(1));
    expect(serializeBudgetFolds(["pool", "pool", "root-abc"])).toBe("pool");
  });
});

describe("budgetFoldsCookie", () => {
  it("names the cookie and its path, age and SameSite", () => {
    expect(budgetFoldsCookie(["pool", rootA], { secure: false })).toBe(
      `${BUDGET_FOLDS_COOKIE}=pool.${rootA}; Path=/budget; Max-Age=31536000; SameSite=Lax`,
    );
  });

  it("is Secure on HTTPS", () => {
    expect(budgetFoldsCookie(["suggestions"], { secure: true })).toBe(
      `${BUDGET_FOLDS_COOKIE}=suggestions; Path=/budget; Max-Age=31536000; SameSite=Lax; Secure`,
    );
  });

  it("stays below 4000 bytes at the cap of root keys with the named keys", () => {
    const keys: BudgetFoldKey[] = [
      "pool",
      "suggestions",
      "fixed",
      ...Array.from({ length: BUDGET_FOLDS_MAX }, (_, index) => rootFoldKey(categoryId(index + 1))),
    ];
    const cookie = budgetFoldsCookie(keys, { secure: true });
    // What a browser counts against its limit: the name and the value.
    const nameAndValue = cookie.slice(0, cookie.indexOf(";"));
    expect(nameAndValue).toBe(`${BUDGET_FOLDS_COOKIE}=${keys.join(".")}`);
    expect(new TextEncoder().encode(nameAndValue).length).toBeLessThan(4000);
    expect(new TextEncoder().encode(cookie).length).toBeLessThan(4000);
  });
});
