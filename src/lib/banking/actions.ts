"use server";

// The connections to banks as Server Actions: the start of a connection to a
// bank chosen from the list of the intermediary, which sends the browser to
// the bank, a new sign-in for a connection whose consent ends soon or ended
// ("Połącz ponownie"), which does the same for that connection, the save of what was chosen for the accounts of the bank of a
// connection, a download started with "Pobierz teraz", a decision about a
// transaction of a bank that waits for one, and the removal of a connection,
// which goes to the page of banks with a toast (`setRedirectNotice`). Each takes the session first, then
// the database, the form parsed with Zod, the function of `authorization.ts`,
// the write of `account-mapping-write.ts` or `held-record-write.ts`, the
// download of `sync.ts` or the removal of a connection of `disconnect.ts`, and
// a state from `action-state.ts`. A download that went through and a decision
// that added or changed a transaction run the suggestions of categories after
// their write (`suggestForTransactions`), which never changes its outcome;
// unless that run failed, the new transactions of a download (at most
// `MODEL_NOW_LIMIT`) and one added by "Dodaj" then go to the local model,
// asked after the response (`startModelSuggestions`).
//
// The ID of the connection is bound by the form (`action.bind(null, id)`);
// like every other argument it comes from the browser and is parsed here.
// Nothing from the form, and nothing the intermediary answered, is logged:
// a failure of the intermediary only by its kind and code.

import "server-only";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import {
  AccountIdSchema,
  type BankConnectionAccountId,
  BankConnectionAccountIdSchema,
  BankConnectionIdSchema,
  BankHeldRecordIdSchema,
} from "@/lib/ids";
import { startModelSuggestions } from "@/lib/category-suggestions/model-after";
import { MODEL_NOW_LIMIT } from "@/lib/category-suggestions/model-now";
import {
  suggestForTransactions,
  suggestionsFailed,
} from "@/lib/category-suggestions/new-transactions";
import { BANK_HELD_DECISIONS, type BankHeldDecision } from "@/lib/history/entries";
import { tryWrite } from "@/lib/write-attempt";
import { assignBankAccounts, type BankAccountChoice } from "@/lib/banking/account-mapping-write";
import {
  type ConnectActionState,
  connectErrorState,
  type DisconnectActionState,
  disconnectErrorState,
  type HeldDecisionActionState,
  heldDecidedState,
  heldDecisionErrorState,
  type MappingActionState,
  mappingErrorState,
  mappingSavedState,
  type MappingTypedValue,
  type SyncActionState,
  syncErrorState,
  syncResultState,
} from "@/lib/banking/action-state";
import { BANK_LIST_COUNTRY, startAuthorization, type StartAuthorizationResult } from "@/lib/banking/authorization";
import { configuredBankProvider } from "@/lib/banking/configured-provider";
import { disconnectBank } from "@/lib/banking/disconnect";
import { resolveHeldRecord } from "@/lib/banking/held-record-write";
import { BankProviderError } from "@/lib/banking/provider-errors";
import { psuHeadersFrom } from "@/lib/banking/psu-headers";
import {
  accountName,
  connectionBank,
  connectionRequiredPsuHeaders,
} from "@/lib/banking/queries";
import { nextSyncSlot } from "@/lib/banking/schedule";
import { syncConnection } from "@/lib/banking/sync";
import { noticeName } from "@/lib/redirect-notice";
import { setRedirectNotice } from "@/lib/redirect-notice-server";

/** The name of a bank as the list of the intermediary gives it. */
const BankNameSchema = z.string().trim().min(1).max(200);

/**
 * Starts a connection to the bank chosen in the field `bank` (a name from the
 * list of the intermediary) and sends the browser to the bank. A bank that is
 * already connected, or no longer listed, is refused with a message.
 */
export async function startBankConnection(
  _prev: ConnectActionState,
  formData: FormData,
): Promise<ConnectActionState> {
  await verifySession();

  const bank = BankNameSchema.safeParse(formData.get("bank"));
  if (!bank.success) {
    return connectErrorState("bank-missing");
  }
  const db = getDb();
  if (!db.ok) {
    return connectErrorState("database-not-configured");
  }
  const configured = configuredBankProvider();
  if (!configured.ok) {
    return connectErrorState("provider-not-configured");
  }

  const result = await tryWrite(async (): Promise<
    StartAuthorizationResult | { ok: false; reason: "provider-error" }
  > => {
    try {
      return await startAuthorization(db.db, configured.provider, {
        aspsp: { name: bank.data, country: BANK_LIST_COUNTRY },
        now: new Date(),
        redirectUrl: configured.redirectUrl,
      });
    } catch (error) {
      if (error instanceof BankProviderError) {
        console.error("Starting a connection to a bank failed:", error.kind, error.code);
        return { ok: false, reason: "provider-error" };
      }
      throw error;
    }
  }, "Starting a connection to a bank failed:");
  if (result === null) {
    return connectErrorState("write-failed");
  }
  if (!result.ok) {
    return connectErrorState(result.reason);
  }
  // Outside any try: the redirect is thrown.
  redirect(result.url);
}

/**
 * Starts a new sign-in at the bank of the connection `connectionId` that
 * renews it ("Połącz ponownie") and sends the browser to the bank; the return
 * renews the same connection and keeps the choices of its accounts. A
 * connection deleted or waiting for its removal is refused with a message.
 * The form sends no fields, and the state before does not count, so neither
 * is a parameter: `useActionState` passes them, and they are left unread.
 */
export async function reconnectBank(connectionId: string): Promise<ConnectActionState> {
  await verifySession();

  const connection = BankConnectionIdSchema.safeParse(connectionId);
  if (!connection.success) {
    return connectErrorState("connection-not-renewable");
  }
  const db = getDb();
  if (!db.ok) {
    return connectErrorState("database-not-configured");
  }
  const configured = configuredBankProvider();
  if (!configured.ok) {
    return connectErrorState("provider-not-configured");
  }

  const result = await tryWrite(async (): Promise<
    StartAuthorizationResult | { ok: false; reason: "provider-error" }
  > => {
    const bank = await connectionBank(db.db, connection.data);
    if (bank === null) {
      return { ok: false, reason: "connection-not-renewable" };
    }
    try {
      return await startAuthorization(db.db, configured.provider, {
        aspsp: bank,
        connectionId: connection.data,
        now: new Date(),
        redirectUrl: configured.redirectUrl,
      });
    } catch (error) {
      if (error instanceof BankProviderError) {
        console.error("Starting a new sign-in at a bank failed:", error.kind, error.code);
        return { ok: false, reason: "provider-error" };
      }
      throw error;
    }
  }, "Starting a new sign-in at a bank failed:");
  if (result === null) {
    return connectErrorState("write-failed");
  }
  if (!result.ok) {
    return connectErrorState(result.reason);
  }
  // Outside any try: the redirect is thrown.
  redirect(result.url);
}

/** What the form sends for one account of the bank: an account of the app, or another choice. */
const ChoiceSchema = z.union([
  z.literal("unassigned"),
  z.literal("ignored"),
  AccountIdSchema,
]);

/** `YYYY-MM-DD`, or empty for all the bank gives. */
const FetchFromSchema = z.union([z.literal(""), z.iso.date()]);

/** A text field of the form; a missing field or a file reads as empty. */
function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Saves what was chosen for each account of the bank of the connection
 * `connectionId`. Fields: `connectionAccountId` once per account of the bank
 * in the form, and for each its `choice:<id>` (`unassigned`, `ignored` or the
 * ID of an account of the app) and `fetchFrom:<id>` (a date or empty). A
 * refusal points at the account of the bank it is about and sends back what
 * was sent.
 */
export async function saveAccountMapping(
  connectionId: string,
  _prev: MappingActionState,
  formData: FormData,
): Promise<MappingActionState> {
  await verifySession();

  const values: Record<string, MappingTypedValue> = {};
  const ids: BankConnectionAccountId[] = [];
  for (const raw of formData.getAll("connectionAccountId")) {
    const id = BankConnectionAccountIdSchema.safeParse(raw);
    if (!id.success) {
      return mappingErrorState("account-not-found");
    }
    ids.push(id.data);
    values[id.data] = {
      choice: text(formData, `choice:${id.data}`).slice(0, 64),
      fetchFrom: text(formData, `fetchFrom:${id.data}`).slice(0, 32),
    };
  }
  const connection = BankConnectionIdSchema.safeParse(connectionId);
  if (!connection.success) {
    return mappingErrorState("account-not-found", undefined, values);
  }

  const choices: BankAccountChoice[] = [];
  for (const id of ids) {
    const choice = ChoiceSchema.safeParse(values[id].choice);
    if (!choice.success) {
      return mappingErrorState("account-not-found", id, values);
    }
    const fetchFrom = FetchFromSchema.safeParse(values[id].fetchFrom);
    if (!fetchFrom.success) {
      return mappingErrorState("fetch-from-invalid", id, values);
    }
    if (choice.data === "unassigned") {
      choices.push({ connectionAccountId: id, mapping: "unassigned" });
    } else if (choice.data === "ignored") {
      choices.push({ connectionAccountId: id, mapping: "ignored" });
    } else {
      choices.push({
        connectionAccountId: id,
        mapping: "assigned",
        accountId: choice.data,
        fetchFrom: fetchFrom.data === "" ? null : fetchFrom.data,
      });
    }
  }

  const db = getDb();
  if (!db.ok) {
    return mappingErrorState("database-not-configured", undefined, values);
  }
  const result = await tryWrite(
    () => assignBankAccounts(db.db, connection.data, choices),
    "Saving the accounts of a bank failed:",
  );
  if (result === null) {
    return mappingErrorState("write-failed", undefined, values);
  }
  if (!result.ok) {
    return mappingErrorState(result.reason, result.connectionAccountId, values);
  }
  if (result.changed) {
    revalidatePath("/", "layout");
  }
  return mappingSavedState(result.changed);
}

/**
 * Downloads the transactions of the connection `connectionId` now, with the
 * headers about the user present that its bank requires, all of them or none
 * (`psuHeadersFrom`), and gives the outcome with its numbers. The form sends
 * no fields, and the state before does not count, so neither is a parameter:
 * `useActionState` passes them, and they are left unread.
 */
export async function syncBankConnectionNow(connectionId: string): Promise<SyncActionState> {
  await verifySession();

  const connection = BankConnectionIdSchema.safeParse(connectionId);
  if (!connection.success) {
    return syncErrorState("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return syncErrorState("database-not-configured");
  }
  const configured = configuredBankProvider();
  if (!configured.ok) {
    return syncErrorState("provider-not-configured");
  }
  const requestHeaders = await headers();

  const done = await tryWrite(async () => {
    const required = await connectionRequiredPsuHeaders(db.db, connection.data);
    if (required === null) {
      return { found: false as const };
    }
    const psuHeaders = psuHeadersFrom(requestHeaders, required);
    const now = new Date();
    const result = await syncConnection(db.db, configured.provider, connection.data, {
      trigger: "manual",
      psuHeaders,
      now,
    });
    const conflictAccountName =
      result.conflictAccountId === undefined
        ? null
        : await accountName(db.db, result.conflictAccountId);
    return {
      found: true as const,
      result,
      now,
      conflictAccountName,
      psuHeadersMissing: psuHeaders === null,
    };
  }, "Downloading from a bank failed:");
  if (done === null) {
    return syncErrorState("write-failed");
  }
  if (!done.found) {
    return syncErrorState("not-found");
  }
  // Every transaction: the new ones, those given the name of the other party,
  // and those whose suggestion is out of date.
  const suggestions =
    done.result.outcome === "succeeded"
      ? await suggestForTransactions(db.db, "all", "bank_sync")
      : undefined;
  // The newest new transactions without a suggestion go to the local model,
  // asked after the response.
  const model =
    suggestions !== undefined && !suggestionsFailed(suggestions)
      ? await startModelSuggestions(db.db, done.result.insertedTransactionIds, MODEL_NOW_LIMIT)
      : undefined;
  if (done.result.runId !== undefined) {
    revalidatePath("/", "layout");
  }
  if (done.result.errorCode !== undefined && done.result.outcome !== "succeeded") {
    console.error(
      "A download from a bank ended without success:",
      done.result.outcome,
      done.result.errorCode,
    );
  }
  return syncResultState(done.result, {
    nextAttemptAt: nextSyncSlot(done.now),
    now: done.now,
    conflictAccountName: done.conflictAccountName,
    psuHeadersMissing: done.psuHeadersMissing,
    ...(suggestions === undefined ? {} : { suggestions }),
    ...(model === undefined ? {} : { model }),
  });
}

/** The decision a button sends. */
const HeldDecisionSchema = z.enum(BANK_HELD_DECISIONS);

/** The decisions that add a transaction or change one; the others leave it as it was. */
const SUGGESTING_DECISIONS: ReadonlySet<BankHeldDecision> = new Set([
  "add",
  "apply",
  "replace",
]);

/** The version of a transaction as the page shows it: microseconds as digits. */
const VersionSchema = z.string().regex(/^\d{1,20}$/);

/**
 * Takes the decision of the button pressed (`decision`) about the transaction
 * of a bank that waits as `heldRecordId`; for `replace` with the version of the
 * transaction added by hand the page showed (`version`). A refusal says why
 * next to the transaction; the page is read again after a decision and after
 * a refusal that means it is behind, so it shows the choices that are left.
 */
export async function decideBankHeldRecord(
  heldRecordId: string,
  _prev: HeldDecisionActionState,
  formData: FormData,
): Promise<HeldDecisionActionState> {
  await verifySession();

  const id = BankHeldRecordIdSchema.safeParse(heldRecordId);
  const decision = HeldDecisionSchema.safeParse(formData.get("decision"));
  const version = VersionSchema.optional().safeParse(formData.get("version") ?? undefined);
  if (!id.success || !decision.success || !version.success) {
    return heldDecisionErrorState("invalid");
  }
  const db = getDb();
  if (!db.ok) {
    return heldDecisionErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () =>
      resolveHeldRecord(db.db, {
        heldRecordId: id.data,
        decision: decision.data,
        ...(version.data !== undefined ? { expectedVersion: version.data } : {}),
        now: new Date(),
      }),
    "Deciding about a transaction of a bank failed:",
  );
  if (result === null) {
    return heldDecisionErrorState("write-failed");
  }
  if (!result.ok) {
    if (result.reason !== "decision-not-allowed") {
      revalidatePath("/", "layout");
    }
    return heldDecisionErrorState(result.reason);
  }
  // A transaction added, or changed by the bank, gets its suggestion at once.
  if (result.transactionId !== undefined && SUGGESTING_DECISIONS.has(decision.data)) {
    const suggestions = await suggestForTransactions(db.db, [result.transactionId], "held_record");
    // A transaction added without a suggestion now goes to the local model,
    // asked after the response; a changed one waits for the scheduler.
    if (decision.data === "add" && !suggestionsFailed(suggestions)) {
      await startModelSuggestions(db.db, [result.transactionId], 1);
    }
  }
  revalidatePath("/", "layout");
  return heldDecidedState(decision.data, result);
}

/**
 * Removes the connection `connectionId`, once the user confirmed it: ends its
 * consent at the intermediary and deletes it (`disconnectBank`), then sends
 * the browser to the page of banks, where it is listed under "Usunięte". When
 * the intermediary did not confirm the end of the consent, the page of the
 * connection shows that state with "Spróbuj ponownie", which calls this
 * action again; a retry that failed again says so. The form sends no fields,
 * and the state before does not count, so neither is a parameter:
 * `useActionState` passes them, and they are left unread.
 */
export async function disconnectBankConnection(
  connectionId: string,
): Promise<DisconnectActionState> {
  await verifySession();

  const connection = BankConnectionIdSchema.safeParse(connectionId);
  if (!connection.success) {
    return disconnectErrorState("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return disconnectErrorState("database-not-configured");
  }
  const configured = configuredBankProvider();
  if (!configured.ok) {
    return disconnectErrorState("provider-not-configured");
  }
  // The name of its bank for the toast, read before it is deleted.
  const found = await tryWrite(
    async () => ({ bank: await connectionBank(db.db, connection.data) }),
    "Removing a connection to a bank failed:",
  );
  if (found === null) {
    return disconnectErrorState("write-failed");
  }
  if (found.bank === null) {
    return disconnectErrorState("not-found");
  }
  const bankName = found.bank.name;
  const result = await tryWrite(
    () => disconnectBank(db.db, configured.provider, connection.data, new Date()),
    "Removing a connection to a bank failed:",
  );
  if (result === null) {
    return disconnectErrorState("write-failed");
  }
  if (!result.ok) {
    return disconnectErrorState(result.reason);
  }
  revalidatePath("/", "layout");
  if (result.status === "revocation_failed") {
    console.error("Revoking the consent of a bank failed:", result.errorCode ?? "unknown");
    return result.changed
      ? { status: "idle" }
      : disconnectErrorState("revocation-failed-again");
  }
  // Outside any try: the redirect is thrown.
  await setRedirectNotice({ kind: "bank-disconnected", bank: noticeName(bankName) });
  redirect("/bank-connections");
}
