"use server";

// The approval of a transaction's classification as Server Actions, for the
// form of the details page: the session first, the database, the form parsed,
// the write of `classification-write.ts`, a Polish message, and after a write
// every page refreshed. They never navigate, so the address of the details,
// with the filters of the list it came from, stays.
//
// The ID of the transaction is bound by the form (`action.bind(null, id)`);
// like every other argument it comes from the browser and is parsed here.
// Nothing from the form is logged.

import "server-only";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { CategoryIdSchema, TransactionIdSchema } from "@/lib/ids";
import {
  type ApprovalActionState,
  approvalErrorState,
  approvalSavedState,
} from "@/lib/transactions/approval-action-state";
import { approveCategory, approveParts } from "@/lib/transactions/classification-write";

// A missing field, a file in place of a text field, or a malformed value is
// null (the label: empty), and the action answers with its message.
const ApprovalFormSchema = z.object({
  /** The version the form was shown with: digits only. */
  version: z.string().regex(/^\d+$/).nullable().catch(null),
  categoryId: CategoryIdSchema.nullable().catch(null),
  label: z.string().catch(""),
});

function readApprovalForm(formData: FormData): z.infer<typeof ApprovalFormSchema> {
  return ApprovalFormSchema.parse({
    version: formData.get("version"),
    categoryId: formData.get("categoryId"),
    label: formData.get("label"),
  });
}

/** Every page shows the state or the totals, so all of them are refreshed. */
function refreshPages(): void {
  revalidatePath("/", "layout");
}

/**
 * Puts the whole amount of a transaction with at most one part in the chosen
 * category and approves it. Fields: `version`, `categoryId`, `label` (needed
 * for a labeled category). An error sends the typed label back.
 */
export async function approveCategoryAction(
  transactionId: string,
  _prev: ApprovalActionState,
  formData: FormData,
): Promise<ApprovalActionState> {
  await verifySession();

  const { version, categoryId, label } = readApprovalForm(formData);
  const id = TransactionIdSchema.safeParse(transactionId);
  if (!id.success) {
    return approvalErrorState("approve-category", "not-found", label);
  }
  const db = getDb();
  if (!db.ok) {
    return approvalErrorState("approve-category", "database-not-configured", label);
  }
  // A form without its version cannot be compared with the transaction.
  if (version === null) {
    return approvalErrorState("approve-category", "stale", label);
  }
  if (categoryId === null) {
    return approvalErrorState("approve-category", "category-missing", label);
  }

  const result = await approveCategory(db.db, {
    transactionId: id.data,
    version,
    categoryId,
    label,
  });
  if (!result.ok) {
    return approvalErrorState("approve-category", result.reason, label);
  }
  refreshPages();
  return approvalSavedState();
}

/**
 * Approves the existing parts of a transaction that needs review without a
 * change. Field: `version`.
 */
export async function approvePartsAction(
  transactionId: string,
  _prev: ApprovalActionState,
  formData: FormData,
): Promise<ApprovalActionState> {
  await verifySession();

  const { version } = readApprovalForm(formData);
  const id = TransactionIdSchema.safeParse(transactionId);
  if (!id.success) {
    return approvalErrorState("approve-parts", "not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return approvalErrorState("approve-parts", "database-not-configured");
  }
  if (version === null) {
    return approvalErrorState("approve-parts", "stale");
  }

  const result = await approveParts(db.db, { transactionId: id.data, version });
  if (!result.ok) {
    return approvalErrorState("approve-parts", result.reason);
  }
  refreshPages();
  return approvalSavedState();
}
