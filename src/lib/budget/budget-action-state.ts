// The state the save of the plan of a month (`saveBudgetPlanAction` in
// `actions.ts`) gives the editor of the budget page, and the Polish message of
// each outcome and of each refused field. Apart from the action because a
// "use server" file may export async functions only, while the editor needs
// the initial state too; and so the messages can be tested without a request.
//
// The texts live in the translation file; loaded by the unit tests and by the
// browser, this module imports nothing that reads the database.

import { budgetPlanFieldMessages, budgetPlanMessages } from "@/i18n/pl";
import type { AmountInputProblem } from "@/lib/money/parse";
import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  LABEL_TOO_LONG_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "@/lib/transactions/approval-action-state";
import { tooPreciseMessage } from "@/lib/transactions/split-action-state";

import type { PlanItemField, PlanItemReason } from "./plan-rules";

/** A refused field of an item, `index` being its place in the draft as it was sent (from 0). */
export type BudgetPlanFieldError = { index: number; field: PlanItemField; message: string };

export type BudgetPlanActionState =
  | { status: "idle" }
  | {
      status: "saved";
      message: string;
      /** Whether the save changed the plan; one that did not wrote nothing. */
      changed: boolean;
    }
  | {
      status: "error";
      /** Above the editor. */
      message: string;
      /** In the order of the items; none when the whole save was refused. */
      problems: BudgetPlanFieldError[];
    };

export const initialBudgetPlanActionState: BudgetPlanActionState = { status: "idle" };

/** Why a field of an item was refused: by the rules of the plan, or its amount unread. */
export type BudgetPlanFieldReason = PlanItemReason | AmountInputProblem;

/** A refused field before its message. */
export type BudgetPlanFieldProblem = {
  index: number;
  field: PlanItemField;
  reason: BudgetPlanFieldReason;
};

/**
 * Why the save did not get as far as the rules: a budget changed since the
 * draft was read, a form the editor could not have sent, no database
 * configured, or the write failing.
 */
export type BudgetPlanActionProblem =
  | "stale"
  | "form-invalid"
  | "database-not-configured"
  | "write-failed";

const generalMessages: Record<BudgetPlanActionProblem, string> = {
  stale: budgetPlanMessages.stale,
  "form-invalid": budgetPlanMessages.formInvalid,
  "database-not-configured": DATABASE_NOT_CONFIGURED_MESSAGE,
  "write-failed": WRITE_FAILED_MESSAGE,
};

/** The message of a refused field; an amount in `currency`, which says its decimal places. */
export function budgetPlanFieldMessage(reason: BudgetPlanFieldReason, currency: string): string {
  switch (reason) {
    case "label-too-long":
      return LABEL_TOO_LONG_MESSAGE;
    case "amount-too-precise":
      return tooPreciseMessage(currency);
    default:
      return budgetPlanFieldMessages[reason];
  }
}

/** The error state of a problem of the whole save, naming no field. */
export function budgetPlanErrorState(problem: BudgetPlanActionProblem): BudgetPlanActionState {
  return { status: "error", message: generalMessages[problem], problems: [] };
}

/** The error state of refused fields, each with its message, in the order of the items. */
export function budgetPlanInvalidState(
  problems: readonly BudgetPlanFieldProblem[],
  currency: string,
): BudgetPlanActionState {
  return {
    status: "error",
    message: budgetPlanMessages.invalid,
    problems: [...problems]
      .sort((a, b) => a.index - b.index)
      .map(({ index, field, reason }) => ({
        index,
        field,
        message: budgetPlanFieldMessage(reason, currency),
      })),
  };
}

/** The state of a save that went through; one that changed nothing is no error either. */
export function budgetPlanSavedState(changed: boolean): BudgetPlanActionState {
  return {
    status: "saved",
    message: changed ? budgetPlanMessages.saved : budgetPlanMessages.unchanged,
    changed,
  };
}
