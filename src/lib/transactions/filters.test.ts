import { describe, expect, it } from "vitest";

import {
  AccountIdSchema,
  CategoryIdSchema,
  PersonIdSchema,
  TagIdSchema,
  TransactionIdSchema,
} from "@/lib/ids";
import {
  hasFilters,
  parseTransactionFilters,
  parseTransactionsPage,
  tagsFilter,
  transactionDetailsHref,
  type TransactionFilters,
  transactionsHref,
} from "@/lib/transactions/filters";
import { searchParamValues } from "@/lib/transactions/move-selection";

const accountId = AccountIdSchema.parse("01900000-0000-7000-8000-000000000001");
const categoryId = CategoryIdSchema.parse("01900000-0000-7000-8000-000000000002");
const transactionId = TransactionIdSchema.parse("01900000-0000-7000-8000-000000000003");
const personId = PersonIdSchema.parse("01900000-0000-7000-8000-000000000004");

const tagA = TagIdSchema.parse("01900000-0000-7000-8000-000000000005");
const tagB = TagIdSchema.parse("01900000-0000-7000-8000-000000000006");
const tagC = TagIdSchema.parse("01900000-0000-7000-8000-000000000007");

/** The query string values of an address, as Next gives them to its page. */
function paramsOf(href: string) {
  return searchParamValues(new URL(href, "http://localhost").searchParams);
}

const allFilters: TransactionFilters = {
  q: "opis 1",
  from: "2026-03-01",
  to: "2026-03-31",
  account: accountId,
  person: personId,
  category: categoryId,
  label: "Etykieta Ś",
  tags: [tagA, tagB],
  direction: "expense",
  reportingClass: "business_tax",
  currency: "PLN",
  scope: "all",
  duplicates: true,
  attention: "income-in-expense",
  state: "needs_review",
  suggestion: "pending",
};

describe("parseTransactionFilters", () => {
  it("reads every filter from its parameter", () => {
    expect(
      parseTransactionFilters({
        q: "opis 1",
        from: "2026-03-01",
        to: "2026-03-31",
        account: accountId,
        person: personId,
        category: categoryId,
        label: "Etykieta Ś",
        tag: [tagA, tagB],
        direction: "expense",
        class: "business_tax",
        currency: "PLN",
        scope: "all",
        duplicates: "only",
        attention: "income-in-expense",
        state: "needs_review",
        suggestion: "pending",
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
        "person",
        "category",
        "label",
        "tag",
        "direction",
        "class",
        "currency",
        "scope",
        "duplicates",
        "attention",
        "state",
        "suggestion",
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
      expect(
        parseTransactionFilters({ account: value, person: value, category: value }),
      ).toEqual({});
    }
  });

  it("rejects unknown values of the enumerations and a malformed currency", () => {
    expect(
      parseTransactionFilters({
        direction: "transfer",
        class: "business",
        scope: "excluded",
        duplicates: "yes",
        attention: "income",
        state: "Approved",
        suggestion: "rejected",
        currency: "pln",
      }),
    ).toEqual({});
    expect(parseTransactionFilters({ currency: "PLNX" })).toEqual({});
  });

  it("reads the person and puts it right after the account in the address", () => {
    expect(parseTransactionFilters({ person: personId })).toEqual({ person: personId });
    expect(transactionsHref({ person: personId, account: accountId, q: "x" })).toBe(
      `/transactions?q=x&account=${accountId}&person=${personId}`,
    );
    expect(transactionsHref({ person: personId, category: categoryId })).toBe(
      `/transactions?person=${personId}&category=${categoryId}`,
    );
  });

  it("reads the label trimmed and puts it right after the category in the address", () => {
    expect(parseTransactionFilters({ label: "  etykieta ś \t" })).toEqual({
      label: "etykieta ś",
    });
    expect(parseTransactionFilters({ label: "   " })).toEqual({});
    expect(parseTransactionFilters({ label: ["Etykieta 1", "Etykieta 2"] })).toEqual({});
    expect(
      transactionsHref({ direction: "expense", label: "Bez etykiety", category: categoryId }),
    ).toBe(`/transactions?category=${categoryId}&label=Bez+etykiety&direction=expense`);
    const filters: TransactionFilters = { label: "A & B #1 ?x=/y" };
    expect(parseTransactionFilters(paramsOf(transactionsHref(filters)))).toEqual(filters);
  });

  it("reads one tag or several, each once and in ascending order", () => {
    expect(parseTransactionFilters({ tag: tagB })).toEqual({ tags: [tagB] });
    expect(parseTransactionFilters({ tag: [tagC, tagA, tagC, tagB, tagA] })).toEqual({
      tags: [tagA, tagB, tagC],
    });
  });

  it("drops a malformed tag and keeps the others, and has no filter without a tag left", () => {
    expect(
      parseTransactionFilters({
        tag: [tagB, "wyjazd", "", "01900000-0000-4000-8000-000000000005", tagA],
        state: "approved",
      }),
    ).toEqual({ tags: [tagA, tagB], state: "approved" });
    for (const tag of [undefined, "", "wyjazd", [], ["wyjazd", ""]]) {
      const filters = parseTransactionFilters({ tag });
      expect(filters).toEqual({});
      expect(hasFilters(filters)).toBe(false);
    }
  });

  it("reads the suggestion filter and puts it after the state in the address", () => {
    expect(parseTransactionFilters({ suggestion: "conflict" })).toEqual({ suggestion: "conflict" });
    expect(parseTransactionFilters({ suggestion: "stale" })).toEqual({});
    expect(transactionsHref({ suggestion: "conflict", state: "unclassified" }, 2)).toBe(
      "/transactions?state=unclassified&suggestion=conflict&page=2",
    );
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
      `&account=${accountId}&person=${personId}&category=${categoryId}` +
      `&label=Etykieta+%C5%9A&tag=${tagA}&tag=${tagB}` +
      "&direction=expense&class=business_tax&currency=PLN&scope=all" +
      "&duplicates=only&attention=income-in-expense&state=needs_review&suggestion=pending&page=3";
    expect(transactionsHref(allFilters, 3)).toBe(expected);
    expect(transactionsHref(reversed, 3)).toBe(expected);
  });

  it("gives the same tags one address, whatever their order, repeats and malformed values", () => {
    const expected = `/transactions?label=x&tag=${tagA}&tag=${tagB}&direction=expense`;
    for (const tag of [
      [tagA, tagB],
      [tagB, tagA],
      [tagB, tagA, tagB, "wyjazd"],
    ]) {
      const filters = parseTransactionFilters({ direction: "expense", tag, label: "x" });
      expect(transactionsHref(filters)).toBe(expected);
    }
    expect(transactionsHref({ tags: [tagB, tagA, tagB] })).toBe(
      `/transactions?tag=${tagA}&tag=${tagB}`,
    );
    expect(transactionsHref({ tags: [] })).toBe("/transactions");
  });

  it("keeps the tags on every page and with another state", () => {
    const filters: TransactionFilters = { tags: [tagA, tagB] };
    expect(transactionsHref(filters, 2)).toBe(`/transactions?tag=${tagA}&tag=${tagB}&page=2`);
    expect(transactionsHref({ ...filters, state: "approved" })).toBe(
      `/transactions?tag=${tagA}&tag=${tagB}&state=approved`,
    );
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
    const filters: TransactionFilters = { q: "Żuraw & 50% #1" };
    expect(parseTransactionFilters(paramsOf(transactionsHref(filters)))).toEqual(filters);
  });

  it("reads back to the same filters", () => {
    const params = paramsOf(transactionsHref(allFilters, 4));
    expect(parseTransactionFilters(params)).toEqual(allFilters);
    expect(parseTransactionsPage(params)).toBe(4);
  });
});

describe("transactionDetailsHref", () => {
  it("is the bare address without filters on the first page", () => {
    expect(transactionDetailsHref(transactionId, {})).toBe(`/transactions/${transactionId}`);
    expect(transactionDetailsHref(transactionId, {}, 1)).toBe(`/transactions/${transactionId}`);
  });

  it("carries the filters and the page beyond the first", () => {
    expect(transactionDetailsHref(transactionId, { state: "needs_review" }, 2)).toBe(
      `/transactions/${transactionId}?state=needs_review&page=2`,
    );
    expect(transactionDetailsHref(transactionId, {}, 3)).toBe(
      `/transactions/${transactionId}?page=3`,
    );
  });

  it("has the query of the list, in the same order whatever the order of the keys", () => {
    const reversed = Object.fromEntries(
      Object.entries(allFilters).reverse(),
    ) as TransactionFilters;
    const list = transactionsHref(allFilters, 3);
    const query = list.slice(list.indexOf("?"));
    expect(transactionDetailsHref(transactionId, allFilters, 3)).toBe(
      `/transactions/${transactionId}${query}`,
    );
    expect(transactionDetailsHref(transactionId, reversed, 3)).toBe(
      `/transactions/${transactionId}${query}`,
    );
  });

  it("encodes the search text so the details read back the same filters and page", () => {
    const filters: TransactionFilters = { q: "Żuraw & 50% #1 ?x=/y", state: "approved" };
    const href = transactionDetailsHref(transactionId, filters, 2);
    expect(href.startsWith(`/transactions/${transactionId}?q=`)).toBe(true);
    expect(href).not.toContain("#");
    const params = paramsOf(href);
    expect(parseTransactionFilters(params)).toEqual(filters);
    expect(parseTransactionsPage(params)).toBe(2);
  });
});

describe("parseTransactionsPage", () => {
  it("reads a whole page number from 1, else page 1", () => {
    expect(parseTransactionsPage({ page: "3" })).toBe(3);
    expect(parseTransactionsPage({})).toBe(1);
    for (const value of ["0", "-1", "1.5", "x", "", " 2"]) {
      expect(parseTransactionsPage({ page: value })).toBe(1);
    }
    expect(parseTransactionsPage({ page: ["2", "3"] })).toBe(1);
  });
});

describe("tagsFilter", () => {
  it("gives each tag once in ascending order, and no filter for no tags", () => {
    expect(tagsFilter([tagC, tagA, tagC])).toEqual([tagA, tagC]);
    expect(tagsFilter([])).toBeUndefined();
    expect(hasFilters({ tags: tagsFilter([]) })).toBe(false);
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
