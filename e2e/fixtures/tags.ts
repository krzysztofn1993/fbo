// Made-up tags that the E2E global setup writes to the `_e2e` database, on
// transactions of `transactions.ts`, as plain rows with no history entries.
// Not taken from any instance.
//
// Each has a colour of its own, in the order a new tag would take them. "wyjazd
// A" is on transactions in two currencies, "Zakupy 4" has two tags, and
// "remont" is on none.

import type { TagColor } from "../../src/lib/tags/colors.ts";

export type FixtureTag = {
  name: string;
  color: TagColor;
  /** Descriptions of the transactions that have it. */
  transactions: string[];
};

export const fixtureTags: FixtureTag[] = [
  {
    name: "wyjazd A",
    color: "tag_1",
    transactions: ["Zakupy 3", "Zakupy 4", "Wydatek w euro"],
  },
  { name: "wyjazd B 2026", color: "tag_2", transactions: ["Zakupy 4"] },
  { name: "remont", color: "tag_3", transactions: [] },
];
