"use server";

// The approval of a transaction's classification as Server Actions, for the
// form of the details page: approving a category for the whole amount,
// approving the existing parts as they are, saving and approving a split, and
// withdrawing the approval of an approved transaction (its parts kept); and
// the settings of a transaction (its person, reporting scope and comment).
// Each takes the session first, then the database, the form parsed, the write
// of `classification-write.ts` or `settings-write.ts`, a Polish message, and
// after a write that changed something every page refreshed. They never navigate, so the
// address of the details, with the filters of the list it came from, stays.
//
// The ID of the transaction is bound by the form (`action.bind(null, id)`);
// like every other argument it comes from the browser and is parsed here.
// Nothing from the form is logged.
//
// A write that fails (the database down, a query error) is answered like a
// refused one, with a message next to the form, which keeps what was chosen
// and typed, instead of the error page of the signed-in pages; nothing is
// written, because the write runs in one database transaction.

import "server-only";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import {
  reportingClass as reportingClassEnum,
  reportingScope as reportingScopeEnum,
} from "@/lib/db/schema";
import { CategoryIdSchema, PersonIdSchema, TransactionIdSchema } from "@/lib/ids";
import {
  type ApprovalActionState,
  approvalErrorState,
  approvalSavedState,
  approvalUnchangedState,
  withdrawalSavedState,
} from "@/lib/transactions/approval-action-state";
import {
  approveCategory,
  approveParts,
  saveSplit,
  withdrawApproval,
} from "@/lib/transactions/classification-write";
import {
  type SplitActionState,
  splitErrorState,
  splitProblemsState,
  splitSavedState,
} from "@/lib/transactions/split-action-state";
import {
  type SettingsActionState,
  settingsErrorState,
  settingsSavedState,
} from "@/lib/transactions/settings-action-state";
import { AS_ACCOUNT, updateTransactionSettings } from "@/lib/transactions/settings-write";
import { readSplitForm } from "@/lib/transactions/split-form";
import { tryWrite } from "@/lib/write-attempt";

// A missing field, a file in place of a text field, or a malformed value is
// null (the label: empty), and the action answers with its message.
const ApprovalFormSchema = z.object({
  /** The version the form was shown with: digits only. */
  version: z.string().regex(/^\d+$/).nullable().catch(null),
  categoryId: CategoryIdSchema.nullable().catch(null),
  label: z.string().catch(""),
  /** A value of the enum, never turned into `standard` when it is not one. */
  reportingClass: z.enum(reportingClassEnum.enumValues).nullable().catch(null),
});

function readApprovalForm(formData: FormData): z.infer<typeof ApprovalFormSchema> {
  return ApprovalFormSchema.parse({
    version: formData.get("version"),
    categoryId: formData.get("categoryId"),
    label: formData.get("label"),
    reportingClass: formData.get("reportingClass"),
  });
}

const APPROVAL_FAILED = "Approving a classification failed:";

/** Every page shows the state or the totals, so all of them are refreshed. */
function refreshPages(): void {
  revalidatePath("/", "layout");
}

/**
 * Puts the whole amount of a transaction with at most one part in the chosen
 * category and approves it. Fields: `version`, `categoryId`, `label` (needed
 * for a labeled category), `reportingClass` (a value of the enum, else the
 * action refuses at that field). An error sends the typed label back.
 * Approving the category, label and class the transaction already has changes
 * nothing, so it answers "no change" and refreshes no page.
 */
export async function approveCategoryAction(
  transactionId: string,
  _prev: ApprovalActionState,
  formData: FormData,
): Promise<ApprovalActionState> {
  await verifySession();

  const { version, categoryId, label, reportingClass } = readApprovalForm(formData);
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
  if (reportingClass === null) {
    return approvalErrorState("approve-category", "reporting-class-missing", label);
  }

  const result = await tryWrite(
    () =>
      approveCategory(db.db, {
        transactionId: id.data,
        version,
        categoryId,
        label,
        reportingClass,
      }),
    APPROVAL_FAILED,
  );
  if (result === null) {
    return approvalErrorState("approve-category", "write-failed", label);
  }
  if (!result.ok) {
    return approvalErrorState("approve-category", result.reason, label);
  }
  if (!result.changed) {
    return approvalUnchangedState();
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

  const result = await tryWrite(
    () => approveParts(db.db, { transactionId: id.data, version }),
    APPROVAL_FAILED,
  );
  if (result === null) {
    return approvalErrorState("approve-parts", "write-failed");
  }
  if (!result.ok) {
    return approvalErrorState("approve-parts", result.reason);
  }
  refreshPages();
  return approvalSavedState();
}

/**
 * Withdraws the approval of an approved transaction and keeps its parts, so
 * it needs review again with its classification as the suggestion. Field:
 * `version`.
 */
export async function withdrawApprovalAction(
  transactionId: string,
  _prev: ApprovalActionState,
  formData: FormData,
): Promise<ApprovalActionState> {
  await verifySession();

  const { version } = readApprovalForm(formData);
  const id = TransactionIdSchema.safeParse(transactionId);
  if (!id.success) {
    return approvalErrorState("withdraw-approval", "not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return approvalErrorState("withdraw-approval", "database-not-configured");
  }
  if (version === null) {
    return approvalErrorState("withdraw-approval", "stale");
  }

  const result = await tryWrite(
    () => withdrawApproval(db.db, { transactionId: id.data, version }),
    "Withdrawing an approval failed:",
  );
  if (result === null) {
    return approvalErrorState("withdraw-approval", "write-failed");
  }
  if (!result.ok) {
    return approvalErrorState("withdraw-approval", result.reason);
  }
  refreshPages();
  return withdrawalSavedState();
}

/**
 * Replaces the parts of a transaction with the parts of the split editor and
 * approves them. Fields: `version` and, for each part from index 0 on,
 * `parts.<i>.categoryId`, `parts.<i>.amount` (as typed, without a sign),
 * `parts.<i>.label` (for a labeled category) and `parts.<i>.reportingClass`.
 * A form the editor could not have sent (`readSplitForm`) is refused as a
 * whole; a split the rule refuses gives each problem at its part and field.
 * The very same parts change nothing, so they answer "no change" and refresh
 * no page; the same classification in other parts is written and refreshes
 * them.
 */
export async function saveSplitAction(
  transactionId: string,
  _prev: SplitActionState,
  formData: FormData,
): Promise<SplitActionState> {
  await verifySession();

  const { version, parts } = readSplitForm(formData);
  const id = TransactionIdSchema.safeParse(transactionId);
  if (!id.success) {
    return splitErrorState("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return splitErrorState("database-not-configured");
  }
  if (version === null) {
    return splitErrorState("stale");
  }
  if (parts === null) {
    return splitErrorState("form-invalid");
  }

  const result = await tryWrite(
    () => saveSplit(db.db, { transactionId: id.data, version, parts }),
    "Saving a split failed:",
  );
  if (result === null) {
    return splitErrorState("write-failed");
  }
  if (!result.ok) {
    return result.reason === "invalid-split"
      ? splitProblemsState(result.problems, result.currency)
      : splitErrorState(result.reason);
  }
  if (result.outcome !== "unchanged") {
    refreshPages();
  }
  return splitSavedState(result.outcome);
}

// A missing field, a file in place of a text field, or a malformed value is
// null (the comment: empty), and the action answers with its message.
const SettingsFormSchema = z.object({
  /** The version the form was shown with: digits only. */
  version: z.string().regex(/^\d+$/).nullable().catch(null),
  /** A person, or the person of the account. */
  personOverrideId: z.union([z.literal(AS_ACCOUNT), PersonIdSchema]).nullable().catch(null),
  /** A reporting scope, or the scope of the account. */
  scopeOverride: z
    .union([z.literal(AS_ACCOUNT), z.enum(reportingScopeEnum.enumValues)])
    .nullable()
    .catch(null),
  comment: z.string().catch(""),
});

/**
 * Saves the person, the reporting scope and the comment of a transaction.
 * Fields: `version`, `personOverrideId` (a person, or `account` for the
 * person of the account), `scopeOverride` (a scope, or `account`) and
 * `comment` (empty for none). An error sends the typed comment back. A save
 * that changes nothing answers "no change" and refreshes no page.
 */
export async function updateTransactionSettingsAction(
  transactionId: string,
  _prev: SettingsActionState,
  formData: FormData,
): Promise<SettingsActionState> {
  await verifySession();

  const { version, personOverrideId, scopeOverride, comment } = SettingsFormSchema.parse({
    version: formData.get("version"),
    personOverrideId: formData.get("personOverrideId"),
    scopeOverride: formData.get("scopeOverride"),
    comment: formData.get("comment"),
  });
  const id = TransactionIdSchema.safeParse(transactionId);
  if (!id.success) {
    return settingsErrorState("not-found", comment);
  }
  const db = getDb();
  if (!db.ok) {
    return settingsErrorState("database-not-configured", comment);
  }
  if (version === null) {
    return settingsErrorState("stale", comment);
  }
  if (personOverrideId === null) {
    return settingsErrorState("person-missing", comment);
  }
  if (scopeOverride === null) {
    return settingsErrorState("scope-missing", comment);
  }

  const result = await tryWrite(
    () =>
      updateTransactionSettings(db.db, {
        transactionId: id.data,
        version,
        personOverrideId,
        scopeOverride,
        comment,
      }),
    "Saving the settings of a transaction failed:",
  );
  if (result === null) {
    return settingsErrorState("write-failed", comment);
  }
  if (!result.ok) {
    return settingsErrorState(result.reason, comment);
  }
  if (!result.unchanged) {
    refreshPages();
  }
  return settingsSavedState(result.unchanged);
}
