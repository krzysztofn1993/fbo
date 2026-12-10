// The rules of a fixed item of the plan, for its form and its writes
// (`fixed-item-write.ts`), so both read an item the same way: what a name,
// a note, a schedule and terms must be, and which are refused and why.
//
// An item is money in (`income`) or money out (`expense`), in one currency.
// Its name is trimmed and 1 to `FIXED_ITEM_NAME_MAX_LENGTH` characters; its
// note is trimmed, an empty one is none, and at most
// `FIXED_ITEM_NOTE_MAX_LENGTH` characters. Its schedule comes back `once`,
// `weekly`, `monthly` or `yearly`, every 1 to `FIXED_PLAN_INTERVAL_MAX` of
// those (1 for `once`), from its start date, and to its end date (inclusive)
// when it has one; a `once` item has none. Its terms plan an amount above
// zero in a category that an item of the budget could plan
// (`isPlannableCategory`) of the kind of its direction, with a label in a
// labeled category (`normalizeLabel`) and none elsewhere.
//
// Pure, and loaded by the browser and the database tests, so it imports only
// relative `.ts` paths, and types only from modules that load the schema.

import {
  isPlannableCategory,
  normalizeNote,
  PLAN_AMOUNT_MAX_MINOR,
  type PlanCategory,
} from "../budget/plan-rules.ts";
import type { AccountId, CategoryId } from "../ids.ts";
import type { Month } from "../reporting/month.ts";
import { normalizeLabel } from "../transactions/classification-approval.ts";
import type { ReportingClass } from "../transactions/filters.ts";
import {
  FIXED_PLAN_INTERVAL_MAX,
  type FixedPlanFrequency,
  type FixedPlanSchedule,
} from "./recurrence.ts";

/** Whether a fixed item is money in or money out; the values of `fixed_plan_direction`. */
export type FixedPlanDirection = "income" | "expense";

/** The longest name of a fixed item, in characters, as the check of the schema counts them. */
export const FIXED_ITEM_NAME_MAX_LENGTH = 200;

/** The longest note of a fixed item, in characters, as the check of the schema counts them. */
export const FIXED_ITEM_NOTE_MAX_LENGTH = 1000;

/** The terms of a fixed item as a form sends them once its amount is read. */
export type FixedItemTermsInput = {
  /** In minor units, without a sign. */
  amountMinor: bigint;
  /** Null while no category is chosen. */
  categoryId: CategoryId | null;
  label: string | null;
  reportingClass: ReportingClass;
  accountId: AccountId | null;
};

/** The terms that passed the rules, before their label takes the spelling of its category. */
export type NormalizedFixedItemTerms = Omit<FixedItemTermsInput, "categoryId"> & {
  categoryId: CategoryId;
};

/** The field of a fixed item a problem is about. */
export type FixedItemField =
  | "name"
  | "currency"
  | "interval"
  | "startDate"
  | "endDate"
  | "note"
  | "fromMonth"
  | "amount"
  | "categoryId"
  | "label"
  | "accountId";

/** Why the rules refuse a field of a fixed item. */
export type FixedItemReason =
  | "name-required"
  | "name-too-long"
  | "currency-invalid"
  | "interval-invalid"
  | "date-invalid"
  | "end-before-start"
  | "end-not-allowed"
  | "end-too-early"
  | "ended-in-past"
  | "matched-after-end"
  | "start-before-current-month"
  | "note-too-long"
  | "from-month-past"
  | "amount-invalid"
  | "category-not-plannable"
  | "category-kind-mismatch"
  | "label-required"
  | "label-too-long"
  | "account-not-found"
  | "account-currency-mismatch";

/** A refusal of one field of a fixed item. */
export type FixedItemProblem = { field: FixedItemField; reason: FixedItemReason };

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether `date` is a day of the calendar as `YYYY-MM-DD`, the year from 1900 to 2999. */
export function isIsoDate(date: string): boolean {
  const match = ISO_DATE.exec(date);
  if (match === null) {
    return false;
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1900 || year > 2999) {
    return false;
  }
  const moment = new Date(Date.UTC(year, month - 1, day));
  return (
    moment.getUTCFullYear() === year &&
    moment.getUTCMonth() === month - 1 &&
    moment.getUTCDate() === day
  );
}

/** The name as it is written: trimmed. */
export function normalizeName(name: string): string {
  return name.trim();
}

/** The problems of a name, a note and a currency of a fixed item. */
export function itemFieldProblems(fields: {
  name: string;
  note: string | null;
  currency?: string;
}): FixedItemProblem[] {
  const problems: FixedItemProblem[] = [];
  const name = normalizeName(fields.name);
  if (name === "") {
    problems.push({ field: "name", reason: "name-required" });
  } else if (Array.from(name).length > FIXED_ITEM_NAME_MAX_LENGTH) {
    problems.push({ field: "name", reason: "name-too-long" });
  }
  const note = normalizeNote(fields.note);
  if (note !== null && Array.from(note).length > FIXED_ITEM_NOTE_MAX_LENGTH) {
    problems.push({ field: "note", reason: "note-too-long" });
  }
  if (fields.currency !== undefined && !/^[A-Z]{3}$/.test(fields.currency)) {
    problems.push({ field: "currency", reason: "currency-invalid" });
  }
  return problems;
}

const FREQUENCIES: readonly FixedPlanFrequency[] = ["once", "weekly", "monthly", "yearly"];

/** The problems of a schedule: its frequency and interval, its start and end dates. */
export function scheduleProblems(schedule: FixedPlanSchedule): FixedItemProblem[] {
  const problems: FixedItemProblem[] = [];
  const { frequency, interval, startDate, endDate } = schedule;
  if (
    !FREQUENCIES.includes(frequency) ||
    !Number.isInteger(interval) ||
    interval < 1 ||
    interval > FIXED_PLAN_INTERVAL_MAX ||
    (frequency === "once" && interval !== 1)
  ) {
    problems.push({ field: "interval", reason: "interval-invalid" });
  }
  const startValid = isIsoDate(startDate);
  if (!startValid) {
    problems.push({ field: "startDate", reason: "date-invalid" });
  }
  if (endDate !== null) {
    if (frequency === "once") {
      problems.push({ field: "endDate", reason: "end-not-allowed" });
    } else if (!isIsoDate(endDate)) {
      problems.push({ field: "endDate", reason: "date-invalid" });
    } else if (startValid && endDate < startDate) {
      problems.push({ field: "endDate", reason: "end-before-start" });
    }
  }
  return problems;
}

/** Whether an amount of a fixed item, or of one of its occurrences, is one it can plan. */
export function isFixedAmount(amountMinor: bigint): boolean {
  return amountMinor > 0n && amountMinor <= PLAN_AMOUNT_MAX_MINOR;
}

/**
 * Checks terms of an item of direction `direction` against their category
 * (`undefined` for one that is not there) and gives them with their label as
 * the rules write it, or every problem found. The account is checked by the
 * write, which reads it.
 */
export function checkTerms(
  terms: FixedItemTermsInput,
  direction: FixedPlanDirection,
  category: PlanCategory | undefined,
): { ok: true; terms: NormalizedFixedItemTerms } | { ok: false; problems: FixedItemProblem[] } {
  const problems: FixedItemProblem[] = [];
  if (!isFixedAmount(terms.amountMinor)) {
    problems.push({ field: "amount", reason: "amount-invalid" });
  }
  if (terms.categoryId === null || category === undefined || !isPlannableCategory(category)) {
    problems.push({ field: "categoryId", reason: "category-not-plannable" });
    return { ok: false, problems };
  }
  if (category.kind !== direction) {
    problems.push({ field: "categoryId", reason: "category-kind-mismatch" });
    return { ok: false, problems };
  }
  const label = normalizeLabel(category.type, terms.label);
  if (!label.ok) {
    problems.push({ field: "label", reason: label.reason });
  }
  if (problems.length > 0 || !label.ok) {
    return { ok: false, problems };
  }
  return { ok: true, terms: { ...terms, categoryId: terms.categoryId, label: label.label } };
}

/** The first day of a month, `YYYY-MM-01`, as terms start. */
export function monthStart(month: Month): string {
  return `${month}-01`;
}
