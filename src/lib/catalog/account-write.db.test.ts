import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createAccount, deleteAccount, updateAccount } from "@/lib/catalog/account-write";
import { accountEditImpact, countReferences, getAccount } from "@/lib/catalog/queries";
import { ACCOUNT_REFERENCES } from "@/lib/catalog/references";
import {
  accounts,
  bankConnectionAccounts,
  bankConnections,
  fixedPlanItems,
  fixedPlanItemTerms,
  historyEntries,
  historyEntrySubjects,
  legacyAccountMap,
  openingBalances,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import {
  insertAccount,
  insertPerson,
  insertRootCategory,
  starterPersonId,
} from "@/lib/db/test-rows";
import {
  AccountIdSchema,
  type AccountId,
  LegacyAccountIdSchema,
  type PersonId,
  PersonIdSchema,
} from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** Every account as stored, without its timestamps, by ID. */
async function storedAccounts() {
  return db
    .select({
      id: accounts.id,
      name: accounts.name,
      type: accounts.type,
      currency: accounts.currency,
      reportingScope: accounts.reportingScope,
      personId: accounts.personId,
    })
    .from(accounts)
    .orderBy(asc(accounts.id));
}

/** Every history entry with its subjects, the oldest first. */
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

/** A transaction of 12,50 on the account, with its scope set by hand when given. */
async function insertTransaction(
  accountId: AccountId,
  reportingScopeOverride: "personal" | "business" | "excluded" | null = null,
  personOverrideId: PersonId | null = null,
) {
  await db.insert(transactions).values({
    accountId,
    bookingDate: "2026-03-01",
    amountMinor: -1250n,
    reportingScopeOverride,
    personOverrideId,
    origin: "legacy_migration",
  });
}

/** A made-up monthly fixed expense with one term on the account, from March 2026. */
async function insertFixedTerm(accountId: AccountId) {
  const categoryId = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
  const [item] = await db
    .insert(fixedPlanItems)
    .values({
      name: "Czynsz testowy",
      direction: "expense",
      currency: "PLN",
      frequency: "monthly",
      startDate: "2026-03-10",
    })
    .returning({ id: fixedPlanItems.id });
  await db.insert(fixedPlanItemTerms).values({
    itemId: item.id,
    effectiveFrom: "2026-03-01",
    amountMinor: 10_000n,
    categoryId,
    accountId,
  });
}

const UNKNOWN_ACCOUNT = AccountIdSchema.parse("01900000-0000-7000-8000-0000000000a9");
const UNKNOWN_PERSON = PersonIdSchema.parse("01900000-0000-7000-8000-0000000000e9");

describe("createAccount", () => {
  it("adds an account with every field, trimmed and in capitals, and its entry", async () => {
    const person = await insertPerson(db, "osoba A");

    const result = await createAccount(db, {
      name: "  gotówka 1 ",
      type: "cash",
      currency: " eur ",
      reportingScope: "business",
      personId: person,
    });
    expect(result).toEqual({ ok: true, id: expect.any(String) });
    if (!result.ok) {
      return;
    }

    expect(await storedAccounts()).toEqual([
      {
        id: result.id,
        name: "gotówka 1",
        type: "cash",
        currency: "EUR",
        reportingScope: "business",
        personId: person,
      },
    ]);
    expect(await entries()).toEqual([
      {
        kind: "account_created",
        source: "manual",
        transactionId: null,
        batchId: null,
        details: {
          accountId: result.id,
          type: "cash",
          currency: "EUR",
          reportingScope: "business",
          personId: person,
        },
        subjects: [
          { subjectKind: "account", subjectId: result.id },
          { subjectKind: "person", subjectId: person },
        ],
      },
    ]);
  });

  it("allows a name another account has", async () => {
    const personId = await starterPersonId(db);
    await insertAccount(db, { name: "bank 1" });

    const result = await createAccount(db, {
      name: "bank 1",
      type: "bank",
      currency: "PLN",
      reportingScope: "personal",
      personId,
    });
    expect(result.ok).toBe(true);
    expect((await storedAccounts()).map((account) => account.name)).toEqual(["bank 1", "bank 1"]);
  });

  it("refuses an empty or too long name, a wrong currency and an unknown person", async () => {
    const personId = await starterPersonId(db);
    const valid = {
      name: "bank 1",
      type: "bank",
      currency: "PLN",
      reportingScope: "personal",
      personId,
    } as const;

    expect(await createAccount(db, { ...valid, name: "  " })).toEqual({
      ok: false,
      reason: "name-required",
    });
    expect(await createAccount(db, { ...valid, name: "x".repeat(101) })).toEqual({
      ok: false,
      reason: "name-too-long",
    });
    for (const currency of ["", "PL", "PLNX", "P1N", "ZŁO", "€"]) {
      expect(await createAccount(db, { ...valid, currency }), currency).toEqual({
        ok: false,
        reason: "currency-invalid",
      });
    }
    expect(await createAccount(db, { ...valid, personId: UNKNOWN_PERSON })).toEqual({
      ok: false,
      reason: "person-not-found",
    });
    expect(await storedAccounts()).toEqual([]);
    expect(await entries()).toEqual([]);

    // The longest name there may be.
    expect((await createAccount(db, { ...valid, name: ` ${"x".repeat(100)} ` })).ok).toBe(true);
  });
});

describe("updateAccount", () => {
  it("records each changed field before and after, and the people of a new person", async () => {
    const starter = await starterPersonId(db);
    const person = await insertPerson(db, "osoba A");
    const id = await insertAccount(db, { name: "bank 1" });
    const fields = {
      id,
      name: "bank 1",
      type: "bank",
      currency: "PLN",
      reportingScope: "personal",
      personId: starter,
    } as const;

    expect(await updateAccount(db, { ...fields, type: "investment" })).toEqual({
      ok: true,
      changed: true,
    });
    expect(
      await updateAccount(db, {
        ...fields,
        type: "investment",
        currency: "usd",
        reportingScope: "excluded",
        personId: person,
      }),
    ).toEqual({ ok: true, changed: true });

    expect(await storedAccounts()).toEqual([
      {
        id,
        name: "bank 1",
        type: "investment",
        currency: "USD",
        reportingScope: "excluded",
        personId: person,
      },
    ]);
    expect(await entries()).toEqual([
      {
        kind: "account_updated",
        source: "manual",
        transactionId: null,
        batchId: null,
        details: {
          accountId: id,
          nameChanged: false,
          before: { type: "bank" },
          after: { type: "investment" },
        },
        subjects: [{ subjectKind: "account", subjectId: id }],
      },
      {
        kind: "account_updated",
        source: "manual",
        transactionId: null,
        batchId: null,
        details: {
          accountId: id,
          nameChanged: false,
          before: { currency: "PLN", reportingScope: "personal", personId: starter },
          after: { currency: "USD", reportingScope: "excluded", personId: person },
        },
        subjects: [
          { subjectKind: "account", subjectId: id },
          { subjectKind: "person", subjectId: starter },
          { subjectKind: "person", subjectId: person },
        ],
      },
    ]);
  });

  it("records a new name, also of case only, without the name itself", async () => {
    const personId = await starterPersonId(db);
    const id = await insertAccount(db, { name: "bank 1" });
    const fields = {
      id,
      type: "bank",
      currency: "PLN",
      reportingScope: "personal",
      personId,
    } as const;

    expect(await updateAccount(db, { ...fields, name: " Bank 1 " })).toEqual({
      ok: true,
      changed: true,
    });

    expect((await storedAccounts())[0].name).toBe("Bank 1");
    expect(await entries()).toEqual([
      expect.objectContaining({
        kind: "account_updated",
        details: { accountId: id, nameChanged: true, before: {}, after: {} },
        subjects: [{ subjectKind: "account", subjectId: id }],
      }),
    ]);
  });

  it("writes nothing for the very same fields, even a name past today's limit", async () => {
    const personId = await starterPersonId(db);
    const long = "y".repeat(150);
    const id = await insertAccount(db, { name: long });
    const before = await db.select().from(accounts);

    expect(
      await updateAccount(db, {
        id,
        name: `${long} `,
        type: "bank",
        currency: "pln",
        reportingScope: "personal",
        personId,
      }),
    ).toEqual({ ok: true, changed: false });

    expect(await db.select().from(accounts)).toEqual(before);
    expect(await entries()).toEqual([]);
  });

  it("changes the scope, the type and the person of an account with transactions", async () => {
    const person = await insertPerson(db, "osoba A");
    const id = await insertAccount(db, { name: "bank 1" });
    await insertTransaction(id);

    expect(
      await updateAccount(db, {
        id,
        name: "bank 1",
        type: "cash",
        currency: "PLN",
        reportingScope: "business",
        personId: person,
      }),
    ).toEqual({ ok: true, changed: true });
    expect(await storedAccounts()).toEqual([
      {
        id,
        name: "bank 1",
        type: "cash",
        currency: "PLN",
        reportingScope: "business",
        personId: person,
      },
    ]);
  });

  it("locks the currency of an account with transactions", async () => {
    const personId = await starterPersonId(db);
    const id = await insertAccount(db, { name: "bank 1" });
    await insertTransaction(id);
    const before = await db.select().from(accounts);

    expect(
      await updateAccount(db, {
        id,
        name: "bank 2",
        type: "bank",
        currency: "EUR",
        reportingScope: "business",
        personId,
      }),
    ).toEqual({ ok: false, reason: "currency-locked" });

    expect(await db.select().from(accounts)).toEqual(before);
    expect(await entries()).toEqual([]);
  });

  it("locks the currency of an account with a stored opening balance and no transaction", async () => {
    const personId = await starterPersonId(db);
    const id = await insertAccount(db, { name: "bank 1" });
    await db
      .insert(openingBalances)
      .values({ accountId: id, monthStart: "2026-03-01", amountMinor: 1000n, source: "manual" });
    expect((await accountEditImpact(db, id)).openingBalances).toBe(1);
    const before = await db.select().from(accounts);

    expect(
      await updateAccount(db, {
        id,
        name: "bank 1",
        type: "bank",
        currency: "EUR",
        reportingScope: "personal",
        personId,
      }),
    ).toEqual({ ok: false, reason: "currency-locked" });

    expect(await db.select().from(accounts)).toEqual(before);
    expect(await entries()).toEqual([]);
  });

  it("locks the currency of an account a term of a fixed item names, with nothing else", async () => {
    const personId = await starterPersonId(db);
    const id = await insertAccount(db, { name: "bank 1" });
    await insertFixedTerm(id);
    expect(await accountEditImpact(db, id)).toMatchObject({
      transactions: 0,
      openingBalances: 0,
      fixedPlanTerms: 1,
      references: 1,
    });
    const before = await db.select().from(accounts);

    expect(
      await updateAccount(db, {
        id,
        name: "bank 1",
        type: "bank",
        currency: "EUR",
        reportingScope: "personal",
        personId,
      }),
    ).toEqual({ ok: false, reason: "currency-locked" });

    expect(await db.select().from(accounts)).toEqual(before);
    expect(await entries()).toEqual([]);
  });

  it("locks the currency of an account a live connection to a bank downloads into", async () => {
    const personId = await starterPersonId(db);
    const id = await insertAccount(db, { name: "bank 1" });
    const [connection] = await db
      .insert(bankConnections)
      .values({
        provider: "enable_banking",
        aspspName: "bank 1",
        aspspCountry: "PL",
        psuType: "personal",
        sessionId: "session-1",
        status: "active",
        consentValidUntil: new Date("2026-10-31T10:00:00Z"),
        authorizedAt: new Date("2026-05-04T10:00:00Z"),
      })
      .returning({ id: bankConnections.id });
    await db.insert(bankConnectionAccounts).values({
      connectionId: connection.id,
      identificationHash: "hash-1",
      currency: "PLN",
      usage: "private",
      mapping: "assigned",
      accountId: id,
    });
    const fields = {
      id,
      name: "bank 1",
      type: "bank",
      currency: "EUR",
      reportingScope: "personal",
      personId,
    } as const;
    const before = await db.select().from(accounts);

    expect(await updateAccount(db, fields)).toEqual({ ok: false, reason: "currency-bank-mapped" });
    expect(await db.select().from(accounts)).toEqual(before);
    expect(await entries()).toEqual([]);

    // A deleted connection downloads nothing, so the currency is free again.
    await db
      .update(bankConnections)
      .set({ status: "deleted", deletedAt: new Date("2026-05-05T10:00:00Z") })
      .where(eq(bankConnections.id, connection.id));
    expect(await updateAccount(db, fields)).toEqual({ ok: true, changed: true });
  });

  it("refuses a bad field and an unknown account or person, writing nothing", async () => {
    const personId = await starterPersonId(db);
    const id = await insertAccount(db, { name: "bank 1" });
    const fields = {
      id,
      name: "bank 1",
      type: "bank",
      currency: "PLN",
      reportingScope: "personal",
      personId,
    } as const;
    const before = await db.select().from(accounts);

    expect(await updateAccount(db, { ...fields, name: " " })).toEqual({
      ok: false,
      reason: "name-required",
    });
    expect(await updateAccount(db, { ...fields, name: "z".repeat(101) })).toEqual({
      ok: false,
      reason: "name-too-long",
    });
    expect(await updateAccount(db, { ...fields, currency: "PL" })).toEqual({
      ok: false,
      reason: "currency-invalid",
    });
    expect(await updateAccount(db, { ...fields, personId: UNKNOWN_PERSON })).toEqual({
      ok: false,
      reason: "person-not-found",
    });
    expect(await updateAccount(db, { ...fields, id: UNKNOWN_ACCOUNT })).toEqual({
      ok: false,
      reason: "not-found",
    });

    expect(await db.select().from(accounts)).toEqual(before);
    expect(await entries()).toEqual([]);
  });
});

describe("deleteAccount", () => {
  it("deletes an account nothing points at, with a snapshot of its name", async () => {
    const id = await insertAccount(db, { name: "gotówka 1" });
    const other = await insertAccount(db, { name: "bank 1" });

    expect(await deleteAccount(db, { id })).toEqual({ ok: true });

    expect((await storedAccounts()).map((account) => account.id)).toEqual([other]);
    expect(await entries()).toEqual([
      {
        kind: "account_deleted",
        source: "manual",
        transactionId: null,
        batchId: null,
        details: { accountId: id, removedName: "gotówka 1" },
        subjects: [{ subjectKind: "account", subjectId: id }],
      },
    ]);
  });

  it("refuses an account with a transaction, one made from an old account, one with an opening balance, one a fixed item names and an unknown one", async () => {
    const withTransaction = await insertAccount(db, { name: "bank 1" });
    await insertTransaction(withTransaction);
    const migrated = await insertAccount(db, { name: "bank 2" });
    await db.insert(legacyAccountMap).values({
      legacyId: LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000001"),
      accountId: migrated,
    });
    const withBalance = await insertAccount(db, { name: "bank 3" });
    await db.insert(openingBalances).values({
      accountId: withBalance,
      monthStart: "2026-03-01",
      amountMinor: 1000n,
      source: "manual",
    });
    const withFixedTerm = await insertAccount(db, { name: "bank 4" });
    await insertFixedTerm(withFixedTerm);
    const before = await db.select().from(accounts).orderBy(asc(accounts.id));

    expect(await deleteAccount(db, { id: withTransaction })).toEqual({
      ok: false,
      reason: "in-use",
    });
    expect(await deleteAccount(db, { id: migrated })).toEqual({ ok: false, reason: "in-use" });
    expect(await deleteAccount(db, { id: withBalance })).toEqual({ ok: false, reason: "in-use" });
    expect(await deleteAccount(db, { id: withFixedTerm })).toEqual({
      ok: false,
      reason: "in-use",
    });
    expect(await deleteAccount(db, { id: UNKNOWN_ACCOUNT })).toEqual({
      ok: false,
      reason: "not-found",
    });

    expect(await db.select().from(accounts).orderBy(asc(accounts.id))).toEqual(before);
    expect(await entries()).toEqual([]);
  });
});

describe("the account queries", () => {
  it("give one account with its person, and what an edit of it touches", async () => {
    const person = await insertPerson(db, "osoba A");
    const id = await insertAccount(db, {
      name: "bank 1",
      currency: "EUR",
      reportingScope: "business",
      personId: person,
    });
    const empty = await insertAccount(db, { name: "gotówka 1", type: "cash" });
    await insertTransaction(id);
    await insertTransaction(id);
    await insertTransaction(id, "personal");
    // A person set by hand: the person of the account no longer reaches it.
    await insertTransaction(id, null, await insertPerson(db, "osoba B"));
    await db.insert(legacyAccountMap).values({
      legacyId: LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000001"),
      accountId: id,
    });

    expect(await getAccount(db, id)).toEqual({
      id,
      name: "bank 1",
      type: "bank",
      currency: "EUR",
      reportingScope: "business",
      personId: person,
      personName: "osoba A",
    });
    expect(await getAccount(db, UNKNOWN_ACCOUNT)).toBeNull();
    expect(await accountEditImpact(db, id)).toEqual({
      transactions: 4,
      openingBalances: 0,
      fixedPlanTerms: 0,
      followingScope: 3,
      followingPerson: 3,
      references: 5,
    });
    expect(await accountEditImpact(db, empty)).toEqual({
      transactions: 0,
      openingBalances: 0,
      fixedPlanTerms: 0,
      followingScope: 0,
      followingPerson: 0,
      references: 0,
    });
    expect(await countReferences(db, ACCOUNT_REFERENCES, id)).toBe(5);
    // Still there: reads change nothing.
    expect(
      await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, empty)),
    ).toHaveLength(1);
  });
});
