"use server";

// The decisions about a proposal of the chat as Server Actions, for the page
// of a proposal: applying it (every item approved with its suggested class,
// all or none), rejecting it, refreshing a stale one (a new proposal at the
// current versions, which the page then opens) and deleting a stale one (back
// to the list), the last two with a toast that says so (`setRedirectNotice`). Each takes the session first, then the proposal ID bound by
// the form (`action.bind(null, id)`), which comes from the browser and is
// parsed here like the form, then the database, the write of
// `proposal-write.ts`, a Polish message from `proposal-action-state.ts` (for a
// refusal, or an apply or a reject that went through), and after a write
// every page refreshed: the menu counts the open proposals, and
// the totals and states of the transactions change with an apply.
//
// A refusal that means the proposal changed under the page (decided, stale,
// its category changed) refreshes the pages too, so the page shows what the
// proposal is now. A write that fails (the database down, a query error) is
// answered like a refused one, with a message next to the decision; nothing
// is written, because each write runs in one database transaction.

import "server-only";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import {
  type ProposalActionProblem,
  type ProposalActionState,
  proposalErrorState,
  proposalSavedState,
} from "@/lib/chat/proposal-action-state";
import {
  applyProposal,
  deleteProposal,
  refreshProposal,
  rejectProposal,
} from "@/lib/chat/proposal-write";
import { getDb } from "@/lib/db/client";
import { setRedirectNotice } from "@/lib/redirect-notice-server";
import { ChatProposalIdSchema } from "@/lib/ids";
import { tryWrite } from "@/lib/write-attempt";

// The box is sent as "on" when it is ticked; anything else, or nothing, is no.
const ApplyFormSchema = z.object({
  confirmApproved: z
    .literal("on")
    .nullable()
    .catch(null)
    .transform((value) => value === "on"),
});

/** The pages show the open proposals, the states and the totals, so all of them are refreshed. */
function refreshPages(): void {
  revalidatePath("/", "layout");
}

/** Refusals after which the proposal is no longer what the page shows. */
const OUTDATED_PAGE: ReadonlySet<ProposalActionProblem> = new Set<ProposalActionProblem>([
  "not-found",
  "already-decided",
  "changed",
  "category-unavailable",
  "stale",
  "not-stale",
]);

function refused(
  action: "apply" | "reject" | "refresh" | "delete",
  problem: ProposalActionProblem,
): ProposalActionState {
  if (OUTDATED_PAGE.has(problem)) {
    refreshPages();
  }
  return proposalErrorState(action, problem);
}

/**
 * Applies a pending proposal. Field: `confirmApproved` ("on" when the user
 * agreed that approved transactions change too; required when an item was
 * approved when proposed).
 */
export async function applyProposalAction(
  proposalId: string,
  _prev: ProposalActionState,
  formData: FormData,
): Promise<ProposalActionState> {
  await verifySession();

  const { confirmApproved } = ApplyFormSchema.parse({
    confirmApproved: formData.get("confirmApproved"),
  });
  const id = ChatProposalIdSchema.safeParse(proposalId);
  if (!id.success) {
    return proposalErrorState("apply", "not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return proposalErrorState("apply", "database-not-configured");
  }

  const result = await tryWrite(
    () => applyProposal(db.db, id.data, { confirmApproved }),
    "Applying a chat proposal failed:",
  );
  if (result === null) {
    return proposalErrorState("apply", "write-failed");
  }
  if (!result.ok) {
    return refused("apply", result.reason);
  }
  refreshPages();
  return proposalSavedState("apply");
}

/** Rejects a pending proposal, current or stale; no data changes. No fields. */
export async function rejectProposalAction(
  proposalId: string,
): Promise<ProposalActionState> {
  await verifySession();

  const id = ChatProposalIdSchema.safeParse(proposalId);
  if (!id.success) {
    return proposalErrorState("reject", "not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return proposalErrorState("reject", "database-not-configured");
  }

  const result = await tryWrite(
    () => rejectProposal(db.db, id.data),
    "Rejecting a chat proposal failed:",
  );
  if (result === null) {
    return proposalErrorState("reject", "write-failed");
  }
  if (!result.ok) {
    return refused("reject", result.reason);
  }
  refreshPages();
  return proposalSavedState("reject");
}

/**
 * Replaces a proposal that is stale because of its items with a new one at
 * the current versions, and opens the new one. No fields.
 */
export async function refreshProposalAction(
  proposalId: string,
): Promise<ProposalActionState> {
  await verifySession();

  const id = ChatProposalIdSchema.safeParse(proposalId);
  if (!id.success) {
    return proposalErrorState("refresh", "not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return proposalErrorState("refresh", "database-not-configured");
  }

  const result = await tryWrite(
    () => refreshProposal(db.db, id.data),
    "Refreshing a chat proposal failed:",
  );
  if (result === null) {
    return proposalErrorState("refresh", "write-failed");
  }
  if (!result.ok) {
    return refused("refresh", result.reason);
  }
  refreshPages();
  await setRedirectNotice({ kind: "proposal-refreshed" });
  redirect(`/proposals/${result.id}`);
}

/** Deletes a stale proposal and goes back to the list. No fields. */
export async function deleteProposalAction(
  proposalId: string,
): Promise<ProposalActionState> {
  await verifySession();

  const id = ChatProposalIdSchema.safeParse(proposalId);
  if (!id.success) {
    return proposalErrorState("delete", "not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return proposalErrorState("delete", "database-not-configured");
  }

  const result = await tryWrite(
    () => deleteProposal(db.db, id.data),
    "Deleting a chat proposal failed:",
  );
  if (result === null) {
    return proposalErrorState("delete", "write-failed");
  }
  if (!result.ok) {
    return refused("delete", result.reason);
  }
  refreshPages();
  await setRedirectNotice({ kind: "proposal-deleted" });
  redirect("/proposals");
}
