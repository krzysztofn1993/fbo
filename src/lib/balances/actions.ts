"use server";

// The opening balances as Server Actions, for the forms of the month
// overview: entering or correcting the balance of an account on the first day
// of a month, accepting the computed balance in its place, keeping the stored
// one at the computed balance of now, and deleting one entered by hand. Each
// takes the session first, then the database, the form parsed, the write of
// `opening-balance-write.ts`, a Polish message, and after a write that changed
// something every page refreshed (the overview shows the balances, the history
// the decision). None navigates, so the address of the overview, with its
// month, currency and view, stays.
//
// The account and the month come in hidden fields of the form, and like every
// other field from the browser, so they are parsed here. An amount is typed in
// the currency of the account, which is read from the database. The computed
// balance the user saw (`expectedComputedMinor`) is only compared with the one
// the write computes again; it is never written as it came. Nothing from the
// form is logged: amounts are financial data.
//
// A write that fails (the database down, a query error) is answered like a
// refused one, with a message next to the form, which keeps the typed amount;
// nothing is written, because the write runs in one database transaction.

import "server-only";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import {
  type BalanceAction,
  type BalanceActionState,
  balanceErrorState,
  balanceSavedState,
} from "@/lib/balances/balance-action-state";
import {
  acceptComputedBalance,
  deleteOpeningBalance,
  keepStoredBalance,
  type OpeningBalanceWriteResult,
  setOpeningBalance,
} from "@/lib/balances/opening-balance-write";
import { getAccount } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { AccountIdSchema } from "@/lib/ids";
import { parseSignedAmountInput, type SignedAmountInputProblem } from "@/lib/money/parse";
import { MonthSchema } from "@/lib/reporting/month";
import { tryWrite } from "@/lib/write-attempt";

// A missing field, a file in place of a text field, or a malformed value is
// null (the amount: empty), and the action answers with its message.
const BalanceFormSchema = z.object({
  accountId: AccountIdSchema.nullable().catch(null),
  month: MonthSchema.nullable().catch(null),
  amount: z.string().catch(""),
  /** The computed balance the form showed, in minor units: digits with an optional minus. */
  expectedComputedMinor: z
    .string()
    .regex(/^-?\d{1,19}$/)
    .transform((text) => BigInt(text))
    .nullable()
    .catch(null),
});

function readBalanceForm(formData: FormData): z.infer<typeof BalanceFormSchema> {
  return BalanceFormSchema.parse({
    accountId: formData.get("accountId"),
    month: formData.get("month"),
    amount: formData.get("amount"),
    expectedComputedMinor: formData.get("expectedComputedMinor"),
  });
}

const BALANCE_WRITE_FAILED = "Writing an opening balance failed:";

/** The balances show on the overview and the decisions in the history, so every page is refreshed. */
function refreshPages(): void {
  revalidatePath("/", "layout");
}

/** The state after a write that did not fail, refreshing the pages after a change. */
function afterWrite(
  action: BalanceAction,
  result: OpeningBalanceWriteResult,
  options: { amount?: string; currency?: string } = {},
): BalanceActionState {
  if (!result.ok) {
    return balanceErrorState(result.reason, options);
  }
  if (result.outcome === "saved") {
    refreshPages();
  }
  return balanceSavedState(action, result.outcome);
}

/** A save refused before the write, by the amount, or the result of the write. */
type SaveOutcome =
  | { problem: SignedAmountInputProblem; currency: string }
  | { result: OpeningBalanceWriteResult; currency?: string };

/**
 * Enters or corrects the opening balance of an account on the first day of a
 * month. Fields: `accountId`, `month` (`YYYY-MM`), `amount` (in the currency
 * of the account, with an optional minus). An error sends the typed amount
 * back. The same amount over the same computed balance changes nothing.
 */
export async function saveOpeningBalance(
  _prev: BalanceActionState,
  formData: FormData,
): Promise<BalanceActionState> {
  await verifySession();

  const { accountId, month, amount } = readBalanceForm(formData);
  if (accountId === null || month === null) {
    return balanceErrorState("form-invalid", { amount });
  }
  const db = getDb();
  if (!db.ok) {
    return balanceErrorState("database-not-configured", { amount });
  }
  const outcome = await tryWrite(async (): Promise<SaveOutcome> => {
    const account = await getAccount(db.db, accountId);
    if (account === null) {
      return { result: { ok: false, reason: "account_not_found" } };
    }
    const { currency } = account;
    const parsed = parseSignedAmountInput(amount, currency);
    if (!parsed.ok) {
      return { problem: parsed.reason, currency };
    }
    const result = await setOpeningBalance(db.db, {
      accountId,
      month,
      amountMinor: parsed.minor,
      currency,
    });
    return { result, currency };
  }, BALANCE_WRITE_FAILED);
  if (outcome === null) {
    return balanceErrorState("write-failed", { amount });
  }
  if ("problem" in outcome) {
    return balanceErrorState(outcome.problem, { amount, currency: outcome.currency });
  }
  return afterWrite("set", outcome.result, { amount, currency: outcome.currency });
}

/**
 * The decision `action` about the difference between the stored and the
 * computed balance, with the computed balance the form showed. Fields:
 * `accountId`, `month`, `expectedComputedMinor`.
 */
async function decideDifference(
  action: "accept" | "keep",
  formData: FormData,
): Promise<BalanceActionState> {
  await verifySession();

  const { accountId, month, expectedComputedMinor } = readBalanceForm(formData);
  if (accountId === null || month === null || expectedComputedMinor === null) {
    return balanceErrorState("form-invalid");
  }
  const db = getDb();
  if (!db.ok) {
    return balanceErrorState("database-not-configured");
  }
  const write = action === "accept" ? acceptComputedBalance : keepStoredBalance;
  const result = await tryWrite(
    () => write(db.db, { accountId, month, expectedComputedMinor }),
    BALANCE_WRITE_FAILED,
  );
  if (result === null) {
    return balanceErrorState("write-failed");
  }
  return afterWrite(action, result);
}

/**
 * Takes the computed balance as the stored one ("Przyjmij wyliczone"), when it
 * is still the one the form showed; another one is refused with a message to
 * refresh the overview.
 */
export async function acceptComputedOpeningBalance(
  _prev: BalanceActionState,
  formData: FormData,
): Promise<BalanceActionState> {
  return decideDifference("accept", formData);
}

/**
 * Keeps the stored balance at the computed balance of now ("Zostaw
 * wpisane"), when it is still the one the form showed.
 */
export async function keepStoredOpeningBalance(
  _prev: BalanceActionState,
  formData: FormData,
): Promise<BalanceActionState> {
  return decideDifference("keep", formData);
}

/**
 * Deletes the opening balance entered by hand of an account in a month, which
 * is then computed again. Fields: `accountId`, `month`. A balance moved over
 * from the old version that nobody corrected is refused.
 */
export async function deleteOpeningBalanceAction(
  _prev: BalanceActionState,
  formData: FormData,
): Promise<BalanceActionState> {
  await verifySession();

  const { accountId, month } = readBalanceForm(formData);
  if (accountId === null || month === null) {
    return balanceErrorState("form-invalid");
  }
  const db = getDb();
  if (!db.ok) {
    return balanceErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () => deleteOpeningBalance(db.db, { accountId, month }),
    BALANCE_WRITE_FAILED,
  );
  if (result === null) {
    return balanceErrorState("write-failed");
  }
  return afterWrite("delete", result);
}
