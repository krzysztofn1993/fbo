// The sign-in at a bank, from its start to the connection it ends in. Each
// step does its network calls to the intermediary first and then one write of
// `authorization-write.ts`, so no database transaction is open while the
// intermediary answers.
//
// Start: the bank is looked up in the list of the intermediary (for its
// longest consent), a sign-in is asked for with a one-time `state` of 32
// random bytes, and the hash of that state is stored, valid ten minutes; the
// user is then sent to the address the intermediary gave. The state itself is
// never stored, logged or shown.
//
// Return: the state is used up first (once, and only within its ten
// minutes), then the bank is looked up again for the headers it requires, the
// code the bank returned is exchanged for a session, and the connection is
// saved with the accounts of the session. The code and the state never reach
// a log, an error or the history.
//
// Renewal ("Połącz ponownie"): a sign-in started for an existing connection
// keeps its ID with the state, and its return renews that connection
// (`renewBankConnection`) instead of saving a new one: the same connection
// gets the new session and consent, and its accounts of the bank are matched
// by their `identification_hash`. Only a connection that is active or waits
// for a new sign-in can be renewed, and only with a session of its own bank.
//
// Loaded by the database tests and by plain `node`, so it imports only
// packages and relative `.ts` paths.

import { createHash, randomBytes } from "node:crypto";

import { and, eq, inArray, ne } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { bankConnections } from "../db/schema.ts";
import type { BankConnectionId } from "../ids.ts";
import {
  BANK_PROVIDER_NAME,
  consumeAuthorization,
  recordAuthorizationStart,
  renewBankConnection,
  saveBankConnection,
} from "./authorization-write.ts";
import {
  type BankListing,
  type BankProvider,
  type BankRef,
  type CreatedSession,
  longestConsentValidUntil,
} from "./provider.ts";
import { BankProviderError } from "./provider-errors.ts";

/** The country whose banks the page of banks lists: the app connects Polish banks. */
export const BANK_LIST_COUNTRY = "PL";

/** How long the return from the bank may take, from the start of the sign-in. */
export const AUTHORIZATION_TTL_MS = 10 * 60 * 1000;

/** A new one-time state: 32 random bytes in base64url. */
export function newAuthorizationState(): string {
  return randomBytes(32).toString("base64url");
}

/** The hash of a state as the database keeps it: SHA-256 in hex. */
export function authorizationStateHash(state: string): string {
  return createHash("sha256").update(state, "utf8").digest("hex");
}

/** The listing of `bank` from the intermediary, or undefined when it does not list it. */
async function findBank(provider: BankProvider, bank: BankRef): Promise<BankListing | undefined> {
  const banks = await provider.listBanks(bank.country);
  return banks.find((listing) => listing.name === bank.name && listing.country === bank.country);
}

/** Whether `bank` has a connection that is not deleted. */
async function hasLiveConnection(db: NodePgDatabase, bank: BankRef): Promise<boolean> {
  const [row] = await db
    .select({ id: bankConnections.id })
    .from(bankConnections)
    .where(
      and(
        eq(bankConnections.provider, BANK_PROVIDER_NAME),
        eq(bankConnections.aspspName, bank.name),
        eq(bankConnections.aspspCountry, bank.country),
        ne(bankConnections.status, "deleted"),
      ),
    );
  return row !== undefined;
}

/**
 * Whether the connection `connectionId` can be renewed by a sign-in at
 * `bank`: it is there, of that bank, and active or waiting for a new sign-in.
 * A deleted connection, and one waiting for its removal
 * (`revocation_failed`), cannot.
 */
async function isRenewable(
  db: NodePgDatabase,
  connectionId: BankConnectionId,
  bank: BankRef,
): Promise<boolean> {
  const [row] = await db
    .select({ id: bankConnections.id })
    .from(bankConnections)
    .where(
      and(
        eq(bankConnections.id, connectionId),
        eq(bankConnections.provider, BANK_PROVIDER_NAME),
        eq(bankConnections.aspspName, bank.name),
        eq(bankConnections.aspspCountry, bank.country),
        inArray(bankConnections.status, ["active", "reconnect_required"]),
      ),
    );
  return row !== undefined;
}

export type StartAuthorizationResult =
  | { ok: true; url: string }
  | {
      ok: false;
      reason: "bank-unknown" | "bank-already-connected" | "connection-not-renewable";
    };

/**
 * Starts a sign-in at `aspsp` for the longest consent the bank gives and
 * gives the address to send the user to. A bank the intermediary does not
 * list is refused, and so is a new connection to a bank that already has one.
 * `connectionId` names the connection a sign-in renews; one that cannot be
 * renewed (`isRenewable`) is refused before the intermediary is asked. Throws
 * `BankProviderError` when the intermediary fails.
 */
export async function startAuthorization(
  db: NodePgDatabase,
  provider: BankProvider,
  input: {
    aspsp: BankRef;
    connectionId?: BankConnectionId;
    now: Date;
    redirectUrl: string;
  },
): Promise<StartAuthorizationResult> {
  const connectionId = input.connectionId ?? null;
  if (connectionId === null && (await hasLiveConnection(db, input.aspsp))) {
    return { ok: false, reason: "bank-already-connected" };
  }
  if (connectionId !== null && !(await isRenewable(db, connectionId, input.aspsp))) {
    return { ok: false, reason: "connection-not-renewable" };
  }
  const listing = await findBank(provider, input.aspsp);
  if (listing === undefined) {
    return { ok: false, reason: "bank-unknown" };
  }
  const state = newAuthorizationState();
  const { url } = await provider.startAuthorization({
    bank: { name: listing.name, country: listing.country },
    validUntil: longestConsentValidUntil(
      input.now,
      listing.maximumConsentValiditySeconds,
    ).toISOString(),
    state,
    redirectUrl: input.redirectUrl,
  });
  await recordAuthorizationStart(db, {
    stateHash: authorizationStateHash(state),
    bank: { name: listing.name, country: listing.country },
    connectionId,
    expiresAt: new Date(input.now.getTime() + AUTHORIZATION_TTL_MS),
  });
  return { ok: true, url };
}

/** Why the return from a bank did not end in a connection. */
export type AuthorizationFailure =
  | "state-unknown"
  | "state-expired"
  | "state-used"
  | "provider-error"
  | "bank-already-connected"
  | "connection-not-renewable";

export type CompleteAuthorizationResult =
  | { ok: true; connectionId: BankConnectionId }
  | { ok: false; reason: AuthorizationFailure };

/**
 * Ends a sign-in on the return from the bank with `code` and `state`: uses
 * the state up, exchanges the code for a session and saves the connection,
 * or renews the connection the sign-in was started for
 * (`renewBankConnection`). A failure of the intermediary, or a session of
 * another bank than the one the sign-in was for, is `provider-error`; the
 * state stays used, so the same return cannot be repeated. A connection that
 * can no longer be renewed (deleted or waiting for its removal since the
 * start) is `connection-not-renewable`.
 */
export async function completeAuthorization(
  db: NodePgDatabase,
  provider: BankProvider,
  input: { code: string; state: string; now: Date },
): Promise<CompleteAuthorizationResult> {
  const consumed = await consumeAuthorization(db, {
    stateHash: authorizationStateHash(input.state),
    now: input.now,
  });
  if (!consumed.ok) {
    return consumed;
  }
  const { bank } = consumed.authorization;
  let listing: BankListing | undefined;
  let session: CreatedSession;
  try {
    // The listing first: a code not yet exchanged leaves no session behind
    // when the intermediary fails here.
    listing = await findBank(provider, bank);
    if (listing === undefined) {
      return { ok: false, reason: "provider-error" };
    }
    session = await provider.createSession(input.code);
  } catch (error) {
    if (error instanceof BankProviderError) {
      return { ok: false, reason: "provider-error" };
    }
    throw error;
  }
  if (session.bank.name !== bank.name || session.bank.country !== bank.country) {
    return { ok: false, reason: "provider-error" };
  }
  const saved = {
    bank,
    psuType: session.psuType,
    requiredPsuHeaders: listing.requiredPsuHeaders,
    sessionId: session.sessionId,
    consentValidUntil: new Date(session.validUntil),
    accounts: session.accounts,
    now: input.now,
  };
  const { connectionId } = consumed.authorization;
  return connectionId === null
    ? saveBankConnection(db, saved)
    : renewBankConnection(db, { ...saved, connectionId });
}
