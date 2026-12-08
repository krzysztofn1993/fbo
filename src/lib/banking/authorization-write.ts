// Writes the sign-in at a bank and the connection it ends in: the start of a
// sign-in (its one-time state as a hash only), the one use of that state when
// the bank returns, and the new connection with the accounts of its bank and
// its history entry (`bank_connected`). The network calls around them live in
// `authorization.ts`, which calls these writes before and after them, never
// while a database transaction is open.
//
// The start and the use of a sign-in record no decision about the data, so
// they append no entry (`historyExempt`); the new connection does. A refused
// write returns its reason as a value and writes nothing.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, eq, ne } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  bankAuthorizations,
  bankConnectionAccounts,
  bankConnections,
} from "../db/schema.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { BankConnectionId } from "../ids.ts";
import { maskAccountNumber } from "./entries.ts";
import type { BankRef, ProviderAccount, PsuType } from "./provider.ts";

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

    const seen = new Set<string>();
    const accounts = input.accounts.filter((account) => {
      if (seen.has(account.identificationHash)) {
        return false;
      }
      seen.add(account.identificationHash);
      return true;
    });
    if (accounts.length > 0) {
      await tx.insert(bankConnectionAccounts).values(
        accounts.map((account) => ({
          connectionId: connection.id,
          identificationHash: account.identificationHash,
          providerAccountUid: account.uid,
          name: account.name,
          maskedNumber: maskAccountNumber(account.accountNumber),
          currency: account.currency,
          usage: account.usage,
          mapping: account.usage === "business" ? ("ignored" as const) : ("unassigned" as const),
        })),
      );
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
