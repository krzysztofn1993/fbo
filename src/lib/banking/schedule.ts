// The fixed hours of the automatic downloads from banks, in Poland: the
// scheduler (`scripts/bank-scheduler.ts`) runs at each of them and never
// makes up for one it missed, after a refusal of the bank for now (429) the
// next try waits for the next of them, and the page of banks says when that
// is. The hours follow the change of time: 8:00 is 8:00 on the clock in
// Poland in winter and in summer.
//
// Imports only relative `.ts` paths, so plain `node` (the scheduler), the
// tests and the pages load it alike.

import { APP_TIME_ZONE } from "../dates/time-zone.ts";

/** The hours of the automatic downloads, `HH:MM` in Europe/Warsaw. */
export const SYNC_SLOTS = ["08:00", "15:30", "23:00"] as const;

const warsawParts = new Intl.DateTimeFormat("en-US", {
  timeZone: APP_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** The offset of Warsaw from UTC at `moment`, in milliseconds. */
function warsawOffset(moment: number): number {
  const parts = Object.fromEntries(
    warsawParts.formatToParts(new Date(moment)).map((part) => [part.type, part.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - Math.floor(moment / 1000) * 1000;
}

/** The moment of the local time `hour:minute` on the day `year-month-day` in Warsaw. */
function warsawMoment(year: number, month: number, day: number, hour: number, minute: number): number {
  const local = Date.UTC(year, month - 1, day, hour, minute);
  // Twice: the offset at the guess may differ from the offset at the answer
  // around a change of time; the slots are never in the skipped hour.
  const first = local - warsawOffset(local);
  return local - warsawOffset(first);
}

/** The first hour of `SYNC_SLOTS` strictly after `now`. */
export function nextSyncSlot(now: Date): Date {
  const parts = Object.fromEntries(
    warsawParts.formatToParts(now).map((part) => [part.type, part.value]),
  );
  const [year, month, day] = [Number(parts.year), Number(parts.month), Number(parts.day)];
  for (let offset = 0; offset < 3; offset += 1) {
    for (const slot of SYNC_SLOTS) {
      const [hour, minute] = slot.split(":").map(Number);
      const moment = warsawMoment(year, month, day + offset, hour, minute);
      if (moment > now.getTime()) {
        return new Date(moment);
      }
    }
  }
  throw new Error("No slot of the automatic downloads within three days.");
}
