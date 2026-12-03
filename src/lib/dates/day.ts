// The calendar day of a moment, in Poland.
//
// A timestamp (such as the start of a bank sync) is shown as the day it fell on
// in Europe/Warsaw, whatever the time zone of the server, as an ISO
// `YYYY-MM-DD` value for `formatDate` and `<DateText>`. Imports only a
// relative `.ts` path, so plain `node` scripts and tests can load it.

import { APP_TIME_ZONE } from "./time-zone.ts";

const warsawDay = new Intl.DateTimeFormat("en-US", {
  timeZone: APP_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** `2026-07-05T22:30:00Z` → "2026-07-06", the day in Europe/Warsaw. */
export function dayInWarsaw(moment: Date): string {
  const parts = warsawDay.formatToParts(moment);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((each) => each.type === type)?.value ?? "";
  return `${part("year").padStart(4, "0")}-${part("month")}-${part("day")}`;
}
