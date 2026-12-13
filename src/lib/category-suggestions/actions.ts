"use server";

// The decisions about a suggestion of a category as Server Actions, for its
// card on the details of a transaction: approving it (the approval of a
// category with its target, recorded with its source) and rejecting it (it
// does not come back). Each takes the session first, then the suggestion ID
// bound by the card (`action.bind(null, id)`), which comes from the browser
// and is parsed here like the form, then the database, the write of
// `suggestion-write.ts` and a Polish message from
// `suggestion-action-state.ts`. A write, and a refusal that means the page is
// out of date, refresh every page: the states, the totals and the marks of
// the list change.
//
// The same two decisions about the suggestions of many transactions, for the
// confirmation page the bar of the list leads to: the form sends the query
// string of the page (the filters and the selection) and the count it showed,
// the write of `bulk-write.ts` refuses a set that changed since, and a
// decision that went through goes back to the list it came from, saying how
// many were decided.

import "server-only";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import {
  approveCategorySuggestions,
  rejectCategorySuggestions,
} from "@/lib/category-suggestions/bulk-write";
import {
  type BulkSuggestionActionProblem,
  type BulkSuggestionActionState,
  bulkSuggestionErrorState,
  type SuggestionActionProblem,
  type SuggestionActionState,
  SUGGESTION_APPROVED_STATE,
  SUGGESTION_REJECTED_STATE,
  suggestionErrorState,
  suggestionProblemMessage,
} from "@/lib/category-suggestions/suggestion-action-state";
import {
  approveCategorySuggestion,
  rejectCategorySuggestion,
} from "@/lib/category-suggestions/suggestion-write";
import { getDb } from "@/lib/db/client";
import { reportingClass as reportingClassEnum } from "@/lib/db/schema";
import { CategoryIdSchema, CategorySuggestionIdSchema } from "@/lib/ids";
import type { Target } from "@/lib/rules/target";
import { parseTransactionFilters } from "@/lib/transactions/filters";
import {
  parseMoveSelection,
  searchParamValues,
  type SuggestionDecision,
  transactionsSuggestionsDecidedHref,
} from "@/lib/transactions/move-selection";
import { tryWrite } from "@/lib/write-attempt";

// The version is digits (`transactionVersion`); anything else is a stale page.
const ApproveFormSchema = z.object({
  version: z.string().regex(/^\d{1,24}$/).catch("0"),
});

// The target the list showed. A page that sends one sends all three fields,
// so any of them missing or malformed is a target that no longer holds.
const ExpectedTargetSchema = z.object({
  expectedCategoryId: CategoryIdSchema,
  /** Empty for a suggestion without a label. */
  expectedLabel: z.string().transform((label) => (label.trim() === "" ? null : label)),
  expectedReportingClass: z.enum(reportingClassEnum.enumValues),
});

/**
 * The expected target of the form: `undefined` without any of its fields (the
 * details card, which checks no target), the target when all three parse, and
 * null when they are sent but do not make a target.
 */
function readExpectedTarget(formData: FormData): Target | null | undefined {
  const fields = {
    expectedCategoryId: formData.get("expectedCategoryId"),
    expectedLabel: formData.get("expectedLabel"),
    expectedReportingClass: formData.get("expectedReportingClass"),
  };
  if (Object.values(fields).every((value) => value === null)) {
    return undefined;
  }
  const parsed = ExpectedTargetSchema.safeParse(fields);
  if (!parsed.success) {
    return null;
  }
  return {
    categoryId: parsed.data.expectedCategoryId,
    label: parsed.data.expectedLabel,
    reportingClass: parsed.data.expectedReportingClass,
  };
}

function refreshPages(): void {
  revalidatePath("/", "layout");
}

/** Refusals after which the suggestion is no longer what the page shows. */
const OUTDATED_PAGE: ReadonlySet<SuggestionActionProblem> = new Set<SuggestionActionProblem>([
  "not-found",
  "not-pending",
  "stale",
  "target-changed",
  "category-changed",
  "category-not-found",
  "category-not-selectable",
  "label-required",
  "split-not-editable",
  "not-approvable",
]);

function refused(problem: SuggestionActionProblem): SuggestionActionState {
  if (OUTDATED_PAGE.has(problem)) {
    refreshPages();
    return { status: "error", message: suggestionProblemMessage(problem), refreshed: true };
  }
  return suggestionErrorState(problem);
}

/**
 * Approves the suggestion `suggestionId`. Fields: `version`, the version of
 * the transaction the page was shown with, and optionally the target the page
 * showed, `expectedCategoryId`, `expectedLabel` (empty for none) and
 * `expectedReportingClass`, all three or none: a suggestion with another
 * target, or a target that does not parse, is refused as `target-changed`.
 */
export async function approveCategorySuggestionAction(
  suggestionId: string,
  _prev: SuggestionActionState,
  formData: FormData,
): Promise<SuggestionActionState> {
  await verifySession();

  const id = CategorySuggestionIdSchema.safeParse(suggestionId);
  if (!id.success) {
    return refused("not-found");
  }
  const { version } = ApproveFormSchema.parse({ version: formData.get("version") });
  const expected = readExpectedTarget(formData);
  if (expected === null) {
    return refused("target-changed");
  }
  const db = getDb();
  if (!db.ok) {
    return refused("database-not-configured");
  }
  const result = await tryWrite(
    () => approveCategorySuggestion(db.db, { suggestionId: id.data, version, expected }),
    "Approving a suggestion failed:",
  );
  if (result === null) {
    return refused("write-failed");
  }
  if (!result.ok) {
    return refused(result.reason);
  }
  refreshPages();
  return SUGGESTION_APPROVED_STATE;
}

/**
 * Rejects the suggestion `suggestionId`. Bound to the suggestion; the form has
 * no fields, so the state and the form data are not read.
 */
export async function rejectCategorySuggestionAction(
  suggestionId: string,
): Promise<SuggestionActionState> {
  await verifySession();

  const id = CategorySuggestionIdSchema.safeParse(suggestionId);
  if (!id.success) {
    return refused("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return refused("database-not-configured");
  }
  const result = await tryWrite(
    () => rejectCategorySuggestion(db.db, { suggestionId: id.data }),
    "Rejecting a suggestion failed:",
  );
  if (result === null) {
    return refused("write-failed");
  }
  if (!result.ok) {
    return refused(result.reason);
  }
  refreshPages();
  return SUGGESTION_REJECTED_STATE;
}

// A missing field, a file in place of a text field, or a malformed value is
// null, and the action answers with its message.
const BulkFormSchema = z.object({
  /**
   * The query string of the confirmation page: the filters of the list it came
   * from and the selection, read as the page read them.
   */
  query: z.string().catch(""),
  /** The number of transactions with a pending suggestion the page showed. */
  expectedCount: z
    .string()
    .regex(/^\d{1,9}$/)
    .transform(Number)
    .nullable()
    .catch(null),
});

/**
 * Approves or rejects the pending suggestions of the transactions of the
 * confirmation page and goes back to the list, with its filters, saying how
 * many were decided. Fields: `query` (the query string of the page: the
 * filters, and `all=1` or the `id` of each chosen transaction) and
 * `expectedCount`. A set that changed since the page was shown is refused,
 * and the page is refreshed to show the new count.
 */
async function decideSuggestions(
  decision: SuggestionDecision,
  formData: FormData,
): Promise<BulkSuggestionActionState> {
  await verifySession();

  const form = BulkFormSchema.parse({
    query: formData.get("query"),
    expectedCount: formData.get("expectedCount"),
  });
  const params = searchParamValues(new URLSearchParams(form.query));
  const filters = parseTransactionFilters(params);
  const selection = parseMoveSelection(params);
  if (selection === null) {
    return bulkSuggestionErrorState("nothing-selected");
  }
  const db = getDb();
  if (!db.ok) {
    return bulkSuggestionErrorState("database-not-configured");
  }
  if (form.expectedCount === null) {
    return bulkSuggestionErrorState("count-changed");
  }

  const input = { selection, expectedCount: form.expectedCount };
  const result = await tryWrite(
    async (): Promise<{ ok: true; count: number } | { ok: false; problem: BulkSuggestionActionProblem }> => {
      if (decision === "approve") {
        const approved = await approveCategorySuggestions(db.db, input);
        if (approved.ok) {
          return { ok: true, count: approved.approved };
        }
        return {
          ok: false,
          problem: approved.reason === "category-changed" ? approved : approved.reason,
        };
      }
      const rejected = await rejectCategorySuggestions(db.db, input);
      return rejected.ok
        ? { ok: true, count: rejected.rejected }
        : { ok: false, problem: rejected.reason };
    },
    decision === "approve" ? "Approving suggestions failed:" : "Rejecting suggestions failed:",
  );
  if (result === null) {
    return bulkSuggestionErrorState("write-failed");
  }
  if (!result.ok) {
    // The page counts again, so the form shows the set as it is now.
    refreshPages();
    return bulkSuggestionErrorState(result.problem);
  }
  refreshPages();
  redirect(transactionsSuggestionsDecidedHref(filters, { decision, count: result.count }));
}

/** Approves the pending suggestions of the confirmation page, all or none. */
export async function approveCategorySuggestionsAction(
  _prev: BulkSuggestionActionState,
  formData: FormData,
): Promise<BulkSuggestionActionState> {
  return decideSuggestions("approve", formData);
}

/** Rejects the pending suggestions of the confirmation page, all or none. */
export async function rejectCategorySuggestionsAction(
  _prev: BulkSuggestionActionState,
  formData: FormData,
): Promise<BulkSuggestionActionState> {
  return decideSuggestions("reject", formData);
}
