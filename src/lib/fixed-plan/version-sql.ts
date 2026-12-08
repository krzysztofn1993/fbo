// The version of a fixed item of the plan, as of a budget (`version-sql.ts` in
// `src/lib/budget/`): `updated_at` of the item in microseconds since the
// epoch, as text, read and compared in SQL, since a JavaScript Date would drop
// the microseconds. A change, an end or a delete of the item compares it, and
// a write that changes the item moves it on, so a form read before stops
// matching. A decision about one occurrence neither compares nor moves it.
//
// Imports only packages and relative `.ts` paths.

import { type SQL, sql } from "drizzle-orm";

import { fixedPlanItems } from "../db/schema.ts";

/** The version of a fixed item row, for the select list of a query on `fixed_plan_items`. */
export const fixedItemVersion: SQL<string> =
  sql<string>`(extract(epoch from ${fixedPlanItems.updatedAt}) * 1000000)::bigint::text`;

/**
 * The next version of a fixed item, for the `updated_at` of an update: `now()`,
 * or one microsecond past the previous version when the clock has not moved
 * past it, so a write always changes the version and never takes it back.
 */
export const NEXT_FIXED_ITEM_VERSION = sql`greatest(now(), ${fixedPlanItems.updatedAt} + interval '1 microsecond')`;
