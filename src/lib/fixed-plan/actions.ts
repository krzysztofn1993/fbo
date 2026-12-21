"use server";

// The writes of fixed items as Server Actions, for the pages "Stałe pozycje"
// and of one item: add an item, change it from a month on, end it, delete it,
// decide about one occurrence (skip it, give it another amount, put it back),
// and match an occurrence to a transaction that paid it (confirm a
// suggestion or another candidate, undo a match, turn a candidate down,
// through `match-write.ts`). Each starts with the session, parses its form and bound arguments
// with Zod, reads the amounts in the currency of the item, writes through the
// functions of `fixed-item-write.ts` and `occurrence-write.ts` (with the clock
// of now, which the writes read the current month in Poland from), answers
// with a Polish message, and after a write that changed something refreshes
// every page (the lists, the budget, the history). A new item goes to its
// page, a deleted one to the list, each with a toast that says so
// (`setRedirectNotice`). Nothing from the form is logged: names,
// amounts, labels and notes are data of the user.

import "server-only";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import { fixedItemMessages } from "@/i18n/pl";
import { fixedPlanDirection, fixedPlanFrequency, reportingClass } from "@/lib/db/schema";
import { getDb } from "@/lib/db/client";
import {
  type FixedItemActionState,
  type FixedItemFieldProblem,
  fixedItemErrorState,
  fixedItemInvalidState,
  fixedItemSavedState,
  matchSavedState,
  type OccurrenceActionState,
  occurrenceErrorState,
  occurrenceSavedState,
} from "@/lib/fixed-plan/fixed-item-action-state";
import {
  changeFixedItem,
  createFixedItem,
  deleteFixedItem,
  endFixedItem,
} from "@/lib/fixed-plan/fixed-item-write";
import { confirmMatch, dismissCandidate, undoMatch } from "@/lib/fixed-plan/match-write";
import { type OccurrenceChange, setOccurrence } from "@/lib/fixed-plan/occurrence-write";
import { readFixedItem } from "@/lib/fixed-plan/queries";
import type { FixedPlanSchedule } from "@/lib/fixed-plan/recurrence";
import {
  FIXED_ITEM_NAME_MAX_LENGTH,
  FIXED_ITEM_NOTE_MAX_LENGTH,
  type FixedItemTermsInput,
} from "@/lib/fixed-plan/rules";
import {
  AccountIdSchema,
  CategoryIdSchema,
  FixedPlanItemIdSchema,
  TransactionIdSchema,
} from "@/lib/ids";
import { AMOUNT_INPUT_MAX_LENGTH, parseAmountInput } from "@/lib/money/parse";
import { setRedirectNotice } from "@/lib/redirect-notice-server";
import { MonthSchema } from "@/lib/reporting/month";
import { LABEL_MAX_LENGTH } from "@/lib/transactions/classification-approval";
import { tryWrite } from "@/lib/write-attempt";

const CurrencySchema = z.string().regex(/^[A-Z]{3}$/);
const VersionSchema = z.string().regex(/^\d{1,20}$/);

/** A text field; a missing one is empty. Longer than the rules allow, so they refuse it at its field. */
function text(max: number) {
  return z.preprocess((value) => value ?? "", z.string().max(max * 4));
}

/** A date or month field as typed: the rules check it; empty is none. */
const OptionalText = z.preprocess(
  (value) => (value === "" || value === null ? null : value),
  z.string().max(40).nullable(),
);

/** The terms fields of the forms, before the amount is read. */
const TermsFormSchema = z.object({
  amount: text(AMOUNT_INPUT_MAX_LENGTH),
  categoryId: text(64),
  label: text(LABEL_MAX_LENGTH),
  reportingClass: z.enum(reportingClass.enumValues),
  accountId: text(64),
});

const ScheduleFormSchema = z.object({
  frequency: z.enum(fixedPlanFrequency.enumValues),
  interval: text(10),
  startDate: z.preprocess((value) => value ?? "", z.string().max(40)),
  endDate: OptionalText,
});

const ItemFieldsSchema = z.object({
  name: text(FIXED_ITEM_NAME_MAX_LENGTH),
  note: text(FIXED_ITEM_NOTE_MAX_LENGTH),
});

const CreateFormSchema = ItemFieldsSchema.extend(TermsFormSchema.shape)
  .extend(ScheduleFormSchema.shape)
  .extend({
    direction: z.enum(fixedPlanDirection.enumValues),
    currency: CurrencySchema,
  });

const ChangeFormSchema = ItemFieldsSchema.extend(TermsFormSchema.shape).extend({
  version: VersionSchema,
  currency: CurrencySchema,
  fromMonth: z.preprocess((value) => value ?? "", z.string().max(40)),
  /** "1" when the form sends a schedule, which may still change. */
  schedule: z.literal("1").nullable(),
});

/** Every field of the form by its name; a missing one is null. */
function fieldsOf(formData: FormData, names: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(names.map((name) => [name, formData.get(name)]));
}

/**
 * The terms of a form, with the problems of what the rules of the write cannot
 * see: an amount that cannot be read, an ID that is no ID.
 */
function readTerms(
  form: z.infer<typeof TermsFormSchema>,
  currency: string,
  problems: FixedItemFieldProblem[],
): FixedItemTermsInput {
  const amount = parseAmountInput(form.amount, currency);
  if (!amount.ok) {
    problems.push({ field: "amount", reason: amount.reason });
  }
  let categoryId = null;
  if (form.categoryId !== "") {
    const parsed = CategoryIdSchema.safeParse(form.categoryId);
    if (parsed.success) {
      categoryId = parsed.data;
    } else {
      problems.push({ field: "categoryId", reason: "category-not-plannable" });
    }
  }
  let accountId = null;
  if (form.accountId !== "") {
    const parsed = AccountIdSchema.safeParse(form.accountId);
    if (parsed.success) {
      accountId = parsed.data;
    } else {
      problems.push({ field: "accountId", reason: "account-not-found" });
    }
  }
  return {
    // An amount that cannot be read is refused above; 1 keeps the rules from refusing it twice.
    amountMinor: amount.ok ? amount.minor : 1n,
    categoryId,
    label: form.label.trim() === "" ? null : form.label,
    reportingClass: form.reportingClass,
    accountId,
  };
}

/** The schedule of a form; an interval that is no whole number is refused by the rules. */
function readSchedule(form: z.infer<typeof ScheduleFormSchema>): FixedPlanSchedule {
  const once = form.frequency === "once";
  const interval = /^\d{1,4}$/.test(form.interval.trim()) ? Number(form.interval.trim()) : 0;
  return {
    frequency: form.frequency,
    interval: once ? 1 : interval,
    startDate: form.startDate,
    endDate: once ? null : form.endDate,
  };
}

function refreshPages(): void {
  revalidatePath("/", "layout");
}

/**
 * Adds a fixed item and goes to its page. Fields: `direction`, `name`,
 * `currency`, `amount` (without a sign), `categoryId`, `label`,
 * `reportingClass`, `accountId` (empty for none), `frequency`, `interval`,
 * `startDate`, `endDate` (empty for none), `note`.
 */
export async function createFixedItemAction(
  _prev: FixedItemActionState,
  formData: FormData,
): Promise<FixedItemActionState> {
  await verifySession();

  const parsed = CreateFormSchema.safeParse(fieldsOf(formData, Object.keys(CreateFormSchema.shape)));
  if (!parsed.success) {
    return fixedItemErrorState("form-invalid");
  }
  const form = parsed.data;
  const problems: FixedItemFieldProblem[] = [];
  const terms = readTerms(form, form.currency, problems);
  if (problems.length > 0) {
    return fixedItemInvalidState(problems, form.currency);
  }
  const db = getDb();
  if (!db.ok) {
    return fixedItemErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () =>
      createFixedItem(
        db.db,
        {
          name: form.name,
          direction: form.direction,
          currency: form.currency,
          schedule: readSchedule(form),
          note: form.note,
          terms,
        },
        new Date(),
      ),
    "Adding a fixed item failed:",
  );
  if (result === null) {
    return fixedItemErrorState("write-failed");
  }
  if (!result.ok) {
    return fixedItemInvalidState(result.problems, form.currency);
  }
  refreshPages();
  await setRedirectNotice({ kind: "fixed-item-created", name: form.name.trim() });
  redirect(`/fixed-items/${result.itemId}`);
}

/**
 * Changes the item `itemId` from a month on. Fields: `version`, `currency`
 * (of the item, for its amount), `fromMonth` (`YYYY-MM`), `name`, `note`,
 * the terms as in `createFixedItemAction`, and with `schedule` = "1" a new
 * schedule (`frequency`, `interval`, `startDate`, `endDate`).
 */
export async function changeFixedItemAction(
  itemId: string,
  _prev: FixedItemActionState,
  formData: FormData,
): Promise<FixedItemActionState> {
  await verifySession();

  const id = FixedPlanItemIdSchema.safeParse(itemId);
  if (!id.success) {
    return fixedItemErrorState("not-found");
  }
  const parsed = ChangeFormSchema.safeParse(fieldsOf(formData, Object.keys(ChangeFormSchema.shape)));
  if (!parsed.success) {
    return fixedItemErrorState("form-invalid");
  }
  const form = parsed.data;
  let schedule: FixedPlanSchedule | undefined;
  if (form.schedule !== null) {
    const scheduleForm = ScheduleFormSchema.safeParse(
      fieldsOf(formData, Object.keys(ScheduleFormSchema.shape)),
    );
    if (!scheduleForm.success) {
      return fixedItemErrorState("form-invalid");
    }
    schedule = readSchedule(scheduleForm.data);
  }
  const problems: FixedItemFieldProblem[] = [];
  const terms = readTerms(form, form.currency, problems);
  const fromMonth = MonthSchema.safeParse(form.fromMonth);
  if (!fromMonth.success) {
    problems.push({ field: "fromMonth", reason: "date-invalid" });
  }
  if (problems.length > 0 || !fromMonth.success) {
    return fixedItemInvalidState(problems, form.currency);
  }
  const db = getDb();
  if (!db.ok) {
    return fixedItemErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () =>
      changeFixedItem(
        db.db,
        {
          itemId: id.data,
          version: form.version,
          fromMonth: fromMonth.data,
          name: form.name,
          note: form.note,
          terms,
          ...(schedule === undefined ? {} : { schedule }),
        },
        new Date(),
      ),
    "Changing a fixed item failed:",
  );
  if (result === null) {
    return fixedItemErrorState("write-failed");
  }
  if (!result.ok) {
    return result.reason === "invalid"
      ? fixedItemInvalidState(result.problems, form.currency)
      : fixedItemErrorState(result.reason);
  }
  if (result.changed) {
    refreshPages();
  }
  return fixedItemSavedState(result.changed ? fixedItemMessages.changed : fixedItemMessages.unchanged);
}

const EndFormSchema = z.object({
  version: VersionSchema,
  endDate: z.preprocess((value) => value ?? "", z.string().max(40)),
});

/** Ends the item `itemId`. Fields: `version`, `endDate` (`YYYY-MM-DD`). */
export async function endFixedItemAction(
  itemId: string,
  _prev: FixedItemActionState,
  formData: FormData,
): Promise<FixedItemActionState> {
  await verifySession();

  const id = FixedPlanItemIdSchema.safeParse(itemId);
  if (!id.success) {
    return fixedItemErrorState("not-found");
  }
  const parsed = EndFormSchema.safeParse(fieldsOf(formData, ["version", "endDate"]));
  if (!parsed.success) {
    return fixedItemErrorState("form-invalid");
  }
  const db = getDb();
  if (!db.ok) {
    return fixedItemErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () => endFixedItem(db.db, { itemId: id.data, ...parsed.data }, new Date()),
    "Ending a fixed item failed:",
  );
  if (result === null) {
    return fixedItemErrorState("write-failed");
  }
  if (!result.ok) {
    // An end refused at its field names no amount, so the currency is not needed.
    return result.reason === "invalid"
      ? fixedItemInvalidState(result.problems, "PLN")
      : fixedItemErrorState(result.reason);
  }
  if (result.changed) {
    refreshPages();
  }
  return fixedItemSavedState(result.changed ? fixedItemMessages.ended : fixedItemMessages.endUnchanged);
}

/** Deletes the item `itemId` and goes to the list. Field: `version`. */
export async function deleteFixedItemAction(
  itemId: string,
  _prev: FixedItemActionState,
  formData: FormData,
): Promise<FixedItemActionState> {
  await verifySession();

  const id = FixedPlanItemIdSchema.safeParse(itemId);
  if (!id.success) {
    return fixedItemErrorState("not-found");
  }
  const version = VersionSchema.safeParse(formData.get("version"));
  if (!version.success) {
    return fixedItemErrorState("form-invalid");
  }
  const db = getDb();
  if (!db.ok) {
    return fixedItemErrorState("database-not-configured");
  }
  // Its name for the toast, read before it is gone.
  const found = await tryWrite(
    async () => ({ item: await readFixedItem(db.db, id.data) }),
    "Deleting a fixed item failed:",
  );
  if (found === null) {
    return fixedItemErrorState("write-failed");
  }
  if (found.item === null) {
    return fixedItemErrorState("not-found");
  }
  const { name } = found.item;
  const result = await tryWrite(
    () => deleteFixedItem(db.db, { itemId: id.data, version: version.data }, new Date()),
    "Deleting a fixed item failed:",
  );
  if (result === null) {
    return fixedItemErrorState("write-failed");
  }
  if (!result.ok) {
    return fixedItemErrorState(result.reason);
  }
  refreshPages();
  await setRedirectNotice({ kind: "fixed-item-deleted", name });
  redirect("/fixed-items");
}

const OccurrenceFormSchema = z.object({
  itemId: FixedPlanItemIdSchema,
  dueDate: z.iso.date(),
  currency: CurrencySchema,
  change: z.enum(["skip", "amount", "reset"]),
  amount: text(AMOUNT_INPUT_MAX_LENGTH),
});

/**
 * Decides about one occurrence of a fixed item. Fields: `itemId`, `dueDate`,
 * `currency` (of the item, for the amount), `change` (`skip`, `amount` or
 * `reset`) and, for another amount, `amount` (without a sign).
 */
export async function setOccurrenceAction(
  _prev: OccurrenceActionState,
  formData: FormData,
): Promise<OccurrenceActionState> {
  await verifySession();

  const parsed = OccurrenceFormSchema.safeParse(
    fieldsOf(formData, ["itemId", "dueDate", "currency", "change", "amount"]),
  );
  if (!parsed.success) {
    return occurrenceErrorState("form-invalid", "PLN");
  }
  const form = parsed.data;
  let change: OccurrenceChange;
  if (form.change === "amount") {
    const amount = parseAmountInput(form.amount, form.currency);
    if (!amount.ok) {
      return occurrenceErrorState(amount.reason, form.currency);
    }
    change = { amountMinor: amount.minor };
  } else {
    change = form.change === "skip" ? { skip: true } : { reset: true };
  }
  const db = getDb();
  if (!db.ok) {
    return occurrenceErrorState("database-not-configured", form.currency);
  }
  const result = await tryWrite(
    () => setOccurrence(db.db, { itemId: form.itemId, dueDate: form.dueDate, change }),
    "Deciding about an occurrence of a fixed item failed:",
  );
  if (result === null) {
    return occurrenceErrorState("write-failed", form.currency);
  }
  if (!result.ok) {
    return occurrenceErrorState(
      result.reason === "amount-invalid" ? "amount-invalid" : result.reason,
      form.currency,
    );
  }
  if (result.changed) {
    refreshPages();
  }
  return occurrenceSavedState(result.changed);
}

const MatchFormSchema = z.object({
  operation: z.enum(["confirm", "undo", "dismiss"]),
  itemId: FixedPlanItemIdSchema,
  dueDate: z.iso.date(),
  transactionId: TransactionIdSchema,
});

/**
 * Matches an occurrence of a fixed item to a transaction (`confirm`, as the
 * user confirmed it), undoes its match (`undo`, of the transaction the page
 * showed), or turns a transaction down as its match (`dismiss`, so it is no
 * longer suggested for it). Fields: `operation`, `itemId`, `dueDate`,
 * `transactionId`.
 */
export async function matchOccurrenceAction(
  _prev: OccurrenceActionState,
  formData: FormData,
): Promise<OccurrenceActionState> {
  await verifySession();

  const parsed = MatchFormSchema.safeParse(
    fieldsOf(formData, ["operation", "itemId", "dueDate", "transactionId"]),
  );
  if (!parsed.success) {
    return occurrenceErrorState("form-invalid", "PLN");
  }
  const { operation, ...input } = parsed.data;
  const db = getDb();
  if (!db.ok) {
    return occurrenceErrorState("database-not-configured", "PLN");
  }
  const result = await tryWrite(async () => {
    switch (operation) {
      case "confirm":
        return { ...(await confirmMatch(db.db, input)), changed: true };
      case "undo":
        return { ...(await undoMatch(db.db, input)), changed: true };
      case "dismiss":
        return dismissCandidate(db.db, input);
    }
  }, "A match of an occurrence of a fixed item failed:");
  if (result === null) {
    return occurrenceErrorState("write-failed", "PLN");
  }
  if (!result.ok) {
    return occurrenceErrorState(result.reason, "PLN");
  }
  if (result.changed) {
    refreshPages();
  }
  return matchSavedState(
    operation === "confirm" ? "matched" : operation === "undo" ? "unmatched" : "dismissed",
    result.changed,
  );
}
