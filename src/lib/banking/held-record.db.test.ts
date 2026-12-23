import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { entryHash } from "@/lib/banking/entries";
import {
  type FakeBankAccount,
  type FakeBankData,
  FakeBankProvider,
  fakeTransaction,
} from "@/lib/banking/fake-provider";
import { resolveHeldRecord, type ResolveHeldRecordInput } from "@/lib/banking/held-record-write";
import type { BankTransaction, ListTransactionsOptions } from "@/lib/banking/provider";
import { syncConnection } from "@/lib/banking/sync";
import {
  bankConnectionAccounts,
  bankConnections,
  bankHeldRecords,
  fixedPlanDismissedCandidates,
  fixedPlanMatches,
  historyEntries,
  historyEntrySubjects,
  legacyTransactionSources,
  transactionBankSources,
  transactionParts,
  transactions,
  transactionTags,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertPerson, insertRootCategory, insertTag } from "@/lib/db/test-rows";
import {
  type AccountId,
  type BankConnectionId,
  type BankHeldRecordId,
  BankHeldRecordIdSchema,
  type CategoryId,
  type TransactionId,
} from "@/lib/ids";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { classificationState } from "@/lib/transactions/classification-state";
import { deleteManualTransaction } from "@/lib/transactions/manual-write";
import { createFixedItem } from "@/lib/fixed-plan/fixed-item-write";
import { confirmMatch } from "@/lib/fixed-plan/match-write";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 3 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** 12:00 in Poland on 2026-05-04: today for the range of a download. */
const NOW = new Date("2026-05-04T10:00:00Z");
const LATER = new Date("2026-05-05T10:00:00Z");
const SESSION = "fake-session-1";
const UID = "fake-account-uid-1";

/** A fake bank that gives the whole history of its account whatever first day is asked for. */
class WholeHistoryProvider extends FakeBankProvider {
  override async listTransactions(
    accountUid: string,
    options: ListTransactionsOptions = {},
  ): Promise<BankTransaction[]> {
    return super.listTransactions(accountUid, { ...options, dateFrom: undefined });
  }
}

/** The account of "bank 1" with `transactions` in a fake bank, the same object across downloads. */
function fakeBank(transactions: BankTransaction[]): {
  provider: WholeHistoryProvider;
  account: FakeBankAccount;
} {
  const account: FakeBankAccount = {
    identificationHash: "account-1",
    name: "konto 1",
    accountNumber: "TEST 0000 0000 0000 0001",
    currency: "PLN",
    usage: "private",
    transactions,
    balances: [],
  };
  const data: FakeBankData = {
    banks: [
      {
        name: "bank 1",
        country: "PL",
        maximumConsentValiditySeconds: 180 * 86_400,
        requiredPsuHeaders: [],
        psuTypes: ["personal"],
        beta: false,
        accounts: [account],
      },
    ],
    sessions: [
      {
        sessionId: SESSION,
        bank: "bank 1",
        country: "PL",
        validUntil: "2026-10-31T10:00:00Z",
        accountUids: { "account-1": UID },
      },
    ],
  };
  return { provider: new WholeHistoryProvider(data, { now: () => NOW }), account };
}

/** A connection to "bank 1" with its one account of the bank assigned to a new account of the app. */
async function setUp(): Promise<{ account: AccountId; connection: BankConnectionId }> {
  const account = await insertAccount(db);
  const [connection] = await db
    .insert(bankConnections)
    .values({
      provider: "enable_banking",
      aspspName: "bank 1",
      aspspCountry: "PL",
      psuType: "personal",
      requiredPsuHeaders: [],
      sessionId: SESSION,
      status: "active",
      consentValidUntil: new Date("2026-10-31T10:00:00Z"),
      authorizedAt: new Date("2026-03-01T10:00:00Z"),
    })
    .returning({ id: bankConnections.id });
  await db.insert(bankConnectionAccounts).values({
    connectionId: connection.id,
    identificationHash: "account-1",
    providerAccountUid: UID,
    name: "konto 1",
    currency: "PLN",
    usage: "private",
    mapping: "assigned",
    accountId: account,
  });
  return { account, connection: connection.id };
}

function download(provider: FakeBankProvider, connection: BankConnectionId) {
  return syncConnection(db, provider, connection, { trigger: "manual", psuHeaders: null, now: NOW });
}

async function category(): Promise<CategoryId> {
  return insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
}

/** A transaction moved over from the old version as downloaded from "bank 1", with an approved part. */
async function insertMigrated(
  accountId: AccountId,
  reference: string,
  values: { bookingDate: string; amountMinor: bigint; description: string },
  categoryId?: CategoryId,
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, origin: "legacy_migration", ...values })
    .returning({ id: transactions.id });
  await db.insert(legacyTransactionSources).values({
    transactionId: row.id,
    sourceKind: "bank_api",
    bankName: "bank 1",
    bankRecordIdHash: entryHash(reference),
  });
  if (categoryId !== undefined) {
    await db.insert(transactionParts).values({
      transactionId: row.id,
      categoryId,
      amountMinor: values.amountMinor,
      approved: true,
    });
  }
  return row.id;
}

async function version(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

async function heldRows() {
  return db.select().from(bankHeldRecords).orderBy(asc(bankHeldRecords.id));
}

async function openHeld(): Promise<typeof bankHeldRecords.$inferSelect> {
  const open = (await heldRows()).filter((row) => row.status === "open");
  expect(open).toHaveLength(1);
  return open[0];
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
    subjects: subjects
      .filter((subject) => subject.entryId === row.id)
      .map(({ subjectKind, subjectId }) => ({ subjectKind, subjectId })),
  }));
}

/** The entries of decisions, without those of the downloads. */
async function decisionEntries() {
  return (await entries()).filter((entry) => entry.kind !== "bank_sync_completed");
}

function decide(
  heldRecordId: BankHeldRecordId,
  decision: ResolveHeldRecordInput["decision"],
  fields: Partial<ResolveHeldRecordInput> = {},
) {
  return resolveHeldRecord(db, { heldRecordId, decision, now: LATER, ...fields });
}

/** An outflow of the bank with its description "zakupy 1". */
function shop(fields: Partial<BankTransaction> = {}): BankTransaction {
  return fakeTransaction({
    entryReference: "entry-1",
    amount: { currency: "PLN", amount: "125.00" },
    bookingDate: "2026-04-01",
    remittanceInformation: ["zakupy 1"],
    ...fields,
  });
}

/**
 * A known entry moved over from the old version (booked 2026-03-30, -120,00,
 * with an approved part) that the bank now gives booked 2026-04-01 at -125,00:
 * held as `changed`.
 */
async function changedSetUp() {
  const { account, connection } = await setUp();
  const categoryId = await category();
  const known = await insertMigrated(
    account,
    "entry-1",
    { bookingDate: "2026-03-30", amountMinor: -12000n, description: "zakupy 1" },
    categoryId,
  );
  const bank = fakeBank([shop()]);
  expect((await download(bank.provider, connection)).counts).toMatchObject({ held: 1 });
  const held = await openHeld();
  expect(held).toMatchObject({ reason: "changed", existingTransactionId: known });
  return { account, connection, known, bank, held };
}

/**
 * An unknown entry booked 2026-04-05, before the last migrated operation of
 * the account (2026-04-10): held as `uncertain`.
 */
async function uncertainSetUp() {
  const { account, connection } = await setUp();
  await insertMigrated(account, "old-1", {
    bookingDate: "2026-04-10",
    amountMinor: -500n,
    description: "zakupy 0",
  });
  const bank = fakeBank([
    shop({ entryReference: "entry-2", bookingDate: "2026-04-05", amount: { currency: "PLN", amount: "33.00" } }),
  ]);
  expect((await download(bank.provider, connection)).counts).toMatchObject({ held: 1 });
  const held = await openHeld();
  expect(held).toMatchObject({ reason: "uncertain", existingTransactionId: null });
  return { account, connection, bank, held };
}

/**
 * A transaction added by hand on 2026-04-20 at -42,50, with a comment, a
 * person and a scope set by hand and an approved part, and an unknown entry of
 * the bank booked a day later at the same amount: held as `manual_match`.
 */
async function manualSetUp(bankBooked = "2026-04-21", manualBooked = "2026-04-20") {
  const { account, connection } = await setUp();
  const categoryId = await category();
  const person = await insertPerson(db, "osoba A");
  const [manual] = await db
    .insert(transactions)
    .values({
      accountId: account,
      bookingDate: manualBooked,
      amountMinor: -4250n,
      description: "ręczna",
      comment: "komentarz 1",
      personOverrideId: person,
      reportingScopeOverride: "business",
      origin: "manual",
    })
    .returning({ id: transactions.id });
  await db.insert(transactionParts).values({
    transactionId: manual.id,
    categoryId,
    amountMinor: -4250n,
    label: null,
    reportingClass: "business_tax",
    approved: true,
  });
  const bank = fakeBank([
    shop({ entryReference: "entry-3", bookingDate: bankBooked, amount: { currency: "PLN", amount: "42.50" } }),
  ]);
  expect((await download(bank.provider, connection)).counts).toMatchObject({ held: 1 });
  const held = await openHeld();
  expect(held).toMatchObject({ reason: "manual_match", existingTransactionId: manual.id });
  return { account, connection, bank, held, manual: manual.id, categoryId, person };
}

describe("resolveHeldRecord: a transaction the bank changed", () => {
  it("takes the change into the known transaction, which needs review again", async () => {
    const { account, connection, known, bank, held } = await changedSetUp();
    const before = await version(known);

    expect(await decide(held.id, "apply")).toEqual({
      ok: true,
      transactionId: known,
      monthChange: { from: "2026-03", to: "2026-04" },
      backToReview: true,
    });
    const [row] = await db.select().from(transactions).where(eq(transactions.id, known));
    expect(row).toMatchObject({
      bookingDate: "2026-04-01",
      amountMinor: -12500n,
      description: "zakupy 1",
      origin: "legacy_migration",
    });
    expect(await version(known)).not.toBe(before);
    const parts = await db
      .select()
      .from(transactionParts)
      .where(eq(transactionParts.transactionId, known));
    expect(classificationState(row.amountMinor, parts)).toBe("needs_review");
    expect((await heldRows())[0]).toMatchObject({ status: "accepted", decidedAt: LATER });
    expect(await decisionEntries()).toEqual([
      {
        kind: "bank_record_resolved",
        source: "manual",
        transactionId: known,
        batchId: null,
        details: {
          heldRecordId: held.id,
          reason: "changed",
          decision: "apply",
          accountId: account,
          change: {
            before: { bookingDate: "2026-03-30", amountMinor: "-12000" },
            after: { bookingDate: "2026-04-01", amountMinor: "-12500" },
            descriptionChanged: false,
            counterpartyChanged: false,
          },
        },
        subjects: [{ subjectKind: "account", subjectId: account }],
      },
    ]);

    // The next download finds the transaction as the bank gives it.
    const next = await download(bank.provider, connection);
    expect(next.counts).toMatchObject({ alreadyPresent: 1, held: 0, newHeld: 0 });
  });

  it("keeps the known transaction, and asks again only for a newer version", async () => {
    const { account, connection, known, bank, held } = await changedSetUp();
    const before = await version(known);

    expect(await decide(held.id, "keep")).toEqual({ ok: true, transactionId: known });
    expect(await version(known)).toBe(before);
    expect((await heldRows())[0]).toMatchObject({ status: "rejected", decidedAt: LATER });
    expect(await decisionEntries()).toEqual([
      expect.objectContaining({
        kind: "bank_record_resolved",
        transactionId: known,
        details: { heldRecordId: held.id, reason: "changed", decision: "keep", accountId: account },
      }),
    ]);

    // The same version is decided.
    const again = await download(bank.provider, connection);
    expect(again.counts).toMatchObject({ alreadyDecided: 1, held: 0, newHeld: 0 });
    expect(await heldRows()).toHaveLength(1);

    // A newer version waits in a new row.
    bank.account.transactions = [shop({ amount: { currency: "PLN", amount: "130.00" } })];
    const newer = await download(bank.provider, connection);
    expect(newer.counts).toMatchObject({ held: 1, newHeld: 1 });
    const rows = await heldRows();
    expect(rows.map((row) => row.status)).toEqual(["rejected", "open"]);
    expect(rows[1].amountMinor).toBe(-13000n);
  });
});

describe("resolveHeldRecord: an uncertain transaction", () => {
  it("adds it as a new transaction of the bank, known from then on", async () => {
    const { account, connection, bank, held } = await uncertainSetUp();

    const result = await decide(held.id, "add");
    expect(result).toMatchObject({ ok: true });
    const transactionId = result.ok ? result.transactionId : undefined;
    expect(transactionId).toBeDefined();
    const [row] = await db
      .select()
      .from(transactions)
      .where(eq(transactions.id, transactionId as TransactionId));
    expect(row).toMatchObject({
      accountId: account,
      bookingDate: "2026-04-05",
      amountMinor: -3300n,
      description: "zakupy 1",
      origin: "bank",
      comment: null,
      personOverrideId: null,
    });
    expect(await db.select().from(transactionBankSources)).toEqual([
      expect.objectContaining({
        transactionId,
        dedupeAccountId: account,
        connectionId: connection,
        firstSyncRunId: held.firstSeenRunId,
        entryHash: entryHash("entry-2"),
      }),
    ]);
    expect((await heldRows())[0]).toMatchObject({ status: "accepted" });
    expect(await decisionEntries()).toEqual([
      expect.objectContaining({
        kind: "bank_record_resolved",
        transactionId,
        details: { heldRecordId: held.id, reason: "uncertain", decision: "add", accountId: account },
      }),
    ]);

    const next = await download(bank.provider, connection);
    expect(next.counts).toMatchObject({ alreadyPresent: 1, held: 0, inserted: 0 });
  });

  it("skips it as a duplicate, and the same version does not wait again", async () => {
    const { account, connection, bank, held } = await uncertainSetUp();
    const count = (await db.select().from(transactions)).length;

    expect(await decide(held.id, "skip")).toEqual({ ok: true });
    expect(await db.select().from(transactions)).toHaveLength(count);
    expect((await heldRows())[0]).toMatchObject({ status: "rejected" });
    expect(await decisionEntries()).toEqual([
      expect.objectContaining({
        kind: "bank_record_resolved",
        transactionId: null,
        details: { heldRecordId: held.id, reason: "uncertain", decision: "skip", accountId: account },
      }),
    ]);

    const next = await download(bank.provider, connection);
    expect(next.counts).toMatchObject({ alreadyDecided: 1, held: 0, inserted: 0 });
  });
});

describe("resolveHeldRecord: a transaction like one added by hand", () => {
  it("adds it next to the one added by hand", async () => {
    const { held, manual } = await manualSetUp();

    const result = await decide(held.id, "add");
    expect(result).toMatchObject({ ok: true });
    expect(await db.select().from(transactions)).toHaveLength(2);
    expect(await db.select().from(transactions).where(eq(transactions.id, manual))).toHaveLength(1);
    expect(await decisionEntries()).toEqual([
      expect.objectContaining({
        kind: "bank_record_resolved",
        transactionId: result.ok ? result.transactionId : null,
        details: expect.objectContaining({ reason: "manual_match", decision: "add" }),
      }),
    ]);
  });

  it("skips it, with the entry about the one added by hand", async () => {
    const { connection, bank, held, manual } = await manualSetUp();

    expect(await decide(held.id, "skip")).toEqual({ ok: true, transactionId: manual });
    expect(await decisionEntries()).toEqual([
      expect.objectContaining({
        kind: "bank_record_resolved",
        transactionId: manual,
        details: expect.objectContaining({ reason: "manual_match", decision: "skip" }),
      }),
    ]);
    const next = await download(bank.provider, connection);
    expect(next.counts).toMatchObject({ alreadyDecided: 1, held: 0, inserted: 0 });
  });

  it("replaces the one added by hand, which goes with its entry in the same batch", async () => {
    const { account, connection, bank, held, manual, categoryId, person } = await manualSetUp();

    const result = await decide(held.id, "replace", { expectedVersion: await version(manual) });
    expect(result).toMatchObject({ ok: true });
    expect(result).not.toHaveProperty("monthChange");
    const transactionId = (result.ok ? result.transactionId : undefined) as TransactionId;

    expect(await db.select().from(transactions).where(eq(transactions.id, manual))).toEqual([]);
    const all = await db.select().from(transactions);
    expect(all).toEqual([
      expect.objectContaining({
        id: transactionId,
        accountId: account,
        bookingDate: "2026-04-21",
        amountMinor: -4250n,
        description: "zakupy 1",
        origin: "bank",
        comment: "komentarz 1",
        personOverrideId: person,
        reportingScopeOverride: "business",
      }),
    ]);
    const parts = await db
      .select({
        categoryId: transactionParts.categoryId,
        amountMinor: transactionParts.amountMinor,
        label: transactionParts.label,
        reportingClass: transactionParts.reportingClass,
        approved: transactionParts.approved,
      })
      .from(transactionParts)
      .where(eq(transactionParts.transactionId, transactionId));
    const part = {
      categoryId,
      amountMinor: -4250n,
      label: null,
      reportingClass: "business_tax",
      approved: true,
    };
    expect(parts).toEqual([part]);
    expect(classificationState(-4250n, parts)).toBe("approved");
    expect(await db.select().from(transactionBankSources)).toEqual([
      expect.objectContaining({ transactionId, entryHash: entryHash("entry-3") }),
    ]);
    expect((await heldRows())[0]).toMatchObject({ status: "accepted" });

    const recorded = await decisionEntries();
    const partJson = { ...part, amountMinor: "-4250" };
    expect(recorded).toEqual([
      {
        kind: "bank_record_resolved",
        source: "manual",
        transactionId,
        batchId: expect.any(String),
        details: {
          heldRecordId: held.id,
          reason: "manual_match",
          decision: "replace",
          accountId: account,
          replacedTransactionId: manual,
          parts: { before: [], after: [partJson] },
        },
        subjects: [{ subjectKind: "account", subjectId: account }],
      },
      {
        kind: "transaction_deleted",
        source: "manual",
        transactionId: manual,
        batchId: recorded[0].batchId,
        details: {
          accountId: account,
          bookingDate: "2026-04-20",
          amountMinor: "-4250",
          currency: "PLN",
          parts: [partJson],
        },
        subjects: [{ subjectKind: "account", subjectId: account }],
      },
    ]);

    const next = await download(bank.provider, connection);
    expect(next.counts).toMatchObject({ alreadyPresent: 1, held: 0, inserted: 0 });
  });

  it("moves the match of a fixed item the one added by hand paid to its copy, with an entry about the copy", async () => {
    const { account, held, manual, categoryId } = await manualSetUp();
    const created = await createFixedItem(
      db,
      {
        name: "Pozycja 1",
        direction: "expense",
        currency: "PLN",
        schedule: { frequency: "monthly", interval: 1, startDate: "2026-04-20", endDate: null },
        note: null,
        terms: {
          amountMinor: 4250n,
          categoryId,
          label: null,
          reportingClass: "standard",
          accountId: account,
        },
      },
      new Date("2026-04-01T10:00:00Z"),
    );
    if (!created.ok) {
      throw new Error("The item was not created.");
    }
    const itemId = created.itemId;
    expect(
      await confirmMatch(db, { itemId, dueDate: "2026-04-20", transactionId: manual }),
    ).toEqual({ ok: true });
    // A candidacy turned down moves too.
    await db.insert(fixedPlanDismissedCandidates).values({
      itemId,
      dueDate: "2026-04-20",
      transactionId: manual,
    });
    const before = (await decisionEntries()).length;

    const result = await decide(held.id, "replace", { expectedVersion: await version(manual) });
    expect(result).toMatchObject({ ok: true });
    const copy = (result.ok ? result.transactionId : undefined) as TransactionId;

    expect(
      await db
        .select({ itemId: fixedPlanMatches.itemId, transactionId: fixedPlanMatches.transactionId })
        .from(fixedPlanMatches),
    ).toEqual([{ itemId, transactionId: copy }]);
    expect(
      await db
        .select({ transactionId: fixedPlanDismissedCandidates.transactionId })
        .from(fixedPlanDismissedCandidates),
    ).toEqual([{ transactionId: copy }]);
    const recorded = (await decisionEntries()).slice(before);
    expect(recorded.map((entry) => [entry.kind, entry.transactionId])).toEqual([
      ["bank_record_resolved", copy],
      ["transaction_deleted", manual],
      ["fixed_occurrence_matched", copy],
    ]);
    expect(new Set(recorded.map((entry) => entry.batchId)).size).toBe(1);
    expect(recorded[1].details).not.toHaveProperty("fixedPlanMatch");
    expect(recorded[2].details).toEqual({
      itemId,
      dueDate: "2026-04-20",
      currency: "PLN",
      resolved: { amountMinor: "4250", categoryId, label: null, reportingClass: "standard" },
    });
  });

  it("moves the tags of the one added by hand to its copy, with an entry about the copy", async () => {
    const { held, manual } = await manualSetUp();
    const first = await insertTag(db, "wyjazd A");
    const second = await insertTag(db, "remont", "tag_2");
    await insertTag(db, "bez transakcji", "tag_3");
    await db.insert(transactionTags).values([
      { transactionId: manual, tagId: second },
      { transactionId: manual, tagId: first },
    ]);
    const before = (await decisionEntries()).length;

    const result = await decide(held.id, "replace", { expectedVersion: await version(manual) });
    expect(result).toMatchObject({ ok: true });
    const copy = (result.ok ? result.transactionId : undefined) as TransactionId;

    expect(
      await db
        .select({ transactionId: transactionTags.transactionId, tagId: transactionTags.tagId })
        .from(transactionTags)
        .orderBy(asc(transactionTags.tagId)),
    ).toEqual([
      { transactionId: copy, tagId: first },
      { transactionId: copy, tagId: second },
    ]);
    const recorded = (await decisionEntries()).slice(before);
    expect(recorded.map((entry) => [entry.kind, entry.transactionId])).toEqual([
      ["bank_record_resolved", copy],
      ["transaction_deleted", manual],
      ["transaction_tags_changed", copy],
    ]);
    expect(recorded[0].batchId).not.toBeNull();
    expect(new Set(recorded.map((entry) => entry.batchId)).size).toBe(1);
    // The deletion took no tag: the copy has them.
    expect(recorded[1].details).not.toHaveProperty("tagIds");
    expect(recorded[2].details).toEqual({ added: [first, second], removed: [] });
  });

  it("leaves no entry about tags when the one added by hand had none", async () => {
    const { held, manual } = await manualSetUp();
    const before = (await decisionEntries()).length;
    expect(
      await decide(held.id, "replace", { expectedVersion: await version(manual) }),
    ).toMatchObject({ ok: true });
    expect((await decisionEntries()).slice(before).map((entry) => entry.kind)).toEqual([
      "bank_record_resolved",
      "transaction_deleted",
    ]);
  });

  it("says when the transaction of the bank is booked in another month", async () => {
    const { held, manual } = await manualSetUp("2026-05-01", "2026-04-29");
    expect(
      await decide(held.id, "replace", { expectedVersion: await version(manual) }),
    ).toMatchObject({ ok: true, monthChange: { from: "2026-04", to: "2026-05" } });
  });

  it("refuses to replace one added by hand changed since the page showed it", async () => {
    const { held, manual } = await manualSetUp();
    const shown = await version(manual);
    await db
      .update(transactions)
      .set({ comment: "komentarz 2", updatedAt: new Date("2030-01-01T00:00:00Z") })
      .where(eq(transactions.id, manual));

    expect(await decide(held.id, "replace", { expectedVersion: shown })).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(await decide(held.id, "replace")).toEqual({ ok: false, reason: "stale" });
    expect(await decisionEntries()).toEqual([]);
    expect((await heldRows())[0]).toMatchObject({ status: "open" });
    expect(await db.select().from(transactions)).toHaveLength(1);
  });

  it("refuses to replace one added by hand that is gone, and adds or skips still", async () => {
    const { held, manual } = await manualSetUp();
    const shown = await version(manual);
    expect(await deleteManualTransaction(db, { transactionId: manual, version: shown })).toEqual({
      ok: true,
    });
    const deleted = (await entries()).length;

    expect(await decide(held.id, "replace", { expectedVersion: shown })).toEqual({
      ok: false,
      reason: "manual-gone",
    });
    expect(await entries()).toHaveLength(deleted);
    expect(await decide(held.id, "add")).toMatchObject({ ok: true });
    expect((await entries()).slice(deleted)).toEqual([
      expect.objectContaining({ kind: "bank_record_resolved" }),
    ]);
  });

  it("refuses to replace one added by hand whose amount or account changed since the download", async () => {
    const { held, manual } = await manualSetUp();
    await db
      .update(transactions)
      .set({ amountMinor: -5500n, updatedAt: new Date("2030-01-01T00:00:00Z") })
      .where(eq(transactions.id, manual));
    expect(await decide(held.id, "replace", { expectedVersion: await version(manual) })).toEqual({
      ok: false,
      reason: "manual-gone",
    });

    const other = await insertAccount(db, { name: "bank 2" });
    await db
      .update(transactions)
      .set({ amountMinor: -4250n, accountId: other, updatedAt: new Date("2030-01-02T00:00:00Z") })
      .where(eq(transactions.id, manual));
    expect(await decide(held.id, "replace", { expectedVersion: await version(manual) })).toEqual({
      ok: false,
      reason: "manual-gone",
    });
    expect(await decisionEntries()).toEqual([]);
    expect((await heldRows())[0]).toMatchObject({ status: "open" });
    expect(await decide(held.id, "add")).toMatchObject({ ok: true });
  });

  it("skips one whose transaction added by hand is gone", async () => {
    const { held, manual } = await manualSetUp();
    await deleteManualTransaction(db, { transactionId: manual, version: await version(manual) });
    expect(await decide(held.id, "skip")).toEqual({ ok: true });
    expect((await heldRows())[0]).toMatchObject({ status: "rejected" });
  });
});

describe("resolveHeldRecord: unreadable", () => {
  it("closes one whose amount it cannot read, and refuses to add it", async () => {
    const { account, connection } = await setUp();
    const bank = fakeBank([shop({ entryReference: "entry-9", amount: { currency: "PLN", amount: "1.005" } })]);
    expect((await download(bank.provider, connection)).counts).toMatchObject({
      held: 1,
      unreadable: 1,
    });
    const held = await openHeld();
    expect(held).toMatchObject({ reason: "unreadable", amountMinor: null, amountText: "-1.005" });

    for (const decision of ["add", "replace", "apply", "keep"] as const) {
      expect(await decide(held.id, decision)).toEqual({ ok: false, reason: "decision-not-allowed" });
    }
    expect(await decisionEntries()).toEqual([]);

    expect(await decide(held.id, "skip")).toEqual({ ok: true });
    expect((await heldRows())[0]).toMatchObject({ status: "rejected" });
    expect(await decisionEntries()).toEqual([
      {
        kind: "bank_record_resolved",
        source: "manual",
        transactionId: null,
        batchId: null,
        details: { heldRecordId: held.id, reason: "unreadable", decision: "skip", accountId: account },
        subjects: [{ subjectKind: "account", subjectId: account }],
      },
    ]);
    expect(await db.select().from(transactions)).toEqual([]);
  });
});

describe("resolveHeldRecord: refusals", () => {
  it("refuses a decision taken already, a superseded version and a missing row", async () => {
    const { connection, bank, held } = await changedSetUp();
    expect(await decide(held.id, "keep")).toMatchObject({ ok: true });
    const recorded = (await entries()).length;
    expect(await decide(held.id, "apply")).toEqual({ ok: false, reason: "already-decided" });

    // A newer version supersedes an open one.
    bank.account.transactions = [shop({ amount: { currency: "PLN", amount: "130.00" } })];
    await download(bank.provider, connection);
    const open = await openHeld();
    bank.account.transactions = [shop({ amount: { currency: "PLN", amount: "135.00" } })];
    await download(bank.provider, connection);
    expect((await heldRows()).find((row) => row.id === open.id)).toMatchObject({
      status: "superseded",
    });
    const afterDownloads = (await entries()).length;
    expect(await decide(open.id, "apply")).toEqual({ ok: false, reason: "already-decided" });

    const missing = BankHeldRecordIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000f9");
    expect(await decide(missing, "keep")).toEqual({ ok: false, reason: "not-found" });
    expect(await entries()).toHaveLength(afterDownloads);
    expect(afterDownloads).toBeGreaterThanOrEqual(recorded);
  });

  it("refuses a decision the reason does not allow", async () => {
    const { held } = await uncertainSetUp();
    for (const decision of ["apply", "keep", "replace"] as const) {
      expect(await decide(held.id, decision)).toEqual({
        ok: false,
        reason: "decision-not-allowed",
      });
    }
    expect(await decisionEntries()).toEqual([]);
    expect((await heldRows())[0]).toMatchObject({ status: "open" });
  });

  it("refuses to add an entry the account already holds", async () => {
    const { account, held } = await uncertainSetUp();
    // Meanwhile the same entry came onto the account another way.
    await insertMigrated(account, "entry-2", {
      bookingDate: "2026-04-05",
      amountMinor: -3300n,
      description: "zakupy 1",
    });
    const count = (await db.select().from(transactions)).length;

    expect(await decide(held.id, "add")).toEqual({ ok: false, reason: "already-known" });
    expect(await db.select().from(transactions)).toHaveLength(count);
    expect(await decisionEntries()).toEqual([]);
    expect((await heldRows())[0]).toMatchObject({ status: "open" });
  });
});
