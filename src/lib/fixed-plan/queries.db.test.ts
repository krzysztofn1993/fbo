import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { categories, fixedPlanItems, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory, insertSubcategory } from "@/lib/db/test-rows";
import {
  changeFixedItem,
  createFixedItem,
  type CreateFixedItemInput,
} from "@/lib/fixed-plan/fixed-item-write";
import { confirmMatch } from "@/lib/fixed-plan/match-write";
import { setOccurrence } from "@/lib/fixed-plan/occurrence-write";
import {
  getTransactionFixedPlanMatch,
  listFixedItems,
  listOverdueOccurrences,
  OVERDUE_OCCURRENCES_SHOWN,
  readFixedItem,
  readItemOccurrences,
  readMonthOccurrences,
  readFixedPlanHints,
  readNewestOverdueOccurrences,
  termProblem,
} from "@/lib/fixed-plan/queries";
import { fixedItemVersion } from "@/lib/fixed-plan/version-sql";
import {
  type AccountId,
  type CategoryId,
  type FixedPlanItemId,
  FixedPlanItemIdSchema,
  type TransactionId,
} from "@/lib/ids";

/** When the fixed items of these tests are added: before any of their starts. */
const ADDED_ON = new Date("2024-12-15T12:00:00Z");

// What the pages read of the fixed items, on made-up categories and items:
// the list with the next due date and the terms of the day, one item with
// its terms, the occurrences of a month with their states on a given day,
// every overdue occurrence from the start of each item, each with its match
// or its candidates, the latest occurrences of one item, and the occurrence a
// transaction paid.

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

type Catalog = {
  home: CategoryId;
  rent: CategoryId;
  salary: CategoryId;
  account: AccountId;
};

async function insertCatalog(): Promise<Catalog> {
  const home = await insertRootCategory(db, { name: "Kategoria 1", kind: "expense" });
  const rent = await insertSubcategory(db, home, { name: "Kategoria 1a", kind: "expense" });
  const salary = await insertRootCategory(db, { name: "Kategoria 2", kind: "income" });
  const account = await insertAccount(db, { name: "konto 1", currency: "PLN" });
  return { home, rent, salary, account };
}

async function create(
  catalog: Catalog,
  values: Partial<CreateFixedItemInput> & {
    startDate?: string;
    endDate?: string | null;
    amountMinor?: bigint;
  } = {},
): Promise<FixedPlanItemId> {
  const { startDate = "2026-01-10", endDate = null, amountMinor = 100_000n, ...input } = values;
  const result = await createFixedItem(
    db,
    {
      name: "Czynsz testowy",
      direction: "expense",
      currency: "PLN",
      schedule: { frequency: "monthly", interval: 1, startDate, endDate },
      note: null,
      terms: {
        amountMinor,
        categoryId: catalog.rent,
        label: null,
        reportingClass: "standard",
        accountId: catalog.account,
      },
      ...input,
    },
    ADDED_ON,
  );
  if (!result.ok) {
    throw new Error(`The item was not created: ${JSON.stringify(result.problems)}`);
  }
  return result.itemId;
}

describe("listFixedItems", () => {
  it("lists the active and the ended items apart, with the next due date and the terms of the day", async () => {
    const catalog = await insertCatalog();
    const later = await create(catalog, { name: "Pozycja B", startDate: "2026-03-25" });
    const sooner = await create(catalog, { name: "Pozycja A", startDate: "2026-01-21" });
    const ended = await create(catalog, {
      name: "Pozycja C",
      startDate: "2026-01-05",
      endDate: "2026-02-28",
    });
    await create(catalog, {
      name: "Pozycja D",
      currency: "EUR",
      terms: {
        amountMinor: 1n,
        categoryId: catalog.rent,
        label: null,
        reportingClass: "standard",
        accountId: null,
      },
    });

    const lists = await listFixedItems(db, { currency: "PLN", today: "2026-03-22" });

    // By the next due date: the 21st of March is past, so the 21st of April.
    expect(lists.active.map((item) => [item.id, item.nextDueDate])).toEqual([
      [later, "2026-03-25"],
      [sooner, "2026-04-21"],
    ]);
    expect(lists.ended.map((item) => [item.id, item.nextDueDate])).toEqual([[ended, null]]);
    const [, first] = lists.active;
    expect(first.terms).toMatchObject({
      amountMinor: 100_000n,
      categoryId: catalog.rent,
      accountName: "konto 1",
      category: { path: "Kategoria 1 / Kategoria 1a", kind: "expense", rootId: catalog.home },
    });
    expect(first.termProblem).toBeNull();
    // Every currency without one.
    const all = await listFixedItems(db, { today: "2026-03-22" });
    expect(all.active).toHaveLength(3);
  });

  it("marks an item whose category became a transfer or of the other kind", async () => {
    const catalog = await insertCatalog();
    await create(catalog);
    await db.update(categories).set({ kind: "income" }).where(eq(categories.id, catalog.rent));
    let [item] = (await listFixedItems(db, { today: "2026-03-22" })).active;
    expect(item.termProblem).toBe("category-kind-mismatch");
    await db.update(categories).set({ kind: "transfer" }).where(eq(categories.id, catalog.rent));
    [item] = (await listFixedItems(db, { today: "2026-03-22" })).active;
    expect(item.termProblem).toBe("category-not-plannable");
  });
});

describe("termProblem", () => {
  it("names the problem of the category of terms", () => {
    const category = { parentId: null, hasChildren: false, type: "standard" as const };
    expect(termProblem("expense", { ...category, kind: "expense" })).toBeNull();
    expect(termProblem("expense", { ...category, kind: "income" })).toBe("category-kind-mismatch");
    expect(termProblem("income", { ...category, kind: "transfer" })).toBe("category-not-plannable");
    expect(termProblem("expense", { ...category, kind: "expense", hasChildren: true })).toBe(
      "category-not-plannable",
    );
  });
});

describe("readFixedItem", () => {
  it("gives the item with every one of its terms, its version and its stored decisions", async () => {
    const catalog = await insertCatalog();
    const itemId = await create(catalog);
    const [{ version }] = await db
      .select({ version: fixedItemVersion })
      .from(fixedPlanItems)
      .where(eq(fixedPlanItems.id, itemId));
    const changed = await changeFixedItem(
      db,
      {
        itemId,
        version,
        fromMonth: "2026-04",
        name: "Czynsz testowy",
        note: "Notatka 1",
        terms: {
          amountMinor: 120_000n,
          categoryId: catalog.rent,
          label: null,
          reportingClass: "standard",
          accountId: null,
        },
      },
      new Date("2026-03-20T10:00:00Z"),
    );
    if (!changed.ok) {
      throw new Error("The change was refused");
    }
    await setOccurrence(db, { itemId, dueDate: "2026-02-10", change: { skip: true } });

    const item = await readFixedItem(db, itemId);
    expect(item).toMatchObject({
      id: itemId,
      name: "Czynsz testowy",
      note: "Notatka 1",
      version: changed.version,
      eventCount: 1,
      schedule: { frequency: "monthly", interval: 1, startDate: "2026-01-10", endDate: null },
    });
    expect(
      item?.terms.map((terms) => [terms.effectiveFrom, terms.amountMinor, terms.accountName]),
    ).toEqual([
      ["2026-01-01", 100_000n, "konto 1"],
      ["2026-04-01", 120_000n, null],
    ]);
    expect(await readFixedItem(db, FixedPlanItemIdSchema.parse("01900000-0000-7000-8000-000000000999"))).toBeNull();
  });
});

describe("readMonthOccurrences", () => {
  it("gives the occurrences of the month with their states on the day", async () => {
    const catalog = await insertCatalog();
    const rent = await create(catalog, { startDate: "2026-01-02" });
    const weekly = await create(catalog, {
      name: "Pozycja tygodniowa",
      schedule: { frequency: "weekly", interval: 1, startDate: "2026-03-09", endDate: "2026-03-23" },
    });
    await create(catalog, { name: "Pozycja zakończona", startDate: "2026-01-15", endDate: "2026-02-28" });
    await setOccurrence(db, { itemId: weekly, dueDate: "2026-03-16", change: { skip: true } });
    await setOccurrence(db, { itemId: weekly, dueDate: "2026-03-23", change: { amountMinor: 5_000n } });

    const occurrences = await readMonthOccurrences(db, {
      month: "2026-03",
      currency: "PLN",
      today: "2026-03-17",
    });
    expect(
      occurrences.map((occurrence) => [
        occurrence.name,
        occurrence.dueDate,
        occurrence.amountMinor,
        occurrence.termsAmountMinor,
        occurrence.status,
      ]),
    ).toEqual([
      // Due 15 days before the day: overdue.
      ["Czynsz testowy", "2026-03-02", 100_000n, 100_000n, "overdue"],
      ["Pozycja tygodniowa", "2026-03-09", 100_000n, 100_000n, "expected"],
      ["Pozycja tygodniowa", "2026-03-16", 100_000n, 100_000n, "skipped"],
      ["Pozycja tygodniowa", "2026-03-23", 5_000n, 100_000n, "expected"],
    ]);
    expect(occurrences[0]).toMatchObject({ itemId: rent, direction: "expense", currency: "PLN" });
    expect(occurrences[3].overridden).toBe(true);
    expect(
      await readMonthOccurrences(db, { month: "2026-03", currency: "EUR", today: "2026-03-17" }),
    ).toEqual([]);
  });
});

describe("listOverdueOccurrences", () => {
  it("gives every overdue occurrence from the start of each item to the day", async () => {
    const catalog = await insertCatalog();
    const rent = await create(catalog, { startDate: "2026-01-02" });
    await create(catalog, { name: "Pozycja późniejsza", startDate: "2026-03-10" });
    await setOccurrence(db, { itemId: rent, dueDate: "2026-02-02", change: { skip: true } });

    const overdue = await listOverdueOccurrences(db, { currency: "PLN", today: "2026-03-17" });
    // 2 March is 15 days before the day, 10 March only 7.
    expect(overdue.map((occurrence) => [occurrence.name, occurrence.dueDate])).toEqual([
      ["Czynsz testowy", "2026-01-02"],
      ["Czynsz testowy", "2026-03-02"],
    ]);
    expect(await listOverdueOccurrences(db, { currency: "PLN", today: "2026-03-16" })).toHaveLength(1);
  });
});

describe("readNewestOverdueOccurrences", () => {
  it("gives the newest overdue occurrences by due date and counts the older ones", async () => {
    const catalog = await insertCatalog();
    // Every Monday from 6 January 2025: 24 overdue on 1 July 2025, the last
    // one due 16 June.
    await create(catalog, {
      schedule: { frequency: "weekly", interval: 1, startDate: "2025-01-06", endDate: null },
    });

    const { occurrences, older } = await readNewestOverdueOccurrences(db, {
      currency: "PLN",
      today: "2025-07-01",
    });
    expect(occurrences).toHaveLength(OVERDUE_OCCURRENCES_SHOWN);
    expect(older).toBe(4);
    expect(occurrences[0].dueDate).toBe("2025-02-03");
    expect(occurrences.at(-1)?.dueDate).toBe("2025-06-16");
    expect(occurrences[0].candidates).toEqual([]);
    expect(
      await readNewestOverdueOccurrences(db, { currency: "PLN", today: "2025-02-01" }),
    ).toMatchObject({ older: 0, occurrences: [{ dueDate: "2025-01-06" }, { dueDate: "2025-01-13" }] });
  });
});

/** A transaction of `amountMinor` on the account of the catalog, without parts. */
async function insertTransaction(
  catalog: Catalog,
  bookingDate: string,
  amountMinor: bigint,
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: catalog.account,
      amountMinor,
      bookingDate,
      origin: "manual",
      description: "Przelew 1",
    })
    .returning({ id: transactions.id });
  return row.id;
}

describe("the matches and candidates of the occurrences", () => {
  it("give a matched occurrence its transaction, and the open ones their candidates when asked", async () => {
    const catalog = await insertCatalog();
    const rent = await create(catalog, { startDate: "2026-01-02" });
    const paid = await insertTransaction(catalog, "2026-02-03", -101_000n);
    const candidate = await insertTransaction(catalog, "2026-03-04", -100_000n);
    await confirmMatch(db, { itemId: rent, dueDate: "2026-02-02", transactionId: paid });

    const plain = await readMonthOccurrences(db, {
      month: "2026-03",
      currency: "PLN",
      today: "2026-03-17",
    });
    expect(plain[0]).toMatchObject({ status: "overdue", match: null, candidates: [] });
    const [march] = await readMonthOccurrences(db, {
      month: "2026-03",
      currency: "PLN",
      today: "2026-03-17",
      candidates: true,
    });
    expect(march.candidates.map((each) => [each.id, each.amountDifferenceMinor])).toEqual([
      [candidate, 0n],
    ]);
    const [february] = await readMonthOccurrences(db, {
      month: "2026-02",
      currency: "PLN",
      today: "2026-03-17",
      candidates: true,
    });
    expect(february).toMatchObject({
      status: "matched",
      candidates: [],
      match: {
        transactionId: paid,
        bookingDate: "2026-02-03",
        amountMinor: -101_000n,
        description: "Przelew 1",
        accountName: "konto 1",
      },
    });
    const overdue = await listOverdueOccurrences(db, {
      currency: "PLN",
      today: "2026-03-17",
      candidates: true,
    });
    expect(overdue.map((occurrence) => [occurrence.dueDate, occurrence.candidates.length])).toEqual([
      ["2026-01-02", 0],
      ["2026-03-02", 1],
    ]);
  });

  it("give the latest occurrences of an item, up to the end of the month of the day", async () => {
    const catalog = await insertCatalog();
    const rent = await create(catalog, { startDate: "2025-01-10" });
    const paid = await insertTransaction(catalog, "2026-02-10", -100_000n);
    await confirmMatch(db, { itemId: rent, dueDate: "2026-02-10", transactionId: paid });

    const occurrences = await readItemOccurrences(db, { itemId: rent, today: "2026-03-17" });
    expect(occurrences).toHaveLength(12);
    expect(occurrences.slice(0, 3).map((each) => [each.dueDate, each.status])).toEqual([
      ["2026-03-10", "expected"],
      ["2026-02-10", "matched"],
      ["2026-01-10", "overdue"],
    ]);
    expect(occurrences.at(-1)?.dueDate).toBe("2025-04-10");
    const ended = await create(catalog, {
      name: "Pozycja zakończona",
      startDate: "2026-01-15",
      endDate: "2026-02-28",
    });
    expect(
      (await readItemOccurrences(db, { itemId: ended, today: "2026-03-17" })).map(
        (each) => each.dueDate,
      ),
    ).toEqual(["2026-02-15", "2026-01-15"]);
    expect(
      await readItemOccurrences(db, {
        itemId: FixedPlanItemIdSchema.parse("01900000-0000-7000-8000-000000000999"),
        today: "2026-03-17",
      }),
    ).toEqual([]);
  });

  it("give the occurrence a transaction paid, and none for one that paid nothing", async () => {
    const catalog = await insertCatalog();
    const rent = await create(catalog, { startDate: "2026-01-02" });
    const paid = await insertTransaction(catalog, "2026-02-03", -101_000n);
    const other = await insertTransaction(catalog, "2026-02-04", -1_000n);
    await confirmMatch(db, { itemId: rent, dueDate: "2026-02-02", transactionId: paid });

    expect(await getTransactionFixedPlanMatch(db, paid)).toEqual({
      itemId: rent,
      itemName: "Czynsz testowy",
      dueDate: "2026-02-02",
      currency: "PLN",
      amountMinor: 100_000n,
      categoryId: catalog.rent,
      categoryPath: "Kategoria 1 / Kategoria 1a",
      label: null,
      reportingClass: "standard",
      transactionAmountMinor: -101_000n,
      bookingDate: "2026-02-03",
    });
    expect(await getTransactionFixedPlanMatch(db, other)).toBeNull();
  });

  it("give the frozen target of the occurrence each of several transactions paid, in one read", async () => {
    const catalog = await insertCatalog();
    const rent = await create(catalog, { startDate: "2026-01-02" });
    const january = await insertTransaction(catalog, "2026-01-03", -100_000n);
    const february = await insertTransaction(catalog, "2026-02-03", -100_000n);
    const unmatched = await insertTransaction(catalog, "2026-02-04", -1_000n);
    await confirmMatch(db, { itemId: rent, dueDate: "2026-01-02", transactionId: january });
    await confirmMatch(db, { itemId: rent, dueDate: "2026-02-02", transactionId: february });

    const hint = { categoryId: catalog.rent, label: null, reportingClass: "standard" };
    expect(await readFixedPlanHints(db, [january, february, unmatched])).toEqual(
      new Map([
        [january, hint],
        [february, hint],
      ]),
    );
    expect(await readFixedPlanHints(db, [unmatched])).toEqual(new Map());
    expect(await readFixedPlanHints(db, [])).toEqual(new Map());
  });
});
