import { asc, count, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { assignBankAccounts } from "@/lib/banking/account-mapping-write";
import { bankAttention } from "@/lib/banking/attention";
import { completeAuthorization, startAuthorization } from "@/lib/banking/authorization";
import { disconnectBank } from "@/lib/banking/disconnect";
import { recordDisconnect } from "@/lib/banking/disconnect-write";
import {
  type FakeBankData,
  FakeBankProvider,
  fakeTransaction,
} from "@/lib/banking/fake-provider";
import type { BankTransaction } from "@/lib/banking/provider";
import {
  getBankConnection,
  listBankConnections,
  listDeletedBankConnections,
} from "@/lib/banking/queries";
import { syncConnection } from "@/lib/banking/sync";
import { acquireSyncLock } from "@/lib/banking/sync-run-write";
import {
  bankConnectionAccounts,
  bankConnections,
  bankHeldRecords,
  bankSyncRuns,
  historyEntries,
  historyEntrySubjects,
  transactionBankSources,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import { type AccountId, type BankConnectionId, BankSyncRunIdSchema } from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 3 });
const db = drizzle({ client: pool });

afterAll(async () => {
  await pool.end();
});

/** 12:00 in Poland on 2026-05-04. */
const NOW = new Date("2026-05-04T10:00:00Z");
const LATER = new Date("2026-05-05T10:00:00Z");
const BANK_1 = { name: "bank 1", country: "PL" };
const REDIRECT_URL = "https://kasa-nostra.example.test/bank-connections/callback";

const SHOP = fakeTransaction({
  entryReference: "entry-1",
  amount: { currency: "PLN", amount: "42.50" },
  bookingDate: "2026-04-03",
  remittanceInformation: ["zakupy 1"],
  creditorName: "sklep 1",
});
const RENT = fakeTransaction({
  entryReference: "entry-2",
  amount: { currency: "PLN", amount: "1200.00" },
  bookingDate: "2026-04-10",
  remittanceInformation: ["czynsz 1"],
  creditorName: "zarządca 1",
});

/** "bank 1" with one private account in PLN that gives `transactions`. */
function bankData(transactions: BankTransaction[]): FakeBankData {
  return {
    banks: [
      {
        name: "bank 1",
        country: "PL",
        maximumConsentValiditySeconds: 180 * 86_400,
        requiredPsuHeaders: [],
        psuTypes: ["personal"],
        beta: false,
        accounts: [
          {
            identificationHash: "account-1",
            name: "konto 1",
            accountNumber: "TEST 0000 0000 0000 0001",
            currency: "PLN",
            usage: "private",
            transactions,
            balances: [],
          },
        ],
      },
    ],
  };
}

let fake: FakeBankProvider;

beforeEach(async () => {
  await truncateTables(pool);
  fake = new FakeBankProvider(bankData([SHOP, RENT]), { now: () => NOW });
});

/**
 * Connects "bank 1" through the fake, as the pages do, and assigns its account
 * to `account`.
 */
async function connect(account: AccountId): Promise<BankConnectionId> {
  const started = await startAuthorization(db, fake, {
    aspsp: BANK_1,
    now: NOW,
    redirectUrl: REDIRECT_URL,
  });
  if (!started.ok) {
    throw new Error(`The sign-in did not start: ${started.reason}`);
  }
  const back = new URL(fake.authorize(started.url));
  const completed = await completeAuthorization(db, fake, {
    code: back.searchParams.get("code") ?? "",
    state: back.searchParams.get("state") ?? "",
    now: NOW,
  });
  if (!completed.ok) {
    throw new Error(`The sign-in did not end in a connection: ${completed.reason}`);
  }
  const [bankAccount] = await db
    .select({ id: bankConnectionAccounts.id })
    .from(bankConnectionAccounts)
    .where(eq(bankConnectionAccounts.connectionId, completed.connectionId));
  const assigned = await assignBankAccounts(db, completed.connectionId, [
    { connectionAccountId: bankAccount.id, mapping: "assigned", accountId: account },
  ]);
  expect(assigned).toEqual({ ok: true, changed: true });
  return completed.connectionId;
}

function sync(connection: BankConnectionId, now = NOW) {
  return syncConnection(db, fake, connection, { trigger: "manual", psuHeaders: null, now });
}

async function connectionRow(id: BankConnectionId) {
  const [row] = await db.select().from(bankConnections).where(eq(bankConnections.id, id));
  return row;
}

/** The entries of `bank_connection_removed`, oldest first, with their subjects. */
async function removedEntries() {
  const rows = await db
    .select()
    .from(historyEntries)
    .where(eq(historyEntries.kind, "bank_connection_removed"))
    .orderBy(asc(historyEntries.id));
  const subjects = await db.select().from(historyEntrySubjects);
  return rows.map((row) => ({
    source: row.source,
    transactionId: row.transactionId,
    details: row.details,
    subjects: subjects
      .filter((subject) => subject.entryId === row.id)
      .map(({ subjectKind, subjectId }) => ({ subjectKind, subjectId })),
  }));
}

/** How many rows the data of the downloads has. */
async function dataCounts() {
  const [[tx], [parts], [sources], [held], [open]] = await Promise.all([
    db.select({ n: count() }).from(transactions),
    db.select({ n: count() }).from(transactionParts),
    db.select({ n: count() }).from(transactionBankSources),
    db.select({ n: count() }).from(bankHeldRecords),
    db.select({ n: count() }).from(bankHeldRecords).where(eq(bankHeldRecords.status, "open")),
  ]);
  return {
    transactions: tx.n,
    parts: parts.n,
    sources: sources.n,
    held: held.n,
    open: open.n,
  };
}

/**
 * A connected "bank 1" with both operations downloaded onto `account`, one of
 * them classified, and a change of the other waiting for a decision.
 */
async function downloaded(): Promise<{ account: AccountId; connection: BankConnectionId }> {
  const account = await insertAccount(db);
  const connection = await connect(account);
  expect(await sync(connection)).toMatchObject({ outcome: "succeeded", counts: { inserted: 2 } });
  const [first] = await db
    .select({ id: transactions.id, amountMinor: transactions.amountMinor })
    .from(transactions)
    .orderBy(asc(transactions.bookingDate))
    .limit(1);
  const category = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
  await db
    .insert(transactionParts)
    .values({ transactionId: first.id, categoryId: category, amountMinor: first.amountMinor });
  fake.replaceTransactions(
    "account-1",
    [SHOP, { ...RENT, amount: { currency: "PLN", amount: "1250.00" } }],
    true,
  );
  expect(await sync(connection)).toMatchObject({ outcome: "succeeded", counts: { newHeld: 1 } });
  return { account, connection };
}

/** A lock ID no download or removal took. */
const OTHER_LOCK = BankSyncRunIdSchema.parse("01900000-0000-7000-8000-000000000999");

describe("disconnectBank", () => {
  it("ends the session, deletes the connection and keeps every transaction and its trace", async () => {
    const { account, connection } = await downloaded();
    const before = await dataCounts();
    expect(before).toEqual({ transactions: 2, parts: 1, sources: 2, held: 1, open: 1 });
    const { sessionId } = await connectionRow(connection);

    expect(await disconnectBank(db, fake, connection, LATER)).toEqual({
      ok: true,
      status: "deleted",
      changed: true,
    });

    expect(fake.callsOf("deleteSession")).toHaveLength(1);
    expect((await fake.getSession(sessionId ?? "")).status).toBe("CLOSED");
    expect(await connectionRow(connection)).toMatchObject({
      status: "deleted",
      deletedAt: LATER,
      sessionId: null,
      syncRunId: null,
    });
    expect(await dataCounts()).toEqual(before);
    // The assignment stays, for the trace and the suggestions.
    expect(
      await db
        .select({ mapping: bankConnectionAccounts.mapping, accountId: bankConnectionAccounts.accountId })
        .from(bankConnectionAccounts)
        .where(eq(bankConnectionAccounts.connectionId, connection)),
    ).toEqual([{ mapping: "assigned", accountId: account }]);
    expect(await removedEntries()).toEqual([
      {
        source: "manual",
        transactionId: null,
        details: { connectionId: connection, consentRevoked: true, bankName: "bank 1", accountIds: [account] },
        subjects: [{ subjectKind: "account", subjectId: account }],
      },
    ]);
  });

  it("deletes the connection when the intermediary no longer has the session (404)", async () => {
    const account = await insertAccount(db);
    const connection = await connect(account);
    fake.failNext("deleteSession", { status: 404, code: "NOT_FOUND" });

    expect(await disconnectBank(db, fake, connection, LATER)).toEqual({
      ok: true,
      status: "deleted",
      changed: true,
    });
    expect(await connectionRow(connection)).toMatchObject({ status: "deleted", sessionId: null });
    expect(await removedEntries()).toEqual([
      expect.objectContaining({
        details: expect.objectContaining({ consentRevoked: true, bankName: "bank 1" }),
      }),
    ]);
  });

  it("deletes the connection when its session or consent already ended", async () => {
    const account = await insertAccount(db);
    const connection = await connect(account);
    fake.failNext("deleteSession", { status: 401, code: "EXPIRED_SESSION" });

    expect(await disconnectBank(db, fake, connection, LATER)).toEqual({
      ok: true,
      status: "deleted",
      changed: true,
    });
    expect(await connectionRow(connection)).toMatchObject({ status: "deleted", sessionId: null });
    expect(await removedEntries()).toHaveLength(1);
  });

  it("deletes a connection without a session without asking the intermediary", async () => {
    const account = await insertAccount(db);
    const connection = await connect(account);
    await db
      .update(bankConnections)
      .set({ sessionId: null, status: "reconnect_required" })
      .where(eq(bankConnections.id, connection));

    expect(await disconnectBank(db, fake, connection, LATER)).toMatchObject({
      ok: true,
      status: "deleted",
      changed: true,
    });
    expect(fake.callsOf("deleteSession")).toHaveLength(0);
  });

  it("keeps a connection whose consent was not revoked unused, and a retry deletes it", async () => {
    const { account, connection } = await downloaded();
    const before = await dataCounts();
    const { sessionId } = await connectionRow(connection);
    fake.failNext("deleteSession", { status: 503, code: "SERVICE_UNAVAILABLE" });

    expect(await disconnectBank(db, fake, connection, LATER)).toEqual({
      ok: true,
      status: "revocation_failed",
      changed: true,
      errorCode: "service_unavailable",
    });
    expect(await connectionRow(connection)).toMatchObject({
      status: "revocation_failed",
      sessionId,
      deletedAt: null,
      lastErrorCode: "service_unavailable",
    });
    expect(await removedEntries()).toEqual([
      {
        source: "manual",
        transactionId: null,
        details: { connectionId: connection, consentRevoked: false, accountIds: [account] },
        subjects: [{ subjectKind: "account", subjectId: account }],
      },
    ]);

    // Not downloaded while it waits for a retry.
    const calls = fake.calls.length;
    expect(await sync(connection, LATER)).toMatchObject({
      outcome: "failed",
      errorCode: "not_active",
    });
    expect(fake.calls).toHaveLength(calls);

    // A retry that fails again decides nothing.
    fake.failNext("deleteSession", { status: 429, code: "ASPSP_RATE_LIMIT_EXCEEDED" });
    expect(await disconnectBank(db, fake, connection, LATER)).toEqual({
      ok: true,
      status: "revocation_failed",
      changed: false,
      errorCode: "aspsp_rate_limit_exceeded",
    });
    expect(await connectionRow(connection)).toMatchObject({
      status: "revocation_failed",
      lastErrorCode: "aspsp_rate_limit_exceeded",
    });
    expect(await removedEntries()).toHaveLength(1);

    // A retry that gets through deletes it, with a second entry.
    expect(await disconnectBank(db, fake, connection, LATER)).toEqual({
      ok: true,
      status: "deleted",
      changed: true,
    });
    expect(await connectionRow(connection)).toMatchObject({
      status: "deleted",
      sessionId: null,
      deletedAt: LATER,
      lastErrorCode: null,
    });
    expect((await removedEntries()).map((entry) => entry.details)).toEqual([
      { connectionId: connection, consentRevoked: false, accountIds: [account] },
      { connectionId: connection, consentRevoked: true, bankName: "bank 1", accountIds: [account] },
    ]);
    expect(await dataCounts()).toEqual(before);
  });

  it("lists a deleted connection apart, with its transactions that still wait for a decision", async () => {
    const { connection } = await downloaded();
    await disconnectBank(db, fake, connection, LATER);

    expect(await listBankConnections(db, LATER)).toEqual([]);
    expect(await listDeletedBankConnections(db)).toEqual([
      { id: connection, aspspName: "bank 1", deletedAt: LATER, heldRecords: 1 },
    ]);
    expect(await getBankConnection(db, connection)).toMatchObject({
      id: connection,
      status: "deleted",
      deletedAt: LATER,
      accounts: [expect.objectContaining({ mapping: "assigned" })],
    });
  });

  it("does not download a deleted connection, nor counts it for attention", async () => {
    const account = await insertAccount(db);
    const connection = await connect(account);
    await disconnectBank(db, fake, connection, NOW);
    const calls = fake.calls.length;

    expect(await sync(connection, LATER)).toMatchObject({
      outcome: "failed",
      errorCode: "not_active",
      counts: { fetched: 0, inserted: 0 },
    });
    expect(fake.calls).toHaveLength(calls);
    expect(await db.select().from(bankSyncRuns)).toHaveLength(0);
    // Even past the end of its consent, a deleted connection needs no new sign-in.
    expect(await bankAttention(db, new Date("2027-01-01T00:00:00Z"))).toMatchObject({
      expiringConsents: 0,
      reconnectRequired: 0,
    });
  });

  it("refuses while a download holds the lock, without asking the intermediary or an entry", async () => {
    const account = await insertAccount(db);
    const connection = await connect(account);
    const lock = await acquireSyncLock(db, {
      connectionId: connection,
      trigger: "scheduled",
      psuHeadersSent: false,
      now: NOW,
    });
    expect(lock.ok).toBe(true);

    expect(await disconnectBank(db, fake, connection, NOW)).toEqual({
      ok: false,
      reason: "running",
    });
    // The write refuses too, without the lock of a removal: the lock it
    // names is not the one the connection holds.
    expect(lock.ok && lock.runId).not.toBe(OTHER_LOCK);
    expect(
      await recordDisconnect(db, {
        connectionId: connection,
        lockId: OTHER_LOCK,
        outcome: { status: "deleted" },
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "running" });
    expect(fake.callsOf("deleteSession")).toHaveLength(0);
    expect(await connectionRow(connection)).toMatchObject({ status: "active" });
    expect(await removedEntries()).toEqual([]);
  });

  it("holds the lock while the intermediary ends the session, so no download starts meanwhile", async () => {
    const account = await insertAccount(db);
    const connection = await connect(account);
    let duringRemoval: unknown;
    const endSession = fake.deleteSession.bind(fake);
    fake.deleteSession = async (sessionId) => {
      // A download asked for while the intermediary ends the session.
      duringRemoval = await syncConnection(db, fake, connection, {
        trigger: "manual",
        psuHeaders: null,
        now: NOW,
      });
      await endSession(sessionId);
    };

    expect(await disconnectBank(db, fake, connection, NOW)).toMatchObject({
      ok: true,
      status: "deleted",
    });
    expect(duringRemoval).toMatchObject({ outcome: "skipped-running" });
    expect(await connectionRow(connection)).toMatchObject({
      status: "deleted",
      syncRunId: null,
      syncStartedAt: null,
    });
    expect(await db.select().from(bankSyncRuns)).toEqual([]);
  });

  it("takes the lock of a download that died and ends its run", async () => {
    const account = await insertAccount(db);
    const connection = await connect(account);
    const lock = await acquireSyncLock(db, {
      connectionId: connection,
      trigger: "scheduled",
      psuHeadersSent: false,
      now: NOW,
    });
    if (!lock.ok) {
      throw new Error("The lock was not taken.");
    }

    const late = new Date(NOW.getTime() + 31 * 60_000);
    expect(await disconnectBank(db, fake, connection, late)).toMatchObject({
      ok: true,
      status: "deleted",
      changed: true,
    });
    const [run] = await db.select().from(bankSyncRuns).where(eq(bankSyncRuns.id, lock.runId));
    expect(run).toMatchObject({ outcome: "failed", errorCode: "lock_lost" });
  });

  it("refuses a connection that is not there or already deleted", async () => {
    const account = await insertAccount(db);
    const connection = await connect(account);
    await disconnectBank(db, fake, connection, NOW);

    expect(await disconnectBank(db, fake, connection, LATER)).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(
      await disconnectBank(db, fake, "01900000-0000-7000-8000-000000000999" as BankConnectionId, NOW),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(fake.callsOf("deleteSession")).toHaveLength(1);
    expect(await removedEntries()).toHaveLength(1);
  });

  it("lets the same bank be connected again, and the same operations are not inserted twice", async () => {
    const { account, connection } = await downloaded();
    await disconnectBank(db, fake, connection, LATER);
    const before = await dataCounts();

    const again = await connect(account);
    expect(again).not.toBe(connection);
    const result = await sync(again, LATER);
    expect(result).toMatchObject({
      outcome: "succeeded",
      counts: { fetched: 2, inserted: 0, alreadyPresent: 1, alreadyDecided: 0, held: 1, newHeld: 0 },
    });
    expect(result.insertedTransactionIds).toEqual([]);
    expect(await dataCounts()).toEqual(before);
  });
});
