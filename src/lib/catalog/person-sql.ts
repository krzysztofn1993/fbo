// The person rule in SQL, the twin of the effective scope in
// `src/lib/reporting/view-sql.ts`: a transaction belongs to the person set on
// it by hand, else to the person of its account. The filter of the transaction
// list and the details read it from here, so they agree.
//
// The expression references `accounts`, so the query must join it. Imports
// only packages and relative `.ts` paths.

import { type SQL, sql } from "drizzle-orm";

import { accounts, transactions } from "../db/schema.ts";
import type { PersonId } from "../ids.ts";

/** The person a transaction belongs to: its own, else the person of its account. */
export const effectivePerson: SQL<PersonId> = sql<PersonId>`coalesce(
  ${transactions.personOverrideId},
  ${accounts.personId}
)`;
