import { describe, expect, it } from "vitest";

import {
  LegacyAccountIdSchema,
  LegacyCategoryIdSchema,
  LegacyPlannedTransactionIdSchema,
  LegacyRecurringExpenseIdSchema,
  LegacyTransactionIdSchema,
} from "@/lib/ids";
import type {
  MigrationPlan,
  NewAccount,
  NewCategory,
  PlannedBuiltin,
} from "@/lib/legacy/accounts-categories";
import {
  type LegacyPlannedTransactionRow,
  type LegacyRecurringExpenseRow,
  type PayingTransaction,
  settlePastOccurrences,
  translateFixedItems,
} from "@/lib/legacy/fixed-plan";

function day(n: number): Date {
  return new Date(Date.UTC(2024, 0, n, 12));
}

const LABELED = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000001");
const EXPENSE = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000002");
const INCOME = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000003");
const TRANSFER = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000004");
const SUB = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000011");
/** Merged into SUB. */
const SUB_MERGED = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000012");
/** Gathered into the refunds as "Podatek". */
const TAX_REFUND = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000032");
const NOT_MIGRATED = LegacyCategoryIdSchema.parse("c0000000-0000-4000-8000-000000000099");

const BANK_PLN = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000001");
/** Merged into BANK_PLN. */
const BANK_PLN_OLD = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000002");
const CASH_EUR = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000003");
const NOT_MIGRATED_ACCOUNT = LegacyAccountIdSchema.parse("a0000000-0000-4000-8000-000000000099");

function category(
  key: typeof EXPENSE,
  legacyIds: (typeof EXPENSE)[],
  kind: NewCategory["kind"],
  type: NewCategory["type"],
  position: number,
): NewCategory {
  return {
    key,
    legacyIds,
    name: `Kategoria ${position}`,
    kind,
    type,
    position,
    createdAt: day(1),
    updatedAt: day(1),
  };
}

function account(key: typeof BANK_PLN, legacyIds: (typeof BANK_PLN)[], currency: string): NewAccount {
  return {
    key,
    legacyIds,
    name: `konto ${currency}`,
    type: "bank",
    currency,
    reportingScope: "personal",
    person: null,
    createdAt: day(1),
    updatedAt: day(1),
  };
}

const BUILTIN: PlannedBuiltin = {
  role: "refunds",
  position: 5,
  name: null,
  gathered: [{ legacyIds: [TAX_REFUND], name: "zwrot podatku", kind: "income", label: "Podatek" }],
};

const PLAN: Pick<MigrationPlan, "accounts" | "rootCategories" | "subcategories" | "builtin"> = {
  accounts: [account(BANK_PLN, [BANK_PLN, BANK_PLN_OLD], "PLN"), account(CASH_EUR, [CASH_EUR], "EUR")],
  rootCategories: [
    category(LABELED, [LABELED], "expense", "labeled", 0),
    category(EXPENSE, [EXPENSE], "expense", "standard", 1),
    category(INCOME, [INCOME], "income", "standard", 2),
    category(TRANSFER, [TRANSFER], "transfer", "standard", 3),
  ],
  subcategories: [
    { ...category(SUB, [SUB, SUB_MERGED], "expense", "standard", 0), parentKey: EXPENSE },
  ],
  builtin: BUILTIN,
};

const seriesId = (n: number) =>
  LegacyRecurringExpenseIdSchema.parse(`9c000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
const occurrenceId = (n: number) =>
  LegacyPlannedTransactionIdSchema.parse(`9d000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

const SERIES = seriesId(1);

function series(values: Partial<LegacyRecurringExpenseRow> = {}): LegacyRecurringExpenseRow {
  return {
    id: SERIES,
    description: " Subskrypcja ",
    amountMinor: -4_999n,
    currency: "PLN",
    accountId: BANK_PLN_OLD,
    categoryId: LABELED,
    label: " etykieta 1 ",
    reportingClass: "business_expense",
    frequency: "monthly",
    interval: 1,
    anchorDate: "2024-01-31",
    endDate: null,
    isActive: true,
    note: "notatka 1",
    createdAt: day(2),
    updatedAt: day(3),
    ...values,
  };
}

/** A faithful copy of `row` due on `date`. */
function occurrence(
  n: number,
  date: string,
  row: LegacyRecurringExpenseRow = series(),
  values: Partial<LegacyPlannedTransactionRow> = {},
): LegacyPlannedTransactionRow {
  return {
    id: occurrenceId(n),
    accountId: row.accountId,
    categoryId: row.categoryId,
    expectedDate: date,
    amountMinor: row.amountMinor,
    currency: row.currency,
    description: row.description,
    label: row.label,
    note: null,
    recurringExpenseId: row.id,
    scheduledOccurrenceDate: date,
    reportingClass: row.reportingClass,
    status: "planned",
    matchedTransactionId: null,
    createdAt: day(n + 3),
    updatedAt: day(n + 3),
    ...values,
  };
}

function translate(
  recurringExpenses: LegacyRecurringExpenseRow[],
  plannedTransactions: LegacyPlannedTransactionRow[] = [],
) {
  return translateFixedItems({ snapshot: { recurringExpenses, plannedTransactions }, plan: PLAN });
}

function problemsOf(result: ReturnType<typeof translate>): string[] {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.problems;
}

describe("translateFixedItems", () => {
  it("makes a series a fixed expense with one set of terms from the month of its start", () => {
    const result = translate(
      [series()],
      [occurrence(1, "2024-01-31"), occurrence(2, "2024-02-29"), occurrence(3, "2024-03-31")],
    );
    expect(result).toEqual({
      ok: true,
      items: [
        {
          legacyId: SERIES,
          name: "Subskrypcja",
          direction: "expense",
          currency: "PLN",
          frequency: "monthly",
          interval: 1,
          startDate: "2024-01-31",
          endDate: null,
          note: "notatka 1",
          createdAt: day(2),
          updatedAt: day(3),
          terms: {
            effectiveFrom: "2024-01-01",
            amountMinor: 4_999n,
            categoryKey: LABELED,
            // Trimmed, with a capital first letter.
            label: "Etykieta 1",
            reportingClass: "business_expense",
            // The merged account by the key of the account it went into.
            accountKey: BANK_PLN,
          },
        },
      ],
      report: { fixedItems: 1, skippedOccurrences: 3, labelsDropped: 0 },
    });
  });

  it("drops a label outside a labeled category, keeps no account and a blank note as none", () => {
    const result = translate([
      series({
        categoryId: SUB_MERGED,
        label: "etykieta 2",
        accountId: null,
        note: "  ",
        frequency: "weekly",
        interval: 2,
        endDate: "2024-12-31",
      }),
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.items[0]).toMatchObject({
      frequency: "weekly",
      interval: 2,
      endDate: "2024-12-31",
      note: null,
      terms: { categoryKey: SUB, label: null, accountKey: null },
    });
    expect(result.report).toEqual({ fixedItems: 1, skippedOccurrences: 0, labelsDropped: 1 });
  });

  it("trims the note, as a change of the item writes it", () => {
    const result = translate([series({ note: " notatka 2 " })]);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.items[0]?.note).toBe("notatka 2");
  });

  it("refuses an inactive series and one that is not an expense", () => {
    const problems = problemsOf(
      translate([
        series({ isActive: false }),
        series({ id: seriesId(2), amountMinor: 0n, createdAt: day(4) }),
      ]),
    );
    expect(problems).toEqual([
      expect.stringContaining(`(old ID ${SERIES}), field "is_active"`),
      expect.stringContaining(`(old ID ${seriesId(2)}), field "amount_minor"`),
    ]);
  });

  it("refuses a category that is missing, not migrated, not of expense or with subcategories", () => {
    const rows = [
      series({ id: seriesId(1), categoryId: null }),
      series({ id: seriesId(2), categoryId: NOT_MIGRATED }),
      series({ id: seriesId(3), categoryId: INCOME }),
      series({ id: seriesId(4), categoryId: TRANSFER }),
      series({ id: seriesId(5), categoryId: TAX_REFUND }),
      series({ id: seriesId(6), categoryId: EXPENSE }),
    ];
    const problems = problemsOf(translate(rows));
    expect(problems).toHaveLength(6);
    for (const problem of problems) {
      expect(problem).toContain('field "category_id"');
    }
    expect(problems[5]).toContain("has subcategories");
  });

  it("refuses a missing label in a labeled category, an account not migrated or of another currency", () => {
    const problems = problemsOf(
      translate([
        series({ id: seriesId(1), label: "  " }),
        series({ id: seriesId(2), accountId: NOT_MIGRATED_ACCOUNT }),
        series({ id: seriesId(3), accountId: CASH_EUR }),
      ]),
    );
    expect(problems).toEqual([
      expect.stringContaining(`(old ID ${seriesId(1)}), field "label"`),
      expect.stringContaining(`(old ID ${seriesId(2)}), field "account_id"`),
      expect.stringContaining(`(old ID ${seriesId(3)}), field "currency"`),
    ]);
  });

  it("refuses an unknown value, an interval out of range, an end before the start and a bad name", () => {
    const problems = problemsOf(
      translate([
        series({ id: seriesId(1), frequency: "daily", reportingClass: "other" }),
        series({ id: seriesId(2), interval: 121 }),
        series({ id: seriesId(3), endDate: "2024-01-30" }),
        series({ id: seriesId(4), description: "   " }),
        series({ id: seriesId(5), description: "x".repeat(201), note: "n".repeat(1001) }),
      ]),
    );
    expect(problems).toEqual([
      expect.stringContaining(`(old ID ${seriesId(1)}), field "reporting_class"`),
      expect.stringContaining(`(old ID ${seriesId(1)}), field "frequency"`),
      expect.stringContaining(`(old ID ${seriesId(2)}), field "interval"`),
      expect.stringContaining(`(old ID ${seriesId(3)}), field "end_date"`),
      expect.stringContaining(`(old ID ${seriesId(4)}), field "description"`),
      expect.stringContaining(`(old ID ${seriesId(5)}), field "description"`),
      expect.stringContaining(`(old ID ${seriesId(5)}), field "note"`),
    ]);
  });

  it("refuses an occurrence that is not a faithful planned copy on a due date of its series", () => {
    const transaction = LegacyTransactionIdSchema.parse("d0000000-0000-4000-8000-000000000001");
    const problems = problemsOf(
      translate(
        [series()],
        [
          occurrence(1, "2024-02-28"),
          occurrence(2, "2024-02-29", series(), { scheduledOccurrenceDate: "2024-03-31" }),
          occurrence(3, "2024-03-31", series(), {
            status: "completed",
            matchedTransactionId: transaction,
          }),
          occurrence(4, "2024-04-30", series(), {
            amountMinor: -5_000n,
            label: "Etykieta 1",
            description: "Subskrypcja",
          }),
          occurrence(5, "2024-05-31", series(), { recurringExpenseId: null }),
          occurrence(6, "2024-06-30", series(), { recurringExpenseId: seriesId(9) }),
        ],
      ),
    );
    expect(problems).toEqual([
      expect.stringContaining(`(old ID ${occurrenceId(1)}), field "expected_date"`),
      expect.stringContaining(`(old ID ${occurrenceId(2)}), field "scheduled_occurrence_date"`),
      expect.stringContaining(`(old ID ${occurrenceId(3)}), field "status"`),
      expect.stringContaining(`(old ID ${occurrenceId(3)}), field "matched_transaction_id"`),
      expect.stringContaining(`(old ID ${occurrenceId(4)}), field "amount_minor"`),
      expect.stringContaining(`(old ID ${occurrenceId(4)}), field "label"`),
      expect.stringContaining(`(old ID ${occurrenceId(4)}), field "description"`),
      expect.stringContaining(`(old ID ${occurrenceId(5)}), field "recurring_expense_id"`),
      expect.stringContaining(`(old ID ${occurrenceId(6)}), field "recurring_expense_id"`),
    ]);
    // By old ID and field, never by an amount, a label, a description or a note.
    expect(problems.join("\n")).not.toMatch(/4999|5000|Subskrypcja|etykieta|notatka/i);
  });

  it("checks due dates of a yearly series every two years, 29 February giving 28 February", () => {
    const yearly = series({ frequency: "yearly", interval: 2, anchorDate: "2024-02-29" });
    const ok = translate([yearly], [occurrence(1, "2024-02-29", yearly), occurrence(2, "2026-02-28", yearly)]);
    expect(ok.ok).toBe(true);
    const problems = problemsOf(translate([yearly], [occurrence(3, "2025-02-28", yearly)]));
    expect(problems).toEqual([expect.stringContaining('field "expected_date"')]);
  });
});

const transactionId = (n: number) =>
  LegacyTransactionIdSchema.parse(`9e000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

/** A payment of the series of `series()` (49,99 on "bank PLN" in its labeled category) booked on `bookingDate`. */
function payment(
  n: number,
  bookingDate: string,
  values: Partial<PayingTransaction> = {},
): PayingTransaction {
  return {
    legacyId: transactionId(n),
    accountKey: BANK_PLN,
    bookingDate,
    amountMinor: -4_999n,
    parts: [{ categoryKey: LABELED, label: "ETYKIETA 1" }],
    ...values,
  };
}

function settle(
  rows: LegacyRecurringExpenseRow[],
  transactions: PayingTransaction[],
  migrationMonthStart: string,
) {
  const translated = translate(rows);
  if (!translated.ok) {
    throw new Error(translated.problems.join("\n"));
  }
  return settlePastOccurrences({
    items: translated.items,
    transactions,
    plan: PLAN,
    migrationMonthStart,
  });
}

describe("settlePastOccurrences", () => {
  it("matches an occurrence before the month of the migration to the one transaction that pays it in full", () => {
    const result = settle(
      [series()],
      [
        // 14 days after the due date of January, on the account the old one was merged into.
        payment(1, "2024-02-14"),
        // February: one grosz more is no full payment.
        payment(2, "2024-03-01", { amountMinor: -5_000n }),
        // March: another account of the currency, another category.
        payment(3, "2024-03-31", { accountKey: CASH_EUR }),
        payment(4, "2024-03-30", { parts: [{ categoryKey: EXPENSE, label: null }] }),
        // April: the label by its key; May is the month of the migration.
        payment(5, "2024-04-30", { parts: [{ categoryKey: LABELED, label: " etykieta 1 " }] }),
        payment(6, "2024-05-31"),
      ],
      "2024-05-01",
    );
    expect(result).toEqual({
      matches: [
        { itemLegacyId: SERIES, dueDate: "2024-01-31", transactionLegacyId: transactionId(1) },
        { itemLegacyId: SERIES, dueDate: "2024-04-30", transactionLegacyId: transactionId(5) },
      ],
      skipped: [
        { itemLegacyId: SERIES, dueDate: "2024-02-29" },
        { itemLegacyId: SERIES, dueDate: "2024-03-31" },
      ],
      report: { pastOccurrencesMatched: 2, pastOccurrencesSkipped: 2 },
    });
  });

  it("skips an occurrence two transactions may pay, and two occurrences one transaction alone may pay", () => {
    const weekly = series({ frequency: "weekly", anchorDate: "2024-01-01" });
    const result = settle(
      [weekly],
      // 5 January is within 14 days of 1 and 8 January.
      [payment(1, "2024-01-05")],
      "2024-02-01",
    );
    expect(result.matches).toEqual([]);
    expect(result.skipped.map((skip) => skip.dueDate)).toEqual([
      "2024-01-01",
      "2024-01-08",
      "2024-01-15",
      "2024-01-22",
      "2024-01-29",
    ]);

    const twice = settle(
      [series()],
      [payment(1, "2024-01-30"), payment(2, "2024-02-02")],
      "2024-02-01",
    );
    expect(twice.report).toEqual({ pastOccurrencesMatched: 0, pastOccurrencesSkipped: 1 });
  });

  it("takes any account of the currency for a series without one, and nothing from the month of the migration on", () => {
    const withoutAccount = series({ accountId: null });
    expect(
      settle(
        [withoutAccount],
        [payment(1, "2024-01-31", { accountKey: CASH_EUR }), payment(2, "2024-02-01")],
        "2024-02-01",
      ).matches,
    ).toEqual([{ itemLegacyId: SERIES, dueDate: "2024-01-31", transactionLegacyId: transactionId(2) }]);
    expect(settle([series()], [payment(1, "2024-01-31")], "2024-01-01")).toEqual({
      matches: [],
      skipped: [],
      report: { pastOccurrencesMatched: 0, pastOccurrencesSkipped: 0 },
    });
  });
});
