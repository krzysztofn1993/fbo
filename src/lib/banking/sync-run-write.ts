// The lock and the record of a download from a bank: its start, which takes
// the lock of the connection for one run, and its end, which records how the
// run ended and gives the lock back. Neither is a decision about the data
// (`historyExempt`): a download that changed the data appends its entry in
// `writeSyncResult` (`sync-write.ts`), and a failed one decides nothing.
//
// The lock is the run that holds it (`bank_connections.sync_run_id`) and the
// moment it was taken (`sync_started_at`), set by a short database
// transaction of its own, never by one held open while the bank answers. A
// lock older than `SYNC_LOCK_TAKEOVER_MS` belongs to a run that died or hangs
// and is taken over; the run that lost it finds out when it writes its result
// or ends, and then changes nothing of the connection. A run never gives back
// a lock it no longer holds.
//
// Takes the database handle as a parameter and is loaded by the database
// tests and by plain `node` (the scheduler), so it imports only packages and
// relative `.ts` paths.

import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { bankConnections, bankSyncRuns } from "../db/schema.ts";
import type { BankConnectionId, BankSyncRunId } from "../ids.ts";

/** A lock older than this is taken over: 30 minutes, longer than the time a run may take. */
export const SYNC_LOCK_TAKEOVER_MS = 30 * 60 * 1000;

/** The code of a run whose lock another run took over. */
export const LOCK_LOST_CODE = "lock_lost";

type ConnectionStatus = (typeof bankConnections.$inferSelect)["status"];
type SyncTrigger = (typeof bankSyncRuns.$inferSelect)["trigger"];
type SyncOutcome = (typeof bankSyncRuns.$inferSelect)["outcome"];

export type AcquireSyncLockResult =
  | {
      ok: true;
      runId: BankSyncRunId;
      /** The session of the intermediary; null only for a connection that lost it. */
      sessionId: string | null;
      consentValidUntil: Date;
    }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "not-active"; status: ConnectionStatus }
  | { ok: false; reason: "running" };

/**
 * Starts a run of the connection `connectionId`: records it as `running` and
 * takes the lock of the connection for it, unless the connection is missing,
 * not active, or held by another run that is not older than
 * `SYNC_LOCK_TAKEOVER_MS` at `now`. A run whose lock is taken over is marked
 * `failed` with `lock_lost` here, in case it never ends by itself.
 */
export async function acquireSyncLock(
  db: NodePgDatabase,
  input: {
    connectionId: BankConnectionId;
    trigger: SyncTrigger;
    psuHeadersSent: boolean;
    now: Date;
  },
): Promise<AcquireSyncLockResult> {
  return db.transaction(async (tx): Promise<AcquireSyncLockResult> => {
    const [connection] = await tx
      .select({
        status: bankConnections.status,
        sessionId: bankConnections.sessionId,
        consentValidUntil: bankConnections.consentValidUntil,
        syncRunId: bankConnections.syncRunId,
        syncStartedAt: bankConnections.syncStartedAt,
      })
      .from(bankConnections)
      .where(eq(bankConnections.id, input.connectionId))
      .for("update");
    if (connection === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (connection.status !== "active") {
      return { ok: false, reason: "not-active", status: connection.status };
    }
    const staleBefore = new Date(input.now.getTime() - SYNC_LOCK_TAKEOVER_MS);
    if (
      connection.syncRunId !== null &&
      (connection.syncStartedAt === null ||
        connection.syncStartedAt.getTime() >= staleBefore.getTime())
    ) {
      return { ok: false, reason: "running" };
    }

    if (connection.syncRunId !== null) {
      await tx
        .update(bankSyncRuns)
        .set({ outcome: "failed", errorCode: LOCK_LOST_CODE, finishedAt: input.now })
        .where(and(eq(bankSyncRuns.id, connection.syncRunId), eq(bankSyncRuns.outcome, "running")));
    }
    const [run] = await tx
      .insert(bankSyncRuns)
      .values({
        connectionId: input.connectionId,
        trigger: input.trigger,
        outcome: "running",
        startedAt: input.now,
        psuHeadersSent: input.psuHeadersSent,
      })
      .returning({ id: bankSyncRuns.id });
    // The row is locked, so the condition holds; it stays as the rule of the lock.
    await tx
      .update(bankConnections)
      .set({ syncRunId: run.id, syncStartedAt: input.now, updatedAt: sql`now()` })
      .where(
        and(
          eq(bankConnections.id, input.connectionId),
          eq(bankConnections.status, "active"),
          sql`(${bankConnections.syncRunId} is null or ${bankConnections.syncStartedAt} < ${staleBefore})`,
        ),
      );
    return {
      ok: true,
      runId: run.id,
      sessionId: connection.sessionId,
      consentValidUntil: connection.consentValidUntil,
    };
  });
}

export type FinishSyncRunResult = {
  /** How the run is recorded: `failed` when it no longer held its lock. */
  outcome: Exclude<SyncOutcome, "running">;
  errorCode: string | null;
};

/**
 * Ends the run `runId` of the connection `connectionId` with `outcome` and
 * `errorCode` (a code only) at `now`. While the run still holds the lock, it
 * gives the lock back and records the attempt on the connection: its error
 * code (none after a success), and the state `reconnect_required` when the
 * bank wants a new sign-in; a refusal of the bank for now (`rate_limited`)
 * leaves the connection active. A run whose lock another run took over is
 * recorded as `failed` with `lock_lost` and leaves the connection alone.
 */
export async function finishSyncRun(
  db: NodePgDatabase,
  input: {
    runId: BankSyncRunId;
    connectionId: BankConnectionId;
    outcome: Exclude<SyncOutcome, "running">;
    errorCode: string | null;
    now: Date;
  },
): Promise<FinishSyncRunResult> {
  return db.transaction(async (tx): Promise<FinishSyncRunResult> => {
    const [connection] = await tx
      .select({ syncRunId: bankConnections.syncRunId })
      .from(bankConnections)
      .where(eq(bankConnections.id, input.connectionId))
      .for("update");
    const own = connection !== undefined && connection.syncRunId === input.runId;
    const result: FinishSyncRunResult = own
      ? {
          outcome: input.outcome,
          errorCode: input.outcome === "succeeded" ? null : (input.errorCode ?? input.outcome),
        }
      : { outcome: "failed", errorCode: LOCK_LOST_CODE };

    await tx
      .update(bankSyncRuns)
      .set({ outcome: result.outcome, errorCode: result.errorCode, finishedAt: input.now })
      .where(eq(bankSyncRuns.id, input.runId));
    if (own) {
      await tx
        .update(bankConnections)
        .set({
          syncRunId: null,
          syncStartedAt: null,
          lastAttemptedSyncAt: input.now,
          lastErrorCode: result.errorCode,
          ...(result.outcome === "reconnect_required"
            ? { status: "reconnect_required" as const }
            : {}),
          updatedAt: sql`now()`,
        })
        .where(
          and(eq(bankConnections.id, input.connectionId), eq(bankConnections.syncRunId, input.runId)),
        );
    }
    return result;
  });
}
