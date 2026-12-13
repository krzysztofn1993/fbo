// The rules of an opening balance row that the browser needs as well: the
// "Pula" card of the budget is drawn in the client editor of the plan too, so
// this module imports no database code (only types), unlike
// `opening-balances.ts`, which re-exports it for the server.

import type { OpeningBalanceRow } from "./opening-balances.ts";

/** Whether the row has a difference that is not zero and not kept. */
export function isUnresolved(row: OpeningBalanceRow): boolean {
  return row.difference !== null && row.difference !== 0n && !row.differenceKept;
}
