// Calendar months as `YYYY-MM` strings: parsing, arithmetic, date bounds and
// the current month in Poland.
//
// The current month is taken in Europe/Warsaw whatever the time zone of the
// server, and the clock is a parameter, so callers decide when to read it.
// Loaded by plain `node` scripts, so it imports only packages and uses
// erasable TypeScript only.

import { z } from "zod";

/** A month as `YYYY-MM`, the month from 01 to 12. */
export const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export type Month = z.infer<typeof MonthSchema>;

const REPORTING_TIME_ZONE = "Europe/Warsaw";

const yearAndMonth = new Intl.DateTimeFormat("en-US", {
  timeZone: REPORTING_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
});

/** Year and month number (1–12) of a valid month; throws on anything else. */
function split(month: Month): { year: number; month: number } {
  const valid = MonthSchema.parse(month);
  return { year: Number(valid.slice(0, 4)), month: Number(valid.slice(5, 7)) };
}

function format(year: number, month: number): Month {
  return MonthSchema.parse(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`);
}

/** The month that `now` falls in, in Europe/Warsaw. */
export function currentMonth(now: Date): Month {
  const parts = yearAndMonth.formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  return MonthSchema.parse(`${year}-${month}`);
}

/** The month `n` months after `month` (before it for a negative `n`). */
export function addMonths(month: Month, n: number): Month {
  if (!Number.isInteger(n)) {
    throw new RangeError("The number of months must be an integer.");
  }
  const { year, month: number } = split(month);
  const index = year * 12 + (number - 1) + n;
  const monthIndex = ((index % 12) + 12) % 12;
  return format((index - monthIndex) / 12, monthIndex + 1);
}

/**
 * The booking dates of `month` as `YYYY-MM-DD`: `from` its first day
 * (inclusive), `to` the first day of the next month (exclusive).
 */
export function monthBounds(month: Month): { from: string; to: string } {
  split(month);
  return { from: `${month}-01`, to: `${addMonths(month, 1)}-01` };
}
