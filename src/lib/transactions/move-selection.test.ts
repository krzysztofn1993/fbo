import { describe, expect, it } from "vitest";

import { AccountIdSchema, TagIdSchema, TransactionIdSchema } from "@/lib/ids";
import { parseTransactionFilters, type TransactionFilters } from "@/lib/transactions/filters";
import {
  MOVE_SELECTION_LIMIT,
  parseMoveSelection,
  parseSuggestionDecision,
  pruneSelection,
  searchParamValues,
  selectionQuery,
  transactionMoveHref,
  transactionsMovedHref,
  transactionsSuggestionsDecidedHref,
  transactionSuggestionsHref,
  transactionTagsHref,
} from "@/lib/transactions/move-selection";
import { TRANSACTIONS_PAGE_SIZE } from "@/lib/transactions/queries";

const id = (n: number) =>
  TransactionIdSchema.parse(`019a1b2c-3d4e-7f00-8a00-${n.toString(16).padStart(12, "0")}`);
const ACCOUNT = AccountIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000a1");

const FILTERS: TransactionFilters = { q: "zakupy", account: ACCOUNT, direction: "expense" };

/** The query string values of an address, as Next gives them to its page. */
function paramsOf(href: string) {
  return searchParamValues(new URL(href, "http://localhost").searchParams);
}

describe("parseMoveSelection", () => {
  it("chooses every transaction of the filters with all=1", () => {
    expect(parseMoveSelection({ all: "1", q: "zakupy", direction: "expense" })).toEqual({
      filters: { q: "zakupy", direction: "expense" },
    });
  });

  it("takes the chosen IDs, each once", () => {
    expect(parseMoveSelection({ id: [id(1), id(2), id(1)] })).toEqual({ ids: [id(1), id(2)] });
    expect(parseMoveSelection({ id: id(3) })).toEqual({ ids: [id(3)] });
  });

  it("gives no selection for none, a malformed ID or more IDs than a page", () => {
    expect(parseMoveSelection({})).toBeNull();
    expect(parseMoveSelection({ all: "yes" })).toBeNull();
    expect(parseMoveSelection({ id: [id(1), "not-an-id"] })).toBeNull();
    const tooMany = Array.from({ length: MOVE_SELECTION_LIMIT + 1 }, (_, n) => id(n + 1));
    expect(parseMoveSelection({ id: tooMany })).toBeNull();
    expect(parseMoveSelection({ id: tooMany.slice(1) })).toEqual({ ids: tooMany.slice(1) });
  });

  it("allows as many IDs as a page of the list holds", () => {
    expect(MOVE_SELECTION_LIMIT).toBe(TRANSACTIONS_PAGE_SIZE);
  });
});

describe("transactionMoveHref", () => {
  it("leads to the confirmation with the filters and the chosen IDs, read back as they were", () => {
    const href = transactionMoveHref(FILTERS, { ids: [id(1), id(2)] });
    expect(href).toBe(
      `/transactions/move?q=zakupy&account=${ACCOUNT}&direction=expense&id=${id(1)}&id=${id(2)}`,
    );
    expect(parseTransactionFilters(paramsOf(href))).toEqual(FILTERS);
    expect(parseMoveSelection(paramsOf(href))).toEqual({ ids: [id(1), id(2)] });
  });

  it("leads to the confirmation of every transaction of the filters", () => {
    const href = transactionMoveHref(FILTERS, "filter");
    expect(href).toBe(`/transactions/move?q=zakupy&account=${ACCOUNT}&direction=expense&all=1`);
    expect(parseMoveSelection(paramsOf(href))).toEqual({ filters: FILTERS });
    expect(transactionMoveHref({}, "filter")).toBe("/transactions/move?all=1");
  });
});

describe("transactionTagsHref", () => {
  it("leads to the confirmation with the same filters and selection as a move", () => {
    const chosen = transactionTagsHref(FILTERS, { ids: [id(1), id(2)] });
    expect(chosen).toBe(
      `/transactions/tags?q=zakupy&account=${ACCOUNT}&direction=expense&id=${id(1)}&id=${id(2)}`,
    );
    expect(parseTransactionFilters(paramsOf(chosen))).toEqual(FILTERS);
    expect(parseMoveSelection(paramsOf(chosen))).toEqual({ ids: [id(1), id(2)] });

    const all = transactionTagsHref(FILTERS, "filter");
    expect(parseMoveSelection(paramsOf(all))).toEqual({ filters: FILTERS });
    expect(transactionTagsHref({}, "filter")).toBe("/transactions/tags?all=1");
  });
});

describe("the filter by tags", () => {
  const TAGS = [1, 2].map((n) => TagIdSchema.parse(`019a1b2c-3d4e-7f00-8a00-0000000000b${n}`));
  const TAGGED: TransactionFilters = { tags: TAGS, direction: "expense" };
  const query = `tag=${TAGS[0]}&tag=${TAGS[1]}&direction=expense`;

  it("goes with a move, a change of tags and a decision about suggestions, and back to the list", () => {
    const move = transactionMoveHref(TAGGED, "filter");
    expect(move).toBe(`/transactions/move?${query}&all=1`);
    const decision = transactionSuggestionsHref(TAGGED, "filter", "approve");
    expect(decision).toBe(`/transactions/suggestions?${query}&all=1&action=approve`);
    const change = transactionTagsHref(TAGGED, "filter");
    expect(change).toBe(`/transactions/tags?${query}&all=1`);
    for (const href of [move, decision, change]) {
      expect(parseMoveSelection(paramsOf(href))).toEqual({ filters: TAGGED });
    }
    expect(transactionsMovedHref(TAGGED)).toBe(`/transactions?${query}`);
    expect(transactionsSuggestionsDecidedHref(TAGGED)).toBe(`/transactions?${query}`);
  });
});

describe("transactionsMovedHref", () => {
  it("leads back to the list with its filters only", () => {
    const href = transactionsMovedHref(FILTERS);
    expect(href).toBe(`/transactions?q=zakupy&account=${ACCOUNT}&direction=expense`);
    expect(parseTransactionFilters(paramsOf(href))).toEqual(FILTERS);
    expect(transactionsMovedHref({})).toBe("/transactions");
  });
});

describe("searchParamValues", () => {
  it("gives one value as text and a repeated key as a list", () => {
    expect(searchParamValues(new URLSearchParams("a=1&b=2&b=3"))).toEqual({ a: "1", b: ["2", "3"] });
  });
});

describe("selectionQuery", () => {
  it("gives the query of the page back as it was, a repeated key included", () => {
    const query = new URL(transactionTagsHref(FILTERS, { ids: [id(1), id(2)] }), "http://localhost")
      .searchParams;
    expect(selectionQuery(searchParamValues(query))).toBe(query.toString());
    expect(selectionQuery({ q: undefined, all: "1" })).toBe("all=1");
    expect(selectionQuery({})).toBe("");
  });
});

describe("transactionSuggestionsHref", () => {
  const PENDING: TransactionFilters = { from: "2026-03-01", to: "2026-03-31", suggestion: "pending" };

  it("leads to the confirmation with the filters, the chosen IDs and the decision", () => {
    const href = transactionSuggestionsHref(PENDING, { ids: [id(1), id(2)] }, "approve");
    expect(href).toBe(
      `/transactions/suggestions?from=2026-03-01&to=2026-03-31&suggestion=pending&id=${id(1)}&id=${id(2)}&action=approve`,
    );
    expect(parseTransactionFilters(paramsOf(href))).toEqual(PENDING);
    expect(parseMoveSelection(paramsOf(href))).toEqual({ ids: [id(1), id(2)] });
    expect(parseSuggestionDecision(paramsOf(href))).toBe("approve");
  });

  it("leads to the confirmation of every transaction of the filters", () => {
    const href = transactionSuggestionsHref(PENDING, "filter", "reject");
    expect(parseMoveSelection(paramsOf(href))).toEqual({ filters: PENDING });
    expect(parseSuggestionDecision(paramsOf(href))).toBe("reject");
  });

  it("reads no decision for none, another value or a repeated one", () => {
    expect(parseSuggestionDecision({})).toBeNull();
    expect(parseSuggestionDecision({ action: "delete" })).toBeNull();
    expect(parseSuggestionDecision({ action: ["approve", "approve"] })).toBeNull();
  });
});

describe("transactionsSuggestionsDecidedHref", () => {
  it("leads back to the list with its filters only", () => {
    const filters: TransactionFilters = { q: "zakupy", suggestion: "pending" };
    const href = transactionsSuggestionsDecidedHref(filters);
    expect(href).toBe("/transactions?q=zakupy&suggestion=pending");
    expect(parseTransactionFilters(paramsOf(href))).toEqual(filters);
    expect(transactionsSuggestionsDecidedHref({})).toBe("/transactions");
  });
});

describe("pruneSelection", () => {
  it("drops a chosen transaction that is no longer on the page and keeps the others", () => {
    const chosen = new Set([id(1), id(2), id(3)]);
    expect(pruneSelection(chosen, [id(3), id(1), id(4)])).toEqual(new Set([id(1), id(3)]));
  });

  it("gives the same choice when every chosen transaction is still shown", () => {
    const chosen = new Set([id(1), id(2)]);
    expect(pruneSelection(chosen, [id(2), id(5), id(1)])).toBe(chosen);
    const none = new Set<ReturnType<typeof id>>();
    expect(pruneSelection(none, [])).toBe(none);
  });

  it("keeps every transaction of the filters as it is", () => {
    expect(pruneSelection("filter", [id(1)])).toBe("filter");
    expect(pruneSelection("filter", [])).toBe("filter");
  });
});
