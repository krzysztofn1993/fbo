import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  authorizationStateHash,
  completeAuthorization,
  startAuthorization,
} from "@/lib/banking/authorization";
import { FAKE_BANK_SCENARIOS, FakeBankProvider } from "@/lib/banking/fake-provider";
import {
  bankAuthorizations,
  bankConnectionAccounts,
  bankConnections,
  historyEntries,
  historyEntrySubjects,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

const NOW = new Date("2026-05-04T10:00:00Z");
const REDIRECT_URL = "http://localhost:3000/bank-connections/callback";
const BANK_1 = { name: "bank 1", country: "PL" };
const BANK_2 = { name: "bank 2", country: "PL" };

let fake: FakeBankProvider;

beforeEach(async () => {
  await truncateTables(pool);
  fake = new FakeBankProvider(FAKE_BANK_SCENARIOS.default(), { now: () => NOW });
});

afterAll(async () => {
  await pool.end();
});

/** Starts a sign-in at `bank` and gives what the bank returns: the code and the state. */
async function signIn(bank = BANK_1, now = NOW): Promise<{ code: string; state: string }> {
  const started = await startAuthorization(db, fake, { aspsp: bank, now, redirectUrl: REDIRECT_URL });
  if (!started.ok) {
    throw new Error(`The sign-in did not start: ${started.reason}`);
  }
  const back = new URL(fake.authorize(started.url));
  return { code: back.searchParams.get("code") ?? "", state: back.searchParams.get("state") ?? "" };
}

async function entries() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  const subjects = await db.select().from(historyEntrySubjects);
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    batchId: row.batchId,
    details: row.details,
    subjects: subjects.filter((subject) => subject.entryId === row.id).length,
  }));
}

describe("startAuthorization", () => {
  it("asks for the longest consent and keeps only the hash of the state, valid ten minutes", async () => {
    const started = await startAuthorization(db, fake, {
      aspsp: BANK_1,
      now: NOW,
      redirectUrl: REDIRECT_URL,
    });
    expect(started).toMatchObject({ ok: true });
    const state = new URL(fake.authorize(started.ok ? started.url : "")).searchParams.get("state");
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const rows = await db.select().from(bankAuthorizations);
    expect(rows).toEqual([
      expect.objectContaining({
        stateHash: authorizationStateHash(state ?? ""),
        aspspName: "bank 1",
        aspspCountry: "PL",
        connectionId: null,
        expiresAt: new Date(NOW.getTime() + 10 * 60 * 1000),
        consumedAt: null,
      }),
    ]);
    // The state itself is stored nowhere.
    expect(JSON.stringify(rows)).not.toContain(state);
    // A start decides nothing about data: no entry.
    expect(await entries()).toEqual([]);
  });

  it("gives each sign-in its own state", async () => {
    const first = await signIn();
    const second = await signIn();
    expect(first.state).not.toBe(second.state);
  });

  it("refuses a bank the intermediary does not list, and a bank already connected", async () => {
    expect(
      await startAuthorization(db, fake, {
        aspsp: { name: "bank 9", country: "PL" },
        now: NOW,
        redirectUrl: REDIRECT_URL,
      }),
    ).toEqual({ ok: false, reason: "bank-unknown" });

    const { code, state } = await signIn();
    expect(await completeAuthorization(db, fake, { code, state, now: NOW })).toMatchObject({
      ok: true,
    });
    expect(
      await startAuthorization(db, fake, { aspsp: BANK_1, now: NOW, redirectUrl: REDIRECT_URL }),
    ).toEqual({ ok: false, reason: "bank-already-connected" });
    expect(await db.select().from(bankAuthorizations)).toHaveLength(1);
  });
});

describe("completeAuthorization", () => {
  it("saves the connection with the accounts of the session and one entry", async () => {
    const { code, state } = await signIn();
    const result = await completeAuthorization(db, fake, { code, state, now: NOW });
    if (!result.ok) {
      throw new Error(result.reason);
    }

    const [connection] = await db.select().from(bankConnections);
    expect(connection).toMatchObject({
      id: result.connectionId,
      provider: "enable_banking",
      aspspName: "bank 1",
      aspspCountry: "PL",
      psuType: "personal",
      requiredPsuHeaders: ["psu-ip-address", "psu-user-agent"],
      status: "active",
      authorizedAt: NOW,
      deletedAt: null,
      lastSuccessfulSyncAt: null,
    });
    expect(connection.sessionId).not.toBe("");
    // The consent the intermediary gave: the longest of the bank, from the start.
    expect(connection.consentValidUntil.getTime()).toBe(NOW.getTime() + 180 * 24 * 3600 * 1000);

    const accounts = await db
      .select()
      .from(bankConnectionAccounts)
      .orderBy(asc(bankConnectionAccounts.identificationHash));
    expect(
      accounts.map(({ identificationHash, name, maskedNumber, currency, usage, mapping, accountId }) => ({
        identificationHash,
        name,
        maskedNumber,
        currency,
        usage,
        mapping,
        accountId,
      })),
    ).toEqual([
      {
        identificationHash: "fake-bank-1-account-1",
        name: "konto 1",
        maskedNumber: "**** **** **** 0001",
        currency: "PLN",
        usage: "private",
        mapping: "unassigned",
        accountId: null,
      },
      {
        identificationHash: "fake-bank-1-account-2",
        name: "konto firmowe 1",
        maskedNumber: "**** **** **** 0002",
        currency: "PLN",
        usage: "business",
        mapping: "ignored",
        accountId: null,
      },
    ]);
    for (const account of accounts) {
      expect(account.providerAccountUid).not.toBeNull();
      expect(account.connectionId).toBe(result.connectionId);
    }

    expect(await entries()).toEqual([
      {
        kind: "bank_connected",
        source: "manual",
        transactionId: null,
        batchId: null,
        details: { connectionId: result.connectionId, accounts: 2, businessAccounts: 1 },
        subjects: 0,
      },
    ]);
    // The authorization is used up.
    const [authorization] = await db.select().from(bankAuthorizations);
    expect(authorization.consumedAt).toEqual(NOW);
  });

  it("uses a state once: the same return again is refused without a second connection", async () => {
    const { code, state } = await signIn(BANK_2);
    expect(await completeAuthorization(db, fake, { code, state, now: NOW })).toMatchObject({
      ok: true,
    });
    expect(await completeAuthorization(db, fake, { code, state, now: NOW })).toEqual({
      ok: false,
      reason: "state-used",
    });
    expect(await db.select().from(bankConnections)).toHaveLength(1);
    expect(fake.callsOf("createSession")).toHaveLength(1);
    expect(await entries()).toHaveLength(1);
  });

  it("refuses an unknown state and one older than ten minutes, before asking the intermediary", async () => {
    const { code, state } = await signIn();
    expect(
      await completeAuthorization(db, fake, { code, state: "B".repeat(43), now: NOW }),
    ).toEqual({ ok: false, reason: "state-unknown" });

    const late = new Date(NOW.getTime() + 10 * 60 * 1000);
    expect(await completeAuthorization(db, fake, { code, state, now: late })).toEqual({
      ok: false,
      reason: "state-expired",
    });
    expect(fake.callsOf("createSession")).toHaveLength(0);
    expect(await db.select().from(bankConnections)).toEqual([]);
    expect(await entries()).toEqual([]);
  });

  it("answers a failure of the intermediary as provider-error, with the state used up", async () => {
    const { code, state } = await signIn();
    fake.failNext("createSession", { status: 500, code: "INTERNAL_ERROR" });
    expect(await completeAuthorization(db, fake, { code, state, now: NOW })).toEqual({
      ok: false,
      reason: "provider-error",
    });
    expect(await completeAuthorization(db, fake, { code, state, now: NOW })).toEqual({
      ok: false,
      reason: "state-used",
    });
    expect(await db.select().from(bankConnections)).toEqual([]);
    expect(await entries()).toEqual([]);
  });

  it("refuses a second live connection of the same bank, and allows one after a deletion", async () => {
    // Two sign-ins started before either returned.
    const first = await signIn();
    const second = await signIn();
    const connected = await completeAuthorization(db, fake, { ...first, now: NOW });
    expect(connected).toMatchObject({ ok: true });
    expect(await completeAuthorization(db, fake, { ...second, now: NOW })).toEqual({
      ok: false,
      reason: "bank-already-connected",
    });
    expect(await db.select().from(bankConnections)).toHaveLength(1);
    expect(await entries()).toHaveLength(1);

    if (!connected.ok) {
      throw new Error(connected.reason);
    }
    await db
      .update(bankConnections)
      .set({ status: "deleted", deletedAt: NOW })
      .where(eq(bankConnections.id, connected.connectionId));
    const third = await signIn();
    expect(await completeAuthorization(db, fake, { ...third, now: NOW })).toMatchObject({
      ok: true,
    });
    expect(await db.select().from(bankConnections)).toHaveLength(2);
  });
});
