// The due dates of a fixed item of the plan, from its schedule: the
// frequency, every how many of it (the interval), the start date, which is
// always the first due date, and the end date, the last day a due date may
// fall on (inclusive).
//
// - `once`: the start date only.
// - `weekly`: every 7 × interval days from the start.
// - `monthly`: the day of the month of the start, every interval months,
//   moved to the last day of a shorter month and always counted from the
//   start, so 31.01 gives 28.02 (29.02 in a leap year) and then 31.03.
// - `yearly`: the day and month of the start every interval years; 29.02
//   gives 28.02 in a year without it.
//
// Dates are ISO `YYYY-MM-DD` strings, compared as text. Pure, loaded by the
// browser, the database tests and plain `node` scripts (the migration from
// the old version), so it imports only relative `.ts` paths and uses
// erasable TypeScript only.

import type { Month } from "../reporting/month.ts";

/** How often a fixed item comes back; the values of `fixed_plan_frequency`. */
export type FixedPlanFrequency = "once" | "weekly" | "monthly" | "yearly";

/** The schedule of a fixed item. */
export type FixedPlanSchedule = {
  frequency: FixedPlanFrequency;
  /** 1 to 120; 1 for `once`. */
  interval: number;
  /** `YYYY-MM-DD`, the first due date. */
  startDate: string;
  /** `YYYY-MM-DD`, the last day a due date may fall on; null for none. */
  endDate: string | null;
};

/** The largest interval of a schedule. */
export const FIXED_PLAN_INTERVAL_MAX = 120;

/** The days of an overdue grace: an occurrence is overdue once its due date is this far behind. */
export const OVERDUE_AFTER_DAYS = 14;

type Ymd = { year: number; month: number; day: number };

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parse(date: string): Ymd {
  const match = ISO_DATE.exec(date);
  if (match === null) {
    throw new RangeError(`Not a date as YYYY-MM-DD: ${date}`);
  }
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function format({ year, month, day }: Ymd): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function daysInMonth(year: number, month: number): number {
  return month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
}

/** Days since 1970-01-01 of a date of the Gregorian calendar. */
function dayNumber(date: string): number {
  const { year, month, day } = parse(date);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

function fromDayNumber(days: number): string {
  const moment = new Date(days * 86_400_000);
  return format({
    year: moment.getUTCFullYear(),
    month: moment.getUTCMonth() + 1,
    day: moment.getUTCDate(),
  });
}

/** `date` moved by `days` days (back for a negative number). */
export function addDays(date: string, days: number): string {
  return fromDayNumber(dayNumber(date) + days);
}

/** Days from `from` to `to`: positive when `to` is later. */
export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

/** The month of a date, `YYYY-MM`. */
export function monthOfDate(date: string): Month {
  parse(date);
  return date.slice(0, 7);
}

/** Months since year 0 of a year and month (1–12). */
function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

/** The day `day` of the month `index` (`monthIndex`), moved to its last day when it has fewer days. */
function clippedDate(index: number, day: number): string {
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  return format({ year, month, day: Math.min(day, daysInMonth(year, month)) });
}

/** The `n`-th due date of a schedule (0 is the start), before the end date is applied. */
function nthDueDate(schedule: FixedPlanSchedule, n: number): string {
  const start = parse(schedule.startDate);
  switch (schedule.frequency) {
    case "once":
      return schedule.startDate;
    case "weekly":
      return addDays(schedule.startDate, n * 7 * schedule.interval);
    case "monthly":
      return clippedDate(monthIndex(start.year, start.month) + n * schedule.interval, start.day);
    case "yearly":
      return clippedDate(
        monthIndex(start.year + n * schedule.interval, start.month),
        start.day,
      );
  }
}

/** The first `n` whose due date can fall on or after `from`. */
function firstIndexFrom(schedule: FixedPlanSchedule, from: string): number {
  if (from <= schedule.startDate) {
    return 0;
  }
  const start = parse(schedule.startDate);
  const at = parse(from);
  switch (schedule.frequency) {
    case "once":
      return 1;
    case "weekly":
      return Math.ceil((dayNumber(from) - dayNumber(schedule.startDate)) / (7 * schedule.interval));
    case "monthly":
      // The due date of a month is never after the same day of the start, so
      // a month before the month of `from` has none on or after it.
      return Math.max(
        0,
        Math.floor(
          (monthIndex(at.year, at.month) - monthIndex(start.year, start.month)) /
            schedule.interval,
        ),
      );
    case "yearly":
      return Math.max(0, Math.floor((at.year - start.year) / schedule.interval));
  }
}

/**
 * The due dates of `schedule` from `from` to `to`, both inclusive, in order;
 * none after the end date of the schedule.
 */
export function dueDatesBetween(schedule: FixedPlanSchedule, from: string, to: string): string[] {
  parse(from);
  parse(to);
  const last =
    schedule.endDate !== null && schedule.endDate < to ? schedule.endDate : to;
  const dates: string[] = [];
  if (schedule.frequency === "once") {
    if (schedule.startDate >= from && schedule.startDate <= last) {
      dates.push(schedule.startDate);
    }
    return dates;
  }
  for (let n = firstIndexFrom(schedule, from); ; n += 1) {
    const date = nthDueDate(schedule, n);
    if (date > last) {
      break;
    }
    if (date >= from) {
      dates.push(date);
    }
  }
  return dates;
}

/** Whether `date` is a due date of `schedule`. */
export function isDueDate(schedule: FixedPlanSchedule, date: string): boolean {
  return dueDatesBetween(schedule, date, date).length === 1;
}

/** The first and last day of a month, `YYYY-MM-DD`. */
export function monthDays(month: Month): { first: string; last: string } {
  const { year, month: number } = parse(`${month}-01`);
  return {
    first: `${month}-01`,
    last: format({ year, month: number, day: daysInMonth(year, number) }),
  };
}

/** The due dates of `schedule` in `month`. */
export function dueDatesInMonth(schedule: FixedPlanSchedule, month: Month): string[] {
  const { first, last } = monthDays(month);
  return dueDatesBetween(schedule, first, last);
}
