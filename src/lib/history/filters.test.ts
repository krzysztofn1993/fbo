import { describe, expect, it } from "vitest";

import {
  hasHistoryFilters,
  type HistoryFilters,
  historyHref,
  parseHistoryFilters,
  parseHistoryPage,
} from "@/lib/history/filters";
import { TransactionIdSchema } from "@/lib/ids";

const transactionId = TransactionIdSchema.parse("01900000-0000-7000-8000-000000000003");

const allFilters: HistoryFilters = {
  transactionId,
  kind: "classification_changed",
  from: "2026-03-01",
  to: "2026-03-31",
};

describe("parseHistoryFilters", () => {
  it("reads every filter from its parameter", () => {
    expect(
      parseHistoryFilters({
        transaction: transactionId,
        kind: "classification_changed",
        from: "2026-03-01",
        to: "2026-03-31",
        page: "2",
      }),
    ).toEqual(allFilters);
  });

  it("gives no filters for no parameters", () => {
    expect(parseHistoryFilters({})).toEqual({});
  });

  it("treats empty values as no filter", () => {
    expect(parseHistoryFilters({ transaction: "", kind: "", from: "", to: "" })).toEqual({});
  });

  it("treats a repeated parameter as no filter", () => {
    expect(
      parseHistoryFilters({
        transaction: [transactionId, transactionId],
        kind: ["classification_changed"],
        from: ["2026-03-01", "2026-03-02"],
        to: ["2026-03-31"],
      }),
    ).toEqual({});
  });

  it("accepts every kind and rejects anything else", () => {
    for (const kind of [
      "classification_assigned",
      "classification_changed",
      "classification_approved",
      "legacy_data_migrated",
      "approval_withdrawn",
      "split_saved",
    ] as const) {
      expect(parseHistoryFilters({ kind })).toEqual({ kind });
    }
    for (const value of ["Classification_changed", "category_renamed", "manual", " "]) {
      expect(parseHistoryFilters({ kind: value })).toEqual({});
    }
  });

  it("accepts only real dates as YYYY-MM-DD in the years 1900–2999", () => {
    expect(parseHistoryFilters({ from: "2024-02-29", to: "2026-12-31" })).toEqual({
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
    ]) {
      expect(parseHistoryFilters({ from: value, to: value })).toEqual({});
    }
  });

  it("keeps dates in either order; a period from after to gives an empty list", () => {
    expect(parseHistoryFilters({ from: "2026-04-01", to: "2026-03-01" })).toEqual({
      from: "2026-04-01",
      to: "2026-03-01",
    });
  });

  it("rejects a transaction ID that is not a UUIDv7", () => {
    for (const value of [
      "not-an-id",
      "01900000-0000-4000-8000-000000000001",
      "01900000000070008000000000000001",
    ]) {
      expect(parseHistoryFilters({ transaction: value })).toEqual({});
    }
  });

  it("keeps the valid filters next to invalid ones", () => {
    expect(
      parseHistoryFilters({ transaction: "x", kind: "legacy_data_migrated", from: "2026-02-30" }),
    ).toEqual({ kind: "legacy_data_migrated" });
  });
});

describe("historyHref", () => {
  it("is the bare history without filters or on the first page", () => {
    expect(historyHref({})).toBe("/history");
    expect(historyHref({}, 1)).toBe("/history");
  });

  it("puts the parameters in a fixed order whatever the order of the keys", () => {
    const reversed = Object.fromEntries(Object.entries(allFilters).reverse()) as HistoryFilters;
    const expected =
      `/history?transaction=${transactionId}&kind=classification_changed` +
      "&from=2026-03-01&to=2026-03-31&page=3";
    expect(historyHref(allFilters, 3)).toBe(expected);
    expect(historyHref(reversed, 3)).toBe(expected);
  });

  it("adds the page only beyond the first page", () => {
    expect(historyHref({ transactionId })).toBe(`/history?transaction=${transactionId}`);
    expect(historyHref({ transactionId }, 1)).toBe(`/history?transaction=${transactionId}`);
    expect(historyHref({ transactionId }, 2)).toBe(
      `/history?transaction=${transactionId}&page=2`,
    );
    expect(historyHref({}, 2)).toBe("/history?page=2");
    expect(historyHref({}, 0)).toBe("/history");
    expect(historyHref({}, 1.5)).toBe("/history");
  });

  it("leaves out unset values", () => {
    expect(historyHref({ kind: undefined, from: "2026-01-01" })).toBe("/history?from=2026-01-01");
  });

  it("reads back to the same filters and page", () => {
    const href = historyHref(allFilters, 4);
    const params = Object.fromEntries(new URLSearchParams(href.slice(href.indexOf("?") + 1)));
    expect(parseHistoryFilters(params)).toEqual(allFilters);
    expect(parseHistoryPage(params)).toBe(4);
  });
});

describe("parseHistoryPage", () => {
  it("reads a whole page number from 1, else page 1", () => {
    expect(parseHistoryPage({ page: "3" })).toBe(3);
    expect(parseHistoryPage({})).toBe(1);
    for (const value of ["0", "-1", "1.5", "x", "", " 2"]) {
      expect(parseHistoryPage({ page: value })).toBe(1);
    }
    expect(parseHistoryPage({ page: ["2", "3"] })).toBe(1);
  });
});

describe("hasHistoryFilters", () => {
  it("is false without filters and true with any one", () => {
    expect(hasHistoryFilters({})).toBe(false);
    expect(hasHistoryFilters({ kind: undefined })).toBe(false);
    for (const [key, value] of Object.entries(allFilters)) {
      expect(hasHistoryFilters({ [key]: value })).toBe(true);
    }
  });
});
