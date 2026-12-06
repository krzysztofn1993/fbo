import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  categories,
  historyEntries,
  historyEntrySubjects,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertPerson } from "@/lib/db/test-rows";
import { parseHistoryDetails } from "@/lib/history/entries";
import {
  AccountIdSchema,
  PersonIdSchema,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";
import { monthTotals } from "@/lib/reporting/month-totals";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { COMMENT_MAX_LENGTH } from "@/lib/transactions/comment";
import { getTransaction } from "@/lib/transactions/queries";
import {
  type TransactionSettingsInput,
  updateTransactionSettings,
} from "@/lib/transactions/settings-write";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** Made-up IDs that no row has. */
const missingAccount = AccountIdSchema.parse("0190a000-0000-7000-8000-0000000000a1");
const missingPerson = PersonIdSchema.parse("0190a000-0000-7000-8000-0000000000e1");
const missingTransaction = TransactionIdSchema.parse("0190a000-0000-7000-8000-0000000000d1");

/** A personal account of a new person, with one approved expense of 2026-03 in one part. */
async function approvedTransaction() {
  const accountPerson = await insertPerson(db, "osoba A");
  const account = await insertAccount(db, { personId: accountPerson });
  const [category] = await db
    .insert(categories)
    .values({ name: "Kategoria 1", kind: "expense", position: 1 })
    .returning({ id: categories.id });
  const [row] = await db
    .insert(transactions)
    .values({ accountId: account, amountMinor: -1250n, bookingDate: "2026-03-15" })
    .returning({ id: transactions.id });
  await db.insert(transactionParts).values({
    transactionId: row.id,
    categoryId: category.id,
    amountMinor: -1250n,
    approved: true,
  });
  return { id: row.id, account, accountPerson };
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

/** The settings of the transaction as stored. */
async function settingsOf(id: TransactionId) {
  const [row] = await db
    .select({
      accountId: transactions.accountId,
      personOverrideId: transactions.personOverrideId,
      reportingScopeOverride: transactions.reportingScopeOverride,
      comment: transactions.comment,
    })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row;
}

/** Every history entry in the order it was written, with its details read back. */
async function historyOf() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    batchId: row.batchId,
    details: parseHistoryDetails(row.kind, row.details),
  }));
}

/** Everything a save may change, to show that a refused or empty one changed nothing. */
async function snapshot(id: TransactionId) {
  return { version: await versionOf(id), settings: await settingsOf(id), history: await historyOf() };
}

/** The settings of a transaction that takes everything from its account and has no comment. */
async function asAccount(id: TransactionId): Promise<TransactionSettingsInput> {
  const [row] = await db
    .select({ accountId: transactions.accountId })
    .from(transactions)
    .where(eq(transactions.id, id));
  return {
    transactionId: id,
    version: await versionOf(id),
    accountId: row.accountId,
    personOverrideId: "account",
    scopeOverride: "account",
    comment: "",
  };
}

/** The expense of 2026-03 in PLN in `view`, and its approved count. */
async function marchIn(view: "personal" | "business") {
  const [row] = await monthTotals(db, { month: "2026-03", currency: "PLN", view });
  return row === undefined ? null : { expense: row.expense, approvedCount: row.approvedCount };
}

describe("updateTransactionSettings", () => {
  it("sets the person, the scope and the comment with one entry each, in that order", async () => {
    const { id } = await approvedTransaction();
    const person = await insertPerson(db, "osoba B");
    const version = await versionOf(id);

    expect(
      await updateTransactionSettings(db, {
        ...(await asAccount(id)),
        personOverrideId: person,
        scopeOverride: "business",
        comment: "  zwrot za bilet  ",
      }),
    ).toEqual({ ok: true, unchanged: false });

    expect(await settingsOf(id)).toMatchObject({
      personOverrideId: person,
      reportingScopeOverride: "business",
      comment: "zwrot za bilet",
    });
    expect(BigInt(await versionOf(id))).toBeGreaterThan(BigInt(version));
    const entry = { source: "manual", transactionId: id, batchId: null } as const;
    expect(await historyOf()).toEqual([
      { ...entry, kind: "transaction_person_changed", details: { before: null, after: person } },
      { ...entry, kind: "transaction_scope_changed", details: { before: null, after: "business" } },
      { ...entry, kind: "transaction_comment_changed", details: { change: "added" } },
    ]);
  });

  it("records the person as a subject of its entry, and never the text of the comment", async () => {
    const { id } = await approvedTransaction();
    const person = await insertPerson(db, "osoba B");
    await updateTransactionSettings(db, {
      ...(await asAccount(id)),
      personOverrideId: person,
      comment: "notatka z tajnym słowem",
    });

    const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
    expect(JSON.stringify(rows.map((row) => row.details))).not.toContain("tajnym");
    expect(
      await db
        .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
        .from(historyEntrySubjects),
    ).toEqual([{ kind: "person", id: person }]);
  });

  it("changes one field with one entry, and goes back to the account's with null after", async () => {
    const { id } = await approvedTransaction();
    const person = await insertPerson(db, "osoba B");
    await updateTransactionSettings(db, {
      ...(await asAccount(id)),
      personOverrideId: person,
      scopeOverride: "excluded",
      comment: "pierwsza",
    });
    const before = (await historyOf()).length;

    expect(
      await updateTransactionSettings(db, {
        ...(await asAccount(id)),
        personOverrideId: person,
        scopeOverride: "excluded",
        comment: "druga",
      }),
    ).toEqual({ ok: true, unchanged: false });
    expect((await historyOf()).slice(before).map((entry) => entry.details)).toEqual([
      { change: "changed" },
    ]);

    expect(await updateTransactionSettings(db, await asAccount(id))).toEqual({
      ok: true,
      unchanged: false,
    });
    expect(await settingsOf(id)).toMatchObject({
      personOverrideId: null,
      reportingScopeOverride: null,
      comment: null,
    });
    expect((await historyOf()).slice(before + 1)).toEqual([
      expect.objectContaining({
        kind: "transaction_person_changed",
        details: { before: person, after: null },
      }),
      expect.objectContaining({
        kind: "transaction_scope_changed",
        details: { before: "excluded", after: null },
      }),
      expect.objectContaining({
        kind: "transaction_comment_changed",
        details: { change: "removed" },
      }),
    ]);
  });

  it("sets the person of the account by hand as a person of its own, apart from the account", async () => {
    const { id, accountPerson } = await approvedTransaction();

    expect(
      await updateTransactionSettings(db, {
        ...(await asAccount(id)),
        personOverrideId: accountPerson,
        scopeOverride: "personal",
      }),
    ).toEqual({ ok: true, unchanged: false });
    expect(await settingsOf(id)).toMatchObject({
      personOverrideId: accountPerson,
      reportingScopeOverride: "personal",
      comment: null,
    });
  });

  it("writes nothing and keeps the version for a save that changes no field", async () => {
    const { id } = await approvedTransaction();
    await updateTransactionSettings(db, { ...(await asAccount(id)), comment: "notatka" });
    const before = await snapshot(id);

    // A comment typed with spaces at its ends is the same comment.
    expect(
      await updateTransactionSettings(db, {
        ...(await asAccount(id)),
        comment: " notatka\n",
      }),
    ).toEqual({ ok: true, unchanged: true });
    expect(await snapshot(id)).toEqual(before);
  });

  it("writes nothing for a blank comment on a transaction without one", async () => {
    const { id } = await approvedTransaction();
    const before = await snapshot(id);

    expect(
      await updateTransactionSettings(db, { ...(await asAccount(id)), comment: "   " }),
    ).toEqual({ ok: true, unchanged: true });
    expect(await snapshot(id)).toEqual(before);
  });

  it("refuses a stale version, an unknown transaction or person and a too long comment", async () => {
    const { id } = await approvedTransaction();
    const fresh = await asAccount(id);
    await updateTransactionSettings(db, { ...fresh, comment: "pierwsza" });
    const before = await snapshot(id);

    expect(await updateTransactionSettings(db, { ...fresh, comment: "druga" })).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(
      await updateTransactionSettings(db, { ...fresh, transactionId: missingTransaction }),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(
      await updateTransactionSettings(db, {
        ...(await asAccount(id)),
        comment: "pierwsza",
        personOverrideId: missingPerson,
      }),
    ).toEqual({ ok: false, reason: "person-not-found" });
    expect(
      await updateTransactionSettings(db, {
        ...(await asAccount(id)),
        comment: "x".repeat(COMMENT_MAX_LENGTH + 1),
      }),
    ).toEqual({ ok: false, reason: "comment-too-long" });

    expect(await snapshot(id)).toEqual(before);
  });

  it("keeps the longest comment whole", async () => {
    const { id } = await approvedTransaction();
    const longest = "ż".repeat(COMMENT_MAX_LENGTH);

    expect(
      await updateTransactionSettings(db, { ...(await asAccount(id)), comment: longest }),
    ).toEqual({ ok: true, unchanged: false });
    expect((await settingsOf(id)).comment).toBe(longest);
  });

  it("keeps the classification state, so a new scope moves an approved transaction between views", async () => {
    const { id } = await approvedTransaction();
    expect((await getTransaction(db, id))?.state).toBe("approved");
    expect(await marchIn("personal")).toEqual({ expense: 1250n, approvedCount: 1 });
    expect(await marchIn("business")).toBeNull();

    await updateTransactionSettings(db, { ...(await asAccount(id)), scopeOverride: "business" });

    expect((await getTransaction(db, id))?.state).toBe("approved");
    expect(await marchIn("business")).toEqual({ expense: 1250n, approvedCount: 1 });
    expect(await marchIn("personal")).toBeNull();
  });

  it("shows the person set by hand in the details, and the account's without one", async () => {
    const { id, accountPerson } = await approvedTransaction();
    const person = await insertPerson(db, "osoba B");
    expect(await getTransaction(db, id)).toMatchObject({
      personId: accountPerson,
      personName: "osoba A",
      personOverrideId: null,
      accountPersonName: "osoba A",
      comment: null,
    });

    await updateTransactionSettings(db, {
      ...(await asAccount(id)),
      personOverrideId: person,
      comment: "notatka",
    });

    expect(await getTransaction(db, id)).toMatchObject({
      personId: person,
      personName: "osoba B",
      personOverrideId: person,
      accountPersonName: "osoba A",
      comment: "notatka",
    });
  });
});

/** Whether the version of the transaction is the time of its history entries: moved once, by `now()`. */
async function versionIsEntryTime(id: TransactionId): Promise<boolean> {
  const [row] = await db
    .select({
      same: sql<boolean>`bool_and(${transactionVersion} =
        (extract(epoch from ${historyEntries.recordedAt}) * 1000000)::bigint::text)`,
    })
    .from(transactions)
    .innerJoin(historyEntries, eq(historyEntries.transactionId, transactions.id))
    .where(eq(transactions.id, id));
  return row.same;
}

describe("updateTransactionSettings with another account", () => {
  it("moves the transaction with its person in one write that moves the version once", async () => {
    const { id, account } = await approvedTransaction();
    const otherPerson = await insertPerson(db, "osoba B");
    const target = await insertAccount(db, {
      name: "bank 2",
      reportingScope: "business",
      personId: otherPerson,
    });
    const person = await insertPerson(db, "osoba C");
    const version = await versionOf(id);

    expect(
      await updateTransactionSettings(db, {
        ...(await asAccount(id)),
        accountId: target,
        personOverrideId: person,
      }),
    ).toEqual({ ok: true, unchanged: false });

    expect(await settingsOf(id)).toEqual({
      accountId: target,
      personOverrideId: person,
      reportingScopeOverride: null,
      comment: null,
    });
    expect(BigInt(await versionOf(id))).toBeGreaterThan(BigInt(version));
    expect(await versionIsEntryTime(id)).toBe(true);
    const entry = { source: "manual", transactionId: id, batchId: null } as const;
    expect(await historyOf()).toEqual([
      {
        ...entry,
        kind: "transaction_account_changed",
        details: { fromAccountId: account, toAccountId: target },
      },
      { ...entry, kind: "transaction_person_changed", details: { before: null, after: person } },
    ]);
    expect(
      await db
        .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
        .from(historyEntrySubjects)
        .orderBy(historyEntrySubjects.entryId, historyEntrySubjects.subjectId),
    ).toEqual([
      { kind: "account", id: account },
      { kind: "account", id: target },
      { kind: "person", id: person },
    ]);
    // The scope comes from the new account now: the approved expense moves to the business view.
    expect(await marchIn("business")).toEqual({ expense: 1250n, approvedCount: 1 });
    expect((await getTransaction(db, id))?.state).toBe("approved");
  });

  it("moves the version once when only the account changes", async () => {
    const { id } = await approvedTransaction();
    const target = await insertAccount(db, { name: "bank 2" });

    expect(
      await updateTransactionSettings(db, { ...(await asAccount(id)), accountId: target }),
    ).toEqual({ ok: true, unchanged: false });
    expect((await settingsOf(id)).accountId).toBe(target);
    expect(await versionIsEntryTime(id)).toBe(true);
    expect((await historyOf()).map((entry) => entry.kind)).toEqual([
      "transaction_account_changed",
    ]);
  });

  it("refuses an account of another currency and writes none of the other fields", async () => {
    const { id } = await approvedTransaction();
    const euro = await insertAccount(db, { name: "bank 3", currency: "EUR" });
    const person = await insertPerson(db, "osoba B");
    const before = await snapshot(id);
    const accountBefore = (await settingsOf(id)).accountId;

    expect(
      await updateTransactionSettings(db, {
        ...(await asAccount(id)),
        accountId: euro,
        personOverrideId: person,
        scopeOverride: "business",
        comment: "notatka",
      }),
    ).toEqual({ ok: false, reason: "currency-mismatch" });

    expect(await snapshot(id)).toEqual(before);
    expect((await settingsOf(id)).accountId).toBe(accountBefore);
    expect(await db.select().from(historyEntrySubjects)).toEqual([]);
  });

  it("refuses an account that is not there and writes nothing", async () => {
    const { id } = await approvedTransaction();
    const before = await snapshot(id);

    expect(
      await updateTransactionSettings(db, {
        ...(await asAccount(id)),
        accountId: missingAccount,
        comment: "notatka",
      }),
    ).toEqual({ ok: false, reason: "account-not-found" });
    expect(await snapshot(id)).toEqual(before);
  });
});
