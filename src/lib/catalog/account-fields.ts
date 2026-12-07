// The rules of the fields of an account typed in a form, shared by the write
// and the form: the name trimmed, not empty and at most
// `ACCOUNT_NAME_MAX_LENGTH` characters (checked only for a new or changed name,
// since the migration from the old version limits no length), and the
// currency as three capital letters, the check of `accounts_currency_check`.
// Names of accounts need not be unique.
//
// Loaded by the browser, the unit tests and the write, so it imports nothing.

/** The longest name of an account, as of a person. */
export const ACCOUNT_NAME_MAX_LENGTH = 100;

/** Why a name cannot be the name of an account. */
export type AccountNameProblem = "name-required" | "name-too-long";

/** The name trimmed, or why it cannot be a name. */
export function checkAccountName(
  name: string,
): { ok: true; name: string } | { ok: false; reason: AccountNameProblem } {
  const trimmed = name.trim();
  if (trimmed === "") {
    return { ok: false, reason: "name-required" };
  }
  if (trimmed.length > ACCOUNT_NAME_MAX_LENGTH) {
    return { ok: false, reason: "name-too-long" };
  }
  return { ok: true, name: trimmed };
}

/** The pattern of a currency code, as the database checks it. */
const CURRENCY_CODE = /^[A-Z]{3}$/;

/**
 * The currency as typed, trimmed and in capitals ("pln" is "PLN"), or
 * `currency-invalid` when that is not three letters A to Z.
 */
export function checkCurrency(
  currency: string,
): { ok: true; currency: string } | { ok: false; reason: "currency-invalid" } {
  const code = currency.trim().toUpperCase();
  if (!CURRENCY_CODE.test(code)) {
    return { ok: false, reason: "currency-invalid" };
  }
  return { ok: true, currency: code };
}
