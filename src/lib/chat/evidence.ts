// How a value of a query result is shown under an answer: an amount of the
// views (a column ending in `_minor`, in a row that names its `currency`) as
// an amount of that currency, an ISO date as a date, anything else as text.
// The model's query decides the columns, so only these plain rules are
// trusted; nothing is guessed from a value alone except a date.
//
// Read in the browser and by plain `node` tests, so it imports only packages
// and relative `.ts` paths.

/** A value of a result row, as the stream carries it. */
export type ChatCellValue = string | number | boolean | null;

export type ChatCell =
  | { kind: "amount"; amountMinor: bigint; currency: string }
  | { kind: "date"; value: string }
  | { kind: "empty" }
  | { kind: "text"; text: string };

const MINOR_UNITS = /^-?\d+$/;
const CURRENCY = /^[A-Z]{3}$/;
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** The currency named by the `currency` column of `row`, if it has one. */
function rowCurrency(columns: readonly string[], row: readonly ChatCellValue[]): string | null {
  const index = columns.indexOf("currency");
  const value = index === -1 ? undefined : row[index];
  return typeof value === "string" && CURRENCY.test(value) ? value : null;
}

/** The minor units of a value: digit text or a whole number. */
function minorUnits(value: ChatCellValue): bigint | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) ? BigInt(value) : null;
  }
  return typeof value === "string" && MINOR_UNITS.test(value) ? BigInt(value) : null;
}

/** How the value in `column` of `row` is shown. */
export function chatCell(
  columns: readonly string[],
  row: readonly ChatCellValue[],
  column: number,
): ChatCell {
  const value = row[column] ?? null;
  if (value === null) {
    return { kind: "empty" };
  }
  if (columns[column]?.endsWith("_minor")) {
    const currency = rowCurrency(columns, row);
    const amountMinor = minorUnits(value);
    if (currency !== null && amountMinor !== null) {
      return { kind: "amount", amountMinor, currency };
    }
  }
  if (typeof value === "string" && ISO_DATE.test(value)) {
    return { kind: "date", value };
  }
  return { kind: "text", text: String(value) };
}
