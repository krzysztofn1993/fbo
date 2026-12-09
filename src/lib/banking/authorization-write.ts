// Writes the sign-in at a bank and the connection it ends in: the start of a
// sign-in (its one-time state as a hash only), the one use of that state when
// the bank returns, the new connection with the accounts of its bank and its
// history entry (`bank_connected`), and the renewal of the consent of an
// existing connection by a new sign-in (`bank_connection_renewed`). The
// network calls around them live in `authorization.ts`, which calls these
// writes before and after them, never while a database transaction is open.
//
// The start and the use of a sign-in record no decision about the data, so
// they append no entry (`historyExempt`); the new connection and the renewal
// do. A refused write returns its reason as a value and writes nothing.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, DrizzleQueryError, eq, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  bankAuthorizations,
  bankConnectionAccounts,
  bankConnections,
  bankSyncRuns,
} from "../db/schema.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { AccountId, BankConnectionId, BankSyncRunId } from "../ids.ts";
import { maskAccountNumber } from "./entries.ts";
import type { BankRef, ProviderAccount, PsuType } from "./provider.ts";
import { LOCK_LOST_CODE, SYNC_LOCK_TAKEOVER_MS } from "./sync-run-write.ts";

/** The intermediary every connection goes through. */
export const BANK_PROVIDER_NAME = "enable_banking";

/**
 * Records the start of a sign-in at `bank`: the hash of its state, valid
 * until `expiresAt`, and the connection it renews (null for a new one).
 */
export async function recordAuthorizationStart(
  db: NodePgDatabase,
  input: {
    stateHash: string;
    bank: BankRef;
    connectionId: BankConnectionId | null;
    expiresAt: Date;
  },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(bankAuthorizations).values({
      stateHash: input.stateHash,
      aspspName: input.bank.name,
      aspspCountry: input.bank.country,
      connectionId: input.connectionId,
      expiresAt: input.expiresAt,
    });
  });
}

/** A sign-in whose state was used up now, as the return from the bank needs it. */
export type ConsumedAuthorization = {
  bank: BankRef;
  connectionId: BankConnectionId | null;
};

export type ConsumeAuthorizationResult =
  | { ok: true; authorization: ConsumedAuthorization }
  | { ok: false; reason: "state-unknown" | "state-expired" | "state-used" };

/**
 * Uses up the sign-in whose state has the hash `stateHash`, once: its row is
 * locked (`FOR UPDATE`), so of two returns with the same state only the first
 * gets through. A state never given, already used or past its ten minutes is
 * refused and changes nothing.
 */
export async function consumeAuthorization(
  db: NodePgDatabase,
  input: { stateHash: string; now: Date },
): Promise<ConsumeAuthorizationResult> {
  return db.transaction(async (tx): Promise<ConsumeAuthorizationResult> => {
    const [row] = await tx
      .select({
        id: bankAuthorizations.id,
        aspspName: bankAuthorizations.aspspName,
        aspspCountry: bankAuthorizations.aspspCountry,
        connectionId: bankAuthorizations.connectionId,
        expiresAt: bankAuthorizations.expiresAt,
        consumedAt: bankAuthorizations.consumedAt,
      })
      .from(bankAuthorizations)
      .where(eq(bankAuthorizations.stateHash, input.stateHash))
      .for("update");
    if (row === undefined) {
      return { ok: false, reason: "state-unknown" };
    }
    if (row.consumedAt !== null) {
      return { ok: false, reason: "state-used" };
    }
    if (row.expiresAt.getTime() <= input.now.getTime()) {
      return { ok: false, reason: "state-expired" };
    }
    await tx
      .update(bankAuthorizations)
      .set({ consumedAt: input.now })
      .where(eq(bankAuthorizations.id, row.id));
    return {
      ok: true,
      authorization: {
        bank: { name: row.aspspName, country: row.aspspCountry },
        connectionId: row.connectionId,
      },
    };
  });
}

/** The accounts of a session once each by `identification_hash`, the first one when it gives one twice. */
function onePerIdentification(accounts: readonly ProviderAccount[]): ProviderAccount[] {
  const seen = new Set<string>();
  return accounts.filter((account) => {
    if (seen.has(account.identificationHash)) {
      return false;
    }
    seen.add(account.identificationHash);
    return true;
  });
}

/**
 * A row of an account of a bank first seen in a session of the connection
 * `connectionId`: a business account is kept as `ignored`, never downloaded;
 * any other one waits for a choice (`unassigned`). Only the last four
 * characters of its number are kept.
 */
function newConnectionAccount(connectionId: BankConnectionId, account: ProviderAccount) {
  return {
    connectionId,
    identificationHash: account.identificationHash,
    providerAccountUid: account.uid,
    name: account.name,
    maskedNumber: maskAccountNumber(account.accountNumber),
    currency: account.currency,
    usage: account.usage,
    mapping: account.usage === "business" ? ("ignored" as const) : ("unassigned" as const),
  };
}

/** A session of the intermediary created from the return of the bank, as the connection keeps it. */
export type NewBankConnection = {
  bank: BankRef;
  psuType: PsuType;
  /** The headers about the user present the bank requires (from its listing). */
  requiredPsuHeaders: readonly string[];
  sessionId: string;
  consentValidUntil: Date;
  accounts: readonly ProviderAccount[];
  now: Date;
};

export type SaveBankConnectionResult =
  | { ok: true; connectionId: BankConnectionId }
  | { ok: false; reason: "bank-already-connected" };

/** The unique index on the bank of the connections that are not deleted. */
const LIVE_BANK_INDEX = "bank_connections_bank_key";

/** Whether `error` is the unique index of `LIVE_BANK_INDEX` refusing a second live connection. */
function isLiveBankConflict(error: unknown): boolean {
  const cause = error instanceof DrizzleQueryError ? error.cause : error;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    cause.code === "23505" &&
    "constraint" in cause &&
    cause.constraint === LIVE_BANK_INDEX
  );
}

/**
 * Saves a new connection to `bank`, active, with every account of its
 * session once by its `identification_hash` (the first one when the session
 * gives one twice): a business account is kept as `business` and `ignored`,
 * never downloaded; any other one waits for a choice (`unassigned`). Only the
 * last four characters of an account number are kept. Appends one
 * `bank_connected` entry with the numbers of accounts. A bank that already
 * has a connection that is not deleted is refused, and nothing is written.
 */
export async function saveBankConnection(
  db: NodePgDatabase,
  input: NewBankConnection,
): Promise<SaveBankConnectionResult> {
  try {
    return await insertBankConnection(db, input);
  } catch (error) {
    // Two returns of the same bank at once: both passed the check below, and
    // the unique index refused the second.
    if (isLiveBankConflict(error)) {
      return { ok: false, reason: "bank-already-connected" };
    }
    throw error;
  }
}

async function insertBankConnection(
  db: NodePgDatabase,
  input: NewBankConnection,
): Promise<SaveBankConnectionResult> {
  return db.transaction(async (tx): Promise<SaveBankConnectionResult> => {
    // The unique index on the bank of the connections that are not deleted is
    // the last guard against two returns at once.
    const [existing] = await tx
      .select({ id: bankConnections.id })
      .from(bankConnections)
      .where(
        and(
          eq(bankConnections.provider, BANK_PROVIDER_NAME),
          eq(bankConnections.aspspName, input.bank.name),
          eq(bankConnections.aspspCountry, input.bank.country),
          ne(bankConnections.status, "deleted"),
        ),
      );
    if (existing !== undefined) {
      return { ok: false, reason: "bank-already-connected" };
    }

    const [connection] = await tx
      .insert(bankConnections)
      .values({
        provider: BANK_PROVIDER_NAME,
        aspspName: input.bank.name,
        aspspCountry: input.bank.country,
        psuType: input.psuType,
        requiredPsuHeaders: [...input.requiredPsuHeaders],
        sessionId: input.sessionId,
        status: "active",
        consentValidUntil: input.consentValidUntil,
        authorizedAt: input.now,
      })
      .returning({ id: bankConnections.id });

    const accounts = onePerIdentification(input.accounts);
    if (accounts.length > 0) {
      await tx
        .insert(bankConnectionAccounts)
        .values(accounts.map((account) => newConnectionAccount(connection.id, account)));
    }

    await appendHistoryEntry(tx, {
      kind: "bank_connected",
      source: "manual",
      transactionId: null,
      details: {
        connectionId: connection.id,
        accounts: accounts.length,
        businessAccounts: accounts.filter((account) => account.usage === "business").length,
      },
    });
    return { ok: true, connectionId: connection.id };
  });
}

/**
 * Whether the lock of the connection is held by its removal (`beginDisconnect`
 * in `disconnect-write.ts`), whose lock has no run of a download, and is not
 * yet to be taken over: the user asked to remove the connection, so it is not
 * renewed.
 */
async function removalHoldsLock(
  tx: DbTransaction,
  connection: { syncRunId: BankSyncRunId | null; syncStartedAt: Date | null },
  now: Date,
): Promise<boolean> {
  const { syncRunId, syncStartedAt } = connection;
  const stale =
    syncStartedAt !== null && syncStartedAt.getTime() < now.getTime() - SYNC_LOCK_TAKEOVER_MS;
  if (syncRunId === null || stale) {
    return false;
  }
  const [run] = await tx
    .select({ id: bankSyncRuns.id })
    .from(bankSyncRuns)
    .where(eq(bankSyncRuns.id, syncRunId));
  return run === undefined;
}

/** A new session of the intermediary for an existing connection, as `renewBankConnection` keeps it. */
export type RenewedBankConnection = NewBankConnection & { connectionId: BankConnectionId };

export type RenewBankConnectionResult =
  | {
      ok: true;
      connectionId: BankConnectionId;
      /** The session the new one replaced, which the caller ends at the intermediary; null when there was none. */
      replacedSessionId: string | null;
    }
  | { ok: false; reason: "connection-not-renewable" };

/**
 * Renews the consent of the connection `connectionId` with a new session of
 * the intermediary, in one database transaction. Each account of the bank of
 * the connection is matched with the session by its `identification_hash`
 * (the ID of an account at the intermediary changes with each session):
 * - an account the session still has gets its new ID and keeps its choice,
 *   its "Pobieraj od" and what was downloaded in full (`fetched_through`), so
 *   the next download takes the same range and finds the same transactions
 *   known;
 * - an account the session brings for the first time is added as a new
 *   connection does (`unassigned`, or `ignored` when business);
 * - an account the session no longer has loses its ID (null), so it is not
 *   downloaded ("Brak w banku"), and keeps its choice for a later session.
 * The connection becomes active with the new session, the new end of the
 * consent and no error; a download that held the lock loses it (its run is
 * marked `failed` with `lock_lost`), so it cannot write with the old session.
 * Appends one `bank_connection_renewed` entry with the numbers of accounts,
 * about the accounts of the app the accounts of the bank are assigned to.
 *
 * A connection that is not there, deleted, waiting for its removal
 * (`revocation_failed`: the user asked to remove it), being removed (its lock
 * held by `beginDisconnect`) or of another bank than the session is refused
 * (`connection-not-renewable`), and nothing is written.
 */
export async function renewBankConnection(
  db: NodePgDatabase,
  input: RenewedBankConnection,
): Promise<RenewBankConnectionResult> {
  return db.transaction(async (tx): Promise<RenewBankConnectionResult> => {
    const [connection] = await tx
      .select({
        status: bankConnections.status,
        provider: bankConnections.provider,
        aspspName: bankConnections.aspspName,
        aspspCountry: bankConnections.aspspCountry,
        sessionId: bankConnections.sessionId,
        syncRunId: bankConnections.syncRunId,
        syncStartedAt: bankConnections.syncStartedAt,
      })
      .from(bankConnections)
      .where(eq(bankConnections.id, input.connectionId))
      .for("update");
    if (connection !== undefined && (await removalHoldsLock(tx, connection, input.now))) {
      return { ok: false, reason: "connection-not-renewable" };
    }
    if (
      connection === undefined ||
      (connection.status !== "active" && connection.status !== "reconnect_required") ||
      connection.provider !== BANK_PROVIDER_NAME ||
      connection.aspspName !== input.bank.name ||
      connection.aspspCountry !== input.bank.country
    ) {
      return { ok: false, reason: "connection-not-renewable" };
    }

    const rows = await tx
      .select({
        id: bankConnectionAccounts.id,
        identificationHash: bankConnectionAccounts.identificationHash,
        mapping: bankConnectionAccounts.mapping,
        accountId: bankConnectionAccounts.accountId,
      })
      .from(bankConnectionAccounts)
      .where(eq(bankConnectionAccounts.connectionId, input.connectionId))
      .orderBy(asc(bankConnectionAccounts.id))
      .for("update");
    const session = new Map(
      onePerIdentification(input.accounts).map((account) => [account.identificationHash, account]),
    );

    let accountsKept = 0;
    let accountsMissing = 0;
    for (const row of rows) {
      const account = session.get(row.identificationHash);
      session.delete(row.identificationHash);
      if (account === undefined) {
        accountsMissing += 1;
      } else {
        accountsKept += 1;
      }
      await tx
        .update(bankConnectionAccounts)
        .set({ providerAccountUid: account?.uid ?? null, updatedAt: sql`now()` })
        .where(eq(bankConnectionAccounts.id, row.id));
    }
    // What is left of the session is new to the connection.
    const added = [...session.values()];
    if (added.length > 0) {
      await tx
        .insert(bankConnectionAccounts)
        .values(added.map((account) => newConnectionAccount(input.connectionId, account)));
    }

    if (connection.syncRunId !== null) {
      await tx
        .update(bankSyncRuns)
        .set({ outcome: "failed", errorCode: LOCK_LOST_CODE, finishedAt: input.now })
        .where(and(eq(bankSyncRuns.id, connection.syncRunId), eq(bankSyncRuns.outcome, "running")));
    }
    await tx
      .update(bankConnections)
      .set({
        psuType: input.psuType,
        requiredPsuHeaders: [...input.requiredPsuHeaders],
        sessionId: input.sessionId,
        status: "active",
        consentValidUntil: input.consentValidUntil,
        authorizedAt: input.now,
        syncRunId: null,
        syncStartedAt: null,
        lastErrorCode: null,
        updatedAt: sql`now()`,
      })
      .where(eq(bankConnections.id, input.connectionId));

    const accountIds = [
      ...new Set(
        rows.flatMap((row): AccountId[] =>
          row.mapping === "assigned" && row.accountId !== null ? [row.accountId] : [],
        ),
      ),
    ].sort();
    await appendHistoryEntry(tx, {
      kind: "bank_connection_renewed",
      source: "manual",
      transactionId: null,
      details: {
        connectionId: input.connectionId,
        accountsKept,
        accountsNew: added.length,
        accountsMissing,
        accountIds,
      },
    });
    return {
      ok: true,
      connectionId: input.connectionId,
      replacedSessionId: connection.sessionId === input.sessionId ? null : connection.sessionId,
    };
  });
}
