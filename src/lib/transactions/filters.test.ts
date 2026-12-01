import { describe, expect, it } from "vitest";

import { AccountIdSchema, CategoryIdSchema } from "@/lib/ids";
import {
  hasFilters,
  parseTransactionFilters,
  type TransactionFilters,
  transactionsHref,
} from "@/lib/transactions/filters";

const accountId = AccountIdSchema.parse("01900000-0000-7000-8000-000000000001");
const categoryId = CategoryIdSchema.parse("01900000-0000-7000-8000-000000000002");

const allFilters: TransactionFilters = {
  q: "opis 1",
  from: "2026-03-01",
  to: "2026-03-31",
  account: accountId,
  category: categoryId,
  direction: "expense",
  reportingClass: "business_tax",
  currency: "PLN",
  scope: "all",
  duplicates: true,
  state: "needs_review",
};

describe("parseTransactionFilters", () => {
  it("reads every filter from its parameter", () => {
    expect(
      parseTransactionFilters({
        q: "opis 1",
        from: "2026-03-01",
        to: "2026-03-31",
        account: accountId,
        category: categoryId,
        direction: "expense",
        class: "business_tax",
        currency: "PLN",
        scope: "all",
        duplicates: "only",
        state: "needs_review",
        page: "2",
      }),
    ).toEqual(allFilters);
  });

  it("gives no filters for no parameters", () => {
    expect(parseTransactionFilters({})).toEqual({});
  });

  it("treats empty values as no filter", () => {
    const empty = Object.fromEntries(
      [
        "q",
        "from",
        "to",
        "account",
        "category",
        "direction",
        "class",
        "currency",
        "scope",
        "duplicates",
        "state",
      ].map((name) => [name, ""]),
    );
    expect(parseTransactionFilters(empty)).toEqual({});
  });

  it("treats a repeated parameter as no filter", () => {
    expect(
      parseTransactionFilters({
        q: ["opis 1", "opis 2"],
        state: ["approved", "approved"],
        currency: ["PLN"],
      }),
    ).toEqual({});
  });

  it("trims the search text and drops it when only spaces are left", () => {
    expect(parseTransactionFilters({ q: "  opis 1 \t" })).toEqual({ q: "opis 1" });
    expect(parseTransactionFilters({ q: "   " })).toEqual({});
  });

  it("keeps the search text as typed, pattern characters included", () => {
    expect(parseTransactionFilters({ q: "50%_\\x" })).toEqual({ q: "50%_\\x" });
  });

  it("accepts only real dates as YYYY-MM-DD", () => {
    expect(parseTransactionFilters({ from: "2024-02-29", to: "2026-12-31" })).toEqual({
      from: "2024-02-29",
      to: "2026-12-31",
    });
    for (const value of [
      "2026-02-29",
      "2026-04-31",
      "2026-13-01",
      "2026-3-01",
      "01.03.2026",
      "2026-03-01T00:00:00",
      "1899-12-31",
      "3000-01-01",
      "0000-01-01",
    ]) {
      expect(parseTransactionFilters({ from: value, to: value })).toEqual({});
    }
  });

  it("keeps dates in either order; a range from after to gives an empty list", () => {
    expect(parseTransactionFilters({ from: "2026-04-01", to: "2026-03-01" })).toEqual({
      from: "2026-04-01",
      to: "2026-03-01",
    });
  });

  it("rejects an ID that is not a UUIDv7", () => {
    for (const value of [
      "not-an-id",
      "01900000-0000-4000-8000-000000000001",
      "01900000000070008000000000000001",
    ]) {
      expect(parseTransactionFilters({ account: value, category: value })).toEqual({});
    }
  });

  it("rejects unknown values of the enumerations and a malformed currency", () => {
    expect(
      parseTransactionFilters({
        direction: "transfer",
        class: "business",
        scope: "excluded",
        duplicates: "yes",
        state: "Approved",
        currency: "pln",
      }),
    ).toEqual({});
    expect(parseTransactionFilters({ currency: "PLNX" })).toEqual({});
  });

  it("keeps the valid filters next to invalid ones", () => {
    expect(
      parseTransactionFilters({ from: "2026-02-30", state: "approved", account: "x" }),
    ).toEqual({ state: "approved" });
  });
});

describe("transactionsHref", () => {
  it("is the bare list without filters or on the first page", () => {
    expect(transactionsHref({})).toBe("/transactions");
    expect(transactionsHref({}, 1)).toBe("/transactions");
  });

  it("puts the parameters in a fixed order whatever the order of the keys", () => {
    const reversed = Object.fromEntries(
      Object.entries(allFilters).reverse(),
    ) as TransactionFilters;
    const expected =
      "/transactions?q=opis+1&from=2026-03-01&to=2026-03-31" +
      `&account=${accountId}&category=${categoryId}` +
      "&direction=expense&class=business_tax&currency=PLN&scope=all" +
      "&duplicates=only&state=needs_review&page=3";
    expect(transactionsHref(allFilters, 3)).toBe(expected);
    expect(transactionsHref(reversed, 3)).toBe(expected);
  });

  it("adds the page only beyond the first page", () => {
    expect(transactionsHref({ state: "approved" })).toBe("/transactions?state=approved");
    expect(transactionsHref({ state: "approved" }, 1)).toBe("/transactions?state=approved");
    expect(transactionsHref({ state: "approved" }, 2)).toBe(
      "/transactions?state=approved&page=2",
    );
    expect(transactionsHref({}, 0)).toBe("/transactions");
    expect(transactionsHref({}, 1.5)).toBe("/transactions");
  });

  it("leaves out empty and unset values", () => {
    expect(transactionsHref({ q: "", currency: undefined, scope: "business" })).toBe(
      "/transactions?scope=business",
    );
  });

  it("encodes the search text so it reads back the same", () => {
    const filters: TransactionFilters = { q: "Żabka & 50% #1" };
    const href = transactionsHref(filters);
    const params = new URLSearchParams(href.slice(href.indexOf("?") + 1));
    expect(parseTransactionFilters(Object.fromEntries(params))).toEqual(filters);
  });

  it("reads back to the same filters", () => {
    const href = transactionsHref(allFilters, 4);
    const params = Object.fromEntries(new URLSearchParams(href.slice(href.indexOf("?") + 1)));
    expect(parseTransactionFilters(params)).toEqual(allFilters);
  });
});

describe("hasFilters", () => {
  it("is false without filters and true with any one", () => {
    expect(hasFilters({})).toBe(false);
    expect(hasFilters({ q: undefined })).toBe(false);
    for (const [key, value] of Object.entries(allFilters)) {
      expect(hasFilters({ [key]: value })).toBe(true);
    }
  });
});
