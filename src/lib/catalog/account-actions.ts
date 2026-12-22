"use server";

// The accounts as Server Actions, for the forms of the account pages: adding
// an account, editing one, deleting one nothing points at and merging one into
// another of the same currency. Each takes the
// session first, then the database, the form parsed, the write of
// `account-write.ts` and a Polish message. A write that changed something
// refreshes every page, since an account shows on the month overview, the
// transactions and the history; every outcome but a refusal goes back to the
// list of accounts, with a toast that says what was done
// (`setRedirectNotice`). A merge moves the versions of the transactions of the
// merged account, so it runs the suggestions of categories after its write
// (`suggestForTransactions`), which never changes its outcome.
//
// The ID of the account is bound by the form (`action.bind(null, id)`); like
// every other argument it comes from the browser and is parsed here. Nothing
// from the form is logged.
//
// A write that fails (the database down, a query error) is answered like a
// refused one, with a message next to the form, which keeps what was typed;
// nothing is written, because the write runs in one database transaction.

import "server-only";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import { suggestForTransactions } from "@/lib/category-suggestions/new-transactions";
import {
  type AccountActionState,
  type AccountTypedValues,
  accountErrorState,
} from "@/lib/catalog/account-action-state";
import { mergeAccounts } from "@/lib/catalog/account-merge-write";
import {
  type AccountInput,
  createAccount,
  deleteAccount,
  updateAccount,
} from "@/lib/catalog/account-write";
import {
  type MergeActionState,
  mergeErrorState,
} from "@/lib/catalog/merge-action-state";
import { getAccount } from "@/lib/catalog/queries";
import { type AppDb, getDb } from "@/lib/db/client";
import { accountType, reportingScope } from "@/lib/db/schema";
import { type AccountId, AccountIdSchema, PersonIdSchema } from "@/lib/ids";
import { setRedirectNotice } from "@/lib/redirect-notice-server";
import { tryWrite } from "@/lib/write-attempt";

// A missing field or a file in place of the text is an empty one, which the
// checks below or the write refuse with their message.
const AccountFormSchema = z.object({
  name: z.string().catch(""),
  type: z.string().catch(""),
  currency: z.string().catch(""),
  reportingScope: z.string().catch(""),
  personId: z.string().catch(""),
});

const AccountTypeSchema = z.enum(accountType.enumValues);
const ReportingScopeSchema = z.enum(reportingScope.enumValues);

type ParsedForm =
  | { ok: true; input: AccountInput; typed: AccountTypedValues }
  | { ok: false; state: AccountActionState };

/** The fields of the form, or the error state for a choice that cannot be written. */
function readForm(formData: FormData): ParsedForm {
  const form = AccountFormSchema.parse({
    name: formData.get("name"),
    type: formData.get("type"),
    currency: formData.get("currency"),
    reportingScope: formData.get("reportingScope"),
    personId: formData.get("personId"),
  });
  const typed = { name: form.name, currency: form.currency };
  const type = AccountTypeSchema.safeParse(form.type);
  if (!type.success) {
    return { ok: false, state: accountErrorState("type-invalid", typed) };
  }
  const scope = ReportingScopeSchema.safeParse(form.reportingScope);
  if (!scope.success) {
    return { ok: false, state: accountErrorState("scope-invalid", typed) };
  }
  if (form.personId === "") {
    return { ok: false, state: accountErrorState("person-required", typed) };
  }
  // An ID that is no ID of a person names no person there is.
  const personId = PersonIdSchema.safeParse(form.personId);
  if (!personId.success) {
    return { ok: false, state: accountErrorState("person-not-found", typed) };
  }
  return {
    ok: true,
    input: {
      name: form.name,
      type: type.data,
      currency: form.currency,
      reportingScope: scope.data,
      personId: personId.data,
    },
    typed,
  };
}

const ACCOUNT_WRITE_FAILED = "Writing an account failed:";

/**
 * The name of the account `id` for the toast, read before a write that ends
 * it: null when there is none, "failed" when the read failed.
 */
async function nameForNotice(db: AppDb, id: AccountId): Promise<string | null | "failed"> {
  const found = await tryWrite(
    async () => ({ account: await getAccount(db, id) }),
    ACCOUNT_WRITE_FAILED,
  );
  return found === null ? "failed" : (found.account?.name ?? null);
}

/** An account shows on several pages, so all of them are refreshed. */
function refreshPages(): void {
  revalidatePath("/", "layout");
}

/**
 * Adds an account and goes to the list of accounts. Fields: `name`, `type`,
 * `currency`, `reportingScope`, `personId`. An error sends the typed text back.
 */
export async function createAccountAction(
  _prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  await verifySession();

  const form = readForm(formData);
  if (!form.ok) {
    return form.state;
  }
  const db = getDb();
  if (!db.ok) {
    return accountErrorState("database-not-configured", form.typed);
  }
  const result = await tryWrite(() => createAccount(db.db, form.input), ACCOUNT_WRITE_FAILED);
  if (result === null) {
    return accountErrorState("write-failed", form.typed);
  }
  if (!result.ok) {
    return accountErrorState(result.reason, form.typed);
  }
  refreshPages();
  await setRedirectNotice({ kind: "account-created", name: form.input.name.trim() });
  redirect("/accounts");
}

/**
 * Edits the account `accountId` and goes back to the list of accounts. The
 * fields are those of `createAccountAction`; the very same fields write
 * nothing and go back too.
 */
export async function updateAccountAction(
  accountId: string,
  _prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  await verifySession();

  const form = readForm(formData);
  if (!form.ok) {
    return form.state;
  }
  const id = AccountIdSchema.safeParse(accountId);
  if (!id.success) {
    return accountErrorState("not-found", form.typed);
  }
  const db = getDb();
  if (!db.ok) {
    return accountErrorState("database-not-configured", form.typed);
  }
  const result = await tryWrite(
    () => updateAccount(db.db, { id: id.data, ...form.input }),
    ACCOUNT_WRITE_FAILED,
  );
  if (result === null) {
    return accountErrorState("write-failed", form.typed);
  }
  if (!result.ok) {
    return accountErrorState(result.reason, form.typed);
  }
  if (result.changed) {
    refreshPages();
  }
  await setRedirectNotice(
    result.changed
      ? { kind: "account-saved", name: form.input.name.trim() }
      : { kind: "unchanged" },
  );
  redirect("/accounts");
}

/**
 * Deletes the account `accountId`, when nothing points at it, and goes back to
 * the list. The form has no fields, so the state and the form data are not
 * read.
 */
export async function deleteAccountAction(accountId: string): Promise<AccountActionState> {
  await verifySession();

  const id = AccountIdSchema.safeParse(accountId);
  if (!id.success) {
    return accountErrorState("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return accountErrorState("database-not-configured");
  }
  const name = await nameForNotice(db.db, id.data);
  if (name === "failed") {
    return accountErrorState("write-failed");
  }
  if (name === null) {
    return accountErrorState("not-found");
  }
  const result = await tryWrite(() => deleteAccount(db.db, { id: id.data }), ACCOUNT_WRITE_FAILED);
  if (result === null) {
    return accountErrorState("write-failed");
  }
  if (!result.ok) {
    return accountErrorState(result.reason);
  }
  refreshPages();
  await setRedirectNotice({ kind: "account-deleted", name });
  redirect("/accounts");
}

/** A number of the preview as the form sends it; null for anything else. */
const CountSchema = z
  .string()
  .regex(/^\d{1,9}$/)
  .transform(Number)
  .nullable()
  .catch(null);

// A missing field, a file in place of a text field, or a malformed value is
// null, and the action answers with its message.
const MergeFormSchema = z.object({
  targetId: AccountIdSchema.nullable().catch(null),
  transactions: CountSchema,
  approved: CountSchema,
  scopeChanges: CountSchema,
  approvedScopeChanges: CountSchema,
  personChanges: CountSchema,
  openingBalancesSummed: CountSchema,
  openingBalancesDropped: CountSchema,
  fixedPlanTerms: CountSchema,
  classificationRules: CountSchema,
});

/**
 * Merges the account `accountId` into the account the form names and goes to
 * the list of accounts, where it is gone. Fields: `targetId` and the numbers
 * of the preview the page showed (`transactions`, `approved`, `scopeChanges`,
 * `approvedScopeChanges`, `personChanges`, `openingBalancesSummed`,
 * `openingBalancesDropped`, `fixedPlanTerms`, `classificationRules`); the write refuses when they no longer hold.
 */
export async function mergeAccountsAction(
  accountId: string,
  _prev: MergeActionState,
  formData: FormData,
): Promise<MergeActionState> {
  await verifySession();

  const form = MergeFormSchema.parse({
    targetId: formData.get("targetId"),
    transactions: formData.get("transactions"),
    approved: formData.get("approved"),
    scopeChanges: formData.get("scopeChanges"),
    approvedScopeChanges: formData.get("approvedScopeChanges"),
    personChanges: formData.get("personChanges"),
    openingBalancesSummed: formData.get("openingBalancesSummed"),
    openingBalancesDropped: formData.get("openingBalancesDropped"),
    fixedPlanTerms: formData.get("fixedPlanTerms"),
    classificationRules: formData.get("classificationRules"),
  });
  const sourceId = AccountIdSchema.safeParse(accountId);
  if (!sourceId.success) {
    return mergeErrorState("not-found");
  }
  const { targetId, ...counts } = form;
  if (targetId === null) {
    return mergeErrorState("target-missing");
  }
  const {
    transactions,
    approved,
    scopeChanges,
    approvedScopeChanges,
    personChanges,
    openingBalancesSummed,
    openingBalancesDropped,
    fixedPlanTerms,
    classificationRules,
  } = counts;
  if (
    transactions === null ||
    approved === null ||
    scopeChanges === null ||
    approvedScopeChanges === null ||
    personChanges === null ||
    openingBalancesSummed === null ||
    openingBalancesDropped === null ||
    fixedPlanTerms === null ||
    classificationRules === null
  ) {
    return mergeErrorState("count-changed");
  }
  const db = getDb();
  if (!db.ok) {
    return mergeErrorState("database-not-configured");
  }
  const [sourceName, targetName] = await Promise.all([
    nameForNotice(db.db, sourceId.data),
    nameForNotice(db.db, targetId),
  ]);
  if (sourceName === "failed" || targetName === "failed") {
    return mergeErrorState("write-failed");
  }
  if (sourceName === null || targetName === null) {
    return mergeErrorState("not-found");
  }
  const expected = {
    transactions,
    approved,
    scopeChanges,
    approvedScopeChanges,
    personChanges,
    openingBalancesSummed,
    openingBalancesDropped,
    fixedPlanTerms,
    classificationRules,
  };
  const result = await tryWrite(
    () => mergeAccounts(db.db, { sourceId: sourceId.data, targetId, expected }),
    "Merging accounts failed:",
  );
  if (result === null) {
    return mergeErrorState("write-failed");
  }
  if (!result.ok) {
    if (result.reason === "count-changed") {
      // The page counts again, so the preview shows the new numbers.
      refreshPages();
    }
    return mergeErrorState(result.reason);
  }
  if (result.transactions > 0) {
    await suggestForTransactions(db.db, "all", "account_merge");
  }
  refreshPages();
  await setRedirectNotice({ kind: "accounts-merged", source: sourceName, target: targetName });
  redirect("/accounts");
}
