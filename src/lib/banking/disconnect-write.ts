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
// A connection whose download holds the lock is refused (`running`), as
// `disconnectBank` refuses it before it asks the intermediary; a lock older
// than `SYNC_LOCK_TAKEOVER_MS` belongs to a run that died, which is marked
// `failed` with `lock_lost`, as a takeover does.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { bankConnectionAccounts, bankConnections, bankSyncRuns } from "../db/schema.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { AccountId, BankConnectionId } from "../ids.ts";
import { LOCK_LOST_CODE, SYNC_LOCK_TAKEOVER_MS } from "./sync-run-write.ts";

/** What the intermediary said to the end of the session of a connection. */
export type DisconnectOutcome =
  /** The consent ended, or there was none left to end. */
  | { status: "deleted" }
  /** The intermediary did not confirm the end; `errorCode` is a code only. */
  | { status: "revocation_failed"; errorCode: string };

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
 * intermediary said (`outcome`). A connection that is not there or already
 * deleted is `not-found`; one whose download holds the lock is `running`;
 * neither writes anything.
 */
export async function recordDisconnect(
  db: NodePgDatabase,
  input: { connectionId: BankConnectionId; outcome: DisconnectOutcome; now: Date },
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
    const staleBefore = input.now.getTime() - SYNC_LOCK_TAKEOVER_MS;
    if (
      connection.syncRunId !== null &&
      (connection.syncStartedAt === null || connection.syncStartedAt.getTime() >= staleBefore)
    ) {
      return { ok: false, reason: "running" };
    }

    const { outcome } = input;
    if (outcome.status === "revocation_failed" && connection.status === "revocation_failed") {
      await tx
        .update(bankConnections)
        .set({ lastErrorCode: outcome.errorCode, updatedAt: sql`now()` })
        .where(eq(bankConnections.id, input.connectionId));
      return { ok: true, status: "revocation_failed", changed: false };
    }

    if (connection.syncRunId !== null) {
      await tx
        .update(bankSyncRuns)
        .set({ outcome: "failed", errorCode: LOCK_LOST_CODE, finishedAt: input.now })
        .where(and(eq(bankSyncRuns.id, connection.syncRunId), eq(bankSyncRuns.outcome, "running")));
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
