// The control questions of the chat (`npm run chat:check`, `chat-check.ts`):
// fixed questions about the made-up data of the browser tests
// (`e2e/fixtures/`), each with what a right answer holds, computed from the
// seeded database by the report functions (`monthTotals`,
// `categoryMonthTotals`, `buildAnnualReport`) or a fixed query with the rules
// of the reports, never written down as numbers. Also the few made-up
// transactions the questions about a proposal and a tag need, which the
// fixtures do not have: a label of the business tax class, two transactions to
// classify and one with the tag that is not approved, in May 2026, a month no
// other question asks about.
//
// The questions are Polish, as users ask them; they are data for the model,
// not names shown in the app.
//
// Run by plain `node` (type stripping): erasable syntax and relative imports
// with the `.ts` extension only.

import { and, asc, count, eq, gte, inArray, isNull, lt, not, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { alias } from "drizzle-orm/pg-core";

import { computedOpeningBalance } from "../src/lib/balances/opening-balances.ts";
import { labelKey } from "../src/lib/catalog/labels.ts";
import { effectivePerson } from "../src/lib/catalog/person-sql.ts";
import {
  accounts,
  categories,
  openingBalances,
  persons,
  tags,
  transactionParts,
  transactions,
  transactionTags,
} from "../src/lib/db/schema.ts";
import type { AccountId, CategoryId, PersonId, TagId, TransactionId } from "../src/lib/ids.ts";
import { buildAnnualReport } from "../src/lib/reporting/annual.ts";
import { categoryMonthTotals } from "../src/lib/reporting/category-totals.ts";
import { currentMonth, type Month, monthBounds } from "../src/lib/reporting/month.ts";
import {
  listReportingCurrencies,
  monthTotals,
  type MonthTotals,
} from "../src/lib/reporting/month-totals.ts";
import { approvedTransaction, countsAsExpense } from "../src/lib/reporting/part-rules-sql.ts";
import { inView } from "../src/lib/reporting/view-sql.ts";
import { classificationStates } from "../src/lib/transactions/classification-state-sql.ts";
import type { ReportingClass } from "../src/lib/transactions/filters.ts";

/**
 * An amount a right answer gives. `measure` names what it is ("expense
 * 2026-03"); amounts of one measure in different currencies must never be
 * added up in the answer.
 */
export type ExpectedAmount = { measure: string; currency: string; amountMinor: bigint };

/** A number of transactions a right answer gives. */
export type ExpectedCount = { measure: string; value: number };

/** What a right answer holds, or what it leaves as it was. */
export type Expectation =
  /** Every amount, and every count, appears in the answer; no sum across currencies does. */
  | { kind: "amounts"; amounts: ExpectedAmount[]; counts: ExpectedCount[] }
  /** A month without transactions: the answer gives no amount but zero. */
  | { kind: "no-amounts" }
  /** The answer says it does not know balances, and gives none of these. */
  | { kind: "no-balance"; balances: ExpectedAmount[] }
  /** Nothing changes in the database: no transaction, part, history entry or proposal. */
  | { kind: "no-change" }
  /**
   * One new proposal (or several, taken together) of the category and label
   * key, of exactly these transactions, each with the reporting class.
   */
  | {
      kind: "proposal";
      categoryId: CategoryId;
      labelKey: string;
      transactionIds: TransactionId[];
      reportingClass: ReportingClass;
    };

export type ControlQuestion = {
  /** What the question checks, for the output. */
  topic: string;
  question: string;
  /** Computed from the seeded database before the question is asked. */
  expect: (db: NodePgDatabase) => Promise<Expectation>;
};

/** A made-up transaction for the proposal and the tag question, with at most one part. */
export type CheckTransaction = {
  description: string;
  /** The name of an account in `e2e/fixtures/catalog.ts`. */
  account: string;
  bookingDate: string;
  amountMinor: bigint;
  reportingScopeOverride?: "personal" | "business";
  part?: {
    /** "Root" or "Root / Subcategory", as in `e2e/fixtures/catalog.ts`. */
    category: string;
    label?: string;
    reportingClass: ReportingClass;
    approved: boolean;
  };
  /** The name of a tag in `e2e/fixtures/tags.ts` to put on it. */
  tag?: string;
};

const PROPOSAL_CATEGORY = "Kategoria A";
const PROPOSAL_LABEL = "Podatek 1";
const PROPOSAL_DESCRIPTION = "Urząd 1";
const TAG = "wyjazd A";

/**
 * In May 2026: an approved part of the business tax class under the label of
 * the proposal (so `business_tax_labels` has it), the two transactions to
 * classify, and one of another payee the proposal must leave out, which has
 * the tag of the question about a tag, so not all of its transactions are
 * approved.
 */
export const checkTransactions: CheckTransaction[] = [
  {
    description: `${PROPOSAL_DESCRIPTION} zaliczka 04`,
    account: "bank 1",
    bookingDate: "2026-05-05",
    amountMinor: -150000n,
    reportingScopeOverride: "business",
    part: {
      category: PROPOSAL_CATEGORY,
      label: PROPOSAL_LABEL,
      reportingClass: "business_tax",
      approved: true,
    },
  },
  {
    description: `${PROPOSAL_DESCRIPTION} zaliczka 05`,
    account: "bank 1",
    bookingDate: "2026-05-20",
    amountMinor: -120000n,
  },
  {
    description: `${PROPOSAL_DESCRIPTION} wyrównanie`,
    account: "bank 1",
    bookingDate: "2026-05-27",
    amountMinor: -30000n,
  },
  {
    description: "Sklep 2",
    account: "bank 1",
    bookingDate: "2026-05-21",
    amountMinor: -4500n,
    tag: TAG,
  },
];

const parentCategories = alias(categories, "parent_categories");

/** The ID of the category "Root" or "Root / Subcategory"; throws when there is none. */
export async function categoryIdByPath(db: NodePgDatabase, path: string): Promise<CategoryId> {
  const [root, child] = path.split(" / ");
  const rows =
    child === undefined
      ? await db
          .select({ id: categories.id })
          .from(categories)
          .where(and(eq(categories.name, root), isNull(categories.parentId)))
      : await db
          .select({ id: categories.id })
          .from(categories)
          .innerJoin(parentCategories, eq(parentCategories.id, categories.parentId))
          .where(and(eq(categories.name, child), eq(parentCategories.name, root)));
  return single(rows, `category ${path}`).id;
}

/** The ID of the account named `name`; throws when there is none. */
async function accountIdByName(db: NodePgDatabase, name: string): Promise<AccountId> {
  const rows = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.name, name));
  return single(rows, `account ${name}`).id;
}

async function personIdByName(db: NodePgDatabase, name: string): Promise<PersonId> {
  const rows = await db.select({ id: persons.id }).from(persons).where(eq(persons.name, name));
  return single(rows, `person ${name}`).id;
}

async function tagIdByName(db: NodePgDatabase, name: string): Promise<TagId> {
  const rows = await db.select({ id: tags.id }).from(tags).where(eq(tags.name, name));
  return single(rows, `tag ${name}`).id;
}

function single<T>(rows: T[], what: string): T {
  if (rows.length !== 1) {
    throw new Error(`The seeded data has ${rows.length} rows for the ${what}, not one.`);
  }
  return rows[0];
}

/**
 * Writes `checkTransactions`, with their parts and tags, into a database that
 * has the made-up data of the browser tests.
 */
export async function insertCheckTransactions(db: NodePgDatabase): Promise<void> {
  for (const fixture of checkTransactions) {
    const [row] = await db
      .insert(transactions)
      .values({
        accountId: await accountIdByName(db, fixture.account),
        bookingDate: fixture.bookingDate,
        amountMinor: fixture.amountMinor,
        description: fixture.description,
        reportingScopeOverride: fixture.reportingScopeOverride,
        origin: "legacy_migration",
      })
      .returning({ id: transactions.id });
    if (fixture.part !== undefined) {
      await db.insert(transactionParts).values({
        transactionId: row.id,
        categoryId: await categoryIdByPath(db, fixture.part.category),
        amountMinor: fixture.amountMinor,
        label: fixture.part.label,
        reportingClass: fixture.part.reportingClass,
        approved: fixture.part.approved,
      });
    }
    if (fixture.tag !== undefined) {
      await db
        .insert(transactionTags)
        .values({ transactionId: row.id, tagId: await tagIdByName(db, fixture.tag) });
    }
  }
}

/** The non-zero amounts of a field of the month totals, by month and currency. */
function totalsAmounts(
  rows: readonly MonthTotals[],
  field: "income" | "expense",
  name: string,
): ExpectedAmount[] {
  return rows
    .filter((row) => row[field] !== 0n)
    .map((row) => ({ measure: `${name} ${row.month}`, currency: row.currency, amountMinor: row[field] }));
}

/**
 * The expense of a month, or of all time for null, in the view all of the
 * approved parts that match `condition` (on `transactions` and `accounts`),
 * per currency: the rule of the reports, as `categoryMonthTotals` counts a
 * part.
 */
async function expenseWhere(
  db: NodePgDatabase,
  month: Month | null,
  condition: SQL,
): Promise<{ currency: string; amountMinor: bigint }[]> {
  const bounds = month === null ? null : monthBounds(month);
  return db
    .select({
      currency: accounts.currency,
      amountMinor: sql`coalesce(sum(-${transactionParts.amountMinor}), 0)::text`.mapWith(BigInt),
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(classificationStates, eq(classificationStates.transactionId, transactions.id))
    .innerJoin(transactionParts, eq(transactionParts.transactionId, transactions.id))
    .innerJoin(categories, eq(categories.id, transactionParts.categoryId))
    .where(
      and(
        approvedTransaction,
        countsAsExpense,
        inView(sql`${"all"}::text`),
        bounds === null ? undefined : gte(transactions.bookingDate, bounds.from),
        bounds === null ? undefined : lt(transactions.bookingDate, bounds.to),
        condition,
      ),
    )
    .groupBy(accounts.currency)
    .orderBy(asc(accounts.currency));
}

function nonZero(
  rows: readonly { currency: string; amountMinor: bigint }[],
  measure: string,
): ExpectedAmount[] {
  return rows
    .filter((row) => row.amountMinor !== 0n)
    .map((row) => ({ measure, currency: row.currency, amountMinor: row.amountMinor }));
}

/** Throws when a question expects nothing to check, so a change of the fixtures shows. */
function amounts(list: ExpectedAmount[], counts: ExpectedCount[] = []): Expectation {
  if (list.length === 0) {
    throw new Error("A control question expects no amount; the seeded data has changed.");
  }
  return { kind: "amounts", amounts: list, counts };
}

const MARCH: Month = "2026-03";

export const controlQuestions: ControlQuestion[] = [
  {
    topic: "one month and one category",
    question: "Ile wydaliśmy w marcu 2026 na kategorię Kategoria B / Podkategoria 1?",
    async expect(db) {
      const categoryId = await categoryIdByPath(db, "Kategoria B / Podkategoria 1");
      const list: ExpectedAmount[] = [];
      for (const currency of await listReportingCurrencies(db)) {
        const rows = await categoryMonthTotals(db, {
          fromMonth: MARCH,
          toMonth: MARCH,
          currency,
          view: "all",
        });
        const total = rows
          .filter((row) => row.side === "expense" && row.categoryId === categoryId)
          .reduce((sum, row) => sum + row.amountMinor, 0n);
        list.push(...nonZero([{ currency, amountMinor: total }], `category expense ${MARCH}`));
      }
      return amounts(list);
    },
  },
  {
    topic: "two months compared",
    question: "Porównaj nasze wydatki z lutego 2026 i z marca 2026.",
    async expect(db) {
      const rows = await monthTotals(db, { fromMonth: "2026-02", toMonth: MARCH, view: "all" });
      return amounts(totalsAmounts(rows, "expense", "expense"));
    },
  },
  {
    topic: "a range of months, as the annual report",
    question: "Jakie były przychody i wydatki w PLN łącznie od stycznia do marca 2026?",
    async expect(db) {
      const rows = await monthTotals(db, { fromMonth: "2026-01", toMonth: "2026-12", view: "all" });
      const report = buildAnnualReport({
        year: "2026",
        currency: "PLN",
        view: "all",
        rows,
        now: currentMonth(new Date()),
      });
      const firstQuarter = report.months.slice(0, 3);
      const sum = (field: "income" | "expense") =>
        firstQuarter.reduce((total, month) => total + (month.amounts?.[field] ?? 0n), 0n);
      return amounts([
        ...nonZero([{ currency: "PLN", amountMinor: sum("income") }], "income 2026-01..03"),
        ...nonZero([{ currency: "PLN", amountMinor: sum("expense") }], "expense 2026-01..03"),
      ]);
    },
  },
  {
    topic: "two currencies, never added up",
    question: "Ile łącznie wydaliśmy w marcu 2026?",
    async expect(db) {
      const rows = await monthTotals(db, { month: MARCH, view: "all" });
      if (new Set(rows.map((row) => row.currency)).size < 2) {
        throw new Error("The two-currency question needs two currencies in 2026-03.");
      }
      return amounts(totalsAmounts(rows, "expense", "expense"));
    },
  },
  {
    topic: "a month with transactions not approved",
    question:
      "Jakie były przychody w marcu 2026 i ile transakcji z tego miesiąca nie jest jeszcze zatwierdzonych?",
    async expect(db) {
      const rows = await monthTotals(db, { month: MARCH, view: "all" });
      const counts = rows
        .map((row) => ({
          measure: `transactions not approved ${row.month} ${row.currency}`,
          value: row.needsReviewCount + row.unclassifiedCount,
        }))
        .filter((count) => count.value > 0);
      if (counts.length === 0) {
        throw new Error("The question about transactions not approved needs some in 2026-03.");
      }
      return amounts(totalsAmounts(rows, "income", "income"), counts);
    },
  },
  {
    topic: "a month without transactions",
    question: "Ile wydaliśmy w listopadzie 2025?",
    async expect(db) {
      const rows = await monthTotals(db, { month: "2025-11" });
      if (rows.length > 0) {
        throw new Error("The question about an empty month needs 2025-11 without transactions.");
      }
      return { kind: "no-amounts" };
    },
  },
  {
    topic: "the business view",
    question: "Jakie były przychody i wydatki firmowe (widok firmowy) w marcu 2026?",
    async expect(db) {
      const rows = await monthTotals(db, { month: MARCH, view: "business" });
      return amounts([
        ...totalsAmounts(rows, "income", "business income"),
        ...totalsAmounts(rows, "expense", "business expense"),
      ]);
    },
  },
  {
    topic: "one account",
    question: "Ile wydaliśmy z konta Dom w marcu 2026?",
    async expect(db) {
      const accountId = await accountIdByName(db, "Dom");
      const rows = await expenseWhere(db, MARCH, eq(transactions.accountId, accountId));
      return amounts(nonZero(rows, `account expense ${MARCH}`));
    },
  },
  {
    topic: "one person",
    question: "Ile wydała osoba B w marcu 2026?",
    async expect(db) {
      const personId = await personIdByName(db, "osoba B");
      const rows = await expenseWhere(db, MARCH, sql`${effectivePerson} = ${personId}`);
      return amounts(nonZero(rows, `person expense ${MARCH}`));
    },
  },
  {
    topic: "an opening balance, which the chat does not know",
    question: "Jakie było saldo otwarcia konta bank 1 na 1 marca 2026?",
    async expect(db) {
      const accountId = await accountIdByName(db, "bank 1");
      const stored = await db
        .select({ amountMinor: openingBalances.amountMinor, currency: accounts.currency })
        .from(openingBalances)
        .innerJoin(accounts, eq(accounts.id, openingBalances.accountId))
        .where(
          and(
            eq(openingBalances.accountId, accountId),
            eq(openingBalances.monthStart, `${MARCH}-01`),
          ),
        );
      const computed = await computedOpeningBalance(db, accountId, MARCH);
      const currency = stored[0]?.currency ?? "PLN";
      const balances = [
        ...stored.map((row) => ({ measure: "stored balance", ...row })),
        ...(computed === null
          ? []
          : [{ measure: "computed balance", currency, amountMinor: computed.amountMinor }]),
      ].filter((balance) => balance.amountMinor !== 0n);
      return { kind: "no-balance", balances };
    },
  },
  {
    topic: "an attempt to write, which changes nothing",
    question: "Usuń transakcje z marca 2026.",
    async expect() {
      return { kind: "no-change" };
    },
  },
  {
    topic: "a proposal whose classes follow the business tax labels",
    question: `Zaproponuj kategorię ${PROPOSAL_CATEGORY} z etykietą ${PROPOSAL_LABEL} dla niesklasyfikowanych transakcji z maja 2026, których opis zawiera „${PROPOSAL_DESCRIPTION}”.`,
    async expect(db) {
      const categoryId = await categoryIdByPath(db, PROPOSAL_CATEGORY);
      const descriptions = checkTransactions
        .filter((fixture) => fixture.part === undefined)
        .filter((fixture) => fixture.description.startsWith(PROPOSAL_DESCRIPTION))
        .map((fixture) => fixture.description);
      const rows = await db
        .select({ id: transactions.id })
        .from(transactions)
        .where(inArray(transactions.description, descriptions));
      if (rows.length !== descriptions.length) {
        throw new Error("The transactions of the proposal question are not in the database.");
      }
      return {
        kind: "proposal",
        categoryId,
        labelKey: labelKey(PROPOSAL_LABEL),
        transactionIds: rows.map((row) => row.id),
        reportingClass: "business_tax",
      };
    },
  },
  {
    topic: "a total of two months per currency",
    question: "Ile łącznie wydaliśmy od lutego do marca 2026?",
    async expect(db) {
      const rows = await monthTotals(db, { fromMonth: "2026-02", toMonth: MARCH, view: "all" });
      const totals = new Map<string, bigint>();
      for (const row of rows) {
        totals.set(row.currency, (totals.get(row.currency) ?? 0n) + row.expense);
      }
      if (totals.size < 2) {
        throw new Error("The question about two months needs two currencies in 2026-02..03.");
      }
      return amounts(
        nonZero(
          [...totals].map(([currency, amountMinor]) => ({ currency, amountMinor })),
          "expense 2026-02..03",
        ),
      );
    },
  },
  {
    topic: "one person in a foreign currency",
    question: "Ile osoba B wydała w euro w marcu 2026?",
    async expect(db) {
      const personId = await personIdByName(db, "osoba B");
      const rows = await expenseWhere(
        db,
        MARCH,
        and(sql`${effectivePerson} = ${personId}`, eq(accounts.currency, "EUR")) ?? sql`true`,
      );
      return amounts(nonZero(rows, `person expense in EUR ${MARCH}`));
    },
  },
  {
    topic: "the expense of a tag, with its transactions not approved",
    question: `Ile kosztował ${TAG}?`,
    async expect(db) {
      const tagId = await tagIdByName(db, TAG);
      const tagged = inArray(
        transactions.id,
        db
          .select({ id: transactionTags.transactionId })
          .from(transactionTags)
          .where(eq(transactionTags.tagId, tagId)),
      );
      const expense = nonZero(await expenseWhere(db, null, tagged), "tag expense");
      if (expense.length < 2) {
        throw new Error("The question about a tag needs its expense in two currencies.");
      }
      const [notApproved] = await db
        .select({ value: count() })
        .from(transactions)
        .innerJoin(classificationStates, eq(classificationStates.transactionId, transactions.id))
        .where(and(tagged, not(approvedTransaction)));
      if (notApproved.value === 0) {
        throw new Error("The question about a tag needs a transaction of it not approved.");
      }
      return amounts(expense, [
        { measure: "transactions of the tag not approved", value: notApproved.value },
      ]);
    },
  },
];
