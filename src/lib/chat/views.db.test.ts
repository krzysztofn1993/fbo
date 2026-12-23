// The views of the schema `chat` against the reports: on made-up rows, the
// numbers the chat can read equal those of the month overview, the category
// totals and the annual report, because the views copy the report rules into
// their own SQL. Also: which columns the views show (a new column fails the
// snapshot until it is reviewed), their comments, and the masking of
// descriptions. The sums are read through the chat role, as the model reads
// them.

import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { listCategoryTree } from "@/lib/catalog/queries";
import { transactionParts, transactions, transactionTags } from "@/lib/db/schema";
import { testChatDatabaseUrl, testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import {
  insertAccount,
  insertPerson,
  insertRootCategory,
  insertSubcategory,
  insertTag,
  refundsCategoryId,
  starterPersonId,
} from "@/lib/db/test-rows";
import type { AccountId, CategoryId, PersonId, TagId } from "@/lib/ids";
import { buildAnnualReport } from "@/lib/reporting/annual";
import { buildCategoryMatrix } from "@/lib/reporting/category-matrix";
import {
  type CategoryMonthTotal,
  categoryMonthTotals,
  type MatrixSide,
} from "@/lib/reporting/category-totals";
import { type Month, monthsOfYear } from "@/lib/reporting/month";
import {
  type MonthTotals,
  monthTotals,
  REPORTING_VIEWS,
  type ReportingView,
} from "@/lib/reporting/month-totals";
import { listTaxLabels } from "@/lib/transactions/queries";

const ownerPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const chatPool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 1 });
const db = drizzle({ client: ownerPool });

beforeEach(async () => {
  await truncateTables(ownerPool);
});

afterAll(async () => {
  await chatPool.end();
  await ownerPool.end();
});

type NewTransaction = Omit<typeof transactions.$inferInsert, "accountId" | "amountMinor">;
type NewPart = Omit<typeof transactionParts.$inferInsert, "transactionId">;

/** An approved part in `categoryId`. */
function part(categoryId: CategoryId, amountMinor: bigint, values: Partial<NewPart> = {}): NewPart {
  return { categoryId, amountMinor, approved: true, ...values };
}

/** Inserts a transaction for the sum of its parts unless `amountMinor` is given. */
async function insertTransaction(
  accountId: AccountId,
  bookingDate: string,
  parts: NewPart[],
  values: Partial<NewTransaction> & { amountMinor?: bigint } = {},
): Promise<void> {
  const amountMinor = parts.reduce((sum, { amountMinor }) => sum + amountMinor, 0n);
  const [row] = await db
    .insert(transactions)
    .values({ accountId, amountMinor, bookingDate, origin: "manual", ...values })
    .returning({ id: transactions.id });
  for (const values of parts) {
    await db.insert(transactionParts).values({ transactionId: row.id, ...values });
  }
}

type Fixtures = {
  personA: PersonId;
  personB: PersonId;
  categories: Record<
    "salary" | "home" | "homeFood" | "homeIncome" | "car" | "transfer" | "refunds" | "refundsSub",
    CategoryId
  >;
};

/**
 * Made-up data with every case a view repeats a rule for: every kind and
 * class, a scope and a person set by hand, transactions that are not
 * approved, a split, the refunds category with a subcategory, a labeled
 * category with two spellings of one label and a part without a label, two
 * currencies and two people.
 */
async function insertFixtures(): Promise<Fixtures> {
  const personA = await starterPersonId(db);
  const personB = await insertPerson(db, "Osoba B");
  const bank1 = await insertAccount(db, { name: "bank 1", reportingScope: "personal" });
  const bank2 = await insertAccount(db, {
    name: "bank 2",
    reportingScope: "business",
    personId: personB,
  });
  const bank3 = await insertAccount(db, { name: "bank 3", reportingScope: "business" });
  const bank4 = await insertAccount(db, {
    name: "bank 4",
    currency: "EUR",
    reportingScope: "personal",
    personId: personB,
  });

  const salary = await insertRootCategory(db, { name: "Kategoria 1", kind: "income" });
  const home = await insertRootCategory(db, { name: "Kategoria 2", kind: "expense" });
  const homeFood = await insertSubcategory(db, home, { name: "Kategoria 2a", kind: "expense" });
  const homeIncome = await insertSubcategory(db, home, { name: "Kategoria 2b", kind: "income" });
  const car = await insertRootCategory(db, { name: "Kategoria 3", kind: "expense", type: "labeled" });
  const transfer = await insertRootCategory(db, { name: "Kategoria 4", kind: "transfer" });
  const refunds = await refundsCategoryId(db);
  const refundsSub = await insertSubcategory(db, refunds, { name: "Zwroty 1", kind: "income" });

  await insertTransaction(bank1, "2025-12-20", [part(home, -100n)]);

  await insertTransaction(bank1, "2026-01-05", [part(salary, 500_000n)]);
  await insertTransaction(bank1, "2026-01-10", [
    part(home, -10_000n),
    part(homeFood, -25_000n, { reportingClass: "business_expense" }),
    part(car, -6_000n, { label: "Paliwo", reportingClass: "business_tax" }),
    part(car, -4_000n, { label: " paliwo " }),
  ]);
  await insertTransaction(bank1, "2026-01-12", [part(car, -3_000n)]);
  await insertTransaction(bank1, "2026-01-15", [part(transfer, -100_000n)]);
  await insertTransaction(bank2, "2026-01-20", [
    part(homeFood, -20_000n, { reportingClass: "savings_investment" }),
    part(home, -5_000n, { reportingClass: "business_tax" }),
  ]);
  await insertTransaction(bank3, "2026-01-21", [part(home, -7_000n)]);
  await insertTransaction(bank3, "2026-01-22", [part(homeFood, -1_500n)], {
    reportingScopeOverride: "personal",
  });
  await insertTransaction(bank1, "2026-01-23", [part(salary, 30_000n)], {
    reportingScopeOverride: "business",
  });
  await insertTransaction(bank1, "2026-01-24", [part(home, -8_000n)], { personOverrideId: personB });
  await insertTransaction(bank1, "2026-01-25", [part(home, -999n, { approved: false })]);
  await insertTransaction(bank1, "2026-01-26", [], { amountMinor: -1_234n });
  // The parts do not add up to the amount, so it needs review.
  await insertTransaction(
    bank1,
    "2026-01-27",
    [part(car, -100n, { label: "Etykieta 2", reportingClass: "business_tax" })],
    { amountMinor: -200n },
  );
  await insertTransaction(bank4, "2026-01-28", [part(home, -5_000n)]);
  await insertTransaction(bank4, "2026-01-29", [part(salary, 20_000n)]);
  await insertTransaction(bank1, "2026-01-30", [
    part(refunds, 1_500n, { label: "Zwrot 1" }),
    part(refundsSub, 700n),
    part(homeIncome, 400n),
  ]);

  await insertTransaction(bank1, "2026-02-03", [part(car, -2_000n, { label: "PALIWO" })]);
  // A class on an income part counts nowhere.
  await insertTransaction(bank2, "2026-02-04", [
    part(salary, 10_000n, { reportingClass: "business_tax" }),
  ]);
  await insertTransaction(bank1, "2026-02-07", [
    part(car, -700n, { label: "Paliwo", reportingClass: "business_tax", approved: false }),
  ]);

  await insertTransaction(bank1, "2026-03-05", [
    part(homeFood, -50_000n, { reportingClass: "savings_investment" }),
  ]);
  // A refund booked in an expense category lowers the expense.
  await insertTransaction(bank1, "2026-03-06", [part(home, 300n)]);

  return {
    personA,
    personB,
    categories: { salary, home, homeFood, homeIncome, car, transfer, refunds, refundsSub },
  };
}

const FIRST_MONTH: Month = "2025-12";
const LAST_MONTH: Month = "2026-03";
const CURRENCIES = ["EUR", "PLN"];

type Amounts = {
  income: string;
  refunds: string;
  expense: string;
  businessTax: string;
  savings: string;
};

/** The month totals of one view and currency, from the views of chat only. */
async function chatMonthTotals(
  view: ReportingView,
  currency: string,
  fromMonth: Month,
  toMonth: Month,
): Promise<MonthTotals[]> {
  const status = await chatPool.query<{
    month: Month;
    transaction_count: string;
    approved_count: string;
    needs_review_count: string;
    unclassified_count: string;
    pending_amount_minor: string;
  }>(
    "SELECT month, transaction_count, approved_count, needs_review_count, unclassified_count," +
      " pending_amount_minor FROM chat.month_status" +
      " WHERE view = $1 AND currency = $2 AND month BETWEEN $3 AND $4 ORDER BY month",
    [view, currency, fromMonth, toMonth],
  );
  const sums = await chatPool.query<Amounts & { month: Month }>(
    "SELECT month, sum(income_minor) AS income, sum(refunds_income_minor) AS refunds," +
      " sum(expense_minor) AS expense, sum(business_tax_minor) AS \"businessTax\"," +
      " sum(savings_investment_minor) AS savings FROM chat.category_month_totals" +
      " WHERE view = $1 AND currency = $2 AND month BETWEEN $3 AND $4 GROUP BY month",
    [view, currency, fromMonth, toMonth],
  );
  const byMonth = new Map(sums.rows.map((row) => [row.month, row]));
  return status.rows.map((row): MonthTotals => {
    const amounts = byMonth.get(row.month);
    const amount = (field: keyof Amounts) => BigInt(amounts?.[field] ?? "0");
    const income = amount("income");
    const expense = amount("expense");
    const businessTax = amount("businessTax");
    const savingsInvestment = amount("savings");
    const transactionCount = Number(row.transaction_count);
    const approvedCount = Number(row.approved_count);
    return {
      view,
      month: row.month,
      currency,
      income,
      incomeRefunds: amount("refunds"),
      expense,
      businessTax,
      savingsInvestment,
      expenseWithoutBusinessTax: expense - businessTax,
      expenseWithoutBusinessTaxAndSavings: expense - businessTax - savingsInvestment,
      net: income - expense,
      pendingAmountMinor: BigInt(row.pending_amount_minor),
      transactionCount,
      approvedCount,
      needsReviewCount: Number(row.needs_review_count),
      unclassifiedCount: Number(row.unclassified_count),
      approvedBps: Math.floor((approvedCount * 10_000) / transactionCount),
    };
  });
}

/** The category totals of one view and currency, as `categoryMonthTotals` gives them, from chat. */
async function chatCategoryTotals(
  view: ReportingView,
  currency: string,
  fromMonth: Month,
  toMonth: Month,
): Promise<CategoryMonthTotal[]> {
  const result = await chatPool.query<{
    side: MatrixSide;
    month: Month;
    root_id: CategoryId;
    category_id: CategoryId;
    label_key: string | null;
    label: string | null;
    income: string;
    expense: string;
  }>(
    "SELECT c.kind AS side, t.month, t.root_id, t.category_id, t.label_key, t.label," +
      " t.income_minor AS income, t.expense_minor AS expense" +
      " FROM chat.category_month_totals t JOIN chat.categories c ON c.id = t.category_id" +
      " WHERE t.view = $1 AND t.currency = $2 AND t.month BETWEEN $3 AND $4",
    [view, currency, fromMonth, toMonth],
  );
  return sortTotals(
    result.rows.map((row) => ({
      side: row.side,
      month: row.month,
      rootId: row.root_id,
      categoryId: row.category_id,
      labelKey: row.label_key,
      label: row.label,
      amountMinor: BigInt(row.side === "income" ? row.income : row.expense),
    })),
  );
}

function sortTotals(totals: CategoryMonthTotal[]): CategoryMonthTotal[] {
  const key = (total: CategoryMonthTotal) =>
    [total.side, total.month, total.rootId, total.categoryId, total.labelKey ?? ""].join("|");
  return [...totals].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/** The view rule as the model would write it over `chat.transaction_parts`. */
const PART_VIEWS =
  "JOIN (VALUES ('all'), ('personal'), ('business')) AS v (view)" +
  " ON v.view = 'all' OR v.view = p.effective_scope";

describe("the views of chat", () => {
  it("have the reviewed columns, and none of the comment or the origin of a transaction", async () => {
    const result = await ownerPool.query<{ view: string; columns: string[] }>(
      "SELECT table_name AS view, array_agg(column_name::text ORDER BY ordinal_position) AS columns" +
        " FROM information_schema.columns WHERE table_schema = 'chat'" +
        " GROUP BY table_name ORDER BY table_name",
    );
    expect(Object.fromEntries(result.rows.map((row) => [row.view, row.columns]))).toEqual({
      accounts: ["id", "name", "type", "currency", "reporting_scope", "person_id", "person_name"],
      business_tax_labels: ["category_id", "label_key", "label"],
      categories: ["id", "parent_id", "name", "path", "kind", "type", "selectable", "is_refunds"],
      category_month_totals: [
        "view",
        "month",
        "currency",
        "root_id",
        "root_name",
        "category_id",
        "category_path",
        "label_key",
        "label",
        "income_minor",
        "refunds_income_minor",
        "expense_minor",
        "business_tax_minor",
        "savings_investment_minor",
      ],
      month_status: [
        "view",
        "month",
        "currency",
        "transaction_count",
        "approved_count",
        "needs_review_count",
        "unclassified_count",
        "pending_amount_minor",
      ],
      persons: ["id", "name"],
      tags: ["id", "name"],
      transaction_parts: [
        "transaction_id",
        "account_id",
        "currency",
        "month",
        "effective_scope",
        "effective_person_id",
        "category_id",
        "category_path",
        "category_kind",
        "amount_minor",
        "label",
        "label_key",
        "counted_label",
        "reporting_class",
        "approved",
        "transaction_approved",
        "income_minor",
        "expense_minor",
        "refunds_income_minor",
        "business_tax_minor",
        "savings_investment_minor",
      ],
      transaction_tags: ["transaction_id", "tag_id", "tag_name"],
      transactions: [
        "id",
        "account_id",
        "account_name",
        "currency",
        "booking_date",
        "operation_date",
        "month",
        "amount_minor",
        "description",
        "effective_scope",
        "effective_person_id",
        "effective_person_name",
        "classification_state",
        "part_count",
        "has_possible_duplicate",
      ],
    });
  });

  it("describe every view and column in a comment", async () => {
    const missing = await ownerPool.query<{ name: string }>(
      "SELECT c.relname || coalesce('.' || a.attname, '') AS name" +
        " FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace" +
        " LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped" +
        " WHERE n.nspname = 'chat' AND (" +
        "   coalesce(obj_description(c.oid, 'pg_class'), '') = ''" +
        "   OR (a.attnum IS NOT NULL AND coalesce(col_description(c.oid, a.attnum), '') = ''))",
    );
    expect(missing.rows).toEqual([]);
  });

  it("mask account and card numbers in descriptions and keep short numbers", async () => {
    const account = await insertAccount(db);
    const descriptions = [
      "Przelew PL12 3456 7890 1234 5678 9012 3456 czynsz",
      "Karta 4111-1111-1111-1111 sklep 1",
      "Konto 12345678901234567890123456",
      "Faktura 12345 z 2026",
      "Telefon 1234567890",
      "Numer 12345678901",
    ];
    for (const [index, description] of descriptions.entries()) {
      await insertTransaction(account, `2026-03-${String(index + 1).padStart(2, "0")}`, [], {
        amountMinor: -100n,
        description,
        comment: "Notatka 1",
      });
    }
    const result = await chatPool.query<{ description: string }>(
      "SELECT description FROM chat.transactions ORDER BY booking_date",
    );
    expect(result.rows.map((row) => row.description)).toEqual([
      "Przelew [numer] czynsz",
      "Karta [numer] sklep 1",
      "Konto [numer]",
      "Faktura 12345 z 2026",
      "Telefon 1234567890",
      "Numer [numer]",
    ]);
  });

  it("show categories with their paths, the selectable ones and the refunds", async () => {
    const { categories } = await insertFixtures();
    const result = await chatPool.query<{
      id: CategoryId;
      path: string;
      selectable: boolean;
      is_refunds: boolean;
    }>("SELECT id, path, selectable, is_refunds FROM chat.categories");
    const byId = new Map(result.rows.map((row) => [row.id, row]));
    expect(byId.get(categories.home)).toMatchObject({
      path: "Kategoria 2",
      selectable: false,
      is_refunds: false,
    });
    expect(byId.get(categories.homeFood)).toMatchObject({
      path: "Kategoria 2 / Kategoria 2a",
      selectable: true,
    });
    expect(byId.get(categories.car)).toMatchObject({ selectable: true, is_refunds: false });
    expect(byId.get(categories.refunds)).toMatchObject({ is_refunds: true });
    expect(byId.get(categories.refundsSub)).toMatchObject({
      path: expect.stringMatching(/ \/ Zwroty 1$/),
      is_refunds: true,
    });
  });

  it("give each transaction its effective scope, person and classification state", async () => {
    const { personA, personB } = await insertFixtures();
    const result = await chatPool.query(
      "SELECT booking_date::text AS day, effective_scope, effective_person_id, classification_state," +
        " part_count FROM chat.transactions" +
        " WHERE booking_date IN ('2026-01-10', '2026-01-22', '2026-01-23', '2026-01-24'," +
        "   '2026-01-25', '2026-01-26', '2026-01-27')" +
        " ORDER BY booking_date",
    );
    expect(result.rows).toEqual([
      row("2026-01-10", "personal", personA, "approved", 4),
      row("2026-01-22", "personal", personA, "approved", 1),
      row("2026-01-23", "business", personA, "approved", 1),
      row("2026-01-24", "personal", personB, "approved", 1),
      row("2026-01-25", "personal", personA, "needs_review", 1),
      row("2026-01-26", "personal", personA, "unclassified", 0),
      row("2026-01-27", "personal", personA, "needs_review", 1),
    ]);

    function row(
      day: string,
      scope: string,
      person: PersonId,
      state: string,
      parts: number,
    ): Record<string, unknown> {
      return {
        day,
        effective_scope: scope,
        effective_person_id: person,
        classification_state: state,
        part_count: parts,
      };
    }
  });

  it("give the month totals of every view, month and currency, from both kinds of sums", async () => {
    await insertFixtures();

    for (const view of REPORTING_VIEWS) {
      for (const currency of CURRENCIES) {
        const reports = await monthTotals(db, {
          fromMonth: FIRST_MONTH,
          toMonth: LAST_MONTH,
          currency,
          view,
        });
        expect(await chatMonthTotals(view, currency, FIRST_MONTH, LAST_MONTH)).toEqual(reports);
      }
    }

    // The sums of the parts, as the model would add them, equal the totals too.
    const reports = await monthTotals(db);
    const parts = await chatPool.query<Amounts & { view: string; month: string; currency: string }>(
      "SELECT v.view, p.month, p.currency, sum(p.income_minor) AS income," +
        " sum(p.refunds_income_minor) AS refunds, sum(p.expense_minor) AS expense," +
        " sum(p.business_tax_minor) AS \"businessTax\", sum(p.savings_investment_minor) AS savings" +
        ` FROM chat.transaction_parts p ${PART_VIEWS} GROUP BY v.view, p.month, p.currency`,
    );
    const byKey = new Map(parts.rows.map((row) => [`${row.view} ${row.month} ${row.currency}`, row]));
    for (const total of reports) {
      const sums = byKey.get(`${total.view} ${total.month} ${total.currency}`);
      const amount = (field: keyof Amounts) => BigInt(sums?.[field] ?? "0");
      expect(
        {
          income: amount("income"),
          incomeRefunds: amount("refunds"),
          expense: amount("expense"),
          businessTax: amount("businessTax"),
          savingsInvestment: amount("savings"),
        },
        `${total.view} ${total.month} ${total.currency}`,
      ).toEqual({
        income: total.income,
        incomeRefunds: total.incomeRefunds,
        expense: total.expense,
        businessTax: total.businessTax,
        savingsInvestment: total.savingsInvestment,
      });
    }
    // Every view, month and currency with a transaction, and no other.
    const status = await chatPool.query<{ key: string }>(
      "SELECT view || ' ' || month || ' ' || currency AS key FROM chat.month_status",
    );
    expect(status.rows.map((row) => row.key).sort()).toEqual(
      reports.map((total) => `${total.view} ${total.month} ${total.currency}`).sort(),
    );
  });

  it("give the category totals of every view and currency over a range", async () => {
    await insertFixtures();

    for (const view of REPORTING_VIEWS) {
      for (const currency of CURRENCIES) {
        const filter = { fromMonth: FIRST_MONTH, toMonth: LAST_MONTH, currency, view };
        const reports = sortTotals(await categoryMonthTotals(db, filter));
        expect(await chatCategoryTotals(view, currency, FIRST_MONTH, LAST_MONTH)).toEqual(reports);
      }
    }
  });

  it("give the annual report and its category matrices", async () => {
    await insertFixtures();
    const year = "2026";
    const now: Month = "2026-03";
    const months = monthsOfYear(year);
    const tree = await listCategoryTree(db);

    for (const view of REPORTING_VIEWS) {
      for (const currency of CURRENCIES) {
        // As the annual report page feeds the builders.
        const rows = await monthTotals(db, { fromMonth: months[0], toMonth: months[11], currency, view });
        const totals = await categoryMonthTotals(db, {
          fromMonth: months[0],
          toMonth: now,
          currency,
          view,
        });
        const chatRows = await chatMonthTotals(view, currency, months[0], months[11]);
        const chatTotals = await chatCategoryTotals(view, currency, months[0], now);

        expect(buildAnnualReport({ year, currency, view, rows: chatRows, now })).toEqual(
          buildAnnualReport({ year, currency, view, rows, now }),
        );
        for (const side of ["expense", "income"] as const) {
          expect(buildCategoryMatrix({ side, months, totals: chatTotals, tree })).toEqual(
            buildCategoryMatrix({ side, months, totals, tree }),
          );
        }
      }
    }
  });

  it("give the expense of each person, a person set by hand included", async () => {
    const { personA, personB } = await insertFixtures();
    const result = await chatPool.query<{ person: PersonId; expense: string }>(
      "SELECT effective_person_id AS person, sum(expense_minor) AS expense" +
        " FROM chat.transaction_parts" +
        " WHERE currency = 'PLN'" +
        " GROUP BY effective_person_id",
    );
    // Person A: 45 000 (split) + 3 000 + 7 000 (business account bank 3) +
    // 1 500 (bank 3, scope set by hand) + 2 000 + 50 000 − 300 (refund in
    // expense) + 100; the transfer and those not approved count nothing.
    // Person B: 25 000 (business account) + 8 000 (person set by hand).
    expect(Object.fromEntries(result.rows.map((row) => [row.person, row.expense]))).toEqual({
      [personA]: "108300",
      [personB]: "33000",
    });
  });

  it("give the expense of a tag, that of the approved transactions with it, and of several at once", async () => {
    await insertFixtures();
    // By booking date, each of one transaction of the fixtures.
    const tagDays = async (name: string, days: string[]): Promise<TagId> => {
      const tagId = await insertTag(db, name);
      const rows = await db
        .select({ transactionId: transactions.id })
        .from(transactions)
        .where(inArray(transactions.bookingDate, days));
      expect(rows).toHaveLength(days.length);
      await db.insert(transactionTags).values(rows.map((row) => ({ ...row, tagId })));
      return tagId;
    };
    // A split, a transfer, one to review, one without parts, one in EUR and a refund.
    const tripA = await tagDays("Wyjazd A", [
      "2026-01-10",
      "2026-01-15",
      "2026-01-25",
      "2026-01-26",
      "2026-01-28",
      "2026-03-06",
    ]);
    const tripB = await tagDays("wyjazd B", ["2026-01-10", "2026-01-12"]);
    const unused = await insertTag(db, "remont");

    const tags = await chatPool.query("SELECT id, name FROM chat.tags ORDER BY lower(name)");
    expect(tags.rows).toEqual([
      { id: unused, name: "remont" },
      { id: tripA, name: "Wyjazd A" },
      { id: tripB, name: "wyjazd B" },
    ]);

    // One tag: 45 000 (split) − 300 (refund in expense), and 5 000 in EUR; the
    // other: 45 000 + 3 000.
    const single = await chatPool.query(
      "SELECT tt.tag_id, tt.tag_name, p.currency, sum(p.expense_minor)::text AS expense" +
        " FROM chat.transaction_tags tt" +
        " JOIN chat.transaction_parts p ON p.transaction_id = tt.transaction_id" +
        " GROUP BY tt.tag_id, tt.tag_name, p.currency ORDER BY tt.tag_name, p.currency",
    );
    expect(single.rows).toEqual([
      { tag_id: tripA, tag_name: "Wyjazd A", currency: "EUR", expense: "5000" },
      { tag_id: tripA, tag_name: "Wyjazd A", currency: "PLN", expense: "44700" },
      { tag_id: tripB, tag_name: "wyjazd B", currency: "PLN", expense: "48000" },
    ]);

    // Both together: the split has both tags and counts once.
    const together = await chatPool.query(
      "SELECT currency, sum(expense_minor)::text AS expense FROM chat.transaction_parts" +
        " WHERE transaction_id IN (SELECT transaction_id FROM chat.transaction_tags" +
        "   WHERE tag_name IN ('Wyjazd A', 'wyjazd B'))" +
        " GROUP BY currency ORDER BY currency",
    );
    expect(together.rows).toEqual([
      { currency: "EUR", expense: "5000" },
      { currency: "PLN", expense: "47700" },
    ]);

    const notApproved = await chatPool.query(
      "SELECT tt.tag_name, count(*)::int AS transactions FROM chat.transaction_tags tt" +
        " JOIN chat.transactions t ON t.id = tt.transaction_id" +
        " WHERE t.classification_state <> 'approved' GROUP BY tt.tag_name",
    );
    expect(notApproved.rows).toEqual([{ tag_name: "Wyjazd A", transactions: 2 }]);
  });

  it("list the business tax labels as the approval form knows them", async () => {
    await insertFixtures();
    const result = await chatPool.query<{ key: string; label: string }>(
      "SELECT category_id || ':' || label_key AS key, label FROM chat.business_tax_labels",
    );
    const keys = result.rows.map((row) => row.key).sort();
    expect(keys).toHaveLength(2);
    expect(keys).toEqual(await listTaxLabels(db));
  });
});
