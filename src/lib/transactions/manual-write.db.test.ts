import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  fixedPlanMatches,
  fixedPlanOccurrences,
  historyEntries,
  historyEntrySubjects,
  tags,
  transactionParts,
  transactions,
  transactionTags,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory, insertTag } from "@/lib/db/test-rows";
import { createFixedItem } from "@/lib/fixed-plan/fixed-item-write";
import { confirmMatch } from "@/lib/fixed-plan/match-write";
import { readMonthOccurrences } from "@/lib/fixed-plan/queries";
import { parseHistoryDetails } from "@/lib/history/entries";
import { AccountIdSchema, CategoryIdSchema, type TransactionId, TransactionIdSchema } from "@/lib/ids";
import { monthTotals } from "@/lib/reporting/month-totals";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { COMMENT_MAX_LENGTH } from "@/lib/transactions/comment";
import { DESCRIPTION_MAX_LENGTH } from "@/lib/transactions/manual-fields";
import {
  createManualTransaction,
  type CreateManualTransactionInput,
  deleteManualTransaction,
} from "@/lib/transactions/manual-write";
import { getTransaction } from "@/lib/transactions/queries";
import { updateTransactionSettings } from "@/lib/transactions/settings-write";

/** When the fixed items of these tests are added: before any of their starts. */
const ADDED_ON = new Date("2024-12-15T12:00:00Z");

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
const missingCategory = CategoryIdSchema.parse("0190a000-0000-7000-8000-0000000000c1");
const missingTransaction = TransactionIdSchema.parse("0190a000-0000-7000-8000-0000000000d1");

/** A cash expense of 12,50 PLN on 2026-03-15 to `accountId`, without a category. */
function cashExpense(
  accountId: CreateManualTransactionInput["accountId"],
  fields: Partial<CreateManualTransactionInput> = {},
): CreateManualTransactionInput {
  return {
    accountId,
    bookingDate: "2026-03-15",
    direction: "expense",
    amount: "12,50",
    description: "  zakupy na targu  ",
    comment: "",
    category: null,
    ...fields,
  };
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

/** Every history entry in the order it was written, with its details read back. */
async function historyOf() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    details: parseHistoryDetails(row.kind, row.details),
  }));
}

async function subjectsOf() {
  return db
    .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
    .from(historyEntrySubjects);
}

/** The rows a refused write must leave as they were. */
async function everything() {
  return {
    transactions: await db.select().from(transactions),
    parts: await db.select().from(transactionParts),
    history: await historyOf(),
  };
}

/** The expense of 2026-03 in PLN in the personal view, and its approved count. */
async function march() {
  const [row] = await monthTotals(db, { month: "2026-03", currency: "PLN", view: "personal" });
  return row === undefined ? null : { expense: row.expense, approvedCount: row.approvedCount };
}

describe("createManualTransaction", () => {
  it("adds a transaction without a category that waits for its classification", async () => {
    const account = await insertAccount(db, { name: "gotówka", type: "cash" });

    const result = await createManualTransaction(db, cashExpense(account));
    if (!result.ok) {
      throw new Error(`refused: ${result.reason}`);
    }

    const added = await getTransaction(db, result.id);
    expect(added).toMatchObject({
      origin: "manual",
      accountId: account,
      bookingDate: "2026-03-15",
      amountMinor: -1250n,
      description: "zakupy na targu",
      comment: null,
      state: "unclassified",
      parts: [],
    });
    expect(await historyOf()).toEqual([
      {
        kind: "transaction_created",
        source: "manual",
        transactionId: result.id,
        details: {
          accountId: account,
          bookingDate: "2026-03-15",
          amountMinor: -1250n,
          currency: "PLN",
          parts: [],
        },
      },
    ]);
    expect(await subjectsOf()).toEqual([{ kind: "account", id: account }]);
    expect(await march()).toMatchObject({ approvedCount: 0 });
  });

  it("adds an inflow with a positive amount and keeps the comment", async () => {
    const account = await insertAccount(db);

    const result = await createManualTransaction(
      db,
      cashExpense(account, { direction: "income", amount: "1 000", comment: "  od osoby B " }),
    );
    if (!result.ok) {
      throw new Error(`refused: ${result.reason}`);
    }

    expect(await getTransaction(db, result.id)).toMatchObject({
      amountMinor: 100000n,
      comment: "od osoby B",
    });
  });

  it("adds a transaction with a category as approved, in one part and one entry, counted in the month", async () => {
    const account = await insertAccount(db);
    const root = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    const category = await insertSubcategory(db, root, {
      name: "Podkategoria 1",
      kind: "expense",
    });

    const result = await createManualTransaction(
      db,
      cashExpense(account, {
        category: { categoryId: category, label: "ignored", reportingClass: "standard" },
      }),
    );
    if (!result.ok) {
      throw new Error(`refused: ${result.reason}`);
    }

    const added = await getTransaction(db, result.id);
    expect(added?.state).toBe("approved");
    expect(added?.parts).toMatchObject([
      {
        categoryId: category,
        amountMinor: -1250n,
        label: null,
        reportingClass: "standard",
        approved: true,
      },
    ]);
    const history = await historyOf();
    expect(history).toEqual([
      {
        kind: "transaction_created",
        source: "manual",
        transactionId: result.id,
        details: {
          accountId: account,
          bookingDate: "2026-03-15",
          amountMinor: -1250n,
          currency: "PLN",
          parts: [
            {
              categoryId: category,
              amountMinor: -1250n,
              label: null,
              reportingClass: "standard",
              approved: true,
            },
          ],
        },
      },
    ]);
    // Never the description or the comment.
    expect(JSON.stringify(await db.select({ details: historyEntries.details }).from(historyEntries))).not.toContain(
      "targu",
    );
    expect(await march()).toEqual({ expense: 1250n, approvedCount: 1 });
  });

  it("keeps the label of a labeled category in its spelling there and requires one", async () => {
    const account = await insertAccount(db);
    const labeled = await insertRootCategory(db, {
      name: "Kategoria 2",
      kind: "expense",
      type: "labeled",
    });
    const category = { categoryId: labeled, reportingClass: "business_tax" as const };

    expect(
      await createManualTransaction(db, cashExpense(account, { category: { ...category, label: " " } })),
    ).toEqual({ ok: false, reason: "label-required" });

    const result = await createManualTransaction(
      db,
      cashExpense(account, { category: { ...category, label: " etykieta 1 " } }),
    );
    if (!result.ok) {
      throw new Error(`refused: ${result.reason}`);
    }
    // Trimmed, with a capital first letter: a label new to the category.
    expect((await getTransaction(db, result.id))?.parts).toMatchObject([
      { label: "Etykieta 1", reportingClass: "business_tax", approved: true },
    ]);

    // A second one takes the spelling the category uses now.
    const second = await createManualTransaction(
      db,
      cashExpense(account, { category: { ...category, label: "ETYKIETA 1" } }),
    );
    if (!second.ok) {
      throw new Error(`refused: ${second.reason}`);
    }
    expect((await getTransaction(db, second.id))?.parts).toMatchObject([{ label: "Etykieta 1" }]);
  });

  it("refuses a category that is not there or has subcategories, writing nothing", async () => {
    const account = await insertAccount(db);
    const root = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    await insertSubcategory(db, root, { name: "Podkategoria 1", kind: "expense" });
    const before = await everything();

    expect(
      await createManualTransaction(
        db,
        cashExpense(account, {
          category: { categoryId: missingCategory, label: null, reportingClass: "standard" },
        }),
      ),
    ).toEqual({ ok: false, reason: "category-not-found" });
    expect(
      await createManualTransaction(
        db,
        cashExpense(account, {
          category: { categoryId: root, label: null, reportingClass: "standard" },
        }),
      ),
    ).toEqual({ ok: false, reason: "category-not-selectable" });
    expect(await everything()).toEqual(before);
  });

  it("refuses an amount of zero, a bad format and too many decimal places, writing nothing", async () => {
    const account = await insertAccount(db);
    const jpy = await insertAccount(db, { name: "bank 2", currency: "JPY" });
    const before = await everything();

    for (const amount of ["0", "0,00"]) {
      expect(await createManualTransaction(db, cashExpense(account, { amount }))).toEqual({
        ok: false,
        reason: "amount-zero",
        currency: "PLN",
      });
    }
    expect(await createManualTransaction(db, cashExpense(account, { amount: "" }))).toEqual({
      ok: false,
      reason: "amount-missing",
      currency: "PLN",
    });
    for (const amount of ["12,5a", "-12,50", "1.2.3"]) {
      expect(await createManualTransaction(db, cashExpense(account, { amount }))).toEqual({
        ok: false,
        reason: "amount-invalid",
        currency: "PLN",
      });
    }
    expect(await createManualTransaction(db, cashExpense(account, { amount: "12,505" }))).toEqual({
      ok: false,
      reason: "amount-too-precise",
      currency: "PLN",
    });
    expect(await createManualTransaction(db, cashExpense(jpy, { amount: "12,5" }))).toEqual({
      ok: false,
      reason: "amount-too-precise",
      currency: "JPY",
    });
    expect(await everything()).toEqual(before);
  });

  it("refuses a date that is no real date of 1900–2999, a long description and comment, and an unknown account", async () => {
    const account = await insertAccount(db);
    const before = await everything();

    for (const bookingDate of ["2026-02-30", "1899-12-31", "3000-01-01", "15.03.2026", ""]) {
      expect(await createManualTransaction(db, cashExpense(account, { bookingDate }))).toEqual({
        ok: false,
        reason: "date-invalid",
        currency: "PLN",
      });
    }
    expect(
      await createManualTransaction(
        db,
        cashExpense(account, { description: "o".repeat(DESCRIPTION_MAX_LENGTH + 1) }),
      ),
    ).toEqual({ ok: false, reason: "description-too-long", currency: "PLN" });
    expect(
      await createManualTransaction(
        db,
        cashExpense(account, { comment: "k".repeat(COMMENT_MAX_LENGTH + 1) }),
      ),
    ).toEqual({ ok: false, reason: "comment-too-long" });
    expect(await createManualTransaction(db, cashExpense(missingAccount))).toEqual({
      ok: false,
      reason: "account-not-found",
    });
    expect(await everything()).toEqual(before);

    // The limits themselves are accepted, and a blank description is none.
    const result = await createManualTransaction(
      db,
      cashExpense(account, { bookingDate: "1900-01-01", description: " " }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect((await getTransaction(db, result.id))?.description).toBeNull();
    }
  });
});

describe("deleteManualTransaction", () => {
  it("deletes a transaction added by hand with its parts, and keeps a snapshot without its description", async () => {
    const account = await insertAccount(db);
    const category = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    const added = await createManualTransaction(
      db,
      cashExpense(account, {
        comment: "komentarz",
        category: { categoryId: category, label: null, reportingClass: "standard" },
      }),
    );
    if (!added.ok) {
      throw new Error(`refused: ${added.reason}`);
    }

    expect(
      await deleteManualTransaction(db, {
        transactionId: added.id,
        version: await versionOf(added.id),
      }),
    ).toEqual({ ok: true });

    expect(await db.select().from(transactions)).toEqual([]);
    expect(await db.select().from(transactionParts)).toEqual([]);
    const history = await historyOf();
    expect(history.map((entry) => entry.kind)).toEqual(["transaction_created", "transaction_deleted"]);
    expect(history[1]).toEqual({
      kind: "transaction_deleted",
      source: "manual",
      transactionId: added.id,
      details: {
        accountId: account,
        bookingDate: "2026-03-15",
        amountMinor: -1250n,
        currency: "PLN",
        parts: [
          {
            categoryId: category,
            amountMinor: -1250n,
            label: null,
            reportingClass: "standard",
            approved: true,
          },
        ],
      },
    });
    const stored = JSON.stringify(
      await db.select({ details: historyEntries.details }).from(historyEntries),
    );
    expect(stored).not.toContain("targu");
    expect(stored).not.toContain("komentarz");
    expect(await march()).toBeNull();
  });

  it("keeps the tags of a deleted transaction in its entry, and the tags themselves", async () => {
    const account = await insertAccount(db);
    const added = await createManualTransaction(db, cashExpense(account));
    if (!added.ok) {
      throw new Error(`refused: ${added.reason}`);
    }
    const first = await insertTag(db, "wyjazd A");
    const second = await insertTag(db, "remont", "tag_2");
    await insertTag(db, "bez transakcji", "tag_3");
    await db.insert(transactionTags).values([
      { transactionId: added.id, tagId: second },
      { transactionId: added.id, tagId: first },
    ]);

    expect(
      await deleteManualTransaction(db, {
        transactionId: added.id,
        version: await versionOf(added.id),
      }),
    ).toEqual({ ok: true });

    expect((await historyOf()).at(-1)).toMatchObject({
      kind: "transaction_deleted",
      details: { tagIds: [first, second] },
    });
    expect(
      (await subjectsOf()).filter((subject) => subject.kind === "tag").map((subject) => subject.id),
    ).toEqual(expect.arrayContaining([first, second]));
    expect(await db.select().from(transactionTags)).toEqual([]);
    expect(await db.select().from(tags)).toHaveLength(3);
  });

  it("refuses a stale version, an unknown transaction and one not added by hand, deleting nothing", async () => {
    const account = await insertAccount(db);
    const added = await createManualTransaction(db, cashExpense(account));
    if (!added.ok) {
      throw new Error(`refused: ${added.reason}`);
    }
    const [migrated] = await db
      .insert(transactions)
      .values({
        accountId: account,
        bookingDate: "2026-03-16",
        amountMinor: -700n,
        origin: "legacy_migration",
      })
      .returning({ id: transactions.id });
    const before = await everything();

    expect(
      await deleteManualTransaction(db, { transactionId: added.id, version: "1" }),
    ).toEqual({ ok: false, reason: "stale" });
    expect(
      await deleteManualTransaction(db, {
        transactionId: missingTransaction,
        version: await versionOf(added.id),
      }),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(
      await deleteManualTransaction(db, {
        transactionId: migrated.id,
        version: await versionOf(migrated.id),
      }),
    ).toEqual({ ok: false, reason: "not-manual" });
    expect(await everything()).toEqual(before);
  });
});

describe("a transaction added by hand that paid an occurrence of a fixed item", () => {
  /** An expense added by hand, matched to the occurrence of 15 March of a monthly item. */
  async function matchedExpense() {
    const account = await insertAccount(db);
    const category = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
    const item = await createFixedItem(
      db,
      {
        name: "Subskrypcja",
        direction: "expense",
        currency: "PLN",
        schedule: { frequency: "monthly", interval: 1, startDate: "2026-01-15", endDate: null },
        note: null,
        terms: {
          amountMinor: 1_250n,
          categoryId: category,
          label: null,
          reportingClass: "standard",
          accountId: null,
        },
      },
      ADDED_ON,
    );
    if (!item.ok) {
      throw new Error("The item was not created.");
    }
    const added = await createManualTransaction(db, cashExpense(account));
    if (!added.ok) {
      throw new Error(`refused: ${added.reason}`);
    }
    expect(
      await confirmMatch(db, {
        itemId: item.itemId,
        dueDate: "2026-03-15",
        transactionId: added.id,
      }),
    ).toEqual({ ok: true });
    return { account, itemId: item.itemId, transactionId: added.id };
  }

  async function marchOccurrence() {
    const [occurrence] = await readMonthOccurrences(db, {
      month: "2026-03",
      currency: "PLN",
      today: "2026-03-20",
    });
    return occurrence;
  }

  it("breaks the match when deleted, records it in the entry, and the occurrence is expected again", async () => {
    const { account, itemId, transactionId } = await matchedExpense();
    expect(
      await deleteManualTransaction(db, { transactionId, version: await versionOf(transactionId) }),
    ).toEqual({ ok: true });

    expect(await db.select().from(fixedPlanMatches)).toEqual([]);
    expect(await db.select().from(fixedPlanOccurrences)).toEqual([]);
    expect((await marchOccurrence()).status).toBe("expected");
    const deleted = (await historyOf()).at(-1);
    expect(deleted).toEqual({
      kind: "transaction_deleted",
      source: "manual",
      transactionId,
      details: {
        accountId: account,
        bookingDate: "2026-03-15",
        amountMinor: -1250n,
        currency: "PLN",
        parts: [],
        fixedPlanMatch: { itemId, dueDate: "2026-03-15" },
      },
    });
    const [entry] = await db
      .select({ id: historyEntries.id })
      .from(historyEntries)
      .where(eq(historyEntries.kind, "transaction_deleted"));
    const subjects = await db
      .select({ kind: historyEntrySubjects.subjectKind, id: historyEntrySubjects.subjectId })
      .from(historyEntrySubjects)
      .where(eq(historyEntrySubjects.entryId, entry.id));
    expect(subjects.map((subject) => `${subject.kind}:${subject.id}`).sort()).toEqual(
      [`account:${account}`, `fixed_plan_item:${itemId}`].sort(),
    );
  });

  it("keeps the match when its date and amount are corrected, even out of the window", async () => {
    const { account, transactionId } = await matchedExpense();
    expect(
      await updateTransactionSettings(db, {
        transactionId,
        version: await versionOf(transactionId),
        accountId: account,
        personOverrideId: "account",
        scopeOverride: "account",
        comment: "",
        manual: {
          bookingDate: "2026-04-30",
          direction: "expense",
          amount: "20,00",
          description: "zakupy na targu",
        },
      }),
    ).toMatchObject({ ok: true, unchanged: false });
    expect(await db.select().from(fixedPlanMatches)).toHaveLength(1);
    expect(await marchOccurrence()).toMatchObject({
      status: "matched",
      amountMinor: 1_250n,
      match: { transactionId, bookingDate: "2026-04-30", amountMinor: -2_000n },
    });
  });
});
