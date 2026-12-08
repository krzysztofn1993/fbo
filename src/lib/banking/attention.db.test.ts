import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { bankAttention } from "@/lib/banking/attention";
import {
  bankConnectionAccounts,
  bankConnections,
  bankHeldRecords,
  bankSyncRuns,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount } from "@/lib/db/test-rows";
import type { BankConnectionId } from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

const NOW = new Date("2026-05-04T10:00:00Z");
const DAY = 86_400_000;

async function insertConnection(
  name: string,
  values: Partial<typeof bankConnections.$inferInsert> = {},
): Promise<BankConnectionId> {
  const [row] = await db
    .insert(bankConnections)
    .values({
      provider: "enable_banking",
      aspspName: name,
      aspspCountry: "PL",
      psuType: "personal",
      requiredPsuHeaders: [],
      sessionId: `session-${name}`,
      status: "active",
      consentValidUntil: new Date(NOW.getTime() + 100 * DAY),
      authorizedAt: new Date("2026-03-01T10:00:00Z"),
      ...values,
    })
    .returning({ id: bankConnections.id });
  return row.id;
}

/** Rows that wait or waited for a decision, one per status, on an account of "bank 1". */
async function insertHeld(statuses: (typeof bankHeldRecords.$inferInsert)["status"][]) {
  const account = await insertAccount(db);
  const connection = await insertConnection("bank 1");
  const [bankAccount] = await db
    .insert(bankConnectionAccounts)
    .values({
      connectionId: connection,
      identificationHash: "account-1",
      providerAccountUid: "uid-1",
      currency: "PLN",
      usage: "private",
      mapping: "assigned",
      accountId: account,
    })
    .returning({ id: bankConnectionAccounts.id });
  const [run] = await db
    .insert(bankSyncRuns)
    .values({ connectionId: connection, trigger: "manual", outcome: "succeeded" })
    .returning({ id: bankSyncRuns.id });
  await db.insert(bankHeldRecords).values(
    statuses.map((status, index) => ({
      accountId: account,
      connectionAccountId: bankAccount.id,
      entryHash: `entry-${index}`,
      versionHash: "version-1",
      reason: "uncertain" as const,
      status,
      bookingDate: "2026-04-01",
      amountMinor: -1000n,
      description: "zakupy 1",
      metadata: { direction: "DBIT" as const, status: "BOOK", merchantCategoryCode: null },
      firstSeenRunId: run.id,
      lastSeenRunId: run.id,
    })),
  );
}

describe("bankAttention", () => {
  it("is all zeros without connections", async () => {
    expect(await bankAttention(db, NOW)).toEqual({
      heldRecords: 0,
      expiringConsents: 0,
      reconnectRequired: 0,
    });
  });

  it("counts the transactions that wait for a decision, not those decided or superseded", async () => {
    await insertHeld(["open", "open", "accepted", "rejected", "superseded"]);
    expect(await bankAttention(db, NOW)).toMatchObject({ heldRecords: 2 });
  });

  it("counts the consents that end soon and the connections that need a new sign-in", async () => {
    await insertConnection("bank 1", { consentValidUntil: new Date(NOW.getTime() + 14 * DAY) });
    await insertConnection("bank 2", { consentValidUntil: new Date(NOW.getTime() + 15 * DAY) });
    await insertConnection("bank 3", { consentValidUntil: new Date(NOW.getTime() - DAY) });
    await insertConnection("bank 4", { status: "reconnect_required" });
    await insertConnection("bank 5", {
      status: "deleted",
      consentValidUntil: new Date(NOW.getTime() + DAY),
    });
    expect(await bankAttention(db, NOW)).toEqual({
      heldRecords: 0,
      expiringConsents: 1,
      reconnectRequired: 2,
    });
  });
});
