"use server";

// The save of the plan of a month as a Server Action, for the editor of the
// budget page: the session first, then the form parsed, the database, the
// amounts read in the currency of the budget, the write of `plan-write.ts`, a
// Polish message, and after a save that changed the plan every page refreshed
// (the budget shows the plan, the history the decision). It does not
// navigate, so the address of the budget, with its month and currency, stays.
//
// The editor sends the month, the currency, the version its draft was read
// with and the items as JSON, each parsed here like every other field from
// the browser. A refusal answers with the problems of the fields, so the
// editor keeps its draft and marks them. Nothing from the form is logged:
// amounts, labels and notes are data of the user.

import "server-only";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import {
  type BudgetPlanActionState,
  type BudgetPlanFieldProblem,
  budgetPlanErrorState,
  budgetPlanInvalidState,
  budgetPlanSavedState,
} from "@/lib/budget/budget-action-state";
import {
  BUDGET_NOTE_MAX_LENGTH,
  NEW_BUDGET_VERSION,
  type PlanItemInput,
} from "@/lib/budget/plan-rules";
import { saveBudgetPlan } from "@/lib/budget/plan-write";
import { budgetPlanningMethod, reportingClass } from "@/lib/db/schema";
import { getDb } from "@/lib/db/client";
import { CategoryIdSchema } from "@/lib/ids";
import { AMOUNT_INPUT_MAX_LENGTH, parseAmountInput } from "@/lib/money/parse";
import { MonthSchema } from "@/lib/reporting/month";
import { LABEL_MAX_LENGTH } from "@/lib/transactions/classification-approval";
import { tryWrite } from "@/lib/write-attempt";

/** The most items a plan may have in one save; far more than any month plans. */
const PLAN_ITEMS_MAX = 1000;

/**
 * An item as the editor sends it. The texts may be a little longer than the
 * rules allow, so the rules refuse them at their field; anything far longer
 * is no form the editor sends.
 */
const PlanItemFormSchema = z.strictObject({
  categoryId: CategoryIdSchema.nullable(),
  label: z
    .string()
    .max(LABEL_MAX_LENGTH * 2)
    .nullable(),
  amount: z.string().max(AMOUNT_INPUT_MAX_LENGTH * 2),
  reportingClass: z.enum(reportingClass.enumValues),
  planningMethod: z.enum(budgetPlanningMethod.enumValues),
  lookbackMonths: z.int().nullable(),
  note: z
    .string()
    .max(BUDGET_NOTE_MAX_LENGTH * 4)
    .nullable(),
});

const PlanFormSchema = z.object({
  month: MonthSchema,
  currency: z.string().regex(/^[A-Z]{3}$/),
  version: z.union([z.literal(NEW_BUDGET_VERSION), z.string().regex(/^\d{1,20}$/)]),
  items: z.array(PlanItemFormSchema).max(PLAN_ITEMS_MAX),
});

/** The form, or null for one the editor could not have sent (any field missing or malformed). */
function readPlanForm(formData: FormData): z.infer<typeof PlanFormSchema> | null {
  const items = formData.get("items");
  let parsedItems: unknown = null;
  if (typeof items === "string") {
    try {
      parsedItems = JSON.parse(items);
    } catch {
      return null;
    }
  }
  const result = PlanFormSchema.safeParse({
    month: formData.get("month"),
    currency: formData.get("currency"),
    version: formData.get("version"),
    items: parsedItems,
  });
  return result.success ? result.data : null;
}

/**
 * Saves the plan of a month: the budget gets exactly the items of the draft.
 * Fields: `month` (`YYYY-MM`), `currency`, `version` (of the budget the draft
 * was read with, or `new`), `items` (JSON: a list of `{ categoryId, label,
 * amount, reportingClass, planningMethod, lookbackMonths, note }`, the amount
 * as typed, without a sign). A budget changed meanwhile is refused with a
 * message to refresh, and nothing is overwritten.
 */
export async function saveBudgetPlanAction(
  _prev: BudgetPlanActionState,
  formData: FormData,
): Promise<BudgetPlanActionState> {
  await verifySession();

  const form = readPlanForm(formData);
  if (form === null) {
    return budgetPlanErrorState("form-invalid");
  }
  const { month, currency, version } = form;

  const amountProblems: BudgetPlanFieldProblem[] = [];
  const items: PlanItemInput[] = form.items.map((item, index) => {
    const parsed = parseAmountInput(item.amount, currency);
    if (!parsed.ok) {
      amountProblems.push({ index, field: "amount", reason: parsed.reason });
    }
    return {
      categoryId: item.categoryId,
      label: item.label,
      amountMinor: parsed.ok ? parsed.minor : 0n,
      reportingClass: item.reportingClass,
      planningMethod: item.planningMethod,
      lookbackMonths: item.lookbackMonths,
      note: item.note,
    };
  });
  if (amountProblems.length > 0) {
    return budgetPlanInvalidState(amountProblems, currency);
  }

  const db = getDb();
  if (!db.ok) {
    return budgetPlanErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () => saveBudgetPlan(db.db, { month, currency, version, items }),
    "Saving the plan of a month failed:",
  );
  if (result === null) {
    return budgetPlanErrorState("write-failed");
  }
  if (!result.ok) {
    return result.reason === "stale"
      ? budgetPlanErrorState("stale")
      : budgetPlanInvalidState(result.problems, currency);
  }
  if (result.changed) {
    // The budget shows the plan and the history the decision.
    revalidatePath("/", "layout");
  }
  return budgetPlanSavedState(result.changed);
}
