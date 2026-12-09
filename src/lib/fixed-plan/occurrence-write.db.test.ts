import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { fixedPlanOccurrences, historyEntries, historyEntrySubjects } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import { createFixedItem } from "@/lib/fixed-plan/fixed-item-write";
import { setOccurrence } from "@/lib/fixed-plan/occurrence-write";
import { parseHistoryDetails } from "@/lib/history/entries";
import { type CategoryId, type FixedPlanItemId, FixedPlanItemIdSchema } from "@/lib/ids";

/** When the fixed items of these tests are added: before any of their starts. */
const ADDED_ON = new Date("2024-12-15T12:00:00Z");

// The decisions about single occurrences of a fixed item, on made-up data: a
// skip, another amount and a return to the terms, each with its entry, also
// in a past month; a row of an occurrence exists only while it records
// something, and a write that changes nothing or is refused leaves no entry.

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

let category: CategoryId;
let itemId: FixedPlanItemId;

beforeEach(async () => {
  await truncateTables(pool);
  const root = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
  category = await insertSubcategory(db, root, { name: "Kategoria 1a", kind: "expense" });
  const created = await createFixedItem(
    db,
    {
      name: "Subskrypcja",
      direction: "expense",
      currency: "PLN",
      schedule: { frequency: "monthly", interval: 1, startDate: "2025-01-31", endDate: null },
      note: null,
      terms: {
        amountMinor: 4_000n,
        categoryId: category,
        label: null,
        reportingClass: "standard",
        accountId: null,
      },
    },
    ADDED_ON,
  );
  if (!created.ok) {
    throw new Error("The item was not created.");
  }
  itemId = created.itemId;
});

afterAll(async () => {
  await pool.end();
});

async function occurrences() {
  return db
    .select({
      dueDate: fixedPlanOccurrences.dueDate,
      skipped: fixedPlanOccurrences.skipped,
      amountOverrideMinor: fixedPlanOccurrences.amountOverrideMinor,
    })
    .from(fixedPlanOccurrences)
    .orderBy(asc(fixedPlanOccurrences.dueDate));
}

async function setEntries() {
  const rows = await db
    .select()
    .from(historyEntries)
    .where(eq(historyEntries.kind, "fixed_occurrence_set"))
    .orderBy(asc(historyEntries.id));
  return rows.map((row) => parseHistoryDetails("fixed_occurrence_set", row.details));
}

describe("setOccurrence", () => {
  it("skips an occurrence of a past month and records it about the item and its category", async () => {
    expect(
      await setOccurrence(db, { itemId, dueDate: "2025-02-28", change: { skip: true } }),
    ).toEqual({ ok: true, changed: true });
    expect(await occurrences()).toEqual([
      { dueDate: "2025-02-28", skipped: true, amountOverrideMinor: null },
    ]);
    expect(await setEntries()).toEqual([
      {
        itemId,
        currency: "PLN",
        dueDate: "2025-02-28",
        before: { skipped: false, amountMinor: null },
        after: { skipped: true, amountMinor: null },
        categoryId: category,
        accountId: null,
      },
    ]);
    const [entry] = await db
      .select({ id: historyEntries.id, transactionId: historyEntries.transactionId })
      .from(historyEntries)
      .where(eq(historyEntries.kind, "fixed_occurrence_set"));
    expect(entry.transactionId).toBeNull();
    const subjects = await db
      .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
      .from(historyEntrySubjects)
      .where(eq(historyEntrySubjects.entryId, entry.id));
    expect(subjects.map((subject) => `${subject.kind}:${subject.id}`).sort()).toEqual(
      [`category:${category}`, `fixed_plan_item:${itemId}`].sort(),
    );
  });

  it("gives another amount in place of a skip, and puts it back to the terms, deleting the row", async () => {
    await setOccurrence(db, { itemId, dueDate: "2025-03-31", change: { skip: true } });
    await setOccurrence(db, { itemId, dueDate: "2025-03-31", change: { amountMinor: 4_500n } });
    expect(await occurrences()).toEqual([
      { dueDate: "2025-03-31", skipped: false, amountOverrideMinor: 4_500n },
    ]);
    await setOccurrence(db, { itemId, dueDate: "2025-03-31", change: { reset: true } });
    expect(await occurrences()).toEqual([]);
    expect((await setEntries()).map((details) => [details.before, details.after])).toEqual([
      [
        { skipped: false, amountMinor: null },
        { skipped: true, amountMinor: null },
      ],
      [
        { skipped: true, amountMinor: null },
        { skipped: false, amountMinor: 4_500n },
      ],
      [
        { skipped: false, amountMinor: 4_500n },
        { skipped: false, amountMinor: null },
      ],
    ]);
  });

  it("pins the amount of the terms as another amount, so a later change of the terms leaves it", async () => {
    expect(
      await setOccurrence(db, { itemId, dueDate: "2025-04-30", change: { amountMinor: 4_000n } }),
    ).toEqual({ ok: true, changed: true });
    expect(await occurrences()).toEqual([
      { dueDate: "2025-04-30", skipped: false, amountOverrideMinor: 4_000n },
    ]);
    expect(
      await setOccurrence(db, { itemId, dueDate: "2025-04-30", change: { amountMinor: 4_000n } }),
    ).toEqual({ ok: true, changed: false });
    expect(await setEntries()).toHaveLength(1);
  });

  it("stores no row and no entry for a return or a second skip of an occurrence", async () => {
    expect(
      await setOccurrence(db, { itemId, dueDate: "2025-04-30", change: { reset: true } }),
    ).toEqual({ ok: true, changed: false });
    await setOccurrence(db, { itemId, dueDate: "2025-04-30", change: { skip: true } });
    expect(
      await setOccurrence(db, { itemId, dueDate: "2025-04-30", change: { skip: true } }),
    ).toEqual({ ok: true, changed: false });
    expect(await occurrences()).toHaveLength(1);
    expect(await setEntries()).toHaveLength(1);
  });

  it("refuses a day that is no due date, an amount of zero and an item that is gone", async () => {
    expect(
      await setOccurrence(db, { itemId, dueDate: "2025-02-27", change: { skip: true } }),
    ).toEqual({ ok: false, reason: "not-due-date" });
    expect(
      await setOccurrence(db, { itemId, dueDate: "2024-12-31", change: { skip: true } }),
    ).toEqual({ ok: false, reason: "not-due-date" });
    expect(
      await setOccurrence(db, { itemId, dueDate: "2025-02-28", change: { amountMinor: 0n } }),
    ).toEqual({ ok: false, reason: "amount-invalid" });
    expect(
      await setOccurrence(db, {
        itemId: FixedPlanItemIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000f9"),
        dueDate: "2025-02-28",
        change: { skip: true },
      }),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(await occurrences()).toEqual([]);
    expect(await setEntries()).toEqual([]);
  });
});
