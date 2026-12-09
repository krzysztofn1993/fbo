// Writes the removal of a connection to a bank, after `disconnectBank`
// (`disconnect.ts`) asked the intermediary to end its session: the
// connection deleted (its session forgotten, the moment kept) when the
// consent ended, or kept unused as `revocation_failed` when the intermediary
// did not confirm it, so a retry can ask again. One database transaction with
// one history entry (`bank_connection_removed`, source `manual`) about the
// accounts of the app the accounts of its bank were assigned to.
//
// Nothing else changes: the transactions downloaded through the connection,
// their parts and sources, the transactions of the bank that wait for a
// decision and the assignments of the accounts of the bank all stay, for the
// trace and for the suggestions of a later connection to the same bank. A
// retry that fails again changes no decision, so it appends no entry.
//
// The removal holds the lock of the downloads of the connection from before it
// asks the intermediary until it records the outcome (`beginDisconnect`, then
// `recordDisconnect`), so no download can start in between with a session
// the intermediary is ending. A connection whose download holds the lock is
// refused (`running`); a lock older than `SYNC_LOCK_TAKEOVER_MS` belongs to a
// run that died, which is marked `failed` with `lock_lost`, as a takeover
// does. The lock of a removal has no row in `bank_sync_runs`: its ID comes
// from the database (`uuidv7()`) and only marks the connection as taken, and
// a renewal does not take it away (`renewBankConnection`). Taking the lock
// decides nothing about the data, so `beginDisconnect` appends no entry
// (`historyExempt`).
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { bankConnectionAccounts, bankConnections, bankSyncRuns } from "../db/schema.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { AccountId, BankConnectionId, BankSyncRunId } from "../ids.ts";
import { LOCK_LOST_CODE, SYNC_LOCK_TAKEOVER_MS } from "./sync-run-write.ts";

/** What the intermediary said to the end of the session of a connection. */
export type DisconnectOutcome =
  /** The consent ended, or there was none left to end. */
  | { status: "deleted" }
  /** The intermediary did not confirm the end; `errorCode` is a code only. */
  | { status: "revocation_failed"; errorCode: string };

export type BeginDisconnectResult =
  | {
      ok: true;
      /** The lock the removal holds, given back to `recordDisconnect`. */
      lockId: BankSyncRunId;
      /** The session to end at the intermediary; null when there is none. */
      sessionId: string | null;
    }
  | { ok: false; reason: "not-found" | "running" };

/**
 * Takes the lock of the downloads of the connection `connectionId` at `now`
 * for its removal, before the intermediary is asked to end its session. A
 * connection that is not there or already deleted is `not-found`; one whose
 * download (or removal) holds the lock is `running`. A lock older than
 * `SYNC_LOCK_TAKEOVER_MS` is taken over and its run marked `lock_lost`.
 */
export async function beginDisconnect(
  db: NodePgDatabase,
  input: { connectionId: BankConnectionId; now: Date },
): Promise<BeginDisconnectResult> {
  return db.transaction(async (tx): Promise<BeginDisconnectResult> => {
    const [connection] = await tx
      .select({
        status: bankConnections.status,
        sessionId: bankConnections.sessionId,
        syncRunId: bankConnections.syncRunId,
        syncStartedAt: bankConnections.syncStartedAt,
      })
      .from(bankConnections)
      .where(eq(bankConnections.id, input.connectionId))
      .for("update");
    if (connection === undefined || connection.status === "deleted") {
      return { ok: false, reason: "not-found" };
    }
    if (holdsFreshLock(connection, input.now)) {
      return { ok: false, reason: "running" };
    }
    if (connection.syncRunId !== null) {
      await tx
        .update(bankSyncRuns)
        .set({ outcome: "failed", errorCode: LOCK_LOST_CODE, finishedAt: input.now })
        .where(and(eq(bankSyncRuns.id, connection.syncRunId), eq(bankSyncRuns.outcome, "running")));
    }
    const [locked] = await tx
      .update(bankConnections)
      .set({ syncRunId: sql`uuidv7()`, syncStartedAt: input.now, updatedAt: sql`now()` })
      .where(eq(bankConnections.id, input.connectionId))
      .returning({ lockId: bankConnections.syncRunId });
    if (locked.lockId === null) {
      throw new Error("The lock of a removal got no ID");
    }
    return { ok: true, lockId: locked.lockId, sessionId: connection.sessionId };
  });
}

/** Whether a download or a removal holds the lock of the connection at `now`, not yet to be taken over. */
function holdsFreshLock(
  connection: { syncRunId: BankSyncRunId | null; syncStartedAt: Date | null },
  now: Date,
): boolean {
  return (
    connection.syncRunId !== null &&
    (connection.syncStartedAt === null ||
      connection.syncStartedAt.getTime() >= now.getTime() - SYNC_LOCK_TAKEOVER_MS)
  );
}

export type RecordDisconnectResult =
  | {
      ok: true;
      status: DisconnectOutcome["status"];
      /** False for a retry that failed again: nothing was decided, no entry. */
      changed: boolean;
    }
  | { ok: false; reason: "not-found" | "running" };

/**
 * Records the removal of the connection `connectionId` at `now` with what the
 * intermediary said (`outcome`), and gives back the lock `lockId` that
 * `beginDisconnect` took. A connection that is not there or already deleted
 * is `not-found`; one whose lock is no longer `lockId` (taken over after
 * `SYNC_LOCK_TAKEOVER_MS`) is `running`; neither writes anything.
 */
export async function recordDisconnect(
  db: NodePgDatabase,
  input: {
    connectionId: BankConnectionId;
    lockId: BankSyncRunId;
    outcome: DisconnectOutcome;
    now: Date;
  },
): Promise<RecordDisconnectResult> {
  return db.transaction(async (tx): Promise<RecordDisconnectResult> => {
    const [connection] = await tx
      .select({
        status: bankConnections.status,
        aspspName: bankConnections.aspspName,
        syncRunId: bankConnections.syncRunId,
        syncStartedAt: bankConnections.syncStartedAt,
      })
      .from(bankConnections)
      .where(eq(bankConnections.id, input.connectionId))
      .for("update");
    if (connection === undefined || connection.status === "deleted") {
      return { ok: false, reason: "not-found" };
    }
    if (connection.syncRunId !== input.lockId) {
      return { ok: false, reason: "running" };
    }

    const { outcome } = input;
    if (outcome.status === "revocation_failed" && connection.status === "revocation_failed") {
      await tx
        .update(bankConnections)
        .set({
          lastErrorCode: outcome.errorCode,
          syncRunId: null,
          syncStartedAt: null,
          updatedAt: sql`now()`,
        })
        .where(eq(bankConnections.id, input.connectionId));
      return { ok: true, status: "revocation_failed", changed: false };
    }
    const assigned = await tx
      .selectDistinct({ accountId: bankConnectionAccounts.accountId })
      .from(bankConnectionAccounts)
      .where(
        and(
          eq(bankConnectionAccounts.connectionId, input.connectionId),
          eq(bankConnectionAccounts.mapping, "assigned"),
          isNotNull(bankConnectionAccounts.accountId),
        ),
      )
      .orderBy(asc(bankConnectionAccounts.accountId));
    const accountIds = assigned.flatMap((row): AccountId[] =>
      row.accountId === null ? [] : [row.accountId],
    );

    if (outcome.status === "deleted") {
      await tx
        .update(bankConnections)
        .set({
          status: "deleted",
          deletedAt: input.now,
          sessionId: null,
          syncRunId: null,
          syncStartedAt: null,
          lastErrorCode: null,
          updatedAt: sql`now()`,
        })
        .where(eq(bankConnections.id, input.connectionId));
      await appendHistoryEntry(tx, {
        kind: "bank_connection_removed",
        source: "manual",
        transactionId: null,
        details: {
          connectionId: input.connectionId,
          consentRevoked: true,
          bankName: connection.aspspName,
          accountIds,
        },
      });
      return { ok: true, status: "deleted", changed: true };
    }

    await tx
      .update(bankConnections)
      .set({
        status: "revocation_failed",
        syncRunId: null,
        syncStartedAt: null,
        lastErrorCode: outcome.errorCode,
        updatedAt: sql`now()`,
      })
      .where(eq(bankConnections.id, input.connectionId));
    await appendHistoryEntry(tx, {
      kind: "bank_connection_removed",
      source: "manual",
      transactionId: null,
      details: { connectionId: input.connectionId, consentRevoked: false, accountIds },
    });
    return { ok: true, status: "revocation_failed", changed: true };
  });
}
