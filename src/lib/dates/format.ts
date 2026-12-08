// Formats a calendar date, and a moment as its day and time in Poland, for
// display in the Polish order: DD.MM.YYYY and DD.MM.YYYY HH:mm; and a month
// by its Polish name, with the year or without it, or in the genitive.
//
// Dates stay ISO 8601 (`YYYY-MM-DD`, as PostgreSQL returns a `date` in string
// mode) wherever they are values: URLs, query parameters, form values,
// `datetime` attributes and CSV. Only text shown to the user goes through
// here. A calendar date is rearranged as text, never parsed into a `Date`, so
// no time zone can move it to another day; a moment is read in
// `APP_TIME_ZONE`, whatever the time zone of the server. Imports only a
// relative `.ts` path, so plain `node` scripts and tests can load it.

import { APP_TIME_ZONE } from "./time-zone.ts";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `2026-03-10` → "10.03.2026". Throws on anything that is not `YYYY-MM-DD`. */
export function formatDate(isoDate: string): string {
  const match = ISO_DATE.exec(isoDate);
  if (match === null) {
    throw new Error(`formatDate: expected an ISO date (YYYY-MM-DD), got "${isoDate}"`);
  }
  const [, year, month, day] = match;
  return `${day}.${month}.${year}`;
}

// The parts are put together below, so the locale only has to give digits;
// `h23` makes midnight "00", never "24".
const polishDateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: APP_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * `2026-07-05T22:30:00Z` → "06.07.2026 00:30", the day and time in Poland on
 * a 24-hour clock. Throws on an invalid date.
 */
export function formatDateTime(instant: Date): string {
  if (Number.isNaN(instant.getTime())) {
    throw new Error("formatDateTime: expected a valid date");
  }
  const parts = polishDateTime.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((each) => each.type === type)?.value ?? "";
  return `${part("day")}.${part("month")}.${part("year").padStart(4, "0")} ${part("hour")}:${part("minute")}`;
}

const ISO_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

// The day is fixed and the time zone is UTC, so the name is the one of the month.
const polishMonthName = new Intl.DateTimeFormat("pl-PL", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const polishMonthOnlyName = new Intl.DateTimeFormat("pl-PL", { month: "long", timeZone: "UTC" });

// With the day, Polish puts the month in the genitive ("1 marca 2026"); the
// day is left out below.
const polishDayMonthName = new Intl.DateTimeFormat("pl-PL", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function monthStart(month: string, caller: string): Date {
  if (!ISO_MONTH.test(month)) {
    throw new Error(`${caller}: expected a month (YYYY-MM), got "${month}"`);
  }
  return new Date(`${month}-01T00:00:00Z`);
}

/** `2026-03` → "marzec 2026". Throws on anything that is not `YYYY-MM`. */
export function formatMonthName(month: string): string {
  return polishMonthName.format(monthStart(month, "formatMonthName"));
}

/**
 * `2026-03` → "marzec", for a column of a table whose year is said elsewhere.
 * Throws on anything that is not `YYYY-MM`.
 */
export function formatMonthOnlyName(month: string): string {
  return polishMonthOnlyName.format(monthStart(month, "formatMonthOnlyName"));
}

/**
 * `2026-03` → "marca 2026", the month in the genitive, as after "z" in
 * "wyliczone z marca 2026". Throws on anything that is not `YYYY-MM`.
 */
export function formatMonthGenitiveName(month: string): string {
  const parts = polishDayMonthName.formatToParts(monthStart(month, "formatMonthGenitiveName"));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((each) => each.type === type)?.value ?? "";
  return `${part("month")} ${part("year")}`;
}
