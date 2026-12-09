// Translates the recurring series of the old version (`recurring_expenses`)
// into fixed items of the plan, and checks the occurrences the old version
// stored for them (`planned_transactions`), which are not moved over: the
// occurrences of a fixed item are worked out from its schedule. A pure
// function, like the translations it follows: it needs the plan of the
// accounts and categories, moves a series of an old category to the same
// place as a part of that category (`legacyCategoryTarget`), and collects
// every problem instead of stopping at the first.
//
// The rules of a series:
// - It is active, and its amount is below zero: the old version kept only
//   expenses there, so it becomes a fixed expense with the amount without its
//   sign.
// - Its category is one the plan migrates, of expense, that a part could be
//   put in (a subcategory, or a root without subcategories). In a labeled
//   category it has a label, trimmed and with a capital first letter (the
//   write gives it the spelling of the category); outside one a label is
//   dropped and counted.
// - Its account, when it has one, is migrated and of the currency of the
//   series; its currency is three capitals.
// - Its frequency is weekly, monthly or yearly, every 1 to 120 of it, from
//   its anchor date (the start, the first due date) to its end date, which is
//   not before the start, when it has one.
// - Its description becomes the name of the item, trimmed, not empty and at
//   most 200 characters; a note of nothing but spaces is none, and a longer
//   one than an item holds is a problem.
// - It gets one set of terms, from the month of its start.
//
// The rules of an occurrence: it belongs to a series moved over, falls on a
// due date of the series (`scheduled_occurrence_date` equal to
// `expected_date`), is still `planned`, matched to no transaction and a
// faithful copy of the series (amount, currency, account, category, label,
// reporting class and description). Then it is skipped and counted;
// anything else is a problem, since the new model has no place for it.
//
// The occurrences of a migrated series due before the month of the
// migration (`settlePastOccurrences`) would all be overdue on the first day,
// since the new version knows of no payment of them. Each is matched to a
// transaction moved over when exactly one transaction pays it in full, by the
// rules of a match suggestion made strict: on the account of the series (or
// any account of its currency when it has none), with a part in its category
// and label (by its key), of its amount exactly, booked no more than
// `MATCH_WINDOW_DAYS` days from the due date, and the only occurrence of any
// series that transaction pays in full. Every other one is skipped. Both are
// counted.
//
// Problems name a series or an occurrence by its old ID and the field, never
// by an amount, a label, a description or a note, and the report holds
// counts only. The rows arrive with their shape already checked (see
// `read.ts`).
//
// Loaded by the `legacy:migrate` script under plain `node`, so it imports only
// packages and relative `.ts` paths and uses only erasable syntax.

import { z } from "zod";

import { reportingClass } from "../db/schema.ts";
import { labelKey } from "../catalog/labels.ts";
import { matchWindow } from "../fixed-plan/matching-rank.ts";
import { addDays, dueDatesBetween, isDueDate } from "../fixed-plan/recurrence.ts";
import type {
  LegacyAccountId,
  LegacyCategoryId,
  LegacyPlannedTransactionId,
  LegacyRecurringExpenseId,
  LegacyTransactionId,
} from "../ids.ts";
import { normalizeLabel } from "../transactions/classification-approval.ts";
import {
  legacyCategoryTarget,
  type MigrationPlan,
  type PlanCategoryKey,
} from "./accounts-categories.ts";
import type { NewTransaction, NewTransactionPart } from "./transactions.ts";

const ReportingClassSchema = z.enum(reportingClass.enumValues);
/** The frequencies of the old version, a subset of the new ones. */
const FrequencySchema = z.enum(["weekly", "monthly", "yearly"]);

export type FixedItemReportingClass = z.infer<typeof ReportingClassSchema>;
export type FixedItemFrequency = z.infer<typeof FrequencySchema>;

/** The longest name of a fixed item (`fixed_plan_items_name_check`). */
const NAME_MAX_LENGTH = 200;
/** The longest note of a fixed item (`fixed_plan_items_note_check`). */
const NOTE_MAX_LENGTH = 1000;
/** The largest interval (`fixed_plan_items_interval_check`). */
const INTERVAL_MAX = 120;

const CURRENCY = /^[A-Z]{3}$/;

/** A row of the old `recurring_expenses` table; enum columns are text. */
export type LegacyRecurringExpenseRow = {
  id: LegacyRecurringExpenseId;
  description: string;
  amountMinor: bigint;
  currency: string;
  accountId: LegacyAccountId | null;
  categoryId: LegacyCategoryId | null;
  label: string | null;
  reportingClass: string;
  frequency: string;
  interval: number;
  /** `YYYY-MM-DD`. */
  anchorDate: string;
  /** `YYYY-MM-DD`. */
  endDate: string | null;
  isActive: boolean;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** A row of the old `planned_transactions` table; enum columns are text. */
export type LegacyPlannedTransactionRow = {
  id: LegacyPlannedTransactionId;
  accountId: LegacyAccountId | null;
  categoryId: LegacyCategoryId | null;
  /** `YYYY-MM-DD`. */
  expectedDate: string;
  amountMinor: bigint;
  currency: string;
  description: string;
  label: string | null;
  note: string | null;
  recurringExpenseId: LegacyRecurringExpenseId | null;
  /** `YYYY-MM-DD`. */
  scheduledOccurrenceDate: string | null;
  reportingClass: string;
  status: string;
  matchedTransactionId: LegacyTransactionId | null;
  createdAt: Date;
  updatedAt: Date;
};

export type FixedItemTranslationInput = {
  snapshot: {
    recurringExpenses: readonly LegacyRecurringExpenseRow[];
    plannedTransactions: readonly LegacyPlannedTransactionRow[];
  };
  /** The translated accounts and categories the series refer to. */
  plan: Pick<MigrationPlan, "accounts" | "rootCategories" | "subcategories" | "builtin">;
};

/** The terms of a fixed item from the month of its start. */
export type NewFixedItemTerms = {
  /** `YYYY-MM-01`, the month of the start. */
  effectiveFrom: string;
  /** Above zero. */
  amountMinor: bigint;
  /** Key of the category in the plan. */
  categoryKey: PlanCategoryKey;
  /** Only in a `labeled` category; the write gives it the spelling of the category. */
  label: string | null;
  reportingClass: FixedItemReportingClass;
  /** Key of the account in the plan, or null for none. */
  accountKey: LegacyAccountId | null;
};

export type NewFixedItem = {
  legacyId: LegacyRecurringExpenseId;
  name: string;
  direction: "expense";
  currency: string;
  frequency: FixedItemFrequency;
  interval: number;
  startDate: string;
  endDate: string | null;
  /** Null for none or a blank one. */
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
  terms: NewFixedItemTerms;
};

export type FixedItemReport = {
  fixedItems: number;
  /** The old occurrences of the series, checked and not moved over. */
  skippedOccurrences: number;
  /** Labels on series outside a `labeled` category, which the new model does not allow. */
  labelsDropped: number;
};

export type FixedItemTranslationResult =
  | { ok: true; items: NewFixedItem[]; report: FixedItemReport }
  | { ok: false; problems: string[] };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Oldest first; the old ID breaks ties so the result never depends on input order. */
function byCreation(a: { createdAt: Date; id: string }, b: { createdAt: Date; id: string }) {
  return a.createdAt.getTime() - b.createdAt.getTime() || compareText(a.id, b.id);
}

export function translateFixedItems(input: FixedItemTranslationInput): FixedItemTranslationResult {
  const problems: string[] = [];
  const targetOf = legacyCategoryTarget(input.plan);
  const accountOf = new Map<LegacyAccountId, { key: LegacyAccountId; currency: string }>();
  for (const account of input.plan.accounts) {
    for (const legacyId of account.legacyIds) {
      accountOf.set(legacyId, { key: account.key, currency: account.currency });
    }
  }

  const items: NewFixedItem[] = [];
  let labelsDropped = 0;
  for (const row of [...input.snapshot.recurringExpenses].sort(byCreation)) {
    const series = `Recurring series (old ID ${row.id})`;
    const before = problems.length;

    if (!row.isActive) {
      problems.push(
        `${series}, field "is_active": it is not active; only active series are moved over.`,
      );
    }
    if (row.amountMinor >= 0n) {
      problems.push(
        `${series}, field "amount_minor": it is not below zero; only expenses are moved over.`,
      );
    }
    if (!CURRENCY.test(row.currency)) {
      problems.push(`${series}, field "currency": it is not three capitals.`);
    }

    let categoryKey: PlanCategoryKey | undefined;
    let label: string | null = null;
    let dropped = false;
    if (row.categoryId === null) {
      problems.push(`${series}, field "category_id": it has no category, which an item needs.`);
    } else {
      const target = targetOf.get(row.categoryId);
      if (target === undefined) {
        problems.push(`${series}, field "category_id": category ${row.categoryId} is not migrated.`);
      } else if (target.kind !== "expense") {
        problems.push(
          `${series}, field "category_id": category ${row.categoryId} is of ${target.kind}, ` +
            "not of expense.",
        );
      } else if (!target.selectable) {
        problems.push(
          `${series}, field "category_id": category ${row.categoryId} has subcategories, ` +
            "so nothing can be planned in it.",
        );
      } else {
        categoryKey = target.key;
        if (target.type === "labeled") {
          const normalized = normalizeLabel("labeled", row.label);
          if (normalized.ok) {
            label = normalized.label;
          } else if (normalized.reason === "label-required") {
            problems.push(`${series}, field "label": it is in a labeled category but has no label.`);
          } else {
            problems.push(`${series}, field "label": it is longer than a label can be.`);
          }
        } else if (row.label !== null) {
          dropped = true;
        }
      }
    }

    let accountKey: LegacyAccountId | null = null;
    if (row.accountId !== null) {
      const account = accountOf.get(row.accountId);
      if (account === undefined) {
        problems.push(`${series}, field "account_id": account ${row.accountId} is not migrated.`);
      } else if (account.currency !== row.currency) {
        problems.push(
          `${series}, field "currency": it differs from the currency of account ${row.accountId}.`,
        );
      } else {
        accountKey = account.key;
      }
    }

    const reportingClassValue = ReportingClassSchema.safeParse(row.reportingClass);
    if (!reportingClassValue.success) {
      problems.push(`${series}, field "reporting_class": unknown value "${row.reportingClass}".`);
    }
    const frequency = FrequencySchema.safeParse(row.frequency);
    if (!frequency.success) {
      problems.push(`${series}, field "frequency": unknown value "${row.frequency}".`);
    }
    if (!Number.isInteger(row.interval) || row.interval < 1 || row.interval > INTERVAL_MAX) {
      problems.push(`${series}, field "interval": it is not from 1 to ${INTERVAL_MAX}.`);
    }
    if (row.endDate !== null && row.endDate < row.anchorDate) {
      problems.push(`${series}, field "end_date": it is before the anchor date.`);
    }
    const name = row.description.trim();
    if (name === "") {
      problems.push(`${series}, field "description": it is empty, and it becomes the name.`);
    } else if ([...name].length > NAME_MAX_LENGTH) {
      problems.push(
        `${series}, field "description": it is longer than ${NAME_MAX_LENGTH} characters, ` +
          "which the name of an item cannot hold.",
      );
    }
    // Trimmed, as a change of the item writes it, so a later change that
    // keeps the note sees the same one.
    const note = row.note === null || row.note.trim() === "" ? null : row.note.trim();
    if (note !== null && [...note].length > NOTE_MAX_LENGTH) {
      problems.push(
        `${series}, field "note": it is longer than ${NOTE_MAX_LENGTH} characters, ` +
          "which an item cannot hold.",
      );
    }

    if (
      problems.length > before ||
      categoryKey === undefined ||
      !reportingClassValue.success ||
      !frequency.success
    ) {
      continue;
    }
    if (dropped) {
      labelsDropped += 1;
    }
    items.push({
      legacyId: row.id,
      name,
      direction: "expense",
      currency: row.currency,
      frequency: frequency.data,
      interval: row.interval,
      startDate: row.anchorDate,
      endDate: row.endDate,
      note,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      terms: {
        effectiveFrom: `${row.anchorDate.slice(0, 7)}-01`,
        amountMinor: -row.amountMinor,
        categoryKey,
        label,
        reportingClass: reportingClassValue.data,
        accountKey,
      },
    });
  }

  const seriesOf = new Map(input.snapshot.recurringExpenses.map((row) => [row.id, row]));
  let skippedOccurrences = 0;
  for (const row of [...input.snapshot.plannedTransactions].sort(byCreation)) {
    const occurrence = `Planned transaction (old ID ${row.id})`;
    const before = problems.length;
    if (row.recurringExpenseId === null) {
      problems.push(
        `${occurrence}, field "recurring_expense_id": it belongs to no series; ` +
          "only occurrences of a series are accounted for.",
      );
      continue;
    }
    const series = seriesOf.get(row.recurringExpenseId);
    if (series === undefined) {
      problems.push(
        `${occurrence}, field "recurring_expense_id": series ${row.recurringExpenseId} ` +
          "does not exist.",
      );
      continue;
    }
    if (row.scheduledOccurrenceDate !== row.expectedDate) {
      problems.push(
        `${occurrence}, field "scheduled_occurrence_date": it is not its expected date.`,
      );
    } else if (
      FrequencySchema.safeParse(series.frequency).success &&
      !isDueDate(
        {
          frequency: FrequencySchema.parse(series.frequency),
          interval: series.interval,
          startDate: series.anchorDate,
          endDate: series.endDate,
        },
        row.expectedDate,
      )
    ) {
      problems.push(`${occurrence}, field "expected_date": it is not a due date of its series.`);
    }
    if (row.status !== "planned") {
      problems.push(`${occurrence}, field "status": "${row.status}" is not "planned".`);
    }
    if (row.matchedTransactionId !== null) {
      problems.push(
        `${occurrence}, field "matched_transaction_id": it is matched to a transaction.`,
      );
    }
    const differs: [string, boolean][] = [
      ["amount_minor", row.amountMinor !== series.amountMinor],
      ["currency", row.currency !== series.currency],
      ["account_id", row.accountId !== series.accountId],
      ["category_id", row.categoryId !== series.categoryId],
      ["label", row.label !== series.label],
      ["reporting_class", row.reportingClass !== series.reportingClass],
      ["description", row.description !== series.description],
    ];
    for (const [field, different] of differs) {
      if (different) {
        problems.push(`${occurrence}, field "${field}": it differs from its series.`);
      }
    }
    if (problems.length === before) {
      skippedOccurrences += 1;
    }
  }

  if (problems.length > 0) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    items,
    report: { fixedItems: items.length, skippedOccurrences, labelsDropped },
  };
}

/** An occurrence of a migrated series before the month of the migration, matched to the transaction that paid it. */
export type PastOccurrenceMatch = {
  itemLegacyId: LegacyRecurringExpenseId;
  dueDate: string;
  transactionLegacyId: LegacyTransactionId;
};

/** An occurrence of a migrated series before the month of the migration that no one transaction paid in full. */
export type PastOccurrenceSkip = { itemLegacyId: LegacyRecurringExpenseId; dueDate: string };

export type PastOccurrenceReport = {
  pastOccurrencesMatched: number;
  pastOccurrencesSkipped: number;
};

export type PastOccurrences = {
  matches: PastOccurrenceMatch[];
  skipped: PastOccurrenceSkip[];
  report: PastOccurrenceReport;
};

/** A migrated transaction, as far as matching it to an occurrence needs it. */
export type PayingTransaction = Pick<
  NewTransaction,
  "legacyId" | "accountKey" | "bookingDate" | "amountMinor"
> & { parts: readonly Pick<NewTransactionPart, "categoryKey" | "label">[] };

export type PastOccurrenceInput = {
  items: readonly NewFixedItem[];
  transactions: readonly PayingTransaction[];
  plan: Pick<MigrationPlan, "accounts">;
  /** `YYYY-MM-01`, the first day of the month of the migration in Poland. */
  migrationMonthStart: string;
};

function keyOf(label: string | null): string | null {
  return label === null ? null : labelKey(label);
}

/**
 * The occurrences of `items` due before `migrationMonthStart`, each matched
 * to the one transaction that pays it in full or skipped (see the rules at
 * the top). By item, in the order of `items`, then by due date.
 */
export function settlePastOccurrences(input: PastOccurrenceInput): PastOccurrences {
  const currencyOf = new Map<LegacyAccountId, string>();
  for (const account of input.plan.accounts) {
    currencyOf.set(account.key, account.currency);
  }
  // By amount, so an occurrence looks only at the transactions of its amount.
  const byAmount = new Map<bigint, PayingTransaction[]>();
  for (const transaction of input.transactions) {
    const list = byAmount.get(transaction.amountMinor);
    if (list === undefined) {
      byAmount.set(transaction.amountMinor, [transaction]);
    } else {
      list.push(transaction);
    }
  }

  const lastDay = addDays(input.migrationMonthStart, -1);
  const occurrences: { item: NewFixedItem; dueDate: string; payers: PayingTransaction[] }[] = [];
  for (const item of input.items) {
    if (item.startDate > lastDay) {
      continue;
    }
    const { terms } = item;
    const key = keyOf(terms.label);
    const dueDates = dueDatesBetween(
      {
        frequency: item.frequency,
        interval: item.interval,
        startDate: item.startDate,
        endDate: item.endDate,
      },
      item.startDate,
      lastDay,
    );
    for (const dueDate of dueDates) {
      const window = matchWindow(dueDate);
      const payers = (byAmount.get(-terms.amountMinor) ?? []).filter(
        (transaction) =>
          (terms.accountKey === null
            ? currencyOf.get(transaction.accountKey) === item.currency
            : transaction.accountKey === terms.accountKey) &&
          transaction.bookingDate >= window.from &&
          transaction.bookingDate <= window.to &&
          transaction.parts.some(
            (part) => part.categoryKey === terms.categoryKey && keyOf(part.label) === key,
          ),
      );
      occurrences.push({ item, dueDate, payers });
    }
  }

  // A transaction that alone pays two occurrences pays neither.
  const claims = new Map<LegacyTransactionId, number>();
  for (const { payers } of occurrences) {
    if (payers.length === 1) {
      claims.set(payers[0].legacyId, (claims.get(payers[0].legacyId) ?? 0) + 1);
    }
  }
  const matches: PastOccurrenceMatch[] = [];
  const skipped: PastOccurrenceSkip[] = [];
  for (const { item, dueDate, payers } of occurrences) {
    if (payers.length === 1 && claims.get(payers[0].legacyId) === 1) {
      matches.push({ itemLegacyId: item.legacyId, dueDate, transactionLegacyId: payers[0].legacyId });
    } else {
      skipped.push({ itemLegacyId: item.legacyId, dueDate });
    }
  }
  return {
    matches,
    skipped,
    report: { pastOccurrencesMatched: matches.length, pastOccurrencesSkipped: skipped.length },
  };
}
