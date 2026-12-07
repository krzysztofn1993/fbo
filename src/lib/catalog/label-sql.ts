// The key of a label in SQL, the twin of `labelKey` in `labels.ts`: trimmed of
// the same white space at its ends as `String.prototype.trim` removes, and in
// lower case, so a query groups and compares labels as the code does
// (`label-canonical.db.test.ts` checks that both give the same key). The database
// lowers case by its own locale, which handles Polish letters.
//
// Imports only packages and relative `.ts` paths.

import { type AnyColumn, type SQL, sql } from "drizzle-orm";

/** The characters `String.prototype.trim` removes: white space and line ends. */
const TRIMMED = String.fromCodePoint(
  0x09,
  0x0a,
  0x0b,
  0x0c,
  0x0d,
  0x20,
  0xa0,
  0x1680,
  0x2000,
  0x2001,
  0x2002,
  0x2003,
  0x2004,
  0x2005,
  0x2006,
  0x2007,
  0x2008,
  0x2009,
  0x200a,
  0x2028,
  0x2029,
  0x202f,
  0x205f,
  0x3000,
  0xfeff,
);

/**
 * A literal, not a parameter: the same expression in the select list and in
 * `GROUP BY` must be the same text for PostgreSQL to match them. The set has
 * no quote, so it needs no escaping.
 */
const TRIMMED_LITERAL = sql.raw(`'${TRIMMED}'`);

/** The key of the label in `label`, as `labelKey` gives it. */
export function labelKeySql(label: AnyColumn | SQL): SQL<string> {
  return sql<string>`lower(btrim(${label}, ${TRIMMED_LITERAL}))`;
}
