import { describe, expect, it } from "vitest";

import { HISTORY_AREAS } from "@/lib/history/areas";
import {
  hasHistoryFilters,
  hasHistoryFormFilters,
  historyCardFilters,
  type HistoryFilters,
  historyHref,
  parseHistoryFilters,
  parseHistoryPage,
} from "@/lib/history/filters";
import {
  AccountIdSchema,
  CategoryIdSchema,
  HistoryBatchIdSchema,
  PersonIdSchema,
  TransactionIdSchema,
} from "@/lib/ids";

const transactionId = TransactionIdSchema.parse("01900000-0000-7000-8000-000000000003");
const batchId = HistoryBatchIdSchema.parse("01900000-0000-7000-8000-000000000004");
const accountId = AccountIdSchema.parse("01900000-0000-7000-8000-000000000005");
const categoryId = CategoryIdSchema.parse("01900000-0000-7000-8000-000000000006");
const personId = PersonIdSchema.parse("01900000-0000-7000-8000-000000000007");

const allFilters: HistoryFilters = {
  transactionId,
  kind: "classification_changed",
  source: "manual",
  batchId,
  subject: { kind: "account", id: accountId },
  from: "2026-03-01",
  to: "2026-03-31",
};

/** Every filter but the kind, which leaves out the area. */
const allFiltersWithArea: HistoryFilters = {
  ...allFilters,
  kind: undefined,
  area: "classification",
};

describe("parseHistoryFilters", () => {
  it("reads every filter from its parameter", () => {
    expect(
      parseHistoryFilters({
        transaction: transactionId,
        kind: "classification_changed",
        source: "manual",
        batch: batchId,
        subject: `account:${accountId}`,
        from: "2026-03-01",
        to: "2026-03-31",
        page: "2",
      }),
    ).toEqual(allFilters);
    expect(parseHistoryFilters({ area: "migration", source: "migration" })).toEqual({
      area: "migration",
      source: "migration",
    });
  });

  it("gives no filters for no parameters", () => {
    expect(parseHistoryFilters({})).toEqual({});
  });

  it("treats empty values as no filter", () => {
    expect(
      parseHistoryFilters({
        transaction: "",
        area: "",
        kind: "",
        source: "",
        batch: "",
        subject: "",
        from: "",
        to: "",
      }),
    ).toEqual({});
  });

  it("treats a repeated parameter as no filter", () => {
    expect(
      parseHistoryFilters({
        transaction: [transactionId, transactionId],
        area: ["migration", "catalog"],
        kind: ["classification_changed"],
        source: ["manual"],
        batch: [batchId, batchId],
        subject: [`account:${accountId}`],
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

  it("reads the value of the Operacja field: an area, a prefixed kind or a bare kind", () => {
    expect(parseHistoryFilters({ kind: "area:migration" })).toEqual({ area: "migration" });
    expect(parseHistoryFilters({ kind: "kind:split_saved" })).toEqual({ kind: "split_saved" });
    expect(parseHistoryFilters({ kind: "split_saved" })).toEqual({ kind: "split_saved" });
    for (const area of HISTORY_AREAS) {
      expect(parseHistoryFilters({ kind: `area:${area}` })).toEqual({ area });
      expect(parseHistoryFilters({ area })).toEqual({ area });
    }
  });

  it("gives no filter for a bad value after the prefix of the Operacja field", () => {
    for (const value of [
      "area:",
      "area:Migration",
      "area:split_saved",
      "area:migration ",
      "kind:",
      "kind:migration",
      "kind:area:migration",
      "area:kind:split_saved",
      "split_saved:area",
      "migration",
    ]) {
      expect(parseHistoryFilters({ kind: value })).toEqual({});
    }
  });

  it("leaves out the area when a kind is set, also an area from its own parameter", () => {
    expect(parseHistoryFilters({ area: "migration", kind: "split_saved" })).toEqual({
      kind: "split_saved",
    });
    expect(parseHistoryFilters({ area: "migration", kind: "kind:split_saved" })).toEqual({
      kind: "split_saved",
    });
    // The field comes before the parameter of its canonical address.
    expect(parseHistoryFilters({ area: "catalog", kind: "area:migration" })).toEqual({
      area: "migration",
    });
    // A kind that is not understood is no kind, so the area stays.
    expect(parseHistoryFilters({ area: "migration", kind: "kind:x" })).toEqual({
      area: "migration",
    });
  });

  it("accepts every area and source and rejects anything else", () => {
    for (const value of ["Migration", "classification_changed", "area:migration", " "]) {
      expect(parseHistoryFilters({ area: value })).toEqual({});
    }
    for (const source of ["manual", "migration"] as const) {
      expect(parseHistoryFilters({ source })).toEqual({ source });
    }
    for (const value of ["Manual", "Chat", " "]) {
      expect(parseHistoryFilters({ source: value })).toEqual({});
    }
  });

  it("accepts the source of an applied proposal of the chat", () => {
    expect(parseHistoryFilters({ source: "chat" })).toEqual({ source: "chat" });
  });

  it("reads a subject as <kind>:<id>, its ID branded by its kind", () => {
    expect(parseHistoryFilters({ subject: `account:${accountId}` })).toEqual({
      subject: { kind: "account", id: accountId },
    });
    expect(parseHistoryFilters({ subject: `category:${categoryId}` })).toEqual({
      subject: { kind: "category", id: categoryId },
    });
    expect(parseHistoryFilters({ subject: `person:${personId}` })).toEqual({
      subject: { kind: "person", id: personId },
    });
  });

  it("rejects a subject of an unknown kind, without a kind or with a bad ID", () => {
    for (const value of [
      accountId,
      `merchant:${accountId}`,
      `Account:${accountId}`,
      `:${accountId}`,
      "account:",
      "account:not-an-id",
      "account:01900000-0000-4000-8000-000000000005",
      `account:${accountId}:1`,
      `account ${accountId}`,
    ]) {
      expect(parseHistoryFilters({ subject: value })).toEqual({});
    }
  });

  it("rejects a batch ID that is not a UUIDv7", () => {
    for (const value of [
      "not-an-id",
      "01900000-0000-4000-8000-000000000004",
      "01900000000070008000000000000004",
      `batch:${batchId}`,
    ]) {
      expect(parseHistoryFilters({ batch: value })).toEqual({});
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
    const subject = encodeURIComponent(`account:${accountId}`);
    const expected =
      `/history?transaction=${transactionId}&kind=classification_changed&source=manual` +
      `&batch=${batchId}&subject=${subject}&from=2026-03-01&to=2026-03-31&page=3`;
    expect(historyHref(allFilters, 3)).toBe(expected);
    expect(historyHref(reversed, 3)).toBe(expected);
  });

  it("puts the area between the transaction and the source", () => {
    const reversed = Object.fromEntries(
      Object.entries(allFiltersWithArea).reverse(),
    ) as HistoryFilters;
    const subject = encodeURIComponent(`account:${accountId}`);
    const expected =
      `/history?transaction=${transactionId}&area=classification&source=manual` +
      `&batch=${batchId}&subject=${subject}&from=2026-03-01&to=2026-03-31`;
    expect(historyHref(allFiltersWithArea)).toBe(expected);
    expect(historyHref(reversed)).toBe(expected);
  });

  it("writes a subject as <kind>:<id> and a kind bare", () => {
    expect(historyHref({ subject: { kind: "category", id: categoryId } })).toBe(
      `/history?subject=category%3A${categoryId}`,
    );
    expect(historyHref({ subject: { kind: "person", id: personId } })).toBe(
      `/history?subject=person%3A${personId}`,
    );
    expect(historyHref({ kind: "legacy_data_migrated" })).toBe(
      "/history?kind=legacy_data_migrated",
    );
    expect(historyHref({ area: "migration" })).toBe("/history?area=migration");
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

    const withArea = historyHref(allFiltersWithArea);
    const areaParams = Object.fromEntries(
      new URLSearchParams(withArea.slice(withArea.indexOf("?") + 1)),
    );
    expect(parseHistoryFilters(areaParams)).toEqual(
      Object.fromEntries(Object.entries(allFiltersWithArea).filter(([, v]) => v !== undefined)),
    );
  });

  it("gives the canonical address of a value sent by the Operacja field", () => {
    expect(historyHref(parseHistoryFilters({ kind: "area:migration", from: "2026-01-01" }))).toBe(
      "/history?area=migration&from=2026-01-01",
    );
    expect(historyHref(parseHistoryFilters({ kind: "kind:split_saved" }))).toBe(
      "/history?kind=split_saved",
    );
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
    for (const [key, value] of Object.entries({ ...allFilters, area: "migration" })) {
      expect(hasHistoryFilters({ [key]: value })).toBe(true);
    }
  });
});

describe("historyCardFilters", () => {
  it("keeps only the transaction, the batch and the subject", () => {
    expect(historyCardFilters(allFilters)).toEqual({
      transactionId,
      batchId,
      subject: { kind: "account", id: accountId },
    });
    expect(historyCardFilters({ batchId, area: "migration", from: "2026-01-01" })).toEqual({
      batchId,
    });
    expect(historyCardFilters({ area: "migration", kind: undefined })).toEqual({});
  });
});

describe("hasHistoryFormFilters", () => {
  it("is true with a field of the form set, and false with only card filters", () => {
    expect(hasHistoryFormFilters({})).toBe(false);
    expect(
      hasHistoryFormFilters({
        transactionId,
        batchId,
        subject: { kind: "category", id: categoryId },
      }),
    ).toBe(false);
    for (const filters of [
      { area: "migration" },
      { kind: "split_saved" },
      { source: "manual" },
      { from: "2026-01-01" },
      { to: "2026-01-31" },
    ] satisfies HistoryFilters[]) {
      expect(hasHistoryFormFilters({ transactionId, ...filters })).toBe(true);
    }
  });
});
