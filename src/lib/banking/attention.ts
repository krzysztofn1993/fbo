// What of the connections to banks needs the attention of the user, for
// "Wymaga uwagi" of the month overview: the transactions of banks that wait
// for a decision, the consents that end within `CONSENT_WARNING_DAYS`, and the
// connections that need a new sign-in at the bank (the bank refused, or the
// consent ended). None of it depends on the month shown.
//
// Reads only. Takes the database handle as a parameter and is loaded by the
// database tests, so it imports only packages and relative `.ts` paths.

import { and, count, eq, gt, lte, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { bankConnections, bankHeldRecords } from "../db/schema.ts";

/** Days before the end of a consent from which it is said to end soon. */
export const CONSENT_WARNING_DAYS = 14;

/** A day in milliseconds. */
const DAY_MS = 86_400_000;

/**
 * What the consent of one connection needs at the moment `now`, by the same
 * rules `bankAttention` counts: a new sign-in (`reconnect`) when it waits for
 * one or its consent ended while active, a warning (`expiring`) when it is
 * active and its consent ends within `CONSENT_WARNING_DAYS`, or nothing. A
 * connection deleted or waiting for its removal needs nothing.
 */
export function consentAttention(
  connection: {
    status: (typeof bankConnections.$inferSelect)["status"];
    consentValidUntil: Date;
  },
  now: Date,
): "reconnect" | "expiring" | null {
  const end = connection.consentValidUntil.getTime();
  if (
    connection.status === "reconnect_required" ||
    (connection.status === "active" && end <= now.getTime())
  ) {
    return "reconnect";
  }
  if (connection.status === "active" && end <= now.getTime() + CONSENT_WARNING_DAYS * DAY_MS) {
    return "expiring";
  }
  return null;
}

export type BankAttention = {
  /** Transactions of banks waiting for a decision. */
  heldRecords: number;
  /** Active connections whose consent ends within `CONSENT_WARNING_DAYS`. */
  expiringConsents: number;
  /** Connections that need a new sign-in at the bank. */
  reconnectRequired: number;
};

/** What of the connections to banks needs attention at the moment `now`. */
export async function bankAttention(db: NodePgDatabase, now: Date): Promise<BankAttention> {
  const warningFrom = new Date(now.getTime() + CONSENT_WARNING_DAYS * DAY_MS);
  const [[held], [connections]] = await Promise.all([
    db
      .select({ count: count() })
      .from(bankHeldRecords)
      .where(eq(bankHeldRecords.status, "open")),
    db
      .select({
        expiring: sql<number>`(count(*) filter (where ${and(
          eq(bankConnections.status, "active"),
          gt(bankConnections.consentValidUntil, now),
          lte(bankConnections.consentValidUntil, warningFrom),
        )}))::int`,
        reconnect: sql<number>`(count(*) filter (where ${or(
          eq(bankConnections.status, "reconnect_required"),
          and(eq(bankConnections.status, "active"), lte(bankConnections.consentValidUntil, now)),
        )}))::int`,
      })
      .from(bankConnections),
  ]);
  return {
    heldRecords: held.count,
    expiringConsents: connections.expiring,
    reconnectRequired: connections.reconnect,
  };
}
