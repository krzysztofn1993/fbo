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

import "server-only";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import {
  type SuggestionActionProblem,
  type SuggestionActionState,
  SUGGESTION_APPROVED_STATE,
  SUGGESTION_REJECTED_STATE,
  suggestionErrorState,
} from "@/lib/category-suggestions/suggestion-action-state";
import {
  approveCategorySuggestion,
  rejectCategorySuggestion,
} from "@/lib/category-suggestions/suggestion-write";
import { getDb } from "@/lib/db/client";
import { CategorySuggestionIdSchema } from "@/lib/ids";
import { tryWrite } from "@/lib/write-attempt";

// The version is digits (`transactionVersion`); anything else is a stale page.
const ApproveFormSchema = z.object({
  version: z.string().regex(/^\d{1,24}$/).catch("0"),
});

function refreshPages(): void {
  revalidatePath("/", "layout");
}

/** Refusals after which the suggestion is no longer what the page shows. */
const OUTDATED_PAGE: ReadonlySet<SuggestionActionProblem> = new Set<SuggestionActionProblem>([
  "not-found",
  "not-pending",
  "stale",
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
  }
  return suggestionErrorState(problem);
}

/**
 * Approves the suggestion `suggestionId`. Field: `version`, the version of
 * the transaction the page was shown with.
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
  const db = getDb();
  if (!db.ok) {
    return refused("database-not-configured");
  }
  const result = await tryWrite(
    () => approveCategorySuggestion(db.db, { suggestionId: id.data, version }),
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
