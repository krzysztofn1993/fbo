"use server";

// The connections to banks as Server Actions: the start of a connection to a
// bank chosen from the list of the intermediary, which sends the browser to
// the bank, and the save of what was chosen for the accounts of the bank of a
// connection. Each takes the session first, then the database, the form
// parsed with Zod, the function of `authorization.ts` or the write of
// `account-mapping-write.ts`, and a Polish message from `action-state.ts`.
//
// The ID of the connection is bound by the form (`action.bind(null, id)`);
// like every other argument it comes from the browser and is parsed here.
// Nothing from the form, and nothing the intermediary answered, is logged:
// a failure of the intermediary only by its kind and code.

import "server-only";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import {
  AccountIdSchema,
  type BankConnectionAccountId,
  BankConnectionAccountIdSchema,
  BankConnectionIdSchema,
} from "@/lib/ids";
import { tryWrite } from "@/lib/write-attempt";
import { assignBankAccounts, type BankAccountChoice } from "@/lib/banking/account-mapping-write";
import {
  type ConnectActionState,
  connectErrorState,
  type MappingActionState,
  mappingErrorState,
  mappingSavedState,
  type MappingTypedValue,
} from "@/lib/banking/action-state";
import { BANK_LIST_COUNTRY, startAuthorization, type StartAuthorizationResult } from "@/lib/banking/authorization";
import { configuredBankProvider } from "@/lib/banking/configured-provider";
import { BankProviderError } from "@/lib/banking/provider-errors";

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
