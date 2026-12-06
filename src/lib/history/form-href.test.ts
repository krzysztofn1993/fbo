import { describe, expect, it } from "vitest";

import { historyHref, parseHistoryFilters } from "@/lib/history/filters";
import { HISTORY_PARAM_ORDER, historyFormHref } from "@/lib/history/form-href";

const TRANSACTION = "01900000-0000-7000-8000-000000000001";
const BATCH = "01900000-0000-7000-8000-000000000002";
const ACCOUNT = "01900000-0000-7000-8000-000000000003";

/** The fields of a submit, in the order the form holds them. */
function fields(entries: [string, string][]): URLSearchParams {
  return new URLSearchParams(entries);
}

/** The address a link with the parsed filters of `params` has. */
function linkHref(params: URLSearchParams): string {
  return historyHref(parseHistoryFilters(Object.fromEntries(params)));
}

describe("historyFormHref", () => {
  it("gives the address of a link for every valid combination of the form", () => {
    const submits: [string, string][][] = [
      [],
      [["kind", ""]],
      [["kind", "area:migration"]],
      [["kind", "kind:classification_assigned"]],
      [["kind", "classification_changed"]],
      [
        ["transaction", TRANSACTION],
        ["batch", BATCH],
        ["subject", `account:${ACCOUNT}`],
        ["kind", "area:classification"],
        ["source", "manual"],
        ["from", "2026-01-01"],
        ["to", "2026-01-31"],
      ],
      [
        ["subject", `account:${ACCOUNT}`],
        ["kind", "kind:split_saved"],
        ["source", ""],
        ["from", ""],
        ["to", "2026-02-28"],
      ],
    ];
    for (const submit of submits) {
      const params = fields(submit);
      expect(historyFormHref(params), JSON.stringify(submit)).toBe(linkHref(params));
    }
  });

  it("splits the operation into an area or a kind", () => {
    expect(historyFormHref(fields([["kind", "area:migration"]]))).toBe("/history?area=migration");
    expect(historyFormHref(fields([["kind", "kind:approval_withdrawn"]]))).toBe(
      "/history?kind=approval_withdrawn",
    );
  });

  it("puts the parameters in the order of historyHref and drops empty fields and the page", () => {
    expect(
      historyFormHref(
        fields([
          ["to", "2026-01-31"],
          ["source", "migration"],
          ["page", "3"],
          ["from", " "],
          ["transaction", TRANSACTION],
        ]),
      ),
    ).toBe(`/history?transaction=${TRANSACTION}&source=migration&to=2026-01-31`);
  });

  it("drops an area when a kind is set, as the parser does", () => {
    expect(
      historyFormHref(
        fields([
          ["area", "migration"],
          ["kind", "kind:classification_approved"],
        ]),
      ),
    ).toBe("/history?kind=classification_approved");
  });

  it("knows every parameter historyHref writes", () => {
    const href = historyHref(
      {
        transactionId: parseHistoryFilters({ transaction: TRANSACTION }).transactionId,
        kind: "classification_assigned",
        source: "manual",
        batchId: parseHistoryFilters({ batch: BATCH }).batchId,
        subject: parseHistoryFilters({ subject: `account:${ACCOUNT}` }).subject,
        from: "2026-01-01",
        to: "2026-01-31",
      },
      2,
    );
    const names = [...new URL(href, "http://localhost").searchParams.keys()];
    expect(names.every((name) => (HISTORY_PARAM_ORDER as readonly string[]).includes(name))).toBe(
      true,
    );
  });
});
