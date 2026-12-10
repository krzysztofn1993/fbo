import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { assignBankAccounts } from "@/lib/banking/account-mapping-write";
import {
  authorizationStateHash,
  completeAuthorization,
  startAuthorization,
} from "@/lib/banking/authorization";
import { beginDisconnect } from "@/lib/banking/disconnect-write";
import { FAKE_BANK_SCENARIOS, FakeBankProvider } from "@/lib/banking/fake-provider";
import { syncConnection } from "@/lib/banking/sync";
import { acquireSyncLock } from "@/lib/banking/sync-run-write";
import {
  bankAuthorizations,
  bankConnectionAccounts,
  bankConnections,
  bankSyncRuns,
  historyEntries,
  historyEntrySubjects,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount } from "@/lib/db/test-rows";
import type { AccountId, BankConnectionId } from "@/lib/ids";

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
    // The session of the refused return is ended, so no consent stays alive
    // at the intermediary that the app cannot see.
    expect(fake.callsOf("deleteSession")).toHaveLength(1);
    const [kept] = await db.select({ sessionId: bankConnections.sessionId }).from(bankConnections);
    expect((await fake.getSession(kept.sessionId ?? "")).status).toBe("AUTHORIZED");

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

describe("renewal of a connection", () => {
  const DAY = 86_400_000;

  /** Connects `bank` and gives the ID of its connection. */
  async function connect(bank = BANK_2): Promise<BankConnectionId> {
    const result = await completeAuthorization(db, fake, { ...(await signIn(bank)), now: NOW });
    if (!result.ok) {
      throw new Error(result.reason);
    }
    return result.connectionId;
  }

  /** Starts a new sign-in for the connection `connectionId` and gives what the bank returns. */
  async function signInAgain(
    connectionId: BankConnectionId,
    bank = BANK_2,
  ): Promise<{ code: string; state: string }> {
    const started = await startAuthorization(db, fake, {
      aspsp: bank,
      connectionId,
      now: NOW,
      redirectUrl: REDIRECT_URL,
    });
    if (!started.ok) {
      throw new Error(`The sign-in did not start: ${started.reason}`);
    }
    const back = new URL(fake.authorize(started.url));
    return { code: back.searchParams.get("code") ?? "", state: back.searchParams.get("state") ?? "" };
  }

  async function bankAccountsOf(connectionId: BankConnectionId) {
    return db
      .select()
      .from(bankConnectionAccounts)
      .where(eq(bankConnectionAccounts.connectionId, connectionId))
      .orderBy(asc(bankConnectionAccounts.identificationHash));
  }

  /** "konto 2" (PLN) onto a new account of the app "Dom", "konto 3" (EUR) not downloaded. */
  async function assignKonto2(connectionId: BankConnectionId): Promise<AccountId> {
    const dom = await insertAccount(db, { name: "Dom" });
    const [konto2, konto3] = await bankAccountsOf(connectionId);
    const assigned = await assignBankAccounts(db, connectionId, [
      { connectionAccountId: konto2.id, mapping: "assigned", accountId: dom },
      { connectionAccountId: konto3.id, mapping: "ignored" },
    ]);
    expect(assigned).toEqual({ ok: true, changed: true });
    return dom;
  }

  const SYNC = { trigger: "manual" as const, psuHeaders: null, now: NOW };

  it("keeps the choices of the accounts with their new IDs, and the next download inserts nothing again", async () => {
    const connectionId = await connect();
    const dom = await assignKonto2(connectionId);
    // The bank gives the whole history at every download, as some banks do.
    const konto2 = fake.data.banks[1].accounts[0];
    fake.replaceTransactions(konto2.identificationHash, konto2.transactions, true);
    expect((await syncConnection(db, fake, connectionId, SYNC)).counts).toMatchObject({
      fetched: 1,
      inserted: 1,
    });

    // The consent ended and a download found out.
    await db
      .update(bankConnections)
      .set({
        status: "reconnect_required",
        consentValidUntil: new Date(NOW.getTime() - DAY),
        lastErrorCode: "consent_expired",
      })
      .where(eq(bankConnections.id, connectionId));
    const [before] = await db.select().from(bankConnections);
    const accountsBefore = await bankAccountsOf(connectionId);
    const entriesBefore = (await entries()).length;

    const renewed = await completeAuthorization(db, fake, {
      ...(await signInAgain(connectionId)),
      now: NOW,
    });
    expect(renewed).toEqual({ ok: true, connectionId });
    // The session it replaced is ended at the intermediary.
    expect(fake.callsOf("deleteSession")).toHaveLength(1);
    expect((await fake.getSession(before.sessionId ?? "")).status).toBe("CLOSED");

    // The same connection, active again with the new session and consent.
    const connections = await db.select().from(bankConnections);
    expect(connections).toHaveLength(1);
    expect(connections[0]).toMatchObject({
      id: connectionId,
      status: "active",
      lastErrorCode: null,
      authorizedAt: NOW,
      consentValidUntil: new Date(NOW.getTime() + 90 * DAY),
    });
    expect(connections[0].sessionId).not.toBe(before.sessionId);

    // Each account keeps its choice and what was downloaded, with its new ID.
    const accountsAfter = await bankAccountsOf(connectionId);
    expect(accountsAfter).toHaveLength(2);
    for (const [index, after] of accountsAfter.entries()) {
      const previous = accountsBefore[index];
      expect(after).toMatchObject({
        id: previous.id,
        identificationHash: previous.identificationHash,
        mapping: previous.mapping,
        accountId: previous.accountId,
        fetchFrom: previous.fetchFrom,
        fetchedThrough: previous.fetchedThrough,
      });
      expect(after.providerAccountUid).not.toBeNull();
      expect(after.providerAccountUid).not.toBe(previous.providerAccountUid);
    }
    expect(accountsAfter[0]).toMatchObject({ mapping: "assigned", accountId: dom });
    expect(accountsAfter[0].fetchedThrough).not.toBeNull();

    // One entry, about the account of the app downloaded into.
    const after = await entries();
    expect(after).toHaveLength(entriesBefore + 1);
    expect(after.at(-1)).toEqual({
      kind: "bank_connection_renewed",
      source: "manual",
      transactionId: null,
      batchId: null,
      details: { connectionId, accountsKept: 2, accountsNew: 0, accountsMissing: 0, accountIds: [dom] },
      subjects: 1,
    });

    // The next download asks for the account by its new ID and finds the
    // same transaction known.
    const again = await syncConnection(db, fake, connectionId, SYNC);
    expect(again.outcome).toBe("succeeded");
    expect(again.counts).toMatchObject({ fetched: 1, inserted: 0, alreadyPresent: 1, held: 0 });
    expect(fake.callsOf("listTransactions").at(-1)?.accountUid).toBe(
      accountsAfter[0].providerAccountUid,
    );
    expect(await db.select().from(transactions)).toHaveLength(1);
  });

  it("adds an account the bank brings for the first time and keeps one it no longer has without an ID", async () => {
    const connectionId = await connect();
    const dom = await assignKonto2(connectionId);
    // A download holds the lock while the user signs in again.
    const lock = await acquireSyncLock(db, {
      connectionId,
      trigger: "scheduled",
      psuHeadersSent: false,
      now: NOW,
    });
    if (!lock.ok) {
      throw new Error(lock.reason);
    }

    // The new session no longer has "konto 2", but has a new "konto 4".
    const bank2 = fake.data.banks[1];
    bank2.accounts = [
      bank2.accounts[1],
      {
        identificationHash: "fake-bank-2-account-3",
        name: "konto 4",
        accountNumber: "TEST 0000 0000 0000 0005",
        currency: "PLN",
        usage: "private",
        transactions: [],
        balances: [],
      },
    ];
    const renewed = await completeAuthorization(db, fake, {
      ...(await signInAgain(connectionId)),
      now: NOW,
    });
    expect(renewed).toEqual({ ok: true, connectionId });

    const [konto2, konto3, konto4] = await bankAccountsOf(connectionId);
    // Missing: not downloaded, its choice kept for a later session.
    expect(konto2).toMatchObject({
      identificationHash: "fake-bank-2-account-1",
      providerAccountUid: null,
      mapping: "assigned",
      accountId: dom,
    });
    expect(konto3).toMatchObject({ identificationHash: "fake-bank-2-account-2", mapping: "ignored" });
    expect(konto3.providerAccountUid).not.toBeNull();
    // New: waits for a choice, nothing downloaded yet.
    expect(konto4).toMatchObject({
      identificationHash: "fake-bank-2-account-3",
      name: "konto 4",
      maskedNumber: "**** **** **** 0005",
      currency: "PLN",
      usage: "private",
      mapping: "unassigned",
      accountId: null,
      fetchFrom: null,
      fetchedThrough: null,
    });
    expect(konto4.providerAccountUid).not.toBeNull();

    expect((await entries()).at(-1)).toMatchObject({
      kind: "bank_connection_renewed",
      details: { connectionId, accountsKept: 1, accountsNew: 1, accountsMissing: 1, accountIds: [dom] },
      subjects: 1,
    });

    // The download that held the lock lost it.
    const [run] = await db.select().from(bankSyncRuns).where(eq(bankSyncRuns.id, lock.runId));
    expect(run).toMatchObject({ outcome: "failed", errorCode: "lock_lost" });
    const [connection] = await db.select().from(bankConnections);
    expect(connection).toMatchObject({ syncRunId: null, syncStartedAt: null, status: "active" });

    // The missing account is not downloaded.
    const calls = fake.callsOf("listTransactions").length;
    const sync = await syncConnection(db, fake, connectionId, SYNC);
    expect(sync.outcome).toBe("succeeded");
    expect(sync.counts.fetched).toBe(0);
    expect(fake.callsOf("listTransactions")).toHaveLength(calls);
  });

  it("refuses to start a renewal of a deleted connection, one waiting for its removal, or at another bank", async () => {
    const connectionId = await connect();
    const authorizations = await db.select().from(bankAuthorizations);
    const start = (bank = BANK_2) =>
      startAuthorization(db, fake, { aspsp: bank, connectionId, now: NOW, redirectUrl: REDIRECT_URL });

    expect(await start(BANK_1)).toEqual({ ok: false, reason: "connection-not-renewable" });
    for (const status of ["revocation_failed", "deleted"] as const) {
      await db.update(bankConnections).set({ status }).where(eq(bankConnections.id, connectionId));
      expect(await start()).toEqual({ ok: false, reason: "connection-not-renewable" });
    }
    expect(await db.select().from(bankAuthorizations)).toEqual(authorizations);
    expect(fake.callsOf("startAuthorization")).toHaveLength(1);
  });

  it("refuses the return of a renewal while the connection is being removed", async () => {
    const connectionId = await connect();
    const back = await signInAgain(connectionId);
    expect(await beginDisconnect(db, { connectionId, now: NOW })).toMatchObject({ ok: true });
    const [before] = await db.select().from(bankConnections);

    expect(await completeAuthorization(db, fake, { ...back, now: NOW })).toEqual({
      ok: false,
      reason: "connection-not-renewable",
    });
    expect(await db.select().from(bankConnections)).toEqual([before]);
  });

  it("refuses the return of a renewal once the connection is waiting for its removal", async () => {
    const connectionId = await connect();
    const back = await signInAgain(connectionId);
    await db
      .update(bankConnections)
      .set({ status: "revocation_failed", lastErrorCode: "failed" })
      .where(eq(bankConnections.id, connectionId));
    const [before] = await db.select().from(bankConnections);
    const accountsBefore = await bankAccountsOf(connectionId);
    const entriesBefore = await entries();

    expect(await completeAuthorization(db, fake, { ...back, now: NOW })).toEqual({
      ok: false,
      reason: "connection-not-renewable",
    });
    expect(fake.callsOf("deleteSession")).toHaveLength(1);
    expect(await db.select().from(bankConnections)).toEqual([before]);
    expect(await bankAccountsOf(connectionId)).toEqual(accountsBefore);
    expect(await entries()).toEqual(entriesBefore);
  });
});
