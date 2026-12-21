"use server";

// The classification rules as Server Actions, for the rules page, the form
// of a new rule and the proposals out of the history: preview what a rule
// would match, add it, delete (hide) it, run the suggestions of categories
// ("Zastosuj reguły"), and accept or dismiss a proposal of a rule. Each starts with
// the session, parses its form and bound arguments with Zod, reads or writes
// through the functions of `preview.ts`, `rule-write.ts`, `proposal-write.ts`
// and `applyCategorySuggestions`, and answers with a Polish message. A write that
// changed something refreshes every page (the list, the history); a new rule
// goes to the list, and one made from a transaction (the hidden field `from`)
// shows its result in the form, with the number of new suggestions; an
// accepted proposal goes back to the proposals, with a toast of that number
// (`setRedirectNotice`). A rule added (also from a proposal) or deleted runs
// the suggestions after its write, in a write of its own: when that run
// fails, the rule stays written and a toast on the list (or the result) says
// the suggestions were not counted.
// Nothing from the form is logged: a pattern and a label are data of the user.

import "server-only";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import { setRedirectNotice } from "@/lib/redirect-notice-server";
import {
  applyCategorySuggestions,
  type SuggestionTrigger,
} from "@/lib/category-suggestions/apply-write";
import {
  type ApplyRulesActionState,
  applyRulesErrorState,
  applyRulesSummaryState,
} from "@/lib/category-suggestions/suggestion-action-state";
import { getDb } from "@/lib/db/client";
import { reportingClass } from "@/lib/db/schema";
import {
  AccountIdSchema,
  CategoryIdSchema,
  ClassificationRuleIdSchema,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";
import { checkCounterpartyName, NORMALIZED_TEXT_MAX_LENGTH } from "@/lib/rules/normalize";
import { checkPattern, PATTERN_MAX_LENGTH, patternFor, RULE_MODES } from "@/lib/rules/pattern";
import { previewRule } from "@/lib/rules/preview";
import { acceptRuleProposal, dismissRuleProposal } from "@/lib/rules/proposal-write";
import type { RuleProposalKey } from "@/lib/rules/proposals";
import { isRulePriority } from "@/lib/rules/priority";
import {
  type DeleteRuleActionState,
  deleteRuleErrorState,
  type RuleActionProblem,
  type RuleActionState,
  ruleErrorState,
  type RuleFormValues,
  ruleProposalErrorState,
  type RuleProposalActionState,
} from "@/lib/rules/rule-action-state";
import { createRule, deleteRule, type RuleMatchInput } from "@/lib/rules/rule-write";
import { LABEL_MAX_LENGTH } from "@/lib/transactions/classification-approval";
import { tryWrite } from "@/lib/write-attempt";

/** A text field; a missing one is empty. Longer than the rules allow, so they refuse it at its field. */
function text(max: number) {
  return z.preprocess((value) => value ?? "", z.string().max(max * 4));
}

/** The fields of the form; a list sent with a value it does not offer takes its first one. */
const RuleFormSchema = z.object({
  mode: z.enum(RULE_MODES).catch("contains"),
  text: text(PATTERN_MAX_LENGTH),
  categoryId: text(64),
  label: text(LABEL_MAX_LENGTH),
  reportingClass: z.enum(reportingClass.enumValues).catch("standard"),
  priority: text(16),
  direction: z.enum(["any", "income", "expense"]).catch("any"),
  accountId: text(64),
  // The transaction a rule is made from; anything else is a rule of the rules page.
  from: TransactionIdSchema.nullable().catch(null),
});

/** The rule the form describes, with the problems of what the write cannot see. */
function readForm(formData: FormData) {
  const parsed: RuleFormValues & { from: TransactionId | null } = RuleFormSchema.parse({
    from: formData.get("from"),
    mode: formData.get("mode"),
    text: formData.get("text"),
    categoryId: formData.get("categoryId"),
    label: formData.get("label"),
    reportingClass: formData.get("reportingClass"),
    priority: formData.get("priority"),
    direction: formData.get("direction"),
    accountId: formData.get("accountId"),
  });
  const { from, ...values } = parsed;
  const problems: RuleActionProblem[] = [];
  const categoryId = CategoryIdSchema.safeParse(values.categoryId);
  const priority = /^\d{1,6}$/.test(values.priority.trim())
    ? Number(values.priority.trim())
    : Number.NaN;
  const accountId =
    values.accountId === "" ? null : AccountIdSchema.safeParse(values.accountId).data;
  if (accountId === undefined) {
    problems.push("account-not-found");
  }
  const match: RuleMatchInput =
    values.mode === "counterparty"
      ? { kind: "counterparty_exact", counterpartyName: values.text }
      : { pattern: patternFor(values.mode, values.text) };
  return {
    values,
    problems,
    match,
    categoryId: categoryId.success ? categoryId.data : null,
    label: values.label.trim() === "" ? null : values.label,
    priority,
    direction: values.direction === "any" ? null : values.direction,
    accountId: accountId ?? null,
    sourceTransactionId: from,
  };
}

/** Every page that shows rules or their entries. */
function refreshPages() {
  revalidatePath("/", "layout");
}

/** Runs the suggestions of every transaction; null when the run failed (logged). */
function runSuggestions(db: Parameters<typeof applyCategorySuggestions>[0], trigger: SuggestionTrigger) {
  return tryWrite(
    () => applyCategorySuggestions(db, { scope: "all", trigger }),
    "Applying the rules failed:",
  );
}

/**
 * Shows what the rule of the form would match, without writing anything.
 * Fields as for `createRuleAction`; the category may still be empty, and then
 * the approved transactions are not compared with a target.
 */
export async function previewRuleAction(
  _prev: RuleActionState,
  formData: FormData,
): Promise<RuleActionState> {
  await verifySession();

  const form = readForm(formData);
  if (form.problems.length > 0) {
    return ruleErrorState(form.problems, form.values);
  }
  const db = getDb();
  if (!db.ok) {
    return ruleErrorState(["database-not-configured"], form.values);
  }
  const result = await tryWrite(
    () =>
      previewRule(db.db, {
        ...form.match,
        target:
          form.categoryId === null
            ? null
            : {
                categoryId: form.categoryId,
                label: form.label,
                reportingClass: form.values.reportingClass,
              },
        direction: form.direction,
        accountId: form.accountId,
        sourceTransactionId: form.sourceTransactionId,
      }),
    "Previewing a rule failed:",
  );
  if (result === null) {
    return ruleErrorState(["write-failed"], form.values);
  }
  if (!result.ok) {
    return ruleErrorState([result.reason], form.values);
  }
  return { status: "preview", preview: result, values: form.values };
}

/**
 * Adds the rule of the form and goes to the list of rules. Fields: `mode`
 * (`contains`, `equals`, `regex` or `counterparty`, the name of the other
 * party), `text`, `categoryId`, `label` (for a
 * labeled category), `reportingClass`, `priority` (0–10000), `direction`
 * (`any`, `income` or `expense`), `accountId` (empty for any account) and
 * `from`, the transaction the rule is made from: with it the form stays and
 * shows how many suggestions the rule gave.
 */
export async function createRuleAction(
  _prev: RuleActionState,
  formData: FormData,
): Promise<RuleActionState> {
  await verifySession();

  const form = readForm(formData);
  const problems = [...form.problems];
  const match =
    form.match.kind === "counterparty_exact"
      ? checkCounterpartyName(form.match.counterpartyName)
      : checkPattern(form.match.pattern);
  if (!match.ok) {
    problems.push(match.reason);
  }
  if (form.categoryId === null) {
    problems.push("category-required");
  }
  if (!isRulePriority(form.priority)) {
    problems.push("priority-out-of-range");
  }
  if (form.categoryId === null || problems.length > 0) {
    return ruleErrorState(problems, form.values);
  }
  const db = getDb();
  if (!db.ok) {
    return ruleErrorState(["database-not-configured"], form.values);
  }
  const { categoryId } = form;
  const result = await tryWrite(
    () =>
      createRule(db.db, {
        ...form.match,
        categoryId,
        label: form.label,
        reportingClass: form.values.reportingClass,
        priority: form.priority,
        direction: form.direction,
        accountId: form.accountId,
        sourceTransactionId: form.sourceTransactionId,
      }),
    "Adding a rule failed:",
  );
  if (result === null) {
    return ruleErrorState(["write-failed"], form.values);
  }
  if (!result.ok) {
    return ruleErrorState([result.reason], form.values);
  }
  const applied = await runSuggestions(db.db, "rule_created");
  refreshPages();
  if (form.sourceTransactionId !== null) {
    return {
      status: "saved",
      transactionId: form.sourceTransactionId,
      created: applied?.created ?? null,
      conflicts: applied?.conflicts ?? 0,
    };
  }
  await setRedirectNotice(
    applied === null ? { kind: "rule-suggestions-failed" } : { kind: "rule-created" },
  );
  redirect("/rules");
}

/**
 * Deletes (hides) the rule `ruleId`. Bound to the rule; the form has no
 * fields, so the state and the form data are not read.
 */
export async function deleteRuleAction(ruleId: string): Promise<DeleteRuleActionState> {
  await verifySession();

  const id = ClassificationRuleIdSchema.safeParse(ruleId);
  if (!id.success) {
    return deleteRuleErrorState("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return deleteRuleErrorState("database-not-configured");
  }
  const result = await tryWrite(() => deleteRule(db.db, { id: id.data }), "Deleting a rule failed:");
  if (result === null) {
    return deleteRuleErrorState("write-failed");
  }
  if (!result.ok) {
    return deleteRuleErrorState(result.reason);
  }
  const applied = result.deleted ? await runSuggestions(db.db, "rule_deleted") : true;
  refreshPages();
  if (applied === null) {
    await setRedirectNotice({ kind: "rule-suggestions-failed" });
    redirect("/rules");
  }
  return { status: "idle" };
}

/**
 * "Zastosuj reguły": runs the suggestions of every transaction and says what
 * the run did. The form has no fields.
 */
export async function applyRulesAction(): Promise<ApplyRulesActionState> {
  await verifySession();

  const db = getDb();
  if (!db.ok) {
    return applyRulesErrorState("database-not-configured");
  }
  const summary = await runSuggestions(db.db, "manual");
  if (summary === null) {
    return applyRulesErrorState("write-failed");
  }
  refreshPages();
  return applyRulesSummaryState(summary);
}

/** The key of a proposal bound to its buttons: its description as the history compares it, and its direction. */
const RuleProposalKeySchema = z.object({
  normalizedDescription: z.string().trim().min(1).max(NORMALIZED_TEXT_MAX_LENGTH * 4),
  direction: z.enum(["income", "expense"]),
});

function parseProposalKey(normalizedDescription: unknown, direction: unknown): RuleProposalKey | null {
  return RuleProposalKeySchema.safeParse({ normalizedDescription, direction }).data ?? null;
}

/**
 * "Utwórz regułę" of a proposal out of the history: adds its rule, runs the
 * suggestions and goes back to the proposals, with a toast of how many the
 * rule gave, or that the run failed. Bound to the key of the proposal; the
 * form has no fields.
 */
export async function acceptRuleProposalAction(
  normalizedDescription: string,
  direction: string,
): Promise<RuleProposalActionState> {
  await verifySession();

  const key = parseProposalKey(normalizedDescription, direction);
  if (key === null) {
    return ruleProposalErrorState("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return ruleProposalErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () => acceptRuleProposal(db.db, key),
    "Accepting a proposal of a rule failed:",
  );
  if (result === null) {
    return ruleProposalErrorState("write-failed");
  }
  if (!result.ok) {
    return ruleProposalErrorState(result.reason === "not-found" ? "not-found" : "target-changed");
  }
  const applied = await runSuggestions(db.db, "rule_created");
  refreshPages();
  await setRedirectNotice(
    applied === null
      ? { kind: "rule-proposal-suggestions-failed" }
      : { kind: "rule-proposal-accepted", created: applied.created, conflicts: applied.conflicts },
  );
  redirect("/rules/proposals");
}

/**
 * "Odrzuć" of a proposal out of the history: stores its dismissal, so it
 * leaves the list for good. Bound to the key of the proposal; the form has
 * no fields.
 */
export async function dismissRuleProposalAction(
  normalizedDescription: string,
  direction: string,
): Promise<RuleProposalActionState> {
  await verifySession();

  const key = parseProposalKey(normalizedDescription, direction);
  if (key === null) {
    return ruleProposalErrorState("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return ruleProposalErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () => dismissRuleProposal(db.db, key),
    "Dismissing a proposal of a rule failed:",
  );
  if (result === null) {
    return ruleProposalErrorState("write-failed");
  }
  if (!result.ok) {
    return ruleProposalErrorState("not-found");
  }
  refreshPages();
  return { status: "idle" };
}
