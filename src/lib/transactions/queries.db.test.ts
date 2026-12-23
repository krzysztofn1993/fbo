import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  bankConnectionAccounts,
  bankConnections,
  bankSyncRuns,
  categorySuggestions,
  legacyTransactionSources,
  possibleDuplicates,
  transactionBankSources,
  transactionParts,
  transactions,
  transactionTags,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { updateAccount } from "@/lib/catalog/account-write";
import { createFixedItem } from "@/lib/fixed-plan/fixed-item-write";
import { confirmMatch } from "@/lib/fixed-plan/match-write";
import {
  insertAccount,
  insertPerson,
  insertRootCategory,
  insertSubcategory,
  insertTag,
  starterPersonId,
  type TestCategoryFields,
} from "@/lib/db/test-rows";
import {
  type AccountId,
  type CategoryId,
  type TagId,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";
import { CLASSIFICATION_STATE_CASES } from "@/lib/transactions/classification-state-cases";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { approveCategory } from "@/lib/transactions/classification-write";
import type { TransactionFilters } from "@/lib/transactions/filters";
import {
  getTransaction,
  listMoveGroups,
  listTaxLabels,
  listTransactions,
  TRANSACTIONS_PAGE_SIZE,
} from "@/lib/transactions/queries";

// One connection, so the UUIDv7 IDs of rows inserted one after another grow
// in insertion order.
const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** A transaction moved over from the old version unless the test says otherwise. */
type NewTransaction = Omit<typeof transactions.$inferInsert, "accountId" | "origin"> &
  Partial<Pick<typeof transactions.$inferInsert, "origin">>;
type NewPart = Omit<typeof transactionParts.$inferInsert, "transactionId" | "categoryId"> & {
  categoryId?: CategoryId;
};


/**
 * Inserts a category through the shared helper: a root after the roots there
 * are (a fresh database starts with the built-in refunds), a subcategory at
 * `position` or after its siblings.
 */
function insertCategory(
  values: TestCategoryFields & { parentId?: CategoryId | null },
): Promise<CategoryId> {
  const { parentId, ...fields } = values;
  return parentId === undefined || parentId === null
    ? insertRootCategory(db, fields)
    : insertSubcategory(db, parentId, fields);
}

/** Inserts one transaction and its parts; parts default to the given category. */
async function insertTransaction(
  accountId: AccountId,
  categoryId: CategoryId,
  values: NewTransaction,
  parts: NewPart[] = [],
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, origin: "legacy_migration", ...values })
    .returning({ id: transactions.id });
  for (const part of parts) {
    await db
      .insert(transactionParts)
      .values({ transactionId: row.id, categoryId, ...part });
  }
  return row.id;
}

/** Inserts `n` transactions one by one, booking dates going back a day each time. */
async function insertMany(
  accountId: AccountId,
  categoryId: CategoryId,
  n: number,
): Promise<TransactionId[]> {
  const ids: TransactionId[] = [];
  const start = Date.UTC(2026, 0, 1);
  for (let i = 0; i < n; i += 1) {
    const bookingDate = new Date(start - i * 86_400_000).toISOString().slice(0, 10);
    ids.push(await insertTransaction(accountId, categoryId, { bookingDate, amountMinor: -100n }));
  }
  return ids;
}

describe("listTransactions", () => {
  it("orders by booking date, newest first, and by ID within a date", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const older = await insertTransaction(account, category, {
      bookingDate: "2026-03-01",
      amountMinor: -100n,
      description: "starsza",
    });
    const firstOfDay = await insertTransaction(account, category, {
      bookingDate: "2026-03-05",
      amountMinor: -200n,
      description: "pierwsza z dnia",
    });
    const newer = await insertTransaction(account, category, {
      bookingDate: "2026-03-09",
      amountMinor: -300n,
      description: "nowsza",
    });
    const secondOfDay = await insertTransaction(account, category, {
      bookingDate: "2026-03-05",
      amountMinor: -400n,
      description: "druga z dnia",
    });
    expect(secondOfDay > firstOfDay).toBe(true);

    const list = await listTransactions(db, {}, 1);
    expect(list.items.map((item) => item.id)).toEqual([newer, secondOfDay, firstOfDay, older]);
    expect(list).toMatchObject({ total: 4, page: 1, pageCount: 1 });
  });

  it("returns the display fields with the account name and currency", async () => {
    const account = await insertAccount(db, { name: "konto 1", currency: "EUR" });
    const root = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const child = await insertCategory({
      parentId: root,
      name: "Podkategoria 1",
      kind: "expense",
      position: 0,
    });
    const id = await insertTransaction(
      account,
      child,
      { bookingDate: "2026-04-01", amountMinor: -1234n, description: "opis 1" },
      [
        { amountMinor: -1000n, approved: true },
        { categoryId: root, amountMinor: -234n, approved: true },
      ],
    );

    const [{ version }] = await db
      .select({ version: transactionVersion })
      .from(transactions)
      .where(eq(transactions.id, id));

    const { items } = await listTransactions(db, {}, 1);
    expect(items).toEqual([
      {
        id,
        bookingDate: "2026-04-01",
        description: "opis 1",
        accountName: "konto 1",
        currency: "EUR",
        amountMinor: -1234n,
        reportingScopeOverride: null,
        hasComment: false,
        state: "approved",
        parts: [
          { categoryName: "Podkategoria 1", parentCategoryName: "Kategoria A" },
          { categoryName: "Kategoria A", parentCategoryName: null },
        ],
        hasPossibleDuplicate: false,
        categorySuggestion: null,
        version,
        quickApproval: null,
        tags: [],
      },
    ]);
  });

  it("gives each row its own tags, in Polish order of the names", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const both = await insertTransaction(account, category, {
      bookingDate: "2026-04-03",
      amountMinor: -100n,
    });
    const none = await insertTransaction(account, category, {
      bookingDate: "2026-04-02",
      amountMinor: -100n,
    });
    const one = await insertTransaction(account, category, {
      bookingDate: "2026-04-01",
      amountMinor: -100n,
    });
    const trip = await insertTag(db, "zlot", "tag_2");
    const lodz = await insertTag(db, "łódź", "tag_5");
    await insertTag(db, "na żadnej transakcji");
    await db.insert(transactionTags).values([
      { transactionId: both, tagId: trip },
      { transactionId: both, tagId: lodz },
      { transactionId: one, tagId: trip },
    ]);

    const { items } = await listTransactions(db, {}, 1);
    expect(items.map((item) => [item.id, item.tags])).toEqual([
      [
        both,
        [
          { id: lodz, name: "łódź", color: "tag_5" },
          { id: trip, name: "zlot", color: "tag_2" },
        ],
      ],
      [none, []],
      [one, [{ id: trip, name: "zlot", color: "tag_2" }]],
    ]);
  });

  it("offers a quick approval only to an unclassified row and a review row of one part", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const labeled = await insertCategory({ name: "Kategoria B", kind: "expense", type: "labeled" });
    const unclassified = await insertTransaction(account, category, {
      bookingDate: "2026-05-05",
      amountMinor: -500n,
    });
    const reviewOnePart = await insertTransaction(
      account,
      labeled,
      { bookingDate: "2026-05-04", amountMinor: -500n },
      [{ amountMinor: -500n, approved: false, label: "Etykieta 1", reportingClass: "business_tax" }],
    );
    const reviewSplit = await insertTransaction(
      account,
      category,
      { bookingDate: "2026-05-03", amountMinor: -500n },
      [
        { amountMinor: -300n, approved: true },
        { amountMinor: -200n, approved: false },
      ],
    );
    const approvedOnePart = await insertTransaction(
      account,
      category,
      { bookingDate: "2026-05-02", amountMinor: -500n },
      [{ amountMinor: -500n, approved: true }],
    );
    const versions = await db
      .select({ id: transactions.id, version: transactionVersion })
      .from(transactions);

    const { items } = await listTransactions(db, {}, 1);
    expect(items.map((item) => [item.id, item.quickApproval])).toEqual([
      [unclassified, { part: null, fixedPlanHint: null }],
      [
        reviewOnePart,
        {
          part: { categoryId: labeled, label: "Etykieta 1", reportingClass: "business_tax" },
          fixedPlanHint: null,
        },
      ],
      [reviewSplit, null],
      [approvedOnePart, null],
    ]);
    expect(new Map(items.map((item) => [item.id, item.version]))).toEqual(
      new Map(versions.map((row) => [row.id, row.version])),
    );
  });

  it("gives a row without parts the target of the fixed item occurrence it paid", async () => {
    const account = await insertAccount(db, { currency: "PLN" });
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const created = await createFixedItem(
      db,
      {
        name: "Pozycja 1",
        direction: "expense",
        currency: "PLN",
        schedule: { frequency: "monthly", interval: 1, startDate: "2026-01-02", endDate: null },
        note: null,
        terms: {
          amountMinor: 500n,
          categoryId: category,
          label: null,
          reportingClass: "savings_investment",
          accountId: account,
        },
      },
      new Date("2025-12-15T12:00:00Z"),
    );
    if (!created.ok) {
      throw new Error("The fixed item was not created.");
    }
    const paid = await insertTransaction(account, category, {
      bookingDate: "2026-02-03",
      amountMinor: -500n,
      origin: "manual",
    });
    const other = await insertTransaction(account, category, {
      bookingDate: "2026-02-01",
      amountMinor: -500n,
    });
    const matched = await confirmMatch(db, {
      itemId: created.itemId,
      dueDate: "2026-02-02",
      transactionId: paid,
    });
    expect(matched.ok).toBe(true);

    const { items } = await listTransactions(db, {}, 1);
    expect(items.map((item) => [item.id, item.quickApproval])).toEqual([
      [
        paid,
        {
          part: null,
          fixedPlanHint: { categoryId: category, label: null, reportingClass: "savings_investment" },
        },
      ],
      [other, { part: null, fixedPlanHint: null }],
    ]);
  });

  it("fits exactly one page size on one page", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    await insertMany(account, category, TRANSACTIONS_PAGE_SIZE);

    const list = await listTransactions(db, {}, 1);
    expect(list.items).toHaveLength(TRANSACTIONS_PAGE_SIZE);
    expect(list).toMatchObject({ total: TRANSACTIONS_PAGE_SIZE, page: 1, pageCount: 1 });
  });

  it("puts the transaction after a full page on the second page", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const ids = await insertMany(account, category, TRANSACTIONS_PAGE_SIZE + 1);

    const first = await listTransactions(db, {}, 1);
    expect(first.items.map((item) => item.id)).toEqual(ids.slice(0, TRANSACTIONS_PAGE_SIZE));
    expect(first).toMatchObject({ total: TRANSACTIONS_PAGE_SIZE + 1, page: 1, pageCount: 2 });

    const second = await listTransactions(db, {}, 2);
    expect(second.items.map((item) => item.id)).toEqual([ids[TRANSACTIONS_PAGE_SIZE]]);
    expect(second).toMatchObject({ page: 2, pageCount: 2 });
  });

  it("gives the nearest page for a page outside the range", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const ids = await insertMany(account, category, TRANSACTIONS_PAGE_SIZE + 1);

    expect(await listTransactions(db, {}, 0)).toMatchObject({ page: 1, pageCount: 2 });
    expect(await listTransactions(db, {}, -3)).toMatchObject({ page: 1 });
    const beyond = await listTransactions(db, {}, 99);
    expect(beyond).toMatchObject({ page: 2, pageCount: 2 });
    expect(beyond.items.map((item) => item.id)).toEqual([ids[TRANSACTIONS_PAGE_SIZE]]);
  });

  it("shows one empty page when there are no transactions", async () => {
    expect(await listTransactions(db, {}, 3)).toEqual({
      items: [],
      total: 0,
      sums: [],
      page: 1,
      pageCount: 1,
    });
  });

  it("derives each classification state from the parts", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const unclassified = await insertTransaction(account, category, {
      bookingDate: "2026-05-04",
      amountMinor: -500n,
    });
    const notApproved = await insertTransaction(
      account,
      category,
      { bookingDate: "2026-05-03", amountMinor: -500n },
      [
        { amountMinor: -300n, approved: true },
        { amountMinor: -200n, approved: false },
      ],
    );
    const sumMismatch = await insertTransaction(
      account,
      category,
      { bookingDate: "2026-05-02", amountMinor: -500n },
      [{ amountMinor: -499n, approved: true }],
    );
    const approved = await insertTransaction(
      account,
      category,
      { bookingDate: "2026-05-01", amountMinor: -500n },
      [{ amountMinor: -500n, approved: true }],
    );

    const { items } = await listTransactions(db, {}, 1);
    expect(items.map((item) => [item.id, item.state, item.parts.length])).toEqual([
      [unclassified, "unclassified", 0],
      [notApproved, "needs_review", 2],
      [sumMismatch, "needs_review", 1],
      [approved, "approved", 1],
    ]);
  });

  it("marks both transactions of a possible duplicate pair", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const first = await insertTransaction(account, category, {
      bookingDate: "2026-06-03",
      amountMinor: -700n,
    });
    const second = await insertTransaction(account, category, {
      bookingDate: "2026-06-02",
      amountMinor: -700n,
    });
    const alone = await insertTransaction(account, category, {
      bookingDate: "2026-06-01",
      amountMinor: -700n,
    });
    await db
      .insert(possibleDuplicates)
      .values({ firstTransactionId: first, secondTransactionId: second, dayDifference: 1 });

    const { items } = await listTransactions(db, {}, 1);
    expect(items.map((item) => [item.id, item.hasPossibleDuplicate])).toEqual([
      [first, true],
      [second, true],
      [alone, false],
    ]);
  });
});

describe("listTransactions with filters", () => {
  /** The IDs of the first page with the filters, in list order. */
  async function listed(filters: TransactionFilters): Promise<TransactionId[]> {
    const list = await listTransactions(db, filters, 1);
    expect(list.total).toBe(list.items.length);
    return list.items.map((item) => item.id);
  }

  /** A transaction of -1 on the date unless `values` say otherwise. */
  function insertOn(
    accountId: AccountId,
    categoryId: CategoryId,
    bookingDate: string,
    values: Partial<NewTransaction> = {},
    parts: NewPart[] = [],
  ): Promise<TransactionId> {
    return insertTransaction(
      accountId,
      categoryId,
      { bookingDate, amountMinor: -1n, ...values },
      parts,
    );
  }

  async function insertRoot(name = "Kategoria A"): Promise<CategoryId> {
    return insertCategory({ name, kind: "expense" });
  }

  it("keeps booking dates from and to, both inclusive", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const dates = ["2026-02-28", "2026-03-01", "2026-03-15", "2026-03-31", "2026-04-01"];
    const ids: Record<string, TransactionId> = {};
    for (const date of dates) {
      ids[date] = await insertOn(account, category, date);
    }

    expect(await listed({ from: "2026-03-01", to: "2026-03-31" })).toEqual([
      ids["2026-03-31"],
      ids["2026-03-15"],
      ids["2026-03-01"],
    ]);
    expect(await listed({ from: "2026-03-31" })).toEqual([ids["2026-04-01"], ids["2026-03-31"]]);
    expect(await listed({ to: "2026-03-01" })).toEqual([ids["2026-03-01"], ids["2026-02-28"]]);
    expect(await listed({ from: "2026-03-15", to: "2026-03-15" })).toEqual([ids["2026-03-15"]]);
    expect(await listed({ from: "2026-04-01", to: "2026-03-01" })).toEqual([]);
  });

  it("keeps the transactions of one account", async () => {
    const first = await insertAccount(db, { name: "konto 1" });
    const second = await insertAccount(db, { name: "konto 2" });
    const category = await insertRoot();
    const onFirst = await insertOn(first, category, "2026-03-02");
    const onSecond = await insertOn(second, category, "2026-03-01");

    expect(await listed({ account: first })).toEqual([onFirst]);
    expect(await listed({ account: second })).toEqual([onSecond]);
  });

  it("keeps the transactions of a person: set on them by hand, else the person of their account", async () => {
    const starter = await starterPersonId(db);
    const personA = await insertPerson(db, "osoba A");
    const personB = await insertPerson(db, "osoba B");
    const ofA = await insertAccount(db, { name: "konto 1", personId: personA });
    const ofStarter = await insertAccount(db, { name: "konto 2" });
    const category = await insertRoot();
    const followsA = await insertOn(ofA, category, "2026-03-04");
    const setToB = await insertOn(ofA, category, "2026-03-03", { personOverrideId: personB });
    const setToA = await insertOn(ofStarter, category, "2026-03-02", { personOverrideId: personA });
    const followsStarter = await insertOn(ofStarter, category, "2026-03-01");

    expect(await listed({ person: personA })).toEqual([followsA, setToA]);
    expect(await listed({ person: personB })).toEqual([setToB]);
    expect(await listed({ person: starter })).toEqual([followsStarter]);
    expect(await listed({ person: personA, account: ofStarter })).toEqual([setToA]);
  });

  it("moves the transactions without a person of their own when the account changes its person", async () => {
    const personA = await insertPerson(db, "osoba A");
    const personB = await insertPerson(db, "osoba B");
    const account = await insertAccount(db, { name: "konto 1", personId: personA });
    const category = await insertRoot();
    const follows = await insertOn(account, category, "2026-03-03");
    const setToA = await insertOn(account, category, "2026-03-02", { personOverrideId: personA });
    const setToB = await insertOn(account, category, "2026-03-01", { personOverrideId: personB });
    expect(await listed({ person: personA })).toEqual([follows, setToA]);
    expect(await listed({ person: personB })).toEqual([setToB]);

    expect(
      await updateAccount(db, {
        id: account,
        name: "konto 1",
        type: "bank",
        currency: "PLN",
        reportingScope: "personal",
        personId: personB,
      }),
    ).toEqual({ ok: true, changed: true });

    // Only the transaction that followed the account moves; those set by hand stay.
    expect(await listed({ person: personA })).toEqual([setToA]);
    expect(await listed({ person: personB })).toEqual([follows, setToB]);
    expect(await getTransaction(db, follows)).toMatchObject({
      personId: personB,
      personName: "osoba B",
      personOverrideId: null,
      accountPersonName: "osoba B",
    });
    expect(await getTransaction(db, setToA)).toMatchObject({
      personId: personA,
      personName: "osoba A",
      personOverrideId: personA,
      accountPersonName: "osoba B",
    });
  });

  it("matches a root category through its subcategories, and a subcategory alone", async () => {
    const account = await insertAccount(db);
    const root = await insertRoot();
    const child = await insertCategory({
      parentId: root,
      name: "Podkategoria 1",
      kind: "expense",
      position: 0,
    });
    const sibling = await insertCategory({
      parentId: root,
      name: "Podkategoria 2",
      kind: "expense",
      position: 1,
    });
    const other = await insertRoot("Kategoria B");
    const part = [{ amountMinor: -1n }];
    const inRoot = await insertOn(account, root, "2026-03-04", {}, part);
    const inChild = await insertOn(account, child, "2026-03-03", {}, part);
    const inSibling = await insertOn(account, sibling, "2026-03-02", {}, part);
    await insertOn(account, other, "2026-03-01", {}, part);
    await insertOn(account, root, "2026-02-01");

    expect(await listed({ category: root })).toEqual([inRoot, inChild, inSibling]);
    expect(await listed({ category: child })).toEqual([inChild]);
  });

  it("matches a split transaction through any one of its parts, once", async () => {
    const account = await insertAccount(db);
    const first = await insertRoot();
    const second = await insertRoot("Kategoria B");
    const split = await insertOn(account, first, "2026-03-01", { amountMinor: -300n }, [
      { amountMinor: -100n },
      { amountMinor: -100n },
      { categoryId: second, amountMinor: -100n, reportingClass: "business_tax" },
    ]);

    expect(await listed({ category: first })).toEqual([split]);
    expect(await listed({ category: second })).toEqual([split]);
    expect(await listed({ reportingClass: "business_tax" })).toEqual([split]);
    expect(await listed({ reportingClass: "standard" })).toEqual([split]);
  });

  it("matches a label whatever its case, only in a labeled category", async () => {
    const account = await insertAccount(db);
    const labeled = await insertCategory({ name: "Kategoria A", kind: "expense", type: "labeled" });
    const otherLabeled = await insertCategory({
      name: "Kategoria B",
      kind: "expense",
      type: "labeled",
    });
    const standard = await insertRoot("Kategoria C");
    const upper = await insertOn(account, labeled, "2026-03-05", {}, [
      { amountMinor: -1n, label: "Etykieta Ś" },
    ]);
    const lower = await insertOn(account, otherLabeled, "2026-03-04", {}, [
      { amountMinor: -1n, label: "etykieta ś" },
    ]);
    await insertOn(account, labeled, "2026-03-03", {}, [{ amountMinor: -1n, label: "Serwis" }]);
    // No label in a labeled category: the unlabeled label, as in the category matrix.
    const unlabeled = await insertOn(account, labeled, "2026-03-02", {}, [{ amountMinor: -1n }]);
    // A label in a standard category is no label of the list.
    await insertOn(account, standard, "2026-03-01", {}, [
      { amountMinor: -1n, label: "Etykieta Ś" },
    ]);

    expect(await listed({ label: "etykieta ś" })).toEqual([upper, lower]);
    expect(await listed({ category: labeled, label: "ETYKIETA Ś" })).toEqual([upper]);
    expect(await listed({ category: labeled, label: "Bez etykiety" })).toEqual([unlabeled]);
    expect(await listed({ category: standard, label: "Etykieta Ś" })).toEqual([]);
  });

  it("matches the label and the category on the same part", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory({ name: "Kategoria A", kind: "expense", type: "labeled" });
    const second = await insertCategory({ name: "Kategoria B", kind: "expense", type: "labeled" });
    const split = await insertOn(account, first, "2026-03-01", { amountMinor: -2n }, [
      { amountMinor: -1n, label: "Paliwo" },
      { categoryId: second, amountMinor: -1n, label: "Serwis" },
    ]);

    expect(await listed({ category: first, label: "Serwis" })).toEqual([]);
    expect(await listed({ category: second, label: "Serwis" })).toEqual([split]);
    expect(await listed({ category: first, label: "paliwo" })).toEqual([split]);
  });

  it("keeps a transaction with a part of the class, never one without parts", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const savings = await insertOn(account, category, "2026-03-03", {}, [
      { amountMinor: -1n, reportingClass: "savings_investment" },
    ]);
    const standard = await insertOn(account, category, "2026-03-02", {}, [{ amountMinor: -1n }]);
    await insertOn(account, category, "2026-03-01");

    expect(await listed({ reportingClass: "savings_investment" })).toEqual([savings]);
    expect(await listed({ reportingClass: "standard" })).toEqual([standard]);
    expect(await listed({ reportingClass: "business_expense" })).toEqual([]);
  });

  it("tells income from expense by the sign; a zero amount shows only without it", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const income = await insertOn(account, category, "2026-03-03", { amountMinor: 500n });
    const zero = await insertOn(account, category, "2026-03-02", { amountMinor: 0n });
    const expense = await insertOn(account, category, "2026-03-01", { amountMinor: -500n });

    expect(await listed({ direction: "income" })).toEqual([income]);
    expect(await listed({ direction: "expense" })).toEqual([expense]);
    expect(await listed({})).toEqual([income, zero, expense]);
  });

  it("finds the description regardless of case and diacritics", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const shop = await insertOn(account, category, "2026-03-03", {
      description: "Sklep Żuraw 12",
    });
    const lowercase = await insertOn(account, category, "2026-03-02", {
      description: "zakupy u żurka, łódź",
    });
    await insertOn(account, category, "2026-03-01");

    expect(await listed({ q: "zuraw" })).toEqual([shop]);
    expect(await listed({ q: "ŻUR" })).toEqual([shop, lowercase]);
    expect(await listed({ q: "LODZ" })).toEqual([lowercase]);
    expect(await listed({ q: "sklep żuraw 1" })).toEqual([shop]);
    expect(await listed({ q: "brak" })).toEqual([]);
  });

  it("finds the comment like the description, without diacritics, and tells only that there is one", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const commented = await insertOn(account, category, "2026-03-03", {
      description: "opis 1",
      comment: "Zwrot za bilet do Łodzi",
    });
    const both = await insertOn(account, category, "2026-03-02", {
      description: "bilet miesięczny",
      comment: "notatka",
    });
    await insertOn(account, category, "2026-03-01", { description: "opis 2" });

    expect(await listed({ q: "lodzi" })).toEqual([commented]);
    expect(await listed({ q: "BILET" })).toEqual([commented, both]);
    expect(await listed({ q: "notatka" })).toEqual([both]);
    // A transaction matching in both is listed once.
    expect(await listed({ q: "bilet m" })).toEqual([both]);
    expect(await listed({ q: "50%" })).toEqual([]);

    const { items } = await listTransactions(db, {}, 1);
    expect(items.map((item) => item.hasComment)).toEqual([true, true, false]);
    expect(items[0]).not.toHaveProperty("comment");
  });

  it("finds the name of the other party like the description, without diacritics", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const named = await insertOn(account, category, "2026-03-03", {
      description: "opis 1",
      counterpartyName: "Sklep Łąka 1",
    });
    const described = await insertOn(account, category, "2026-03-02", {
      description: "zakupy laka",
    });
    await insertOn(account, category, "2026-03-01", { description: "opis 2" });

    expect(await listed({ q: "laka 1" })).toEqual([named]);
    expect(await listed({ q: "SKLEP ŁĄKA" })).toEqual([named]);
    expect(await listed({ q: "laka" })).toEqual([named, described]);
    expect(await listed({ q: "sklep 2" })).toEqual([]);
  });

  it("searches for %, _ and the backslash literally, also in fullwidth form", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const percent = await insertOn(account, category, "2026-03-04", {
      description: "rabat 50% opis",
    });
    const underscore = await insertOn(account, category, "2026-03-03", { description: "kod_1" });
    const backslash = await insertOn(account, category, "2026-03-02", {
      description: "folder\\plik",
    });
    await insertOn(account, category, "2026-03-01", {
      description: "rabat 500 kodx1 folderplik",
    });

    expect(await listed({ q: "50%" })).toEqual([percent]);
    expect(await listed({ q: "%" })).toEqual([percent]);
    expect(await listed({ q: "kod_1" })).toEqual([underscore]);
    expect(await listed({ q: "_" })).toEqual([underscore]);
    expect(await listed({ q: "r\\p" })).toEqual([backslash]);
    // unaccent() turns the fullwidth forms into % and _; they stay literal too.
    expect(await listed({ q: "50％" })).toEqual([percent]);
    expect(await listed({ q: "kod＿1" })).toEqual([underscore]);
    expect(await listed({ q: "＿" })).toEqual([underscore]);
  });

  it("keeps the transactions of the account currency", async () => {
    const pln = await insertAccount(db, { name: "konto 1", currency: "PLN" });
    const eur = await insertAccount(db, { name: "konto 2", currency: "EUR" });
    const category = await insertRoot();
    const inPln = await insertOn(pln, category, "2026-03-02");
    const inEur = await insertOn(eur, category, "2026-03-01");

    expect(await listed({ currency: "PLN" })).toEqual([inPln]);
    expect(await listed({ currency: "EUR" })).toEqual([inEur]);
    expect(await listed({ currency: "USD" })).toEqual([]);
  });

  it("places a transaction in a view by its override, else by its account, and lists both scopes in the view all", async () => {
    const personal = await insertAccount(db, { name: "konto 1", reportingScope: "personal" });
    const business = await insertAccount(db, { name: "konto 2", reportingScope: "business" });
    const category = await insertRoot();
    const onPersonal = await insertOn(personal, category, "2026-03-05");
    const onBusiness = await insertOn(business, category, "2026-03-04");
    const movedToBusiness = await insertOn(personal, category, "2026-03-02", {
      reportingScopeOverride: "business",
    });
    const movedToPersonal = await insertOn(business, category, "2026-03-01", {
      reportingScopeOverride: "personal",
    });

    expect(await listed({ scope: "personal" })).toEqual([onPersonal, movedToPersonal]);
    expect(await listed({ scope: "business" })).toEqual([onBusiness, movedToBusiness]);
    const everyOne = [onPersonal, onBusiness, movedToBusiness, movedToPersonal];
    expect(await listed({ scope: "all" })).toEqual(everyOne);
    expect(await listed({})).toEqual(everyOne);
  });

  it("keeps the transactions in a possible duplicate pair, on either side", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const first = await insertOn(account, category, "2026-03-03");
    const second = await insertOn(account, category, "2026-03-02");
    await insertOn(account, category, "2026-03-01");
    await db
      .insert(possibleDuplicates)
      .values({ firstTransactionId: first, secondTransactionId: second, dayDifference: 1 });

    expect(await listed({ duplicates: true })).toEqual([first, second]);
  });

  it("keeps the transactions with a positive part in an expense category, in any state", async () => {
    const account = await insertAccount(db);
    const expense = await insertRoot();
    const income = await insertCategory({ name: "Kategoria B", kind: "income" });
    const transfer = await insertCategory({ name: "Kategoria C", kind: "transfer" });
    // An inflow booked as expense, approved: the refund to move.
    const refund = await insertOn(account, expense, "2026-03-06", { amountMinor: 1200n }, [
      { amountMinor: 1200n, approved: true },
    ]);
    // A suggestion of the same, not approved yet.
    const suggested = await insertOn(account, expense, "2026-03-05", { amountMinor: 800n }, [
      { amountMinor: 800n, approved: false },
    ]);
    // An outflow with a positive part in an expense category among its parts.
    const split = await insertOn(account, expense, "2026-03-04", { amountMinor: -500n }, [
      { amountMinor: -700n, approved: true },
      { amountMinor: 200n, approved: true },
    ]);
    // Not these: an outflow in an expense category, an inflow in an income or
    // a transfer category, and a transaction without parts.
    await insertOn(account, expense, "2026-03-03", { amountMinor: -900n }, [
      { amountMinor: -900n, approved: true },
    ]);
    await insertOn(account, income, "2026-03-02", { amountMinor: 900n }, [
      { amountMinor: 900n, approved: true },
    ]);
    await insertOn(account, transfer, "2026-03-01", { amountMinor: 900n }, [
      { amountMinor: 900n, approved: true },
    ]);
    await insertOn(account, expense, "2026-02-28", { amountMinor: 900n });

    expect(await listed({ attention: "income-in-expense" })).toEqual([refund, suggested, split]);
    expect(await listed({ attention: "income-in-expense", state: "approved" })).toEqual([
      refund,
      split,
    ]);
  });

  /** Puts each of the tags on the transaction. */
  async function tagWith(transactionId: TransactionId, tagIds: readonly TagId[]): Promise<void> {
    await db.insert(transactionTags).values(tagIds.map((tagId) => ({ transactionId, tagId })));
  }

  it("keeps the transactions with any of the tags, each once", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const both = await insertOn(account, category, "2026-03-04");
    const first = await insertOn(account, category, "2026-03-03");
    const second = await insertOn(account, category, "2026-03-02");
    const other = await insertOn(account, category, "2026-03-01");
    await insertOn(account, category, "2026-02-28");
    const tripA = await insertTag(db, "wyjazd A");
    const tripB = await insertTag(db, "wyjazd B");
    const repair = await insertTag(db, "remont");
    const unused = await insertTag(db, "bez transakcji");
    await tagWith(both, [tripA, tripB]);
    await tagWith(first, [tripA]);
    await tagWith(second, [tripB, repair]);
    await tagWith(other, [repair]);

    expect(await listed({ tags: [tripA] })).toEqual([both, first]);
    expect(await listed({ tags: [tripA, tripB] })).toEqual([both, first, second]);
    expect(await listed({ tags: [tripA, unused] })).toEqual([both, first]);
    expect(await listed({ tags: [unused] })).toEqual([]);

    // The sums count the transaction with both tags once, too.
    const { sums } = await listTransactions(db, { tags: [tripA, tripB] }, 1);
    expect(sums).toEqual([
      { currency: "PLN", inflowMinor: 0n, outflowMinor: -3n, totalMinor: -3n },
    ]);
    // A move of every transaction of the filter takes the same ones.
    const groups = await listMoveGroups(db, { filters: { tags: [tripA, tripB] } });
    expect(groups.map((group) => group.count)).toEqual([3]);
  });

  it("joins the tags with the other filters by AND", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const other = await insertRoot("Kategoria B");
    const trip = await insertTag(db, "wyjazd A");
    const match = await insertOn(account, category, "2026-03-02", {}, [{ amountMinor: -1n }]);
    const otherCategory = await insertOn(account, other, "2026-03-02", {}, [{ amountMinor: -1n }]);
    const otherDate = await insertOn(account, category, "2026-04-02", {}, [{ amountMinor: -1n }]);
    // The category and the date without the tag.
    await insertOn(account, category, "2026-03-02", {}, [{ amountMinor: -1n }]);
    for (const id of [match, otherCategory, otherDate]) {
      await tagWith(id, [trip]);
    }

    expect(await listed({ tags: [trip], category, to: "2026-03-31" })).toEqual([match]);
  });

  it("keeps the transactions with a current suggestion, pending or a conflict, and marks them", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const versionOf = async (id: TransactionId) => {
      const [row] = await db
        .select({ version: transactionVersion })
        .from(transactions)
        .where(eq(transactions.id, id));
      return row.version;
    };
    const suggest = async (
      id: TransactionId,
      status: "pending" | "conflict" | "rejected",
      version?: string,
    ) => {
      await db.insert(categorySuggestions).values({
        transactionId: id,
        transactionVersion: version ?? (await versionOf(id)),
        source: "description_rule",
        status,
        ...(status === "conflict" ? {} : { categoryId: category, reportingClass: "standard" }),
        ...(status === "rejected" ? { decidedAt: new Date("2026-03-10T10:00:00Z") } : {}),
      });
    };
    const pending = await insertOn(account, category, "2026-03-06");
    await suggest(pending, "pending");
    const conflict = await insertOn(account, category, "2026-03-05");
    await suggest(conflict, "conflict");
    // Not these: a suggestion of another version, of a transaction with parts,
    // a rejected one and a transaction without any.
    const stale = await insertOn(account, category, "2026-03-04");
    await suggest(stale, "pending", "1");
    const withParts = await insertOn(account, category, "2026-03-03", {}, [
      { amountMinor: -1n, approved: false },
    ]);
    await suggest(withParts, "pending");
    const rejected = await insertOn(account, category, "2026-03-02");
    await suggest(rejected, "rejected");
    await insertOn(account, category, "2026-03-01");

    expect(await listed({ suggestion: "pending" })).toEqual([pending]);
    expect(await listed({ suggestion: "conflict" })).toEqual([conflict]);
    expect(await listed({ suggestion: "pending", state: "unclassified" })).toEqual([pending]);

    const { items } = await listTransactions(db, {}, 1);
    const [{ id: pendingSuggestion }] = await db
      .select({ id: categorySuggestions.id })
      .from(categorySuggestions)
      .where(eq(categorySuggestions.transactionId, pending));
    expect(items.map((item) => item.categorySuggestion)).toEqual([
      {
        status: "pending",
        id: pendingSuggestion,
        source: "description_rule",
        categoryId: category,
        categoryPath: "Kategoria A",
        label: null,
        reportingClass: "standard",
      },
      { status: "conflict", source: "description_rule" },
      null,
      null,
      null,
      null,
    ]);
  });

  it("shows and filters by the state of the shared state cases", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const expected = new Map<TransactionId, string>();
    for (const [index, stateCase] of CLASSIFICATION_STATE_CASES.entries()) {
      const date = `2026-03-${String(index + 1).padStart(2, "0")}`;
      const id = await insertOn(
        account,
        category,
        date,
        { amountMinor: stateCase.amountMinor },
        stateCase.parts,
      );
      expected.set(id, stateCase.expected);
    }

    const { items } = await listTransactions(db, {}, 1);
    expect(items).toHaveLength(CLASSIFICATION_STATE_CASES.length);
    for (const item of items) {
      expect(item.state).toBe(expected.get(item.id));
    }
    for (const state of ["unclassified", "needs_review", "approved"] as const) {
      const ids = [...expected].filter(([, value]) => value === state).map(([id]) => id);
      expect(new Set(await listed({ state }))).toEqual(new Set(ids));
    }
  });

  it("requires every filter given at once", async () => {
    const pln = await insertAccount(db, { name: "konto 1", currency: "PLN" });
    const eur = await insertAccount(db, { name: "konto 2", currency: "EUR" });
    const category = await insertRoot();
    const values = { amountMinor: -200n, description: "opis 1" };
    const open = [{ amountMinor: -200n, approved: false }];
    const match = await insertOn(pln, category, "2026-03-10", values, open);
    // Each of these fails exactly one of the filters.
    await insertOn(eur, category, "2026-03-10", values, open);
    await insertOn(pln, category, "2026-04-10", values, open);
    await insertOn(pln, category, "2026-03-10", { ...values, amountMinor: 200n }, [
      { amountMinor: 200n, approved: false },
    ]);
    await insertOn(pln, category, "2026-03-10", { ...values, description: "opis 2" }, open);
    await insertOn(pln, category, "2026-03-10", values, [{ amountMinor: -200n, approved: true }]);

    expect(
      await listed({
        q: "opis 1",
        from: "2026-03-01",
        to: "2026-03-31",
        category,
        direction: "expense",
        currency: "PLN",
        scope: "all",
        state: "needs_review",
      }),
    ).toEqual([match]);
  });

  it("counts and pages only the matching transactions, clamping the page", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const ids = await insertMany(account, category, TRANSACTIONS_PAGE_SIZE + 2);
    // Every other transaction becomes income and no longer matches.
    for (const id of ids.filter((_, index) => index % 2 === 1)) {
      await db.update(transactions).set({ amountMinor: 100n }).where(eq(transactions.id, id));
    }
    const expenses = ids.filter((_, index) => index % 2 === 0);

    const all = await listTransactions(db, {}, 1);
    expect(all).toMatchObject({ total: TRANSACTIONS_PAGE_SIZE + 2, pageCount: 2 });

    const filtered = await listTransactions(db, { direction: "expense" }, 1);
    expect(filtered).toMatchObject({ total: expenses.length, page: 1, pageCount: 1 });
    expect(filtered.items.map((item) => item.id)).toEqual(expenses);

    const beyond = await listTransactions(db, { direction: "expense" }, 2);
    expect(beyond).toMatchObject({ total: expenses.length, page: 1, pageCount: 1 });
    expect(beyond.items.map((item) => item.id)).toEqual(expenses);
  });

  it("spreads many matching transactions over pages", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    const ids = await insertMany(account, category, TRANSACTIONS_PAGE_SIZE + 1);
    await insertOn(account, category, "2026-02-01", { amountMinor: 1n });

    const second = await listTransactions(db, { direction: "expense" }, 2);
    expect(second).toMatchObject({ total: TRANSACTIONS_PAGE_SIZE + 1, page: 2, pageCount: 2 });
    expect(second.items.map((item) => item.id)).toEqual([ids[TRANSACTIONS_PAGE_SIZE]]);
  });

  it("shows one empty page when nothing matches", async () => {
    const account = await insertAccount(db);
    const category = await insertRoot();
    await insertMany(account, category, 3);

    expect(await listTransactions(db, { direction: "income" }, 2)).toEqual({
      items: [],
      total: 0,
      sums: [],
      page: 1,
      pageCount: 1,
    });
  });
});

describe("the sums of listTransactions", () => {
  it("adds up the full amounts, whatever the classification, own transfers included", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const transfer = await insertCategory({ name: "Przelew własny", kind: "transfer" });
    await insertTransaction(
      account,
      category,
      { bookingDate: "2026-03-04", amountMinor: -1000n },
      [{ amountMinor: -1000n, approved: true }],
    );
    await insertTransaction(account, category, { bookingDate: "2026-03-03", amountMinor: -200n });
    await insertTransaction(
      account,
      category,
      { bookingDate: "2026-03-02", amountMinor: 100n },
      [{ amountMinor: 100n, approved: false }],
    );
    await insertTransaction(
      account,
      transfer,
      { bookingDate: "2026-03-01", amountMinor: -500n },
      [{ amountMinor: -500n, approved: true }],
    );

    expect(await listTransactions(db, {}, 1)).toMatchObject({
      total: 4,
      sums: [{ currency: "PLN", inflowMinor: 100n, outflowMinor: -1700n, totalMinor: -1600n }],
    });
  });

  it("counts a split transaction found by one category whole", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const second = await insertCategory({ name: "Kategoria B", kind: "expense" });
    await insertTransaction(account, first, { bookingDate: "2026-03-01", amountMinor: -300n }, [
      { amountMinor: -100n, approved: true },
      { amountMinor: -50n, approved: true, label: "Etykieta 1" },
      { categoryId: second, amountMinor: -150n, approved: true },
    ]);
    await insertTransaction(account, second, { bookingDate: "2026-03-01", amountMinor: -7n }, [
      { amountMinor: -7n, approved: true },
    ]);

    expect(await listTransactions(db, { category: first }, 1)).toMatchObject({
      total: 1,
      sums: [{ currency: "PLN", inflowMinor: 0n, outflowMinor: -300n, totalMinor: -300n }],
    });
  });

  it("gives a line per currency by its code, exact beyond the safe integers, also for zero", async () => {
    const pln = await insertAccount(db, { name: "konto 1", currency: "PLN" });
    const eur = await insertAccount(db, { name: "konto 2", currency: "EUR" });
    const usd = await insertAccount(db, { name: "konto 3", currency: "USD" });
    await insertAccount(db, { name: "konto 4", currency: "CHF" });
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const big = 9_007_199_254_740_993n;
    for (const [accountId, amountMinor] of [
      [pln, big],
      [pln, big],
      [pln, -1n],
      [eur, -4200n],
      [usd, 0n],
    ] as const) {
      await insertTransaction(accountId, category, { bookingDate: "2026-03-01", amountMinor });
    }

    const { total, sums } = await listTransactions(db, {}, 1);
    expect(total).toBe(5);
    expect(sums).toEqual([
      { currency: "EUR", inflowMinor: 0n, outflowMinor: -4200n, totalMinor: -4200n },
      { currency: "PLN", inflowMinor: 2n * big, outflowMinor: -1n, totalMinor: 2n * big - 1n },
      { currency: "USD", inflowMinor: 0n, outflowMinor: 0n, totalMinor: 0n },
    ]);
  });

  it("covers every page of the list, the same on each", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    await insertMany(account, category, TRANSACTIONS_PAGE_SIZE + 1);
    const outflowMinor = -100n * BigInt(TRANSACTIONS_PAGE_SIZE + 1);

    for (const page of [1, 2]) {
      expect(await listTransactions(db, {}, page)).toMatchObject({
        total: TRANSACTIONS_PAGE_SIZE + 1,
        page,
        sums: [{ currency: "PLN", inflowMinor: 0n, outflowMinor, totalMinor: outflowMinor }],
      });
    }
  });
});

describe("getTransaction", () => {
  it("returns the fields, the parts by ID with their root category, and the source kind", async () => {
    const account = await insertAccount(db, { name: "konto 1", reportingScope: "business" });
    const labeled = await insertCategory({
      name: "Kategoria A",
      kind: "income",
      type: "labeled",
    });
    const root = await insertCategory({ name: "Kategoria B", kind: "expense" });
    const child = await insertCategory({
      parentId: root,
      name: "Podkategoria 1",
      kind: "expense",
      position: 0,
    });
    const id = await insertTransaction(
      account,
      child,
      {
        bookingDate: "2026-07-02",
        operationDate: "2026-07-01",
        amountMinor: -3000n,
        description: "opis 1",
        reportingScopeOverride: "personal",
        comment: "notatka 1",
        counterpartyName: "sklep 1",
      },
      [
        { amountMinor: -2000n, reportingClass: "business_expense", approved: true },
        { categoryId: labeled, amountMinor: -1000n, label: "etykieta 1", approved: false },
      ],
    );
    await db.insert(legacyTransactionSources).values({ transactionId: id, sourceKind: "bank_api" });
    const trip = await insertTag(db, "wyjazd A", "tag_2");
    const repair = await insertTag(db, "remont", "tag_5");
    await insertTag(db, "na żadnej transakcji");
    await db.insert(transactionTags).values([
      { transactionId: id, tagId: trip },
      { transactionId: id, tagId: repair },
    ]);

    expect(await getTransaction(db, id)).toEqual({
      id,
      bookingDate: "2026-07-02",
      operationDate: "2026-07-01",
      description: "opis 1",
      amountMinor: -3000n,
      origin: "legacy_migration",
      reportingScopeOverride: "personal",
      personOverrideId: null,
      comment: "notatka 1",
      counterpartyName: "sklep 1",
      accountId: account,
      accountName: "konto 1",
      currency: "PLN",
      accountReportingScope: "business",
      personId: await starterPersonId(db),
      personName: "Wspólne",
      accountPersonName: "Wspólne",
      sourceKind: "bank_api",
      sourceTrace: {
        sourceFileName: null,
        sourceSheet: null,
        sourceCell: null,
        sourceRecordIndex: null,
        rawSourceValue: null,
        importerType: null,
        importerVersion: null,
        bankName: null,
        bankProvider: null,
        bankCountry: null,
        bankSyncStartedAt: null,
      },
      bankSource: null,
      state: "needs_review",
      parts: [
        {
          id: expect.any(String),
          categoryId: child,
          categoryName: "Podkategoria 1",
          parentCategoryName: "Kategoria B",
          categoryType: "standard",
          categoryKind: "expense",
          categorySelectable: true,
          amountMinor: -2000n,
          label: null,
          reportingClass: "business_expense",
          approved: true,
        },
        {
          id: expect.any(String),
          categoryId: labeled,
          categoryName: "Kategoria A",
          parentCategoryName: null,
          categoryType: "labeled",
          categoryKind: "income",
          categorySelectable: true,
          amountMinor: -1000n,
          label: "etykieta 1",
          reportingClass: "standard",
          approved: false,
        },
      ],
      hasPossibleDuplicate: false,
      possibleDuplicates: [],
      version: expect.stringMatching(/^\d+$/),
      categorySuggestion: null,
      tags: [
        { id: repair, name: "remont", color: "tag_5" },
        { id: trip, name: "wyjazd A", color: "tag_2" },
      ],
    });
  });

  it("gives null dates, scope and source kind for a bare transaction without a trace", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const id = await insertTransaction(account, category, {
      bookingDate: "2026-07-03",
      amountMinor: 100n,
    });

    expect(await getTransaction(db, id)).toMatchObject({
      operationDate: null,
      description: null,
      reportingScopeOverride: null,
      personOverrideId: null,
      comment: null,
      sourceKind: null,
      sourceTrace: null,
      state: "unclassified",
      parts: [],
      tags: [],
    });
  });

  it("returns the readable trace of a sheet row and of a bank row, and none without one", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const sheet = await insertTransaction(account, category, {
      bookingDate: "2026-07-04",
      amountMinor: -100n,
    });
    const bank = await insertTransaction(account, category, {
      bookingDate: "2026-07-05",
      amountMinor: -200n,
    });
    const none = await insertTransaction(account, category, {
      bookingDate: "2026-07-06",
      amountMinor: -300n,
    });
    await db.insert(legacyTransactionSources).values([
      {
        transactionId: sheet,
        sourceKind: "legacy_excel",
        importerType: "importer 1",
        importerVersion: "1.0",
        sourceFileName: "plik 1.xlsx",
        sourceFileSha256: "sha-1",
        sourceFileMimeType: "application/vnd.ms-excel",
        sourceFileSizeBytes: 2048n,
        sourceSheet: "Arkusz 1",
        sourceCell: "B7",
        sourceRecordIndex: 6,
        rawSourceValue: "wartość 1",
        rawRecordHash: "hash-1",
        normalizedRecordHash: "hash-2",
      },
      {
        transactionId: bank,
        sourceKind: "bank_api",
        bankRecordIdHash: "hash-3",
        bankProvider: "provider 1",
        bankName: "bank 1",
        bankCountry: "PL",
        bankSyncStartedAt: new Date("2026-07-05T22:30:00Z"),
        providerSourceMetadata: { key: "value 1" },
      },
    ]);

    const empty = {
      sourceFileName: null,
      sourceSheet: null,
      sourceCell: null,
      sourceRecordIndex: null,
      rawSourceValue: null,
      importerType: null,
      importerVersion: null,
      bankName: null,
      bankProvider: null,
      bankCountry: null,
      bankSyncStartedAt: null,
    };
    // Only the readable fields: no hashes, file size or type, old IDs or metadata.
    expect((await getTransaction(db, sheet))?.sourceTrace).toEqual({
      ...empty,
      sourceFileName: "plik 1.xlsx",
      sourceSheet: "Arkusz 1",
      sourceCell: "B7",
      sourceRecordIndex: 6,
      rawSourceValue: "wartość 1",
      importerType: "importer 1",
      importerVersion: "1.0",
    });
    expect((await getTransaction(db, bank))?.sourceTrace).toEqual({
      ...empty,
      bankName: "bank 1",
      bankProvider: "provider 1",
      bankCountry: "PL",
      bankSyncStartedAt: new Date("2026-07-05T22:30:00Z"),
    });
    expect(await getTransaction(db, none)).toMatchObject({ sourceKind: null, sourceTrace: null });
  });

  it("returns the trace of a transaction downloaded from a bank, with the state of its connection", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const id = await insertTransaction(account, category, {
      bookingDate: "2026-08-03",
      amountMinor: -900n,
      origin: "bank",
    });
    const [connection] = await db
      .insert(bankConnections)
      .values({
        provider: "provider 1",
        aspspName: "bank 1",
        aspspCountry: "PL",
        psuType: "personal",
        status: "deleted",
        consentValidUntil: new Date("2026-12-31T10:00:00Z"),
        authorizedAt: new Date("2026-07-01T10:00:00Z"),
        deletedAt: new Date("2026-09-01T10:00:00Z"),
      })
      .returning({ id: bankConnections.id });
    const [bankAccount] = await db
      .insert(bankConnectionAccounts)
      .values({
        connectionId: connection.id,
        identificationHash: "hash-1",
        currency: "PLN",
        usage: "private",
        mapping: "assigned",
        accountId: account,
      })
      .returning({ id: bankConnectionAccounts.id });
    const [run] = await db
      .insert(bankSyncRuns)
      .values({
        connectionId: connection.id,
        trigger: "manual",
        outcome: "succeeded",
        startedAt: new Date("2026-08-04T06:00:00Z"),
      })
      .returning({ id: bankSyncRuns.id });
    await db.insert(transactionBankSources).values({
      transactionId: id,
      dedupeAccountId: account,
      connectionId: connection.id,
      connectionAccountId: bankAccount.id,
      firstSyncRunId: run.id,
      entryHash: "hash-of-entry-1",
      metadata: { direction: "DBIT", status: "BOOK", merchantCategoryCode: null },
    });

    expect(await getTransaction(db, id)).toMatchObject({
      origin: "bank",
      sourceKind: null,
      sourceTrace: null,
      bankSource: {
        bankName: "bank 1",
        bankCountry: "PL",
        provider: "provider 1",
        firstSyncedAt: new Date("2026-08-04T06:00:00Z"),
        connectionStatus: "deleted",
        connectionDeletedAt: new Date("2026-09-01T10:00:00Z"),
      },
    });
  });

  it("returns the other transaction of every pair, from either column", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const bank = await insertTransaction(account, category, {
      bookingDate: "2026-08-03",
      amountMinor: -900n,
      description: "z banku",
    });
    const sheetLater = await insertTransaction(account, category, {
      bookingDate: "2026-08-04",
      amountMinor: -900n,
      description: "z arkusza 2",
    });
    const sheetEarlier = await insertTransaction(account, category, {
      bookingDate: "2026-08-02",
      amountMinor: -900n,
    });
    const target = await insertTransaction(account, category, {
      bookingDate: "2026-08-03",
      amountMinor: -900n,
    });
    await db.insert(legacyTransactionSources).values([
      { transactionId: bank, sourceKind: "bank_api" },
      { transactionId: sheetLater, sourceKind: "legacy_excel" },
    ]);
    // The target is second in one pair and first in two others.
    await db.insert(possibleDuplicates).values([
      { firstTransactionId: bank, secondTransactionId: target, dayDifference: 0 },
      { firstTransactionId: target, secondTransactionId: sheetLater, dayDifference: 1 },
      { firstTransactionId: target, secondTransactionId: sheetEarlier, dayDifference: 1 },
    ]);

    const details = await getTransaction(db, target);
    expect(details?.hasPossibleDuplicate).toBe(true);
    expect(details?.possibleDuplicates).toEqual([
      {
        id: sheetEarlier,
        bookingDate: "2026-08-02",
        amountMinor: -900n,
        description: null,
        origin: "legacy_migration",
        currency: "PLN",
        sourceKind: null,
      },
      {
        id: bank,
        bookingDate: "2026-08-03",
        amountMinor: -900n,
        description: "z banku",
        origin: "legacy_migration",
        currency: "PLN",
        sourceKind: "bank_api",
      },
      {
        id: sheetLater,
        bookingDate: "2026-08-04",
        amountMinor: -900n,
        description: "z arkusza 2",
        origin: "legacy_migration",
        currency: "PLN",
        sourceKind: "legacy_excel",
      },
    ]);

    const fromBank = await getTransaction(db, bank);
    expect(fromBank?.possibleDuplicates.map((other) => other.id)).toEqual([target]);
  });

  it("gives the category, its type, kind and selectability of each part for the form", async () => {
    const account = await insertAccount(db);
    const rootWithChildren = await insertCategory({
      name: "Kategoria B",
      kind: "expense",
    });
    const child = await insertCategory({
      parentId: rootWithChildren,
      name: "Podkategoria 1",
      kind: "expense",
      position: 0,
    });
    const labeled = await insertCategory({
      name: "Kategoria A",
      kind: "income",
      type: "labeled",
    });
    const plainRoot = await insertCategory({ name: "Kategoria C", kind: "expense" });
    const id = await insertTransaction(
      account,
      rootWithChildren,
      { bookingDate: "2026-07-04", amountMinor: -400n },
      [
        { amountMinor: -100n },
        { categoryId: child, amountMinor: -100n },
        { categoryId: labeled, amountMinor: -100n, label: "etykieta 1" },
        { categoryId: plainRoot, amountMinor: -100n },
      ],
    );

    const details = await getTransaction(db, id);
    expect(
      details?.parts.map(({ categoryId, categoryType, categoryKind, categorySelectable }) => ({
        categoryId,
        categoryType,
        categoryKind,
        categorySelectable,
      })),
    ).toEqual([
      {
        categoryId: rootWithChildren,
        categoryType: "standard",
        categoryKind: "expense",
        categorySelectable: false,
      },
      {
        categoryId: child,
        categoryType: "standard",
        categoryKind: "expense",
        categorySelectable: true,
      },
      {
        categoryId: labeled,
        categoryType: "labeled",
        categoryKind: "income",
        categorySelectable: true,
      },
      {
        categoryId: plainRoot,
        categoryType: "standard",
        categoryKind: "expense",
        categorySelectable: true,
      },
    ]);
  });

  it("gives a version that the write accepts once and that moves on after it", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    const id = await insertTransaction(account, category, {
      bookingDate: "2026-07-05",
      amountMinor: -500n,
    });

    const before = await getTransaction(db, id);
    expect(before?.version).toMatch(/^\d+$/);
    const [row] = await db
      .select({ version: transactionVersion })
      .from(transactions)
      .where(eq(transactions.id, id));
    expect(before?.version).toBe(row.version);

    const input = {
      transactionId: id,
      categoryId: category,
      label: null,
      reportingClass: "standard",
    } as const;
    expect(await approveCategory(db, { ...input, version: before?.version ?? "" })).toEqual({
      ok: true,
      changed: true,
    });
    const after = await getTransaction(db, id);
    expect(after?.state).toBe("approved");
    expect(after?.version).not.toBe(before?.version);
    expect(await approveCategory(db, { ...input, version: before?.version ?? "" })).toEqual({
      ok: false,
      reason: "stale",
    });
    // The same category again: accepted, with nothing to change.
    expect(await approveCategory(db, { ...input, version: after?.version ?? "" })).toEqual({
      ok: true,
      changed: false,
    });
  });

  it("returns null for an unknown ID", async () => {
    const account = await insertAccount(db);
    const category = await insertCategory({ name: "Kategoria A", kind: "expense" });
    await insertTransaction(account, category, { bookingDate: "2026-09-01", amountMinor: 1n });

    const unknown = TransactionIdSchema.parse("01900000-0000-7000-8000-000000000000");
    expect(await getTransaction(db, unknown)).toBeNull();
  });
});

describe("listTaxLabels", () => {
  it("keys the labels of approved business tax parts by category, once per label", async () => {
    const account = await insertAccount(db);
    const first = await insertCategory({
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const second = await insertCategory({
      name: "Kategoria B",
      kind: "expense",
      type: "labeled",
    });
    const tax = { reportingClass: "business_tax", approved: true } as const;
    await insertTransaction(account, first, { bookingDate: "2026-08-01", amountMinor: -400n }, [
      { amountMinor: -100n, label: "Etykieta 1", ...tax },
      // The same label in other letter case and with spaces: one key.
      { amountMinor: -100n, label: "etykieta 1", ...tax },
      { amountMinor: -100n, label: " ETYKIETA 1 ", ...tax },
      // The same label in another category: its own key.
      { categoryId: second, amountMinor: -100n, label: "Etykieta 1", ...tax },
    ]);
    await insertTransaction(account, first, { bookingDate: "2026-08-02", amountMinor: -300n }, [
      // Not approved: no key.
      { amountMinor: -100n, label: "etykieta 2", reportingClass: "business_tax", approved: false },
      // Another class: no key.
      { amountMinor: -100n, label: "etykieta 3", reportingClass: "business_expense", approved: true },
      { amountMinor: -100n, label: "etykieta 4", reportingClass: "standard", approved: true },
    ]);
    await insertTransaction(account, second, { bookingDate: "2026-08-03", amountMinor: -100n }, [
      // No label: no key.
      { amountMinor: -100n, label: null, ...tax },
    ]);

    expect(await listTaxLabels(db)).toEqual(
      [`${first}:etykieta 1`, `${second}:etykieta 1`].sort(),
    );
  });

  it("gives no keys without parts", async () => {
    expect(await listTaxLabels(db)).toEqual([]);
  });
});
