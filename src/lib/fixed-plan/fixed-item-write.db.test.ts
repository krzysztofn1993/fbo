import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  fixedPlanItems,
  fixedPlanItemTerms,
  fixedPlanOccurrences,
  historyEntries,
  historyEntrySubjects,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import {
  changeFixedItem,
  type ChangeFixedItemInput,
  createFixedItem,
  type CreateFixedItemInput,
  deleteFixedItem,
  endFixedItem,
} from "@/lib/fixed-plan/fixed-item-write";
import { setOccurrence } from "@/lib/fixed-plan/occurrence-write";
import { fixedItemVersion } from "@/lib/fixed-plan/version-sql";
import { type HistoryEntryKind, parseHistoryDetails } from "@/lib/history/entries";
import { getHistorySubject, listHistoryEntries } from "@/lib/history/queries";
import type { AccountId, CategoryId, FixedPlanItemId } from "@/lib/ids";

/** When the fixed items of these tests are added: before any of their starts. */
const ADDED_ON = new Date("2024-12-15T12:00:00Z");

// The writes of fixed items on made-up categories and accounts: each decision
// leaves exactly its entry with its subjects, and a refusal or a write that
// changes nothing leaves none. The clock is given: the current month is
// taken in Poland, also at the end of a month and of a year, when the date in
// UTC is still the day before.

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** 1 April 2026 at 00:30 in Poland, still 31 March in UTC. */
const APRIL_START = new Date("2026-03-31T22:30:00Z");
/** 1 January 2027 at 00:30 in Poland, still 31 December 2026 in UTC. */
const YEAR_START = new Date("2026-12-31T23:30:00Z");

type Catalog = {
  rent: CategoryId;
  other: CategoryId;
  salary: CategoryId;
  transfer: CategoryId;
  labeled: CategoryId;
  account: AccountId;
  euroAccount: AccountId;
};

async function insertCatalog(): Promise<Catalog> {
  const home = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
  const rent = await insertSubcategory(db, home, { name: "Kategoria 1a", kind: "expense" });
  const other = await insertSubcategory(db, home, { name: "Kategoria 1b", kind: "expense" });
  const salary = await insertRootCategory(db, { name: "Kategoria 2", kind: "income" });
  const transfer = await insertRootCategory(db, { name: "Kategoria 3", kind: "transfer" });
  const labeled = await insertRootCategory(db, {
    name: "Kategoria 4",
    kind: "expense",
    type: "labeled",
  });
  const account = await insertAccount(db, { name: "konto 1", currency: "PLN" });
  const euroAccount = await insertAccount(db, { name: "konto 2", currency: "EUR" });
  return { rent, other, salary, transfer, labeled, account, euroAccount };
}

function itemInput(
  catalog: Catalog,
  values: Partial<CreateFixedItemInput> = {},
): CreateFixedItemInput {
  return {
    name: "Czynsz testowy",
    direction: "expense",
    currency: "PLN",
    schedule: { frequency: "monthly", interval: 1, startDate: "2026-01-31", endDate: null },
    note: null,
    terms: {
      amountMinor: 100_000n,
      categoryId: catalog.rent,
      label: null,
      reportingClass: "standard",
      accountId: catalog.account,
    },
    ...values,
  };
}

async function create(
  catalog: Catalog,
  values: Partial<CreateFixedItemInput> = {},
): Promise<{ itemId: FixedPlanItemId; version: string }> {
  const result = await createFixedItem(db, itemInput(catalog, values), ADDED_ON);
  if (!result.ok) {
    throw new Error(`The item was not created: ${JSON.stringify(result.problems)}`);
  }
  return result;
}

function changeInput(
  catalog: Catalog,
  item: { itemId: FixedPlanItemId; version: string },
  values: Partial<ChangeFixedItemInput> = {},
): ChangeFixedItemInput {
  return {
    itemId: item.itemId,
    version: item.version,
    fromMonth: "2026-04",
    name: "Czynsz testowy",
    note: null,
    terms: itemInput(catalog).terms,
    ...values,
  };
}

async function terms(itemId: FixedPlanItemId) {
  return db
    .select({
      effectiveFrom: fixedPlanItemTerms.effectiveFrom,
      amountMinor: fixedPlanItemTerms.amountMinor,
      categoryId: fixedPlanItemTerms.categoryId,
      label: fixedPlanItemTerms.label,
    })
    .from(fixedPlanItemTerms)
    .where(eq(fixedPlanItemTerms.itemId, itemId))
    .orderBy(asc(fixedPlanItemTerms.effectiveFrom));
}

async function entryKinds(): Promise<HistoryEntryKind[]> {
  const rows = await db
    .select({ kind: historyEntries.kind })
    .from(historyEntries)
    .orderBy(asc(historyEntries.id));
  return rows.map((row) => row.kind);
}

async function lastEntry<K extends HistoryEntryKind>(kind: K) {
  const rows = await db
    .select()
    .from(historyEntries)
    .where(eq(historyEntries.kind, kind))
    .orderBy(asc(historyEntries.id));
  const row = rows.at(-1);
  if (row === undefined) {
    throw new Error(`No entry of kind ${kind}.`);
  }
  const subjects = await db
    .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
    .from(historyEntrySubjects)
    .where(eq(historyEntrySubjects.entryId, row.id));
  return {
    source: row.source,
    transactionId: row.transactionId,
    batchId: row.batchId,
    details: parseHistoryDetails(kind, row.details),
    subjects: subjects.map((subject) => `${subject.kind}:${subject.id}`).sort(),
  };
}

async function versionOf(itemId: FixedPlanItemId): Promise<string> {
  const [row] = await db
    .select({ version: fixedItemVersion })
    .from(fixedPlanItems)
    .where(eq(fixedPlanItems.id, itemId));
  return row.version;
}

describe("createFixedItem", () => {
  it("adds the item with its terms from the month of its start and its entry", async () => {
    const catalog = await insertCatalog();
    const { itemId } = await create(catalog, { note: "  Notatka 1 " });

    const [item] = await db.select().from(fixedPlanItems).where(eq(fixedPlanItems.id, itemId));
    expect(item).toMatchObject({
      name: "Czynsz testowy",
      direction: "expense",
      currency: "PLN",
      frequency: "monthly",
      interval: 1,
      startDate: "2026-01-31",
      endDate: null,
      note: "Notatka 1",
    });
    expect(await terms(itemId)).toEqual([
      { effectiveFrom: "2026-01-01", amountMinor: 100_000n, categoryId: catalog.rent, label: null },
    ]);
    expect(await lastEntry("fixed_item_created")).toEqual({
      source: "manual",
      transactionId: null,
      batchId: null,
      details: {
        itemId,
        direction: "expense",
        currency: "PLN",
        schedule: { frequency: "monthly", interval: 1, startDate: "2026-01-31", endDate: null },
        terms: {
          effectiveFrom: "2026-01-01",
          amountMinor: 100_000n,
          categoryId: catalog.rent,
          label: null,
          reportingClass: "standard",
          accountId: catalog.account,
        },
      },
      subjects: [
        `account:${catalog.account}`,
        `category:${catalog.rent}`,
        `fixed_plan_item:${itemId}`,
      ].sort(),
    });
  });

  it("gives a label the spelling its category already uses", async () => {
    const catalog = await insertCatalog();
    const labeledTerms = { ...itemInput(catalog).terms, categoryId: catalog.labeled };
    await create(catalog, { terms: { ...labeledTerms, label: "Czynsz Testowy" } });
    const { itemId } = await create(catalog, {
      name: "Pozycja 2",
      terms: { ...labeledTerms, label: " czynsz testowy " },
    });
    expect(await terms(itemId)).toMatchObject([{ label: "Czynsz Testowy" }]);
  });

  it("refuses a category of the other kind, a transfer, an account of another currency and bad fields, writing nothing", async () => {
    const catalog = await insertCatalog();
    const base = itemInput(catalog);
    expect(
      await createFixedItem(db, itemInput(catalog, { direction: "income" }), ADDED_ON),
    ).toEqual({
      ok: false,
      reason: "invalid",
      problems: [{ field: "categoryId", reason: "category-kind-mismatch" }],
    });
    expect(
      await createFixedItem(
        db,
        {
          ...base,
          terms: { ...base.terms, categoryId: catalog.transfer },
        },
        ADDED_ON,
      ),
    ).toEqual({
      ok: false,
      reason: "invalid",
      problems: [{ field: "categoryId", reason: "category-not-plannable" }],
    });
    expect(
      await createFixedItem(
        db,
        {
          ...base,
          terms: { ...base.terms, accountId: catalog.euroAccount },
        },
        ADDED_ON,
      ),
    ).toEqual({
      ok: false,
      reason: "invalid",
      problems: [{ field: "accountId", reason: "account-currency-mismatch" }],
    });
    expect(
      await createFixedItem(
        db,
        {
          ...base,
          name: " ",
          schedule: { ...base.schedule, interval: 0, endDate: "2025-12-31" },
          terms: { ...base.terms, amountMinor: 0n },
        },
        ADDED_ON,
      ),
    ).toEqual({
      ok: false,
      reason: "invalid",
      problems: [
        { field: "name", reason: "name-required" },
        { field: "interval", reason: "interval-invalid" },
        { field: "endDate", reason: "end-before-start" },
        { field: "amount", reason: "amount-invalid" },
      ],
    });
    expect(await db.select().from(fixedPlanItems)).toEqual([]);
    expect(await entryKinds()).toEqual([]);
  });

  it("refuses a start before the current month in Poland, so no plan of an earlier month changes", async () => {
    const catalog = await insertCatalog();
    const startingOn = (startDate: string) =>
      itemInput(catalog, {
        schedule: { frequency: "monthly", interval: 1, startDate, endDate: null },
      });
    expect(await createFixedItem(db, startingOn("2026-03-31"), APRIL_START)).toEqual({
      ok: false,
      reason: "invalid",
      problems: [{ field: "startDate", reason: "start-before-current-month" }],
    });
    expect(await entryKinds()).toEqual([]);
    const created = await createFixedItem(db, startingOn("2026-04-01"), APRIL_START);
    expect(created.ok).toBe(true);
    expect(await entryKinds()).toEqual(["fixed_item_created"]);
  });

  it("adds an income in an income category", async () => {
    const catalog = await insertCatalog();
    const base = itemInput(catalog);
    const result = await createFixedItem(
      db,
      {
        ...base,
        direction: "income",
        terms: { ...base.terms, categoryId: catalog.salary },
      },
      ADDED_ON,
    );
    expect(result.ok).toBe(true);
  });
});

describe("changeFixedItem", () => {
  it("changes the terms from the current month and leaves the months before as they were", async () => {
    const catalog = await insertCatalog();
    const item = await create(catalog);

    const result = await changeFixedItem(
      db,
      changeInput(catalog, item, {
        terms: { ...itemInput(catalog).terms, amountMinor: 120_000n, categoryId: catalog.other },
      }),
      APRIL_START,
    );
    expect(result).toEqual({ ok: true, changed: true, version: await versionOf(item.itemId) });
    expect(result.ok && result.version).not.toBe(item.version);
    expect(await terms(item.itemId)).toEqual([
      { effectiveFrom: "2026-01-01", amountMinor: 100_000n, categoryId: catalog.rent, label: null },
      { effectiveFrom: "2026-04-01", amountMinor: 120_000n, categoryId: catalog.other, label: null },
    ]);
    const entry = await lastEntry("fixed_item_changed");
    expect(entry.details).toEqual({
      itemId: item.itemId,
      currency: "PLN",
      fromMonth: "2026-04",
      before: {
        effectiveFrom: "2026-01-01",
        amountMinor: 100_000n,
        categoryId: catalog.rent,
        label: null,
        reportingClass: "standard",
        accountId: catalog.account,
      },
      after: {
        effectiveFrom: "2026-04-01",
        amountMinor: 120_000n,
        categoryId: catalog.other,
        label: null,
        reportingClass: "standard",
        accountId: catalog.account,
      },
      replacedLaterTerms: 0,
      nameChanged: false,
      noteChanged: false,
    });
    expect(entry.subjects).toEqual(
      [
        `account:${catalog.account}`,
        `category:${catalog.other}`,
        `category:${catalog.rent}`,
        `fixed_plan_item:${item.itemId}`,
      ].sort(),
    );
  });

  it("refuses a month before the current one in Poland at the very start of a month", async () => {
    const catalog = await insertCatalog();
    const item = await create(catalog);
    expect(
      await changeFixedItem(db, changeInput(catalog, item, { fromMonth: "2026-03" }), APRIL_START),
    ).toEqual({
      ok: false,
      reason: "invalid",
      problems: [{ field: "fromMonth", reason: "from-month-past" }],
    });
    expect(await entryKinds()).toEqual(["fixed_item_created"]);
  });

  it("replaces the terms planned for later months", async () => {
    const catalog = await insertCatalog();
    const item = await create(catalog);
    const amount = (amountMinor: bigint) => ({ ...itemInput(catalog).terms, amountMinor });
    const first = await changeFixedItem(
      db,
      changeInput(catalog, item, { fromMonth: "2026-06", terms: amount(110_000n) }),
      APRIL_START,
    );
    if (!first.ok) {
      throw new Error("The first change was refused.");
    }
    const second = await changeFixedItem(
      db,
      changeInput(catalog, { ...item, version: first.version }, { terms: amount(105_000n) }),
      APRIL_START,
    );
    expect(second.ok).toBe(true);
    expect((await terms(item.itemId)).map((term) => [term.effectiveFrom, term.amountMinor])).toEqual(
      [
        ["2026-01-01", 100_000n],
        ["2026-04-01", 105_000n],
      ],
    );
    expect((await lastEntry("fixed_item_changed")).details.replacedLaterTerms).toBe(1);
  });

  it("writes nothing for a change that changes nothing, and marks a new name and note without their text", async () => {
    const catalog = await insertCatalog();
    const item = await create(catalog);
    expect(await changeFixedItem(db, changeInput(catalog, item), APRIL_START)).toEqual({
      ok: true,
      changed: false,
      version: item.version,
    });
    expect(await entryKinds()).toEqual(["fixed_item_created"]);

    const renamed = await changeFixedItem(
      db,
      changeInput(catalog, item, { name: "Pozycja 2", note: "Notatka 1" }),
      APRIL_START,
    );
    expect(renamed.ok && renamed.changed).toBe(true);
    expect(await terms(item.itemId)).toHaveLength(1);
    const entry = await lastEntry("fixed_item_changed");
    expect(entry.details).toMatchObject({ nameChanged: true, noteChanged: true });
    expect(entry.details.before).toEqual(entry.details.after);
    const stored = await db
      .select({ details: historyEntries.details })
      .from(historyEntries)
      .where(eq(historyEntries.kind, "fixed_item_changed"));
    expect(JSON.stringify(stored)).not.toMatch(/Pozycja 2|Notatka 1/);
  });

  it("refuses a form read from another version and an item that is gone", async () => {
    const catalog = await insertCatalog();
    const item = await create(catalog);
    await changeFixedItem(db, changeInput(catalog, item, { name: "Pozycja 2" }), APRIL_START);
    expect(
      await changeFixedItem(db, changeInput(catalog, item, { name: "Pozycja 3" }), APRIL_START),
    ).toEqual({ ok: false, reason: "stale" });
    expect(await entryKinds()).toEqual(["fixed_item_created", "fixed_item_changed"]);
  });

  it("changes the schedule of an item that starts in the current month or later, its first terms with it", async () => {
    const catalog = await insertCatalog();
    const item = await create(catalog, {
      schedule: { frequency: "monthly", interval: 1, startDate: "2027-03-10", endDate: null },
    });
    const schedule = {
      frequency: "monthly",
      interval: 2,
      startDate: "2027-01-15",
      endDate: null,
    } as const;
    const result = await changeFixedItem(
      db,
      changeInput(catalog, item, { fromMonth: "2027-01", schedule }),
      YEAR_START,
    );
    expect(result.ok && result.changed).toBe(true);
    expect(await terms(item.itemId)).toMatchObject([{ effectiveFrom: "2027-01-01" }]);
    expect((await lastEntry("fixed_item_changed")).details).toMatchObject({
      fromMonth: "2027-01",
      replacedLaterTerms: 0,
      schedule: {
        before: { interval: 1, startDate: "2027-03-10" },
        after: { interval: 2, startDate: "2027-01-15" },
      },
    });
  });

  it("locks the schedule of an item with an occurrence before the current month or a stored decision", async () => {
    const catalog = await insertCatalog();
    const started = await create(catalog, {
      schedule: { frequency: "monthly", interval: 1, startDate: "2026-12-15", endDate: null },
    });
    const schedule = { frequency: "monthly", interval: 3, startDate: "2027-01-15", endDate: null } as const;
    // On 1 January 2027 in Poland, the December occurrence is in the past.
    expect(
      await changeFixedItem(
        db,
        changeInput(catalog, started, { fromMonth: "2027-01", schedule }),
        YEAR_START,
      ),
    ).toEqual({ ok: false, reason: "schedule-locked" });

    const later = await create(catalog, {
      schedule: { frequency: "monthly", interval: 1, startDate: "2027-02-15", endDate: null },
    });
    await setOccurrence(db, { itemId: later.itemId, dueDate: "2027-03-15", change: { skip: true } });
    expect(
      await changeFixedItem(
        db,
        changeInput(catalog, later, { fromMonth: "2027-01", schedule }),
        YEAR_START,
      ),
    ).toEqual({ ok: false, reason: "schedule-locked" });
    expect(
      await changeFixedItem(
        db,
        changeInput(catalog, later, {
          fromMonth: "2027-01",
          schedule: { ...schedule, startDate: "2026-12-15" },
        }),
        YEAR_START,
      ),
    ).toEqual({
      ok: false,
      reason: "invalid",
      problems: [{ field: "startDate", reason: "start-before-current-month" }],
    });
    expect(await entryKinds()).toEqual([
      "fixed_item_created",
      "fixed_item_created",
      "fixed_occurrence_set",
    ]);
  });
});

describe("endFixedItem", () => {
  it("ends the item, deletes the decisions after its end and records how many", async () => {
    const catalog = await insertCatalog();
    const item = await create(catalog);
    await setOccurrence(db, { itemId: item.itemId, dueDate: "2026-04-30", change: { skip: true } });
    await setOccurrence(db, {
      itemId: item.itemId,
      dueDate: "2026-06-30",
      change: { amountMinor: 90_000n },
    });

    const result = await endFixedItem(
      db,
      { itemId: item.itemId, version: item.version, endDate: "2026-05-31" },
      APRIL_START,
    );
    expect(result.ok && result.changed).toBe(true);
    const [row] = await db.select().from(fixedPlanItems);
    expect(row.endDate).toBe("2026-05-31");
    expect(
      (await db.select().from(fixedPlanOccurrences)).map((occurrence) => occurrence.dueDate),
    ).toEqual(["2026-04-30"]);
    const entry = await lastEntry("fixed_item_ended");
    expect(entry.details).toEqual({
      itemId: item.itemId,
      endDate: { before: null, after: "2026-05-31" },
      removedEvents: 1,
      categoryId: catalog.rent,
      accountId: catalog.account,
    });
    expect(entry.subjects).toEqual(
      [`account:${catalog.account}`, `category:${catalog.rent}`, `fixed_plan_item:${item.itemId}`].sort(),
    );
  });

  it("takes the last day of the previous month at the earliest, never before the start", async () => {
    const catalog = await insertCatalog();
    const item = await create(catalog);
    const end = (endDate: string) =>
      endFixedItem(db, { itemId: item.itemId, version: item.version, endDate }, APRIL_START);
    expect(await end("2026-03-30")).toEqual({
      ok: false,
      reason: "invalid",
      problems: [{ field: "endDate", reason: "end-too-early" }],
    });
    expect(await end("2026-01-30")).toEqual({
      ok: false,
      reason: "invalid",
      problems: [{ field: "endDate", reason: "end-before-start" }],
    });
    expect(await entryKinds()).toEqual(["fixed_item_created"]);
    const ended = await end("2026-03-31");
    expect(ended.ok && ended.changed).toBe(true);
    if (!ended.ok) {
      return;
    }
    expect(
      await endFixedItem(
        db,
        { itemId: item.itemId, version: ended.version, endDate: "2026-03-31" },
        APRIL_START,
      ),
    ).toEqual({ ok: true, changed: false, version: ended.version });
    expect(await entryKinds()).toEqual(["fixed_item_created", "fixed_item_ended"]);
  });
});

describe("endFixedItem of an item ended before the previous month", () => {
  it("refuses any new end, so its occurrences never come back into past months", async () => {
    const catalog = await insertCatalog();
    const item = await create(catalog);
    const ended = await endFixedItem(
      db,
      { itemId: item.itemId, version: item.version, endDate: "2026-02-28" },
      new Date("2026-03-15T11:00:00Z"),
    );
    expect(ended.ok && ended.changed).toBe(true);
    if (!ended.ok) {
      return;
    }
    expect(
      await endFixedItem(
        db,
        { itemId: item.itemId, version: ended.version, endDate: "2026-12-31" },
        APRIL_START,
      ),
    ).toEqual({
      ok: false,
      reason: "invalid",
      problems: [{ field: "endDate", reason: "ended-in-past" }],
    });
    expect(await entryKinds()).toEqual(["fixed_item_created", "fixed_item_ended"]);
  });
});

describe("deleteFixedItem", () => {
  it("deletes an item that starts in the current month with its terms and decisions", async () => {
    const catalog = await insertCatalog();
    const item = await create(catalog, {
      schedule: { frequency: "monthly", interval: 1, startDate: "2027-01-01", endDate: null },
    });
    await setOccurrence(db, { itemId: item.itemId, dueDate: "2027-02-01", change: { skip: true } });

    expect(await deleteFixedItem(db, item, YEAR_START)).toEqual({ ok: true });
    expect(await db.select().from(fixedPlanItems)).toEqual([]);
    expect(await db.select().from(fixedPlanItemTerms)).toEqual([]);
    expect(await db.select().from(fixedPlanOccurrences)).toEqual([]);
    const entry = await lastEntry("fixed_item_deleted");
    expect(entry.details).toEqual({
      itemId: item.itemId,
      removedName: "Czynsz testowy",
      terms: [
        {
          effectiveFrom: "2027-01-01",
          amountMinor: 100_000n,
          categoryId: catalog.rent,
          label: null,
          reportingClass: "standard",
          accountId: catalog.account,
        },
      ],
    });
    expect(entry.subjects).toEqual(
      [`account:${catalog.account}`, `category:${catalog.rent}`, `fixed_plan_item:${item.itemId}`].sort(),
    );
  });

  it("refuses an item with an occurrence before the current month, and a stale one", async () => {
    const catalog = await insertCatalog();
    const past = await create(catalog, {
      schedule: { frequency: "monthly", interval: 1, startDate: "2026-12-31", endDate: null },
    });
    expect(await deleteFixedItem(db, past, YEAR_START)).toEqual({
      ok: false,
      reason: "has-history",
    });
    expect(await deleteFixedItem(db, { ...past, version: "1" }, YEAR_START)).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(await entryKinds()).toEqual(["fixed_item_created"]);
  });
});

describe("the history of a fixed item", () => {
  it("names the item by its name, and once deleted by the name its entry kept", async () => {
    const catalog = await insertCatalog();
    const item = await create(catalog, {
      schedule: { frequency: "monthly", interval: 1, startDate: "2027-01-01", endDate: null },
    });
    const subject = { kind: "fixed_plan_item", id: item.itemId } as const;

    const before = await listHistoryEntries(db, { subject }, 1);
    expect(before.items[0].subjects).toContainEqual({ ...subject, name: "Czynsz testowy" });
    expect(await getHistorySubject(db, subject)).toEqual({
      kind: "fixed_plan_item",
      status: "found",
      name: "Czynsz testowy",
    });

    await deleteFixedItem(db, item, YEAR_START);
    const after = await listHistoryEntries(db, { subject }, 1);
    expect(after.total).toBe(2);
    expect(after.items[0].subjects).toContainEqual({
      ...subject,
      name: null,
      removedName: "Czynsz testowy",
    });
    expect(await getHistorySubject(db, subject)).toEqual({
      kind: "fixed_plan_item",
      status: "deleted",
      removedName: "Czynsz testowy",
    });
  });
});
