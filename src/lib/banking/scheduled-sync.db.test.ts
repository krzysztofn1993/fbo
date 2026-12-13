import { asc } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type FakeBank,
  type FakeBankData,
  FakeBankProvider,
  fakeTransaction,
} from "@/lib/banking/fake-provider";
import { listBankConnections } from "@/lib/banking/queries";
import { runScheduledHour, runScheduledSync } from "@/lib/banking/scheduled-sync";
import {
  bankConnectionAccounts,
  bankConnections,
  bankSyncRuns,
  categorySuggestions,
  historyEntries,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type { AccountId, BankConnectionId } from "@/lib/ids";
import { containsPattern } from "@/lib/rules/pattern";
import { createRule } from "@/lib/rules/rule-write";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 3 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** 8:00 in Poland on 2026-05-04, an hour of the automatic downloads. */
const NOW = new Date("2026-05-04T06:00:00Z");

/** "bank n" with one account in PLN and one booked transaction, in the session `session-n`. */
function fakeBank(n: number): FakeBank {
  return {
    name: `bank ${n}`,
    country: "PL",
    maximumConsentValiditySeconds: 180 * 86_400,
    requiredPsuHeaders: ["psu-ip-address", "psu-user-agent"],
    psuTypes: ["personal"],
    beta: false,
    accounts: [
      {
        identificationHash: `account-${n}`,
        name: `konto ${n}`,
        accountNumber: `TEST 0000 0000 0000 000${n}`,
        currency: "PLN",
        usage: "private",
        transactions: [
          fakeTransaction({
            entryReference: `entry-${n}`,
            amount: { currency: "PLN", amount: `${n}0.00` },
            bookingDate: "2026-05-01",
            remittanceInformation: [`zakupy ${n}`],
          }),
        ],
        balances: [],
      },
    ],
  };
}

/** Banks 1 to `count`, each signed in. */
function bankData(count: number): FakeBankData {
  const numbers = Array.from({ length: count }, (_, index) => index + 1);
  return {
    banks: numbers.map(fakeBank),
    sessions: numbers.map((n) => ({
      sessionId: `session-${n}`,
      bank: `bank ${n}`,
      country: "PL",
      validUntil: "2026-10-31T10:00:00Z",
      accountUids: { [`account-${n}`]: `uid-${n}` },
    })),
  };
}

/**
 * A connection to "bank n" in `status`, with its account assigned to a new
 * account of the app.
 */
async function insertConnection(
  n: number,
  status: (typeof bankConnections.$inferInsert)["status"] = "active",
): Promise<{ connection: BankConnectionId; account: AccountId }> {
  const account = await insertAccount(db, { name: `konto ${n}` });
  const [row] = await db
    .insert(bankConnections)
    .values({
      provider: "enable_banking",
      aspspName: `bank ${n}`,
      aspspCountry: "PL",
      psuType: "personal",
      requiredPsuHeaders: ["psu-ip-address", "psu-user-agent"],
      sessionId: `session-${n}`,
      status,
      consentValidUntil: new Date("2026-10-31T10:00:00Z"),
      authorizedAt: new Date("2026-03-01T10:00:00Z"),
      ...(status === "deleted" ? { deletedAt: new Date("2026-04-01T10:00:00Z") } : {}),
    })
    .returning({ id: bankConnections.id });
  await db.insert(bankConnectionAccounts).values({
    connectionId: row.id,
    identificationHash: `account-${n}`,
    providerAccountUid: `uid-${n}`,
    name: `konto ${n}`,
    currency: "PLN",
    usage: "private",
    mapping: "assigned",
    accountId: account,
  });
  return { connection: row.id, account };
}

async function runRows() {
  return db
    .select({
      connectionId: bankSyncRuns.connectionId,
      trigger: bankSyncRuns.trigger,
      outcome: bankSyncRuns.outcome,
      psuHeadersSent: bankSyncRuns.psuHeadersSent,
      errorCode: bankSyncRuns.errorCode,
    })
    .from(bankSyncRuns)
    .orderBy(asc(bankSyncRuns.id));
}

async function transactionAccounts() {
  const rows = await db
    .select({ accountId: transactions.accountId, origin: transactions.origin })
    .from(transactions)
    .orderBy(asc(transactions.id));
  return rows;
}

describe("runScheduledSync", () => {
  it("downloads only the active connections", async () => {
    const active = await insertConnection(1);
    await insertConnection(2, "reconnect_required");
    await insertConnection(3, "revocation_failed");
    await insertConnection(4, "deleted");
    const provider = new FakeBankProvider(bankData(4), { now: () => NOW });

    const items = await runScheduledSync(db, provider, () => NOW);

    expect(items.map((item) => [item.connectionId, item.result.outcome])).toEqual([
      [active.connection, "succeeded"],
    ]);
    expect(provider.callsOf("listTransactions").map((call) => call.accountUid)).toEqual(["uid-1"]);
    expect((await runRows()).map((row) => row.connectionId)).toEqual([active.connection]);
    expect(await transactionAccounts()).toEqual([
      { accountId: active.account, origin: "bank" },
    ]);
  });

  it("sends the bank none of the headers about the user present", async () => {
    await insertConnection(1);
    await insertConnection(2);
    const provider = new FakeBankProvider(bankData(2), { now: () => NOW });

    const items = await runScheduledSync(db, provider, () => NOW);

    expect(items.map((item) => item.result.psuHeadersSent)).toEqual([false, false]);
    expect(provider.callsOf("listTransactions")).toHaveLength(2);
    for (const call of provider.calls) {
      expect(call.psuHeaders).toBeUndefined();
    }
    expect((await runRows()).map((row) => row.psuHeadersSent)).toEqual([false, false]);
  });

  it("goes on with the next connections after a 429 and does not try again", async () => {
    const first = await insertConnection(1);
    const second = await insertConnection(2);
    const provider = new FakeBankProvider(bankData(2), { now: () => NOW });
    provider.failNext("listTransactions", { status: 429, code: "ASPSP_RATE_LIMIT_EXCEEDED" });

    const items = await runScheduledSync(db, provider, () => NOW);

    expect(items.map((item) => [item.connectionId, item.result.outcome, item.result.errorCode])).toEqual([
      [first.connection, "rate_limited", "aspsp_rate_limit_exceeded"],
      [second.connection, "succeeded", undefined],
    ]);
    expect(items.every((item) => item.error === undefined)).toBe(true);
    // One call for each account: the refused one is not asked again.
    expect(provider.callsOf("listTransactions").map((call) => call.accountUid)).toEqual([
      "uid-1",
      "uid-2",
    ]);
    expect(await runRows()).toEqual([
      expect.objectContaining({
        connectionId: first.connection,
        outcome: "rate_limited",
        errorCode: "aspsp_rate_limit_exceeded",
      }),
      expect.objectContaining({ connectionId: second.connection, outcome: "succeeded" }),
    ]);
    expect(await transactionAccounts()).toEqual([
      { accountId: second.account, origin: "bank" },
    ]);
    // The refused connection stays active, for the next hour.
    const statuses = await db
      .select({ status: bankConnections.status })
      .from(bankConnections)
      .orderBy(asc(bankConnections.id));
    expect(statuses.map((row) => row.status)).toEqual(["active", "active"]);
  });

  it("records the trigger `scheduled` in the run and in the entry, whose source is `bank`", async () => {
    const { connection, account } = await insertConnection(1);
    const provider = new FakeBankProvider(bankData(1), { now: () => NOW });

    await runScheduledSync(db, provider, () => NOW);

    expect(await runRows()).toEqual([
      {
        connectionId: connection,
        trigger: "scheduled",
        outcome: "succeeded",
        psuHeadersSent: false,
        errorCode: null,
      },
    ]);
    const entries = await db.select().from(historyEntries);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: "bank_sync_completed",
      source: "bank",
      details: expect.objectContaining({ trigger: "scheduled", inserted: 1 }),
    });
    expect(await transactionAccounts()).toEqual([{ accountId: account, origin: "bank" }]);
  });

  it("starts each download at its own time, not at the start of the run", async () => {
    await insertConnection(1);
    await insertConnection(2);
    const provider = new FakeBankProvider(bankData(2), { now: () => NOW });
    let minutes = 0;

    await runScheduledSync(db, provider, () => new Date(NOW.getTime() + 18 * 60_000 * minutes++));

    const started = await db
      .select({ startedAt: bankSyncRuns.startedAt })
      .from(bankSyncRuns)
      .orderBy(asc(bankSyncRuns.startedAt));
    expect(started.map((row) => row.startedAt.getTime() - NOW.getTime())).toEqual([0, 18 * 60_000]);
  });

  it("does nothing without an active connection", async () => {
    await insertConnection(1, "reconnect_required");
    const provider = new FakeBankProvider(bankData(1), { now: () => NOW });

    expect(await runScheduledSync(db, provider, () => NOW)).toEqual([]);
    expect(provider.calls).toEqual([]);
    expect(await runRows()).toEqual([]);
  });
});

describe("runScheduledHour", () => {
  /** The rule "opis zawiera „zakupy”" into a new expense category. */
  async function addShopRule(): Promise<void> {
    const categoryId = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const rule = await createRule(db, {
      pattern: containsPattern("zakupy"),
      categoryId,
      label: null,
      reportingClass: "standard",
      priority: 100,
      direction: null,
      accountId: null,
    });
    if (!rule.ok) {
      throw new Error(`The rule was refused: ${rule.reason}`);
    }
  }

  it("runs the suggestions once after the downloads of every connection", async () => {
    await insertConnection(1);
    await insertConnection(2);
    await addShopRule();
    const provider = new FakeBankProvider(bankData(2), { now: () => NOW });

    const hour = await runScheduledHour(db, provider, () => NOW);

    expect(hour.items.map((item) => item.result.outcome)).toEqual(["succeeded", "succeeded"]);
    expect(hour.suggestions).toMatchObject({ created: 2, conflicts: 0 });
    const suggested = await db
      .select({ transactionId: categorySuggestions.transactionId })
      .from(categorySuggestions)
      .orderBy(asc(categorySuggestions.transactionId));
    const inserted = hour.items.flatMap((item) => item.result.insertedTransactionIds).sort();
    expect(suggested.map((row) => row.transactionId)).toEqual(inserted);
  });

  it("leaves the downloads as they were when the suggestions fail", async () => {
    const { account } = await insertConnection(1);
    await addShopRule();
    const provider = new FakeBankProvider(bankData(1), { now: () => NOW });
    await pool.query(
      "CREATE FUNCTION scheduled_suggestions_fail_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'made-up failure'; END $$",
    );
    await pool.query(
      "CREATE TRIGGER scheduled_suggestions_fail_test BEFORE INSERT ON category_suggestions FOR EACH ROW EXECUTE FUNCTION scheduled_suggestions_fail_test()",
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const hour = await runScheduledHour(db, provider, () => NOW);

      expect(hour.suggestions).toEqual({ failed: true, code: "P0001" });
      expect(hour.items.map((item) => [item.result.outcome, item.error])).toEqual([
        ["succeeded", undefined],
      ]);
      expect((await runRows()).map((row) => row.outcome)).toEqual(["succeeded"]);
      expect(await transactionAccounts()).toEqual([{ accountId: account, origin: "bank" }]);
    } finally {
      vi.restoreAllMocks();
      await pool.query("DROP TRIGGER scheduled_suggestions_fail_test ON category_suggestions");
      await pool.query("DROP FUNCTION scheduled_suggestions_fail_test()");
    }
  });
});

describe("listBankConnections: the next automatic download", () => {
  it("is the next hour of the downloads for an active connection, none for another", async () => {
    const active = await insertConnection(1);
    const reconnect = await insertConnection(2, "reconnect_required");
    const failed = await insertConnection(3, "revocation_failed");

    const listed = await listBankConnections(db, NOW);

    expect(listed.map((item) => [item.id, item.nextSyncAt?.toISOString() ?? null])).toEqual([
      // 8:00 is not after 8:00: the next one is 15:30.
      [active.connection, "2026-05-04T13:30:00.000Z"],
      [reconnect.connection, null],
      [failed.connection, null],
    ]);
  });
});
