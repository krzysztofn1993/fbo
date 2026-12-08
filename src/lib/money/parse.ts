// Reads an amount typed in a field into minor units, and writes an amount
// back into the form a field shows: the size of a part of a transaction,
// without a sign (the part takes the sign of the transaction).
//
// Works on the digits as text and `bigint` only, never on a floating-point
// number: an amount is read exactly at any magnitude or not at all, and never
// rounded. The number of decimal places is the one of the currency, the same
// `formatAmount` shows. Imports only relative `.ts` paths, so the browser,
// plain `node` scripts and the database tests can all load it.

import { currencyFractionDigits } from "./format.ts";

/** Why a typed amount cannot be read. */
export type AmountInputProblem = "amount-missing" | "amount-invalid" | "amount-too-precise";

export type ParsedAmountInput =
  | { ok: true; minor: bigint }
  | { ok: false; reason: AmountInputProblem };

/**
 * The longest text read as an amount, ends included. Longer than any amount a
 * transaction can have (at most 19 digits in a PostgreSQL bigint, with their
 * group separators and decimal places), so the parser never turns an
 * arbitrarily long run of digits into a `bigint`.
 */
export const AMOUNT_INPUT_MAX_LENGTH = 40;

/**
 * Digits, optionally in groups of three after the first group of one to three
 * separated by a space, a no-break space (U+00A0) or a narrow no-break space
 * (U+202F); then optionally one decimal separator, a comma or a dot, followed
 * by at least one digit. No sign, no exponent, no empty whole part.
 */
const AMOUNT_INPUT = /^(\d{1,3}(?:[   ]\d{3})+|\d+)(?:[,.](\d+))?$/;

/** The group separators of the whole part. */
const GROUP_SEPARATORS = /[   ]/g;

/**
 * The amount in `text` in the smallest unit of `currency`, for example "70,5"
 * PLN → 7050n and "1 234,56" PLN → 123456n. The ends are trimmed. A comma or a
 * dot separates the decimal places, never both; spaces group the digits of the
 * whole part by three. `amount-missing` for an empty text, `amount-invalid` for
 * anything else that is not such an amount ("-5", "1e3", "1.234,56", ",50")
 * and for a text longer than `AMOUNT_INPUT_MAX_LENGTH`, checked first,
 * `amount-too-precise` for more decimal places than the currency has (any
 * decimal places for a currency without them). Zero is an amount here; whether
 * a part may be zero is the rule of the split.
 */
export function parseAmountInput(text: string, currency: string): ParsedAmountInput {
  if (text.length > AMOUNT_INPUT_MAX_LENGTH) {
    return { ok: false, reason: "amount-invalid" };
  }
  const trimmed = text.trim();
  if (trimmed === "") {
    return { ok: false, reason: "amount-missing" };
  }
  const match = AMOUNT_INPUT.exec(trimmed);
  if (match === null) {
    return { ok: false, reason: "amount-invalid" };
  }
  const whole = match[1].replace(GROUP_SEPARATORS, "");
  const fraction = match[2] ?? "";
  const digits = currencyFractionDigits(currency);
  if (fraction.length > digits) {
    return { ok: false, reason: "amount-too-precise" };
  }
  return { ok: true, minor: BigInt(whole + fraction.padEnd(digits, "0")) };
}

/**
 * The amount `minor` in the smallest unit of `currency` as a field shows it
 * before it is changed: without a sign, groups or currency, with a decimal
 * comma and every decimal place of the currency, for example 7000n PLN →
 * "70,00" and -1234n JPY → "1234". `parseAmountInput` reads it back to the
 * same size.
 */
export function formatAmountInput(minor: bigint, currency: string): string {
  const digits = currencyFractionDigits(currency);
  const magnitude = (minor < 0n ? -minor : minor).toString().padStart(digits + 1, "0");
  const whole = magnitude.slice(0, magnitude.length - digits);
  const fraction = magnitude.slice(magnitude.length - digits);
  return digits > 0 ? `${whole},${fraction}` : whole;
}

/** Why a typed amount with a sign cannot be read. */
export type SignedAmountInputProblem = AmountInputProblem | "amount-out-of-range";

export type ParsedSignedAmountInput =
  | { ok: true; minor: bigint }
  | { ok: false; reason: SignedAmountInputProblem };

/**
 * The largest size of an amount with a sign, in minor units: below 10^15
 * (ten trillion zł), far above any real balance and far inside the range of a
 * PostgreSQL `bigint` (about 9.2 × 10^18), which the parser itself does not
 * check. A sum of such amounts (two balances of merged accounts, a balance
 * and the transactions after it) therefore stays inside that range instead of
 * failing in the database.
 */
export const SIGNED_AMOUNT_MAX_MINOR = 10n ** 15n - 1n;

/** A minus sign: the hyphen-minus a keyboard types, or the minus sign U+2212. */
const MINUS_SIGNS = ["-", "−"];

/**
 * An amount that may be negative, such as the balance of an account in debt:
 * after the ends are trimmed, one optional minus sign (`-` or `−`) right
 * before the amount, and the rest read by `parseAmountInput`, with the same
 * separators, decimal places and longest length. "-1 234,56" PLN → -123456n,
 * "-0" → 0n. A minus anywhere else, a second one or a space after it is
 * `amount-invalid`; an amount larger than `SIGNED_AMOUNT_MAX_MINOR` either
 * way is `amount-out-of-range`.
 */
export function parseSignedAmountInput(text: string, currency: string): ParsedSignedAmountInput {
  if (text.length > AMOUNT_INPUT_MAX_LENGTH) {
    return { ok: false, reason: "amount-invalid" };
  }
  const trimmed = text.trim();
  const negative = MINUS_SIGNS.some((sign) => trimmed.startsWith(sign));
  const rest = negative ? trimmed.slice(1) : trimmed;
  if (negative && (rest === "" || rest.trim() !== rest)) {
    return { ok: false, reason: "amount-invalid" };
  }
  const amount = parseAmountInput(rest, currency);
  if (!amount.ok) {
    return amount;
  }
  const minor = negative ? -amount.minor : amount.minor;
  if (minor < -SIGNED_AMOUNT_MAX_MINOR || minor > SIGNED_AMOUNT_MAX_MINOR) {
    return { ok: false, reason: "amount-out-of-range" };
  }
  return { ok: true, minor };
}

/**
 * The amount `minor` as a field for an amount with a sign shows it before it
 * is changed: `formatAmountInput` with a minus in front of a negative amount,
 * for example -123456n PLN → "-1234,56". `parseSignedAmountInput` reads it
 * back to the same amount.
 */
export function formatSignedAmountInput(minor: bigint, currency: string): string {
  const size = formatAmountInput(minor, currency);
  return minor < 0n ? `-${size}` : size;
}
