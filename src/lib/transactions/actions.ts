"use server";

// The approval of a transaction's classification as Server Actions, for the
// form of the details page: approving a category for the whole amount,
// approving the existing parts as they are, saving and approving a split, and
// withdrawing the approval of an approved transaction (its parts kept); the
// settings of a transaction (its account, person, reporting scope and
// comment, and the date, direction, amount and description of one added by
// hand); the move of transactions chosen on the list to another account; and
// adding a transaction by hand and deleting one added so. Each takes the
// session first, then the database, the form parsed, the write of
// `classification-write.ts`, `settings-write.ts`, `account-move-write.ts` or
// `manual-write.ts`, a Polish message, and after a write that changed
// something every page refreshed. Those of the details never navigate, so the
// address of the details, with the filters of the list it came from, stays;
// the move goes back to the list it came from, a transaction added goes to its
// details and a deleted one to the list, each with a toast that says what was
// done (`setRedirectNotice`).
//
// A write that adds a transaction without a category or moves the version of
// one (its settings, a move to another account) runs the suggestions of
// categories for those transactions after it (`suggestForTransactions`), so
// a suggestion stays current; that run never changes the outcome of the write.
// A transaction added without a category is then sent to the local model,
// asked after the response (`startModelSuggestions`), unless that run failed.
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
import { redirect } from "next/navigation";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import { startModelSuggestions } from "@/lib/category-suggestions/model-after";
import {
  suggestForTransactions,
  suggestionsFailed,
} from "@/lib/category-suggestions/new-transactions";
import { getAccount } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import {
  reportingClass as reportingClassEnum,
  reportingScope as reportingScopeEnum,
} from "@/lib/db/schema";
import {
  AccountIdSchema,
  CategoryIdSchema,
  PersonIdSchema,
  TransactionIdSchema,
} from "@/lib/ids";
import { moveTransactionsToAccount } from "@/lib/transactions/account-move-write";
import {
  type DeleteTransactionActionState,
  deleteTransactionErrorState,
  type NewTransactionActionState,
  newTransactionErrorState,
} from "@/lib/transactions/manual-action-state";
import { MANUAL_DIRECTIONS, type ManualFieldsInput } from "@/lib/transactions/manual-fields";
import {
  createManualTransaction,
  deleteManualTransaction,
} from "@/lib/transactions/manual-write";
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
import { parseTransactionFilters } from "@/lib/transactions/filters";
import { type MoveActionState, moveErrorState } from "@/lib/transactions/move-action-state";
import {
  parseMoveSelection,
  searchParamValues,
  transactionsMovedHref,
} from "@/lib/transactions/move-selection";
import { AS_ACCOUNT, updateTransactionSettings } from "@/lib/transactions/settings-write";
import { readSplitForm } from "@/lib/transactions/split-form";
import { setRedirectNotice } from "@/lib/redirect-notice-server";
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
  /** The account of the transaction, the one it has or another to move it to. */
  accountId: AccountIdSchema.nullable().catch(null),
  /** A person, or the person of the account. */
  personOverrideId: z.union([z.literal(AS_ACCOUNT), PersonIdSchema]).nullable().catch(null),
  /** A reporting scope, or the scope of the account. */
  scopeOverride: z
    .union([z.literal(AS_ACCOUNT), z.enum(reportingScopeEnum.enumValues)])
    .nullable()
    .catch(null),
  comment: z.string().catch(""),
  /** `1` when the form has the fields of a transaction added by hand. */
  manual: z.literal("1").nullable().catch(null),
});

// The fields of a transaction added by hand, in its settings and in the form
// that adds one. A missing text field, or a file in its place, is empty, and
// the write refuses it with its message; a direction that is none of the two
// is null.
const ManualFieldsFormSchema = z.object({
  bookingDate: z.string().catch(""),
  direction: z.enum(MANUAL_DIRECTIONS).nullable().catch(null),
  amount: z.string().catch(""),
  description: z.string().catch(""),
});

function readManualFieldsForm(formData: FormData): z.infer<typeof ManualFieldsFormSchema> {
  return ManualFieldsFormSchema.parse({
    bookingDate: formData.get("bookingDate"),
    direction: formData.get("direction"),
    amount: formData.get("amount"),
    description: formData.get("description"),
  });
}

/**
 * Saves the account, the person, the reporting scope and the comment of a
 * transaction. Fields: `version`, `accountId` (an account of the currency of
 * the transaction), `personOverrideId` (a person, or `account` for the person
 * of the account), `scopeOverride` (a scope, or `account`) and `comment`
 * (empty for none); for a transaction added by hand also `manual` (`1`),
 * `bookingDate` (`YYYY-MM-DD`), `direction` (`expense` or `income`), `amount`
 * (without a sign) and `description`. An error sends the typed texts back. A
 * save that changes nothing answers "no change" and refreshes no page.
 */
export async function updateTransactionSettingsAction(
  transactionId: string,
  _prev: SettingsActionState,
  formData: FormData,
): Promise<SettingsActionState> {
  await verifySession();

  const { version, accountId, personOverrideId, scopeOverride, comment, manual } =
    SettingsFormSchema.parse({
      version: formData.get("version"),
      accountId: formData.get("accountId"),
      personOverrideId: formData.get("personOverrideId"),
      scopeOverride: formData.get("scopeOverride"),
      comment: formData.get("comment"),
      manual: formData.get("manual"),
    });
  const fields = manual === null ? null : readManualFieldsForm(formData);
  const typed = fields === null ? undefined : { values: fields };
  const error = (problem: Parameters<typeof settingsErrorState>[0], currency?: string) =>
    settingsErrorState(problem, comment, typed === undefined ? undefined : { ...typed, currency });

  const id = TransactionIdSchema.safeParse(transactionId);
  if (!id.success) {
    return error("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return error("database-not-configured");
  }
  if (version === null) {
    return error("stale");
  }
  if (accountId === null) {
    return error("account-missing");
  }
  if (personOverrideId === null) {
    return error("person-missing");
  }
  if (scopeOverride === null) {
    return error("scope-missing");
  }
  if (fields !== null && fields.direction === null) {
    return error("direction-missing");
  }
  const manualInput: ManualFieldsInput | undefined =
    fields === null || fields.direction === null
      ? undefined
      : { ...fields, direction: fields.direction };

  const result = await tryWrite(
    () =>
      updateTransactionSettings(db.db, {
        transactionId: id.data,
        version,
        accountId,
        personOverrideId,
        scopeOverride,
        comment,
        manual: manualInput,
      }),
    "Saving the settings of a transaction failed:",
  );
  if (result === null) {
    return error("write-failed");
  }
  if (!result.ok) {
    return error(result.reason, result.currency);
  }
  if (!result.unchanged) {
    await suggestForTransactions(db.db, [id.data], "settings");
    refreshPages();
  }
  return settingsSavedState(result.unchanged);
}

// A missing field, a file in place of a text field, or a malformed value is
// null, and the action answers with its message.
const MoveFormSchema = z.object({
  /**
   * The query string of the confirmation page: the filters of the list it came
   * from and the selection, read as the page read them.
   */
  query: z.string().catch(""),
  /** The number of transactions the page showed. */
  expectedCount: z
    .string()
    .regex(/^\d{1,9}$/)
    .transform(Number)
    .nullable()
    .catch(null),
  targetAccountId: AccountIdSchema.nullable().catch(null),
});

/**
 * Moves the transactions of the confirmation page to the chosen account and
 * goes back to the list, with its filters, where a toast says how many were
 * moved. Fields:
 * `query` (the query string of the page: the filters, and `all=1` or the `id`
 * of each chosen transaction), `expectedCount` and `targetAccountId`. A set
 * that changed since the page was shown is refused, and the page is refreshed
 * to show the new count.
 */
export async function moveTransactionsAction(
  _prev: MoveActionState,
  formData: FormData,
): Promise<MoveActionState> {
  await verifySession();

  const form = MoveFormSchema.parse({
    query: formData.get("query"),
    expectedCount: formData.get("expectedCount"),
    targetAccountId: formData.get("targetAccountId"),
  });
  const params = searchParamValues(new URLSearchParams(form.query));
  const filters = parseTransactionFilters(params);
  const selection = parseMoveSelection(params);
  if (selection === null) {
    return moveErrorState("nothing-selected");
  }
  const db = getDb();
  if (!db.ok) {
    return moveErrorState("database-not-configured");
  }
  if (form.targetAccountId === null) {
    return moveErrorState("account-missing");
  }
  if (form.expectedCount === null) {
    return moveErrorState("count-changed");
  }

  const targetAccountId = form.targetAccountId;
  const expectedCount = form.expectedCount;
  const result = await tryWrite(
    () => moveTransactionsToAccount(db.db, { selection, targetAccountId, expectedCount }),
    "Moving transactions to another account failed:",
  );
  if (result === null) {
    return moveErrorState("write-failed");
  }
  if (!result.ok) {
    if (result.reason === "count-changed") {
      // The page counts again, so the form shows the new number.
      refreshPages();
    }
    return moveErrorState(result.reason);
  }
  if (result.moved > 0) {
    await suggestForTransactions(db.db, result.movedIds, "account_move");
    refreshPages();
  }
  // The name of the account for the toast; a read that fails only leaves it out.
  const target = await tryWrite(
    () => getAccount(db.db, targetAccountId),
    "Reading the account of a move failed:",
  );
  await setRedirectNotice({
    kind: "transactions-moved",
    moved: result.moved,
    alreadyThere: result.alreadyThere,
    accountName: target?.name ?? null,
  });
  redirect(transactionsMovedHref(filters));
}

// A missing field, a file in place of a text field, or a malformed choice is
// null (a text: empty), and the action answers with its message.
const NewTransactionFormSchema = z.object({
  accountId: AccountIdSchema.nullable().catch(null),
  comment: z.string().catch(""),
  /** Empty for a transaction added without a category. */
  categoryId: z.string().catch(""),
  label: z.string().catch(""),
  reportingClass: z.enum(reportingClassEnum.enumValues).nullable().catch(null),
});

/**
 * Adds a transaction by hand and goes to its details. Fields: `accountId`,
 * `bookingDate` (`YYYY-MM-DD`), `direction` (`expense` or `income`), `amount`
 * (without a sign), `description`, `comment`, and for a category, which is
 * optional, `categoryId`, `label` (for a labeled one) and `reportingClass`.
 * An error sends the typed texts back.
 */
export async function createManualTransactionAction(
  _prev: NewTransactionActionState,
  formData: FormData,
): Promise<NewTransactionActionState> {
  await verifySession();

  const fields = readManualFieldsForm(formData);
  const form = NewTransactionFormSchema.parse({
    accountId: formData.get("accountId"),
    comment: formData.get("comment"),
    categoryId: formData.get("categoryId"),
    label: formData.get("label"),
    reportingClass: formData.get("reportingClass"),
  });
  const typed = {
    bookingDate: fields.bookingDate,
    amount: fields.amount,
    description: fields.description,
    comment: form.comment,
    label: form.label,
  };
  const db = getDb();
  if (!db.ok) {
    return newTransactionErrorState("database-not-configured", typed);
  }
  if (form.accountId === null) {
    return newTransactionErrorState("account-missing", typed);
  }
  if (fields.direction === null) {
    return newTransactionErrorState("direction-missing", typed);
  }
  let category = null;
  if (form.categoryId !== "") {
    // An ID that is no ID of a category names no category there is.
    const categoryId = CategoryIdSchema.safeParse(form.categoryId);
    if (!categoryId.success) {
      return newTransactionErrorState("category-not-found", typed);
    }
    if (form.reportingClass === null) {
      return newTransactionErrorState("reporting-class-missing", typed);
    }
    category = {
      categoryId: categoryId.data,
      label: form.label,
      reportingClass: form.reportingClass,
    };
  }

  const input = {
    ...fields,
    direction: fields.direction,
    accountId: form.accountId,
    comment: form.comment,
    category,
  };
  const result = await tryWrite(
    () => createManualTransaction(db.db, input),
    "Adding a transaction by hand failed:",
  );
  if (result === null) {
    return newTransactionErrorState("write-failed", typed);
  }
  if (!result.ok) {
    return newTransactionErrorState(result.reason, typed, result.currency);
  }
  if (category === null) {
    const suggestions = await suggestForTransactions(db.db, [result.id], "manual_entry");
    // Without a suggestion now, the local model is asked after the response.
    if (!suggestionsFailed(suggestions)) {
      await startModelSuggestions(db.db, [result.id], 1);
    }
  }
  refreshPages();
  await setRedirectNotice({ kind: "transaction-created" });
  redirect(`/transactions/${result.id}`);
}

/**
 * Deletes a transaction added by hand and goes to the list of transactions.
 * Field: `version`.
 */
export async function deleteManualTransactionAction(
  transactionId: string,
  _prev: DeleteTransactionActionState,
  formData: FormData,
): Promise<DeleteTransactionActionState> {
  await verifySession();

  const { version } = readApprovalForm(formData);
  const id = TransactionIdSchema.safeParse(transactionId);
  if (!id.success) {
    return deleteTransactionErrorState("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return deleteTransactionErrorState("database-not-configured");
  }
  if (version === null) {
    return deleteTransactionErrorState("stale");
  }

  const result = await tryWrite(
    () => deleteManualTransaction(db.db, { transactionId: id.data, version }),
    "Deleting a transaction failed:",
  );
  if (result === null) {
    return deleteTransactionErrorState("write-failed");
  }
  if (!result.ok) {
    return deleteTransactionErrorState(result.reason);
  }
  refreshPages();
  await setRedirectNotice({ kind: "transaction-deleted" });
  redirect("/transactions");
}
