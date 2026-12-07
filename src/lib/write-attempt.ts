// The common answer of a Server Action to a write that fails (the database
// down, a query error): the error is logged and the action gets null, so it
// can reply with a message next to its form instead of the error page.

import "server-only";

import { DrizzleQueryError } from "drizzle-orm";
import { unstable_rethrow } from "next/navigation";

/**
 * Runs a write; a failure is logged after the words `failure` and given as
 * null. Drizzle puts the parameters of the failed query, the typed text among
 * them, into its message, so only the database error under it is logged.
 */
export async function tryWrite<Result>(
  write: () => Promise<Result>,
  failure: string,
): Promise<Result | null> {
  try {
    return await write();
  } catch (error) {
    unstable_rethrow(error);
    console.error(failure, error instanceof DrizzleQueryError ? error.cause : error);
    return null;
  }
}
