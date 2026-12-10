import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  fixedPlanDismissedCandidates,
  fixedPlanMatches,
  fixedPlanOccurrences,
  historyEntries,
  historyEntrySubjects,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import {
  changeFixedItem,
  createFixedItem,
  deleteFixedItem,
  endFixedItem,
} from "@/lib/fixed-plan/fixed-item-write";
import { confirmMatch, dismissCandidate, undoMatch } from "@/lib/fixed-plan/match-write";
import { matchCandidates } from "@/lib/fixed-plan/matching";
import { setOccurrence } from "@/lib/fixed-plan/occurrence-write";
import { readFixedItem, readMonthOccurrences } from "@/lib/fixed-plan/queries";
import { parseHistoryDetails } from "@/lib/history/entries";
import type {
  AccountId,
  CategoryId,
  FixedPlanItemId,
  HistoryEntryId,
  TransactionId,
} from "@/lib/ids";

/** When the fixed items of these tests are added: before any of their starts. */
const ADDED_ON = new Date("2024-12-15T12:00:00Z");

// The matches of occurrences of fixed items to transactions, on made-up data:
// a match confirmed freezes what the occurrence plans and is recorded about
// the transaction, the item and the category; it is undone, and a candidate
// is turned down; what is refused writes nothing; the writes of the item and
// of single occurrences respect a match.

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

/** 15 March 2026 at noon in Poland. */
const NOW = new Date("2026-03-15T11:00:00Z");

let account: AccountId;
let otherAccount: AccountId;
let euroAccount: AccountId;
let category: CategoryId;
let otherCategory: CategoryId;
let itemId: FixedPlanItemId;

beforeEach(async () => {
  await truncateTables(pool);
  account = await insertAccount(db);
  otherAccount = await insertAccount(db, { name: "bank 2" });
  euroAccount = await insertAccount(db, { name: "bank 3", currency: "EUR" });
  const root = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
  category = await insertSubcategory(db, root, { name: "Kategoria 1a", kind: "expense" });
  otherCategory = await insertSubcategory(db, root, { name: "Kategoria 1b", kind: "expense" });
  const created = await createFixedItem(
    db,
    {
      name: "Czynsz testowy",
      direction: "expense",
      currency: "PLN",
      schedule: { frequency: "monthly", interval: 1, startDate: "2026-01-10", endDate: null },
      note: null,
      terms: {
        amountMinor: 150_000n,
        categoryId: category,
        label: null,
        reportingClass: "business_expense",
        accountId: account,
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

/** A transaction of a bank, without parts unless asked; gives its ID. */
async function insertTransaction(
  bookingDate: string,
  amountMinor: bigint,
  accountId: AccountId = account,
  partCategory?: CategoryId,
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, amountMinor, bookingDate, origin: "manual", description: "Przelew" })
    .returning({ id: transactions.id });
  if (partCategory !== undefined) {
    await db
      .insert(transactionParts)
      .values({ transactionId: row.id, categoryId: partCategory, amountMinor, approved: true });
  }
  return row.id;
}

async function entries() {
  return db
    .select({
      id: historyEntries.id,
      kind: historyEntries.kind,
      transactionId: historyEntries.transactionId,
      details: historyEntries.details,
    })
    .from(historyEntries)
    .where(eq(historyEntries.kind, "fixed_occurrence_matched"))
    .orderBy(asc(historyEntries.id));
}

async function allEntryKinds(): Promise<string[]> {
  const rows = await db
    .select({ kind: historyEntries.kind })
    .from(historyEntries)
    .orderBy(asc(historyEntries.id));
  return rows.map((row) => row.kind);
}

async function subjectsOf(entryId: HistoryEntryId): Promise<string[]> {
  const rows = await db
    .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
    .from(historyEntrySubjects)
    .where(eq(historyEntrySubjects.entryId, entryId));
  return rows.map((row) => `${row.kind}:${row.id}`).sort();
}

async function occurrenceRows() {
  return db
    .select({
      dueDate: fixedPlanOccurrences.dueDate,
      skipped: fixedPlanOccurrences.skipped,
      amountOverrideMinor: fixedPlanOccurrences.amountOverrideMinor,
    })
    .from(fixedPlanOccurrences)
    .orderBy(asc(fixedPlanOccurrences.dueDate));
}

describe("matchCandidates", () => {
  it("offers the transactions of the window in the currency and direction, matched to no other occurrence", async () => {
    const onAccount = await insertTransaction("2026-03-12", -152_000n);
    const elsewhere = await insertTransaction("2026-03-10", -150_000n, otherAccount, category);
    const inCategory = await insertTransaction("2026-03-11", -149_000n, account, category);
    await insertTransaction("2026-03-25", -150_000n);
    await insertTransaction("2026-03-10", 150_000n);
    await insertTransaction("2026-03-10", -150_000n, euroAccount);
    const taken = await insertTransaction("2026-02-24", -150_000n);
    expect(
      await confirmMatch(db, { itemId, dueDate: "2026-02-10", transactionId: taken }),
    ).toEqual({ ok: true });

    const candidates = await matchCandidates(db, { itemId, dueDate: "2026-03-10" });
    expect(candidates.map((candidate) => candidate.id)).toEqual([
      inCategory,
      onAccount,
      elsewhere,
    ]);
    expect(candidates[0]).toMatchObject({
      sameAccount: true,
      sameCategory: true,
      amountDifferenceMinor: -1_000n,
      dayDifference: 1,
      parts: [{ categoryId: category, categoryPath: "Kategoria 1 / Kategoria 1a", label: null }],
    });
  });

  it("offers none for an occurrence that is skipped, matched or not a due date", async () => {
    await insertTransaction("2026-03-10", -150_000n);
    await setOccurrence(db, { itemId, dueDate: "2026-03-10", change: { skip: true } });
    expect(await matchCandidates(db, { itemId, dueDate: "2026-03-10" })).toEqual([]);
    expect(await matchCandidates(db, { itemId, dueDate: "2026-03-11" })).toEqual([]);
  });
});

describe("confirmMatch", () => {
  it("matches a transaction, freezing what the occurrence plans, with its entry", async () => {
    await setOccurrence(db, { itemId, dueDate: "2026-03-10", change: { amountMinor: 151_000n } });
    const paid = await insertTransaction("2026-03-12", -152_000n, otherAccount);
    expect(await confirmMatch(db, { itemId, dueDate: "2026-03-10", transactionId: paid })).toEqual({
      ok: true,
    });

    const [match] = await db.select().from(fixedPlanMatches);
    expect(match).toMatchObject({
      itemId,
      dueDate: "2026-03-10",
      transactionId: paid,
      resolvedAmountMinor: 151_000n,
      resolvedCategoryId: category,
      resolvedLabel: null,
      resolvedReportingClass: "business_expense",
    });
    const [entry] = await entries();
    expect(entry.transactionId).toBe(paid);
    expect(parseHistoryDetails("fixed_occurrence_matched", entry.details)).toEqual({
      itemId,
      dueDate: "2026-03-10",
      currency: "PLN",
      resolved: {
        amountMinor: 151_000n,
        categoryId: category,
        label: null,
        reportingClass: "business_expense",
      },
    });
    expect(await subjectsOf(entry.id)).toEqual(
      [`category:${category}`, `fixed_plan_item:${itemId}`].sort(),
    );

    // The occurrence is paid and still plans the same.
    const [occurrence] = await readMonthOccurrences(db, {
      month: "2026-03",
      currency: "PLN",
      today: "2026-03-15",
    });
    expect(occurrence).toMatchObject({
      status: "matched",
      amountMinor: 151_000n,
      match: { transactionId: paid, bookingDate: "2026-03-12", amountMinor: -152_000n },
    });
  });

  it("creates the row of an occurrence that had none, in a past month too", async () => {
    const paid = await insertTransaction("2026-01-08", -150_000n);
    await confirmMatch(db, { itemId, dueDate: "2026-01-10", transactionId: paid });
    expect(await occurrenceRows()).toEqual([
      { dueDate: "2026-01-10", skipped: false, amountOverrideMinor: null },
    ]);
  });

  it("refuses what it cannot match and writes nothing", async () => {
    const paid = await insertTransaction("2026-03-10", -150_000n);
    const outside = await insertTransaction("2026-03-25", -150_000n);
    const income = await insertTransaction("2026-03-10", 150_000n);
    const euro = await insertTransaction("2026-03-10", -150_000n, euroAccount);
    const dismissed = await insertTransaction("2026-03-11", -150_000n);
    await dismissCandidate(db, { itemId, dueDate: "2026-03-10", transactionId: dismissed });
    const before = await allEntryKinds();

    for (const transactionId of [outside, income, euro, dismissed]) {
      expect(
        await confirmMatch(db, { itemId, dueDate: "2026-03-10", transactionId }),
        transactionId,
      ).toEqual({ ok: false, reason: "not-candidate" });
    }
    expect(await confirmMatch(db, { itemId, dueDate: "2026-03-11", transactionId: paid })).toEqual(
      { ok: false, reason: "not-found" },
    );
    await setOccurrence(db, { itemId, dueDate: "2026-02-10", change: { skip: true } });
    const skippedPaid = await insertTransaction("2026-02-10", -150_000n);
    expect(
      await confirmMatch(db, { itemId, dueDate: "2026-02-10", transactionId: skippedPaid }),
    ).toEqual({ ok: false, reason: "skipped" });
    const afterSkip = await allEntryKinds();
    expect(afterSkip.slice(0, before.length)).toEqual(before);

    await confirmMatch(db, { itemId, dueDate: "2026-03-10", transactionId: paid });
    const other = await insertTransaction("2026-03-09", -150_000n);
    expect(await confirmMatch(db, { itemId, dueDate: "2026-03-10", transactionId: other })).toEqual(
      { ok: false, reason: "already-matched" },
    );
    expect(await confirmMatch(db, { itemId, dueDate: "2026-04-10", transactionId: paid })).toEqual(
      { ok: false, reason: "transaction-taken" },
    );
    expect(await db.select().from(fixedPlanMatches)).toHaveLength(1);
    expect((await allEntryKinds()).filter((kind) => kind === "fixed_occurrence_matched")).toEqual([
      "fixed_occurrence_matched",
    ]);
  });
});

describe("undoMatch", () => {
  it("undoes a match with its entry and deletes the row left with nothing in it", async () => {
    const paid = await insertTransaction("2026-03-10", -150_000n);
    await confirmMatch(db, { itemId, dueDate: "2026-03-10", transactionId: paid });
    expect(await undoMatch(db, { itemId, dueDate: "2026-03-10", transactionId: paid })).toEqual({
      ok: true,
    });
    expect(await db.select().from(fixedPlanMatches)).toEqual([]);
    expect(await occurrenceRows()).toEqual([]);
    const [entry] = await db
      .select()
      .from(historyEntries)
      .where(eq(historyEntries.kind, "fixed_occurrence_unmatched"));
    expect(entry.transactionId).toBe(paid);
    expect(parseHistoryDetails("fixed_occurrence_unmatched", entry.details)).toEqual({
      itemId,
      dueDate: "2026-03-10",
      currency: "PLN",
      resolved: {
        amountMinor: 150_000n,
        categoryId: category,
        label: null,
        reportingClass: "business_expense",
      },
    });
    expect(await subjectsOf(entry.id)).toEqual(
      [`category:${category}`, `fixed_plan_item:${itemId}`].sort(),
    );
    // Expected again, and the transaction is a candidate again.
    expect(
      (await matchCandidates(db, { itemId, dueDate: "2026-03-10" })).map((each) => each.id),
    ).toEqual([paid]);
  });

  it("keeps the row of an occurrence with another amount or a candidate turned down", async () => {
    await setOccurrence(db, { itemId, dueDate: "2026-03-10", change: { amountMinor: 151_000n } });
    const dismissed = await insertTransaction("2026-04-01", -150_000n);
    expect(
      await dismissCandidate(db, { itemId, dueDate: "2026-04-10", transactionId: dismissed }),
    ).toEqual({ ok: true, changed: true });
    const paid = await insertTransaction("2026-03-10", -150_000n);
    const paidApril = await insertTransaction("2026-04-10", -150_000n);
    await confirmMatch(db, { itemId, dueDate: "2026-03-10", transactionId: paid });
    await confirmMatch(db, { itemId, dueDate: "2026-04-10", transactionId: paidApril });
    await undoMatch(db, { itemId, dueDate: "2026-03-10" });
    await undoMatch(db, { itemId, dueDate: "2026-04-10" });
    expect(await occurrenceRows()).toEqual([
      { dueDate: "2026-03-10", skipped: false, amountOverrideMinor: 151_000n },
      { dueDate: "2026-04-10", skipped: false, amountOverrideMinor: null },
    ]);
  });

  it("refuses an occurrence that is not matched, or matched to another transaction", async () => {
    const paid = await insertTransaction("2026-03-10", -150_000n);
    const other = await insertTransaction("2026-03-11", -150_000n);
    expect(await undoMatch(db, { itemId, dueDate: "2026-03-10" })).toEqual({
      ok: false,
      reason: "not-matched",
    });
    await confirmMatch(db, { itemId, dueDate: "2026-03-10", transactionId: paid });
    expect(await undoMatch(db, { itemId, dueDate: "2026-03-10", transactionId: other })).toEqual({
      ok: false,
      reason: "not-matched",
    });
    expect(await db.select().from(fixedPlanMatches)).toHaveLength(1);
    expect(await allEntryKinds()).not.toContain("fixed_occurrence_unmatched");
  });
});

describe("dismissCandidate", () => {
  it("turns a candidate down for an occurrence, once, with its entry", async () => {
    const candidate = await insertTransaction("2026-03-20", -150_000n);
    expect(
      await dismissCandidate(db, { itemId, dueDate: "2026-03-10", transactionId: candidate }),
    ).toEqual({ ok: true, changed: true });
    expect(
      await dismissCandidate(db, { itemId, dueDate: "2026-03-10", transactionId: candidate }),
    ).toEqual({ ok: true, changed: false });
    expect(await matchCandidates(db, { itemId, dueDate: "2026-03-10" })).toEqual([]);
    expect(await db.select().from(fixedPlanDismissedCandidates)).toHaveLength(1);
    expect(await occurrenceRows()).toEqual([
      { dueDate: "2026-03-10", skipped: false, amountOverrideMinor: null },
    ]);
    const rows = await db
      .select()
      .from(historyEntries)
      .where(eq(historyEntries.kind, "fixed_candidate_dismissed"));
    expect(rows).toHaveLength(1);
    expect(rows[0].transactionId).toBe(candidate);
    expect(parseHistoryDetails("fixed_candidate_dismissed", rows[0].details)).toEqual({
      itemId,
      dueDate: "2026-03-10",
      categoryId: category,
    });
    expect(await subjectsOf(rows[0].id)).toEqual(
      [`category:${category}`, `fixed_plan_item:${itemId}`].sort(),
    );

    // A return of the occurrence to its terms keeps the row of the candidate turned down.
    await setOccurrence(db, { itemId, dueDate: "2026-03-10", change: { skip: true } });
    await setOccurrence(db, { itemId, dueDate: "2026-03-10", change: { reset: true } });
    expect(await occurrenceRows()).toEqual([
      { dueDate: "2026-03-10", skipped: false, amountOverrideMinor: null },
    ]);
  });

  it("refuses an occurrence that is matched, and a transaction that is no candidate", async () => {
    const paid = await insertTransaction("2026-03-10", -150_000n);
    const other = await insertTransaction("2026-03-11", -150_000n);
    const outside = await insertTransaction("2026-05-01", -150_000n);
    expect(
      await dismissCandidate(db, { itemId, dueDate: "2026-03-10", transactionId: outside }),
    ).toEqual({ ok: false, reason: "not-candidate" });
    await confirmMatch(db, { itemId, dueDate: "2026-03-10", transactionId: paid });
    expect(
      await dismissCandidate(db, { itemId, dueDate: "2026-03-10", transactionId: other }),
    ).toEqual({ ok: false, reason: "matched" });
    expect(await allEntryKinds()).not.toContain("fixed_candidate_dismissed");
  });
});

describe("the writes of the item and of single occurrences with a match", () => {
  it("refuse a skip or another amount of a matched occurrence", async () => {
    const paid = await insertTransaction("2026-03-10", -150_000n);
    await confirmMatch(db, { itemId, dueDate: "2026-03-10", transactionId: paid });
    expect(
      await setOccurrence(db, { itemId, dueDate: "2026-03-10", change: { skip: true } }),
    ).toEqual({ ok: false, reason: "matched" });
    expect(
      await setOccurrence(db, { itemId, dueDate: "2026-03-10", change: { amountMinor: 1n } }),
    ).toEqual({ ok: false, reason: "matched" });
  });

  it("refuse an end before a matched occurrence and a delete of an item with a match", async () => {
    const paid = await insertTransaction("2026-04-10", -150_000n);
    await confirmMatch(db, { itemId, dueDate: "2026-04-10", transactionId: paid });
    const item = await readFixedItem(db, itemId);
    if (item === null) {
      throw new Error("The item is gone.");
    }
    expect(item.lastMatchedDueDate).toBe("2026-04-10");
    expect(
      await endFixedItem(db, { itemId, version: item.version, endDate: "2026-04-09" }, NOW),
    ).toEqual({
      ok: false,
      reason: "invalid",
      problems: [{ field: "endDate", reason: "matched-after-end" }],
    });
    expect(
      await endFixedItem(db, { itemId, version: item.version, endDate: "2026-04-10" }, NOW),
    ).toMatchObject({ ok: true, changed: true });
  });

  it("refuse the delete of an item whose occurrence is matched, though it starts this month", async () => {
    const created = await createFixedItem(
      db,
      {
        name: "Subskrypcja",
        direction: "expense",
        currency: "PLN",
        schedule: { frequency: "monthly", interval: 1, startDate: "2026-03-12", endDate: null },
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
    const paid = await insertTransaction("2026-03-12", -4_000n);
    await confirmMatch(db, { itemId: created.itemId, dueDate: "2026-03-12", transactionId: paid });
    expect(
      await deleteFixedItem(db, { itemId: created.itemId, version: created.version }, NOW),
    ).toEqual({ ok: false, reason: "has-history" });
  });

  it("leave a matched occurrence as it was frozen when the terms change", async () => {
    const paid = await insertTransaction("2026-03-10", -150_000n);
    await confirmMatch(db, { itemId, dueDate: "2026-03-10", transactionId: paid });
    const item = await readFixedItem(db, itemId);
    if (item === null) {
      throw new Error("The item is gone.");
    }
    expect(
      await changeFixedItem(
        db,
        {
          itemId,
          version: item.version,
          fromMonth: "2026-03",
          name: "Czynsz testowy",
          note: null,
          terms: {
            amountMinor: 160_000n,
            categoryId: otherCategory,
            label: null,
            reportingClass: "standard",
            accountId: account,
          },
        },
        NOW,
      ),
    ).toMatchObject({ ok: true });
    const [occurrence] = await readMonthOccurrences(db, {
      month: "2026-03",
      currency: "PLN",
      today: "2026-03-15",
    });
    expect(occurrence).toMatchObject({
      status: "matched",
      amountMinor: 150_000n,
      categoryId: category,
      reportingClass: "business_expense",
      category: { path: "Kategoria 1 / Kategoria 1a" },
      termsAmountMinor: 160_000n,
    });
  });
});

describe("the tables of the matches", () => {
  it("let a transaction pay one occurrence only, and go with a deleted transaction", async () => {
    const paid = await insertTransaction("2026-03-10", -150_000n);
    await confirmMatch(db, { itemId, dueDate: "2026-03-10", transactionId: paid });
    await db.insert(fixedPlanOccurrences).values({ itemId, dueDate: "2026-04-10" });
    await expect(
      db.insert(fixedPlanMatches).values({
        itemId,
        dueDate: "2026-04-10",
        transactionId: paid,
        resolvedAmountMinor: 1n,
        resolvedCategoryId: category,
        resolvedLabel: null,
        resolvedReportingClass: "standard",
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(fixedPlanMatches).values({
        itemId,
        dueDate: "2026-04-10",
        transactionId: await insertTransaction("2026-04-10", -1n),
        resolvedAmountMinor: 0n,
        resolvedCategoryId: category,
        resolvedLabel: null,
        resolvedReportingClass: "standard",
      }),
    ).rejects.toThrow();
    // A match needs the row of its occurrence.
    await expect(
      db.insert(fixedPlanMatches).values({
        itemId,
        dueDate: "2026-05-10",
        transactionId: await insertTransaction("2026-05-10", -1n),
        resolvedAmountMinor: 1n,
        resolvedCategoryId: category,
        resolvedLabel: null,
        resolvedReportingClass: "standard",
      }),
    ).rejects.toThrow();

    const dismissed = await insertTransaction("2026-03-11", -150_000n);
    await db.insert(fixedPlanDismissedCandidates).values({
      itemId,
      dueDate: "2026-04-10",
      transactionId: dismissed,
    });
    await db.delete(transactions).where(eq(transactions.id, paid));
    await db.delete(transactions).where(eq(transactions.id, dismissed));
    expect(await db.select().from(fixedPlanMatches)).toEqual([]);
    expect(await db.select().from(fixedPlanDismissedCandidates)).toEqual([]);
  });
});
