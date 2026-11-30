// Formats a calendar date for display, in the Polish order DD.MM.YYYY.
//
// Dates stay ISO 8601 (`YYYY-MM-DD`, as PostgreSQL returns a `date` in string
// mode) wherever they are values: URLs, query parameters, form values,
// `datetime` attributes and CSV. Only text shown to the user goes through
// here. The date is rearranged as text, never parsed into a `Date`, so no time
// zone can move it to another day. Imports nothing, so plain `node` scripts
// and tests can load it.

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
