import { asc } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { countReferences, getPerson, listPeople } from "@/lib/catalog/queries";
import { PERSON_REFERENCES } from "@/lib/catalog/references";
import { createPerson, deletePerson, renamePerson } from "@/lib/catalog/person-write";
import { historyEntries, historyEntrySubjects, persons, transactions } from "@/lib/db/schema";
import { truncateTables, testDatabaseUrl } from "@/lib/db/test-database";
import { insertAccount, insertPerson, starterPersonId } from "@/lib/db/test-rows";
import { PersonIdSchema } from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

async function names(): Promise<string[]> {
  const rows = await db.select({ name: persons.name }).from(persons);
  return rows.map((row) => row.name).sort((a, b) => a.localeCompare(b, "pl"));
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

const UNKNOWN_PERSON = PersonIdSchema.parse("01900000-0000-7000-8000-0000000000e9");

describe("createPerson", () => {
  it("adds a trimmed name with its entry about the person", async () => {
    const result = await createPerson(db, { name: "  osoba A " });
    expect(result).toEqual({ ok: true, id: expect.any(String) });
    if (!result.ok) {
      return;
    }

    expect(await names()).toEqual(["osoba A", "Wspólne"]);
    expect(await entries()).toEqual([
      {
        kind: "person_created",
        source: "manual",
        transactionId: null,
        batchId: null,
        details: { personId: result.id },
        subjects: [{ subjectKind: "person", subjectId: result.id }],
      },
    ]);
  });

  it("refuses a name another person has, regardless of case, and writes nothing", async () => {
    await insertPerson(db, "Osoba Ł");

    for (const name of ["wspólne", " WSPÓLNE ", "osoba ł"]) {
      expect(await createPerson(db, { name }), name).toEqual({ ok: false, reason: "name-taken" });
    }
    expect(await names()).toEqual(["Osoba Ł", "Wspólne"]);
    expect(await entries()).toEqual([]);
  });

  it("refuses an empty name and one past the limit", async () => {
    expect(await createPerson(db, { name: "   " })).toEqual({
      ok: false,
      reason: "name-required",
    });
    expect(await createPerson(db, { name: "x".repeat(101) })).toEqual({
      ok: false,
      reason: "name-too-long",
    });
    expect((await createPerson(db, { name: ` ${"x".repeat(100)} ` })).ok).toBe(true);
    expect(await names()).toEqual(["Wspólne", "x".repeat(100)]);
    expect(await entries()).toHaveLength(1);
  });
});

describe("renamePerson", () => {
  it("renames the starter person, also to another case, with an entry each", async () => {
    const id = await starterPersonId(db);

    expect(await renamePerson(db, { id, name: " osoba A " })).toEqual({ ok: true, changed: true });
    expect(await renamePerson(db, { id, name: "Osoba A" })).toEqual({ ok: true, changed: true });

    expect(await names()).toEqual(["Osoba A"]);
    const subject = [{ subjectKind: "person", subjectId: id }];
    expect(await entries()).toEqual([
      expect.objectContaining({ kind: "person_renamed", details: { personId: id }, subjects: subject }),
      expect.objectContaining({ kind: "person_renamed", details: { personId: id }, subjects: subject }),
    ]);
  });

  it("writes nothing for the very same name, even one past today's limit", async () => {
    const id = await starterPersonId(db);
    const long = await insertPerson(db, "y".repeat(150));
    const before = await db.select().from(persons).orderBy(asc(persons.id));

    expect(await renamePerson(db, { id, name: "Wspólne " })).toEqual({ ok: true, changed: false });
    expect(await renamePerson(db, { id: long, name: "y".repeat(150) })).toEqual({
      ok: true,
      changed: false,
    });

    expect(await db.select().from(persons).orderBy(asc(persons.id))).toEqual(before);
    expect(await entries()).toEqual([]);
  });

  it("refuses a taken name, an empty or too long one and an unknown person", async () => {
    const id = await starterPersonId(db);
    await insertPerson(db, "osoba A");

    expect(await renamePerson(db, { id, name: "OSOBA A" })).toEqual({
      ok: false,
      reason: "name-taken",
    });
    expect(await renamePerson(db, { id, name: " " })).toEqual({
      ok: false,
      reason: "name-required",
    });
    expect(await renamePerson(db, { id, name: "z".repeat(101) })).toEqual({
      ok: false,
      reason: "name-too-long",
    });
    expect(await renamePerson(db, { id: UNKNOWN_PERSON, name: "osoba B" })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await names()).toEqual(["osoba A", "Wspólne"]);
    expect(await entries()).toEqual([]);
  });
});

describe("deletePerson", () => {
  it("deletes a person no account has, with a snapshot of its name", async () => {
    const id = await starterPersonId(db);

    expect(await deletePerson(db, { id })).toEqual({ ok: true });

    expect(await names()).toEqual([]);
    expect(await entries()).toEqual([
      {
        kind: "person_deleted",
        source: "manual",
        transactionId: null,
        batchId: null,
        details: { personId: id, removedName: "Wspólne" },
        subjects: [{ subjectKind: "person", subjectId: id }],
      },
    ]);
  });

  it("refuses a person an account has, and an unknown one, writing nothing", async () => {
    const id = await insertPerson(db, "osoba A");
    await insertAccount(db, { personId: id });

    expect(await deletePerson(db, { id })).toEqual({ ok: false, reason: "in-use" });
    expect(await deletePerson(db, { id: UNKNOWN_PERSON })).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await names()).toEqual(["osoba A", "Wspólne"]);
    expect(await entries()).toEqual([]);
  });

  it("refuses a person set by hand on a transaction of an account of another person", async () => {
    const id = await insertPerson(db, "osoba A");
    const account = await insertAccount(db);
    await db.insert(transactions).values({
      accountId: account,
      bookingDate: "2026-03-01",
      amountMinor: -100n,
      personOverrideId: id,
      origin: "legacy_migration",
    });

    expect(await deletePerson(db, { id })).toEqual({ ok: false, reason: "in-use" });
    expect(await names()).toEqual(["osoba A", "Wspólne"]);
    expect(await entries()).toEqual([]);
  });
});

describe("the people queries", () => {
  it("list every person by name in Polish order with its accounts and transactions set by hand", async () => {
    const starter = await starterPersonId(db);
    const a = await insertPerson(db, "Ćma");
    const b = await insertPerson(db, "Cyfra");
    await insertAccount(db, { name: "bank 1" });
    await insertAccount(db, { name: "bank 2" });
    const third = await insertAccount(db, { name: "bank 3", personId: a });
    // Two transactions of the account of "Ćma" set to "Cyfra" by hand, one to "Ćma" itself.
    await db.insert(transactions).values(
      [b, b, a].map((personOverrideId) => ({
        accountId: third,
        bookingDate: "2026-03-01",
        amountMinor: -100n,
        personOverrideId,
        origin: "legacy_migration" as const,
      })),
    );

    expect(await listPeople(db)).toEqual([
      { id: b, name: "Cyfra", accountCount: 0, overrideCount: 2 },
      { id: a, name: "Ćma", accountCount: 1, overrideCount: 1 },
      { id: starter, name: "Wspólne", accountCount: 2, overrideCount: 0 },
    ]);
    expect(await getPerson(db, a)).toEqual({
      id: a,
      name: "Ćma",
      accountCount: 1,
      overrideCount: 1,
    });
    expect(await getPerson(db, UNKNOWN_PERSON)).toBeNull();
    expect(await countReferences(db, PERSON_REFERENCES, starter)).toBe(2);
    expect(await countReferences(db, PERSON_REFERENCES, a)).toBe(2);
    expect(await countReferences(db, PERSON_REFERENCES, b)).toBe(2);
  });
});
