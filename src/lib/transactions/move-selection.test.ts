import { describe, expect, it } from "vitest";

import { AccountIdSchema, TransactionIdSchema } from "@/lib/ids";
import { parseTransactionFilters, type TransactionFilters } from "@/lib/transactions/filters";
import {
  MOVE_SELECTION_LIMIT,
  parseMoveNotice,
  parseMoveSelection,
  parseSuggestionDecision,
  parseSuggestionsNotice,
  pruneSelection,
  searchParamValues,
  transactionMoveHref,
  transactionsMovedHref,
  transactionsSuggestionsDecidedHref,
  transactionSuggestionsHref,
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

describe("transactionsMovedHref", () => {
  it("keeps a date filter apart from the account of the notice", () => {
    const filters: TransactionFilters = { from: "2026-03-01", to: "2026-03-31" };
    const href = transactionsMovedHref(filters, { moved: 1, alreadyThere: 0, accountId: ACCOUNT });
    expect(parseTransactionFilters(paramsOf(href))).toEqual(filters);
    expect(parseMoveNotice(paramsOf(href))?.accountId).toBe(ACCOUNT);
  });

  it("leads back to the list with its filters and the notice of the move", () => {
    const href = transactionsMovedHref(FILTERS, { moved: 12, alreadyThere: 2, accountId: ACCOUNT });
    expect(href).toBe(
      `/transactions?q=zakupy&account=${ACCOUNT}&direction=expense&moved=12&skipped=2&movedTo=${ACCOUNT}`,
    );
    expect(parseTransactionFilters(paramsOf(href))).toEqual(FILTERS);
    expect(parseMoveNotice(paramsOf(href))).toEqual({
      moved: 12,
      alreadyThere: 2,
      accountId: ACCOUNT,
    });
  });

  it("reads no notice when there is none or it is malformed", () => {
    expect(parseMoveNotice({})).toBeNull();
    expect(parseMoveNotice({ moved: "2", skipped: "0", movedTo: "bank 1" })).toBeNull();
    expect(parseMoveNotice({ moved: "-1", skipped: "0", movedTo: ACCOUNT })).toBeNull();
    expect(parseMoveNotice({ moved: ["1", "2"], skipped: "0", movedTo: ACCOUNT })).toBeNull();
  });
});

describe("searchParamValues", () => {
  it("gives one value as text and a repeated key as a list", () => {
    expect(searchParamValues(new URLSearchParams("a=1&b=2&b=3"))).toEqual({ a: "1", b: ["2", "3"] });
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
  it("leads back to the list with its filters and the notice of the decision", () => {
    const filters: TransactionFilters = { q: "zakupy", suggestion: "pending" };
    const approved = transactionsSuggestionsDecidedHref(filters, { decision: "approve", count: 12 });
    expect(approved).toBe("/transactions?q=zakupy&suggestion=pending&suggestionsApproved=12");
    expect(parseTransactionFilters(paramsOf(approved))).toEqual(filters);
    expect(parseSuggestionsNotice(paramsOf(approved))).toEqual({ decision: "approve", count: 12 });

    const rejected = transactionsSuggestionsDecidedHref({}, { decision: "reject", count: 1 });
    expect(rejected).toBe("/transactions?suggestionsRejected=1");
    expect(parseSuggestionsNotice(paramsOf(rejected))).toEqual({ decision: "reject", count: 1 });
  });

  it("reads no notice for none or a malformed count", () => {
    expect(parseSuggestionsNotice({})).toBeNull();
    expect(parseSuggestionsNotice({ suggestionsApproved: "-1" })).toBeNull();
    expect(parseSuggestionsNotice({ suggestionsRejected: ["1", "2"] })).toBeNull();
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
