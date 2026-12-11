// The states the actions of the rules (`actions.ts`) give their forms, and the
// Polish message of each refusal, next to the field it concerns. Apart from
// that module because a "use server" file may export async functions only,
// while a form needs the initial state too; and so the messages can be tested
// without a request.
//
// Loaded by the unit tests and by the browser, so it imports relative `.ts`
// paths and the Polish texts of `src/i18n/pl.ts`, and from the other modules
// of the rules only types.

import { ruleFormErrors, ruleProposalTexts, rulesPageTexts } from "@/i18n/pl";

import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "../transactions/approval-action-state.ts";
import type { TransactionId } from "../ids.ts";
import type { ReportingClass } from "../transactions/filters.ts";
import type { RuleMode } from "./pattern.ts";
import type { RuleFromTransaction, RulePreview } from "./preview.ts";
import type { CreateRuleProblem } from "./rule-write.ts";

/** A field of the form of a rule a refusal can point at. */
export type RuleFormField = "text" | "categoryId" | "label" | "priority" | "accountId";

/** The fields of the form as they were sent, so the form shows them again. */
export type RuleFormValues = {
  mode: RuleMode;
  text: string;
  categoryId: string;
  label: string;
  reportingClass: ReportingClass;
  priority: string;
  /** `any` for both directions. */
  direction: "any" | "income" | "expense";
  /** Empty for any account. */
  accountId: string;
};

/** The empty form: "opis zawiera", standard class, priority 100, no narrowing. */
export const EMPTY_RULE_FORM_VALUES: RuleFormValues = {
  mode: "contains",
  text: "",
  categoryId: "",
  label: "",
  reportingClass: "standard",
  priority: "100",
  direction: "any",
  accountId: "",
};

/**
 * The form filled from an approved transaction: "kontrahent jest równy" the
 * normalised name of its other party when it has one, else "opis jest równy"
 * its normalised description, the target of its one part, the direction of
 * its amount, any account and the usual priority.
 */
export function ruleFormValuesFrom(rule: RuleFromTransaction): RuleFormValues {
  return {
    ...EMPTY_RULE_FORM_VALUES,
    ...(rule.counterpartyName === null
      ? { mode: "equals", text: rule.text }
      : { mode: "counterparty", text: rule.counterpartyName }),
    categoryId: rule.target.categoryId,
    label: rule.target.label ?? "",
    reportingClass: rule.target.reportingClass,
    direction: rule.direction ?? "any",
  };
}

export type RuleActionState =
  | { status: "idle" }
  | { status: "preview"; preview: RulePreview; values: RuleFormValues }
  | {
      /** A rule made from a transaction was saved; the form shows the result in its place. */
      status: "saved";
      transactionId: TransactionId;
      /** The text of the rule, which the link to the transactions with a suggestion searches. */
      text: string;
      /** The suggestions the run after the save created; null when the run failed. */
      created: number | null;
      conflicts: number;
    }
  | {
      status: "error";
      message: string;
      /** The message of each refused field, for `aria-invalid` and its description. */
      fields: Partial<Record<RuleFormField, string>>;
      values?: RuleFormValues;
    };

export const initialRuleActionState: RuleActionState = { status: "idle" };

/**
 * Why an action did not write or preview: a refusal of the write, a field the
 * form left empty or sent malformed, no database configured, or the database
 * failing.
 */
export type RuleActionProblem =
  | CreateRuleProblem
  | "category-required"
  | "database-not-configured"
  | "write-failed";

/** The field a problem concerns and its message, or the message of the whole form. */
function describeProblem(problem: RuleActionProblem): {
  field?: RuleFormField;
  message: string;
} {
  switch (problem) {
    case "empty":
      return { field: "text", message: ruleFormErrors.textEmpty };
    case "too-long":
      return { field: "text", message: ruleFormErrors.textTooLong };
    case "counterparty-too-long":
      return { field: "text", message: ruleFormErrors.counterpartyTooLong };
    case "invalid":
      return { field: "text", message: ruleFormErrors.invalid };
    case "unsafe":
      return { field: "text", message: ruleFormErrors.unsafe };
    case "category-required":
      return { field: "categoryId", message: ruleFormErrors.categoryRequired };
    case "category-not-found":
      return { field: "categoryId", message: ruleFormErrors.categoryNotFound };
    case "category-not-selectable":
      return { field: "categoryId", message: ruleFormErrors.categoryNotSelectable };
    case "label-required":
      return { field: "label", message: ruleFormErrors.labelRequired };
    case "label-too-long":
      return { field: "label", message: ruleFormErrors.labelTooLong };
    case "priority-out-of-range":
      return { field: "priority", message: ruleFormErrors.priority };
    case "account-not-found":
      return { field: "accountId", message: ruleFormErrors.accountNotFound };
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}

/**
 * The error state for these problems, each at its field (the first message of
 * a field wins), with the values sent. The message of the form is that of a
 * problem with no field, or "Popraw zaznaczone pola."
 */
export function ruleErrorState(
  problems: readonly RuleActionProblem[],
  values?: RuleFormValues,
): RuleActionState {
  const fields: Partial<Record<RuleFormField, string>> = {};
  let message: string = ruleFormErrors.form;
  for (const problem of problems) {
    const described = describeProblem(problem);
    if (described.field === undefined) {
      message = described.message;
    } else {
      fields[described.field] ??= described.message;
    }
  }
  return { status: "error", message, fields, ...(values === undefined ? {} : { values }) };
}

/** The state of the delete of one rule: idle or a message (the rule leaves the list). */
export type DeleteRuleActionState = { status: "idle" } | { status: "error"; message: string };

export const initialDeleteRuleActionState: DeleteRuleActionState = { status: "idle" };

/** The message of a delete that did not write. */
export function deleteRuleErrorState(
  problem: "not-found" | "database-not-configured" | "write-failed",
): DeleteRuleActionState {
  return {
    status: "error",
    message:
      problem === "not-found" ? rulesPageTexts.notFound : describeProblem(problem).message,
  };
}

/**
 * The state of the decision about one proposal of a rule: idle or a message
 * (an accepted proposal leaves for the page with its result, a dismissed one
 * leaves the list).
 */
export type RuleProposalActionState = { status: "idle" } | { status: "error"; message: string };

export const initialRuleProposalActionState: RuleProposalActionState = { status: "idle" };

/** Why a decision about a proposal changed nothing. */
export type RuleProposalActionProblem =
  | "not-found"
  | "target-changed"
  | "database-not-configured"
  | "write-failed";

/** The message of a decision about a proposal that did not write. */
export function ruleProposalErrorState(problem: RuleProposalActionProblem): RuleProposalActionState {
  switch (problem) {
    case "not-found":
      return { status: "error", message: ruleProposalTexts.notFound };
    case "target-changed":
      return { status: "error", message: ruleProposalTexts.targetChanged };
    case "database-not-configured":
    case "write-failed":
      return { status: "error", message: describeProblem(problem).message };
  }
}
