// The removal of a connection to a bank: the network first, then one write.
// The session of the connection is ended at the intermediary
// (`DELETE /sessions/{id}`), which ends the consent, and then
// `recordDisconnect` (`disconnect-write.ts`) records what came of it, so no
// database transaction is open while the intermediary answers.
//
// What the intermediary says decides the state:
// - the session ended, or it was not there (404): `deleted`;
// - an error of the kind `reconnect` (the session or the consent had already
//   ended or is not valid): nothing is left to end, so `deleted` too;
// - a connection without a session: `deleted` without asking;
// - any other error (`transient`, `rate_limited`, `failed`,
//   `invalid_response`): `revocation_failed`, with the code of the error. The
//   session stays, but neither the scheduler nor "Pobierz teraz" uses it
//   (only an active connection is downloaded), and a retry calls this
//   function again.
// A connection whose download holds the lock is refused before the
// intermediary is asked, and again in the write.
//
// Loaded by the Server Action and by the database tests, so it imports only
// packages and relative `.ts` paths.

import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { bankConnections } from "../db/schema.ts";
import type { BankConnectionId } from "../ids.ts";
import { type DisconnectOutcome, recordDisconnect } from "./disconnect-write.ts";
import type { BankProvider } from "./provider.ts";
import { BankProviderError } from "./provider-errors.ts";
import { SYNC_LOCK_TAKEOVER_MS } from "./sync-run-write.ts";

export type DisconnectResult =
  | {
      ok: true;
      status: DisconnectOutcome["status"];
      /** False for a retry that failed again (`recordDisconnect`). */
      changed: boolean;
      /** For `revocation_failed`: the code of the error of the intermediary. */
      errorCode?: string;
    }
  | { ok: false; reason: "not-found" | "running" };

/** What came of asking the intermediary to end `sessionId`. */
async function endSession(provider: BankProvider, sessionId: string): Promise<DisconnectOutcome> {
  try {
    await provider.deleteSession(sessionId);
    return { status: "deleted" };
  } catch (error) {
    if (!(error instanceof BankProviderError)) {
      throw error;
    }
    if (error.status === 404 || error.kind === "reconnect") {
      return { status: "deleted" };
    }
    return { status: "revocation_failed", errorCode: error.code };
  }
}

/**
 * Removes the connection `connectionId` at `now`: ends its session at the
 * intermediary and records the outcome. A connection that is not there, or is
 * deleted already, is `not-found`; one whose download holds the lock is
 * `running`, and the intermediary is not asked. Throws only what is not an
 * error of the intermediary (of the database).
 */
export async function disconnectBank(
  db: NodePgDatabase,
  provider: BankProvider,
  connectionId: BankConnectionId,
  now: Date,
): Promise<DisconnectResult> {
  const [connection] = await db
    .select({
      status: bankConnections.status,
      sessionId: bankConnections.sessionId,
      syncRunId: bankConnections.syncRunId,
      syncStartedAt: bankConnections.syncStartedAt,
    })
    .from(bankConnections)
    .where(eq(bankConnections.id, connectionId));
  if (connection === undefined || connection.status === "deleted") {
    return { ok: false, reason: "not-found" };
  }
  if (
    connection.syncRunId !== null &&
    (connection.syncStartedAt === null ||
      connection.syncStartedAt.getTime() >= now.getTime() - SYNC_LOCK_TAKEOVER_MS)
  ) {
    return { ok: false, reason: "running" };
  }

  const outcome: DisconnectOutcome =
    connection.sessionId === null ? { status: "deleted" } : await endSession(provider, connection.sessionId);
  const recorded = await recordDisconnect(db, { connectionId, outcome, now });
  if (!recorded.ok) {
    return recorded;
  }
  return {
    ok: true,
    status: recorded.status,
    changed: recorded.changed,
    ...(outcome.status === "revocation_failed" ? { errorCode: outcome.errorCode } : {}),
  };
}
