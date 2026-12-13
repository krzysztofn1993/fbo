// The amount rules of the chat, shared by the tools, the page and the check
// of an answer's numbers:
// - which cells of a query result are amounts (`chatCell` of `evidence.ts`);
// - how an amount is written for the model: in the main unit of its currency,
//   with the currency, as the page shows it, so the model copies the digits
//   and never converts minor units itself, under a column name without
//   `_minor`, since the cell no longer holds minor units;
// - which `_minor` columns break the amount rule;
// - the totals of a range of months per view and currency.
//
// Read in the browser and by plain `node` scripts, so it imports only
// packages and relative `.ts` paths.

import { formatAmount } from "../money/format.ts";
import type { ChatTotalsRow } from "./events.ts";
import { type ChatCellValue, chatCell } from "./evidence.ts";

const NARROW_SPACES = /[  ]/g;

/**
 * `amountMinor` of `currency` as the model reads it: `formatAmount` with
 * plain spaces, for example `123456n` PLN → "1 234,56 zł".
 */
export function modelAmountText(amountMinor: bigint, currency: string): string {
  return formatAmount(amountMinor, currency).replace(NARROW_SPACES, " ");
}

/**
 * The rows of a query result as the model reads them: every amount cell
 * (`chatCell`) as `modelAmountText`, every other cell as it is.
 */
export function modelResultRows(
  columns: readonly string[],
  rows: readonly (readonly ChatCellValue[])[],
): ChatCellValue[][] {
  return rows.map((row) =>
    row.map((value, column) => {
      const cell = chatCell(columns, row, column);
      return cell.kind === "amount" ? modelAmountText(cell.amountMinor, cell.currency) : value;
    }),
  );
}

/**
 * The column names of a query result as the model reads them: an amount
 * column loses its suffix `_minor` (`expense_minor` → `expense`), because its
 * cells are written in the main unit (`modelResultRows`), unless the result
 * has a column of that name already. The page keeps the names of the query.
 */
export function modelResultColumns(columns: readonly string[]): string[] {
  return columns.map((name) => {
    if (!name.endsWith("_minor")) {
      return name;
    }
    const bare = name.slice(0, -"_minor".length);
    return bare === "" || columns.includes(bare) ? name : bare;
  });
}

/**
 * The `_minor` columns of a result that hold a value which is not an amount:
 * a non-null value in a row without a valid `currency`, or one that is not a
 * whole number. In the order of the columns, each once.
 */
export function unconvertibleAmountColumns(
  columns: readonly string[],
  rows: readonly (readonly ChatCellValue[])[],
): string[] {
  return columns.filter(
    (name, column) =>
      name.endsWith("_minor") &&
      rows.some((row) => {
        const cell = chatCell(columns, row, column);
        return cell.kind !== "amount" && cell.kind !== "empty";
      }),
  );
}

/** The amount fields of a totals row, as digit text in minor units. */
export const TOTALS_AMOUNT_FIELDS = [
  "income",
  "incomeRefunds",
  "expense",
  "businessTax",
  "savingsInvestment",
  "expenseWithoutBusinessTax",
  "expenseWithoutBusinessTaxAndSavings",
  "net",
  "pendingAmountMinor",
] as const satisfies readonly (keyof ChatTotalsRow)[];

/** The counts of a totals row. */
export const TOTALS_COUNT_FIELDS = [
  "transactionCount",
  "approvedCount",
  "needsReviewCount",
  "unclassifiedCount",
] as const satisfies readonly (keyof ChatTotalsRow)[];

type TotalsAmountField = (typeof TOTALS_AMOUNT_FIELDS)[number];
type TotalsCountField = (typeof TOTALS_COUNT_FIELDS)[number];

/** The sum of the totals rows of one view and currency over a range of months. */
export type ChatTotalsRangeSum = Pick<ChatTotalsRow, "view" | "currency"> & {
  fromMonth: string;
  toMonth: string;
} & Record<TotalsAmountField, string> &
  Record<TotalsCountField, number>;

/**
 * One sum per view and currency of `rows` that has more than one month, in
 * the order the pairs first appear: every amount summed as a bigint and kept
 * as digit text, every count summed, with the first and last month. The share
 * of approved transactions is not summed.
 */
export function totalsRangeSums(rows: readonly ChatTotalsRow[]): ChatTotalsRangeSum[] {
  const groups = new Map<string, ChatTotalsRow[]>();
  for (const row of rows) {
    const key = `${row.view}\u0000${row.currency}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [row]);
    } else {
      group.push(row);
    }
  }

  const sums: ChatTotalsRangeSum[] = [];
  for (const group of groups.values()) {
    const months = [...new Set(group.map((row) => row.month))].sort();
    if (months.length < 2) {
      continue;
    }
    const amounts = Object.fromEntries(
      TOTALS_AMOUNT_FIELDS.map((field) => [
        field,
        group.reduce((sum, row) => sum + BigInt(row[field]), 0n).toString(),
      ]),
    ) as Record<TotalsAmountField, string>;
    const counts = Object.fromEntries(
      TOTALS_COUNT_FIELDS.map((field) => [field, group.reduce((sum, row) => sum + row[field], 0)]),
    ) as Record<TotalsCountField, number>;
    sums.push({
      view: group[0].view,
      currency: group[0].currency,
      fromMonth: months[0],
      toMonth: months[months.length - 1],
      ...amounts,
      ...counts,
    });
  }
  return sums;
}
