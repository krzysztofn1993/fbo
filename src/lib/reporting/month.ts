// Calendar months as `YYYY-MM` strings and years as `YYYY` strings: parsing,
// arithmetic, date bounds and the current month and year in Poland.
//
// The current month is taken in Europe/Warsaw whatever the time zone of the
// server, and the clock is a parameter, so callers decide when to read it.
// Input is limited to the years 1900–2999, while the arithmetic works on any
// four-digit year, so every accepted month has a month before and after it,
// and its bounds are dates PostgreSQL accepts.
// Loaded by plain `node` scripts, so it imports only packages and relative
// `.ts` paths and uses erasable TypeScript only.

import { z } from "zod";

import { APP_TIME_ZONE } from "../dates/time-zone.ts";

/** A month as `YYYY-MM`, the year from 1900 to 2999 and the month from 01 to 12. */
export const MonthSchema = z.string().regex(/^(19\d{2}|2\d{3})-(0[1-9]|1[0-2])$/);
export type Month = z.infer<typeof MonthSchema>;

/** A year as `YYYY`, from 1900 to 2999, the years of `MonthSchema`. */
export const YearSchema = z.string().regex(/^(19\d{2}|2\d{3})$/);
export type Year = z.infer<typeof YearSchema>;

/** The shape the arithmetic works on: any four-digit year. */
const MONTH_SHAPE = /^\d{4}-(0[1-9]|1[0-2])$/;

function checkShape(month: string): Month {
  if (!MONTH_SHAPE.test(month)) {
    throw new RangeError(`Not a month as YYYY-MM: ${month}`);
  }
  return month;
}

const REPORTING_TIME_ZONE = APP_TIME_ZONE;

const yearAndMonth = new Intl.DateTimeFormat("en-US", {
  timeZone: REPORTING_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
});

/** Year and month number (1–12) of a month; throws on anything else. */
function split(month: Month): { year: number; month: number } {
  const valid = checkShape(month);
  return { year: Number(valid.slice(0, 4)), month: Number(valid.slice(5, 7)) };
}

function format(year: number, month: number): Month {
  return checkShape(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`);
}

/** The month that `now` falls in, in Europe/Warsaw. */
export function currentMonth(now: Date): Month {
  const parts = yearAndMonth.formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  return MonthSchema.parse(`${year}-${month}`);
}

/** The year that `now` falls in, in Europe/Warsaw. */
export function currentYear(now: Date): Year {
  return YearSchema.parse(currentMonth(now).slice(0, 4));
}

/** The twelve months of `year`, from January; throws on anything but `YYYY`. */
export function monthsOfYear(year: Year): Month[] {
  if (!/^\d{4}$/.test(year)) {
    throw new RangeError(`Not a year as YYYY: ${year}`);
  }
  return Array.from({ length: 12 }, (_, index) => format(Number(year), index + 1));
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

/** Whether `year` of the Gregorian calendar has 29 February. */
function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * The last day of `month` as `YYYY-MM-DD`, for bounds that include it, such
 * as the "to" date of the transaction list.
 */
export function monthLastDay(month: Month): string {
  const { year, month: number } = split(month);
  const days = number === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[number - 1];
  return `${month}-${String(days).padStart(2, "0")}`;
}
