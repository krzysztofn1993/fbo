// The fields of a transaction added by hand, as a form gives them: the booking
// date, the direction (an expense or an inflow), the amount typed without a
// sign, as in the split editor, and the description. One rule for adding such
// a transaction (`createManualTransaction` in `manual-write.ts`) and for
// correcting it in its settings (`updateTransactionSettings` in
// `settings-write.ts`), and the messages of the forms say the same limits.
//
// Loaded by the database tests, the browser and the unit tests, so it imports
// only packages and relative `.ts` paths.

import { z } from "zod";

import { type AmountInputProblem, parseAmountInput } from "../money/parse.ts";
import { MonthSchema } from "../reporting/month.ts";

/** The longest description, in characters (code points). */
export const DESCRIPTION_MAX_LENGTH = 500;

/** Which way the money went: out of the account or into it. */
export const MANUAL_DIRECTIONS = ["expense", "income"] as const;
export type ManualDirection = (typeof MANUAL_DIRECTIONS)[number];

/** The fields as typed: the date as `YYYY-MM-DD`, the amount without a sign. */
export type ManualFieldsInput = {
  bookingDate: string;
  direction: ManualDirection;
  amount: string;
  description: string;
};

/** The fields ready to be written. */
export type ManualFields = {
  bookingDate: string;
  /** Negative for an expense, positive for an inflow, never zero. */
  amountMinor: bigint;
  /** Trimmed; null for none. */
  description: string | null;
};

/** Why the fields cannot be written, by the field that holds the problem. */
export type ManualFieldProblem =
  | "date-invalid"
  | AmountInputProblem
  | "amount-zero"
  | "description-too-long";

export type ManualFieldsResult =
  | { ok: true; fields: ManualFields }
  | { ok: false; reason: ManualFieldProblem };

/** A real date as `YYYY-MM-DD`, in the years the month rules accept (1900–2999). */
const BookingDateSchema = z.iso
  .date()
  .refine((value) => MonthSchema.safeParse(value.slice(0, 7)).success);

/** The amount `minor` with the sign of `direction`. */
export function signedAmount(direction: ManualDirection, minor: bigint): bigint {
  return direction === "expense" ? -minor : minor;
}

/** The direction of a non-zero amount. */
export function directionOf(amountMinor: bigint): ManualDirection {
  return amountMinor < 0n ? "expense" : "income";
}

/**
 * Reads the fields of a transaction added by hand on an account in
 * `currency`, the first problem in the order of the form: a date that is no
 * real date of 1900–2999, an amount `parseAmountInput` cannot read or zero,
 * and a description longer than `DESCRIPTION_MAX_LENGTH` once trimmed. A blank
 * description is none.
 */
export function readManualFields(input: ManualFieldsInput, currency: string): ManualFieldsResult {
  if (!BookingDateSchema.safeParse(input.bookingDate).success) {
    return { ok: false, reason: "date-invalid" };
  }
  const amount = parseAmountInput(input.amount, currency);
  if (!amount.ok) {
    return amount;
  }
  if (amount.minor === 0n) {
    return { ok: false, reason: "amount-zero" };
  }
  const description = input.description.trim();
  if ([...description].length > DESCRIPTION_MAX_LENGTH) {
    return { ok: false, reason: "description-too-long" };
  }
  return {
    ok: true,
    fields: {
      bookingDate: input.bookingDate,
      amountMinor: signedAmount(input.direction, amount.minor),
      description: description === "" ? null : description,
    },
  };
}
