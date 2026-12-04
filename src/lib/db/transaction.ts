// The handle of an open database transaction, for functions that must run
// inside one (such as `appendHistoryEntry`): passing the plain database handle
// to them is a type error.
//
// Loaded by plain `node` scripts and the database tests, so it imports only
// packages.

import type { NodePgDatabase } from "drizzle-orm/node-postgres";

export type DbTransaction = Parameters<Parameters<NodePgDatabase["transaction"]>[0]>[0];
