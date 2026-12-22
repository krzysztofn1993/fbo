// The rules of one transaction of a bank: how it becomes the data of a
// transaction of the app, and whether it is skipped. Pure functions.
//
// The hash of the entry, the description and the dates follow the old version
// formula for formula: the migrated transactions of the old version carry the
// same hash (`legacy_transaction_sources.bank_record_id_hash`) and the same
// description, so a download recognises them only while these stay the same.
// The one addition: control characters other than the tab and the line breaks
// are dropped from the texts of the bank (`withoutControls`), since the
// database refuses a zero byte; the old version stored no such text either.
//
// A transaction whose amount cannot be read (more decimal places than its
// currency has, not a decimal, or a currency without known decimal places) is
// `unreadable`: never inserted and never failing the download, it waits for
// the administrator with the amount exactly as the bank sent it.
//
// Loaded by plain `node`, so it imports only relative `.ts` paths and uses
// erasable syntax only.

import { createHash } from "node:crypto";

import { SIGNED_AMOUNT_MAX_MINOR } from "../money/parse.ts";
import type { BankBalance, BankTransaction, CreditDebit } from "./provider.ts";
import { BankProviderError } from "./provider-errors.ts";

/**
 * The description of a transaction for which the bank gives no text, char for
 * char as the old version wrote it. A value of the data, compared with the
 * description of a migrated transaction, not a text of the interface, so it
 * stays here and not in the translation file.
 */
export const FALLBACK_DESCRIPTION = "Operacja bankowa";

/** The longest description kept, as in the old version. */
export const DESCRIPTION_MAX_LENGTH = 2000;

/** The longest name of the other party kept. */
export const COUNTERPARTY_NAME_MAX_LENGTH = 200;

/** Why a transaction of a bank is skipped, in the order the checks run. */
export const SKIP_REASONS = [
  // Not booked yet (pending or another status than `BOOK`).
  "pending",
  // No ID of the entry, so it could not be recognised the next time.
  "no_reference",
  // No booking, value or transaction date.
  "no_date",
  // In another currency than the account.
  "currency",
  // An amount of 0.
  "zero_amount",
  // Booked before the day the account is downloaded from.
  "before_start",
] as const;

export type SkipReason = (typeof SKIP_REASONS)[number];

/**
 * What the app keeps of a transaction of a bank besides its data: the
 * direction, the status and the merchant category code. Never an ID of the
 * intermediary.
 */
export type BankEntryMetadata = {
  direction: CreditDebit;
  status: string;
  merchantCategoryCode: string | null;
};

/** A transaction of a bank translated into the data of the app. */
export type BankEntry = {
  /** `entryHash` of the ID of the entry. */
  entryHash: string;
  bookingDate: string;
  operationDate: string | null;
  /** Signed: positive for an inflow, negative for an outflow. */
  amountMinor: bigint;
  description: string;
  counterpartyName: string | null;
  /** `versionHash` of the booking date, amount and description. */
  versionHash: string;
  metadata: BankEntryMetadata;
};

/** The account of the app a transaction is downloaded into. */
export type EntryAccount = {
  /** ISO 4217 code in capitals. */
  currency: string;
  /** `YYYY-MM-DD`; transactions booked earlier are skipped. Null for none. */
  fetchFrom: string | null;
};

/**
 * A transaction of a bank whose amount cannot be read: what the bank sent of
 * it, with the amount as text (signed by the direction, at most
 * `AMOUNT_TEXT_MAX_LENGTH` characters) in place of `amountMinor`.
 */
export type UnreadableEntry = Omit<BankEntry, "amountMinor"> & { amountText: string };

export type ClassifiedEntry =
  | { kind: "candidate"; entry: BankEntry }
  | { kind: "unreadable"; entry: UnreadableEntry }
  | { kind: "skip"; reason: SkipReason };

/** The longest amount text of an unreadable transaction kept. */
export const AMOUNT_TEXT_MAX_LENGTH = 40;

/** Control characters other than the tab, the line feed and the carriage return. */
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** `text` without control characters other than the tab and the line breaks. */
export function withoutControls(text: string): string {
  return text.replace(CONTROL_CHARACTERS, "");
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * The hash that recognises a transaction of a bank: SHA-256 (hex) of
 * `enable-banking-entry-v1`, a zero byte and the ID of the entry, as the old
 * version computed it.
 */
export function entryHash(entryReference: string): string {
  return sha256Hex(`enable-banking-entry-v1\u0000${entryReference}`);
}

/**
 * The description: the remittance information, the creditor, the debtor and
 * the reference number that are not blank, joined by " · ", cut at 2000
 * characters; `FALLBACK_DESCRIPTION` when nothing is left. As the old version
 * wrote it, so the description of a migrated transaction compares equal.
 */
export function composeDescription(tx: BankTransaction): string {
  const parts = [...tx.remittanceInformation, tx.creditorName, tx.debtorName, tx.referenceNumber]
    .map((value) => (typeof value === "string" ? withoutControls(value) : value))
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  return parts.join(" · ").slice(0, DESCRIPTION_MAX_LENGTH) || FALLBACK_DESCRIPTION;
}

/** The booking date: the booking date of the bank, else the value date, else the transaction date. */
export function bookingDate(tx: BankTransaction): string | null {
  return tx.bookingDate ?? tx.valueDate ?? tx.transactionDate;
}

/** The date of the operation: the transaction date of the bank, else the value date. */
export function operationDate(tx: BankTransaction): string | null {
  return tx.transactionDate ?? tx.valueDate;
}

/**
 * Decimal places per currency, as in the old version. A transaction in
 * another currency is refused rather than guessed.
 */
const FRACTION_DIGITS: Readonly<Record<string, number>> = {
  PLN: 2,
  EUR: 2,
  USD: 2,
  GBP: 2,
  CHF: 2,
  CZK: 2,
  DKK: 2,
  NOK: 2,
  SEK: 2,
  HUF: 2,
  JPY: 0,
};

const UNSIGNED_DECIMAL = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;

function invalidAmount(code: string): BankProviderError {
  return new BankProviderError("invalid_response", code);
}

/**
 * The unsigned decimal `amount` in the smallest unit of `currency`: an
 * amount in a currency without known decimal places, not an unsigned
 * decimal, with more decimal places than the currency has, or out of the
 * range of amounts is an error (`invalid_response`), never rounded.
 */
function unsignedMinor(amount: string, currency: string): bigint {
  const digits = FRACTION_DIGITS[currency];
  if (digits === undefined) {
    throw invalidAmount("amount_currency_unsupported");
  }
  if (!UNSIGNED_DECIMAL.test(amount)) {
    throw invalidAmount("amount_invalid");
  }
  const [whole, fraction = ""] = amount.split(".");
  if (fraction.length > digits) {
    throw invalidAmount("amount_too_precise");
  }
  const magnitude = BigInt(whole) * 10n ** BigInt(digits) + BigInt(fraction.padEnd(digits, "0") || "0");
  if (magnitude > SIGNED_AMOUNT_MAX_MINOR) {
    throw invalidAmount("amount_out_of_range");
  }
  return magnitude;
}

/**
 * The amount in the smallest unit of `accountCurrency`, signed by the
 * direction: positive for `CRDT`, negative for `DBIT`. An amount in another
 * currency is an error (`invalid_response`), and so is one `unsignedMinor`
 * cannot read.
 */
export function amountMinor(tx: BankTransaction, accountCurrency: string): bigint {
  if (tx.amount.currency !== accountCurrency) {
    throw invalidAmount("amount_currency_mismatch");
  }
  const magnitude = unsignedMinor(tx.amount.amount, accountCurrency);
  return tx.creditDebit === "CRDT" ? magnitude : -magnitude;
}

/**
 * The other party: the creditor of an outflow, the debtor of an inflow,
 * trimmed and cut at 200 characters; null when the bank gives none.
 */
export function counterpartyName(tx: BankTransaction): string | null {
  const name = withoutControls((tx.creditDebit === "DBIT" ? tx.creditorName : tx.debtorName) ?? "").trim();
  return name === "" ? null : name.slice(0, COUNTERPARTY_NAME_MAX_LENGTH);
}

/** The last four characters of an account number: "**** **** **** 1234"; null without a number. */
export function maskAccountNumber(accountNumber: string | null | undefined): string | null {
  const compact = (accountNumber ?? "").replace(/\s+/g, "");
  return compact === "" ? null : `**** **** **** ${compact.slice(-4)}`;
}

/**
 * The hash of the data a known transaction is compared by: SHA-256 (hex) of
 * `fbo-bank-version-v1`, the booking date, the amount in the smallest unit and
 * the description, separated by zero bytes; no description counts as an
 * empty one. A decision about a held transaction is kept for this version.
 *
 * The prefix keeps the former name of the app on purpose: the hashes of held
 * transactions are stored in the database, and with another prefix those
 * already decided on would wait for a decision again.
 */
export function versionHash(data: {
  bookingDate: string;
  amountMinor: bigint;
  description: string | null;
}): string {
  return sha256Hex(
    ["fbo-bank-version-v1", data.bookingDate, data.amountMinor.toString(), data.description ?? ""].join(
      "\u0000",
    ),
  );
}

/**
 * Whether a transaction of a bank is a candidate for the account, with its
 * data, is `unreadable` (its amount cannot be read: `amountMinor` throws), or
 * is skipped, with the reason (`SKIP_REASONS`, checked in that order; an
 * unreadable one booked before "Pobieraj od" is skipped too).
 */
export function classifyEntry(tx: BankTransaction, account: EntryAccount): ClassifiedEntry {
  if (tx.status !== "BOOK") {
    return { kind: "skip", reason: "pending" };
  }
  if (tx.entryReference === null || tx.entryReference.trim() === "") {
    return { kind: "skip", reason: "no_reference" };
  }
  const booked = bookingDate(tx);
  if (booked === null) {
    return { kind: "skip", reason: "no_date" };
  }
  if (tx.amount.currency !== account.currency) {
    return { kind: "skip", reason: "currency" };
  }
  let amount: bigint | null;
  try {
    amount = amountMinor(tx, account.currency);
  } catch (error) {
    if (!(error instanceof BankProviderError)) {
      throw error;
    }
    amount = null;
  }
  if (amount === 0n) {
    return { kind: "skip", reason: "zero_amount" };
  }
  if (account.fetchFrom !== null && booked < account.fetchFrom) {
    return { kind: "skip", reason: "before_start" };
  }
  const description = composeDescription(tx);
  const common = {
    entryHash: entryHash(tx.entryReference),
    bookingDate: booked,
    operationDate: operationDate(tx),
    description,
    counterpartyName: counterpartyName(tx),
    metadata: {
      direction: tx.creditDebit,
      status: tx.status,
      merchantCategoryCode: tx.merchantCategoryCode,
    },
  };
  if (amount === null) {
    const amountText = withoutControls(
      `${tx.creditDebit === "DBIT" ? "-" : ""}${tx.amount.amount}`,
    ).slice(0, AMOUNT_TEXT_MAX_LENGTH);
    return {
      kind: "unreadable",
      entry: {
        ...common,
        amountText,
        versionHash: unreadableVersionHash({ bookingDate: booked, amountText, description }),
      },
    };
  }
  return {
    kind: "candidate",
    entry: {
      ...common,
      amountMinor: amount,
      versionHash: versionHash({ bookingDate: booked, amountMinor: amount, description }),
    },
  };
}

/**
 * The version of an unreadable transaction: as `versionHash`, with the amount
 * as the bank sent it and its own prefix (`fbo-bank-unreadable-v1`), so it
 * never equals the version of a readable one. The prefix keeps the former name
 * of the app on purpose, as in `versionHash`: another one would no longer match
 * the stored versions.
 */
export function unreadableVersionHash(data: {
  bookingDate: string;
  amountText: string;
  description: string;
}): string {
  return sha256Hex(
    ["fbo-bank-unreadable-v1", data.bookingDate, data.amountText, data.description].join("\u0000"),
  );
}

/** The types of balance taken first, in this order: closing booked, then closing available. */
export const PREFERRED_BALANCE_TYPES = ["CLBD", "CLAV"] as const;

/** The balance of an account of a bank the app keeps, read from what the bank gives. */
export type PickedBalance = {
  /** In the smallest unit of `currency`; negative for a debt. */
  amountMinor: bigint;
  currency: string;
  /** As the bank names it, for example `CLBD`. */
  balanceType: string;
  /** `YYYY-MM-DD`; null when the bank gives none. */
  referenceDate: string | null;
};

/** The balance chosen among those the bank gave, and the currencies of those skipped. */
export type BalancePick = {
  /** Null when the bank gave no balance in the currency of the account. */
  balance: PickedBalance | null;
  /**
   * The currencies, other than the one of the account, of the balances
   * skipped, without repeats and in order; a warning when not empty.
   */
  otherCurrencies: string[];
};

/**
 * The balance of an account in `accountCurrency` among `balances` as the bank
 * gave them: a balance in another currency is skipped (its currency named in
 * `otherCurrencies`, a warning), and of the others the closing booked one
 * (`CLBD`) is taken, else the closing available one (`CLAV`), else the first
 * of the list. Its amount is a decimal with an optional minus sign, read as
 * `amountMinor` reads a transaction: an amount it cannot read is an error
 * (`invalid_response`), never rounded.
 */
export function pickBalance(balances: readonly BankBalance[], accountCurrency: string): BalancePick {
  const inCurrency = balances.filter((balance) => balance.amount.currency === accountCurrency);
  const otherCurrencies = [
    ...new Set(
      balances
        .filter((balance) => balance.amount.currency !== accountCurrency)
        .map((balance) => balance.amount.currency),
    ),
  ].sort();
  const chosen =
    PREFERRED_BALANCE_TYPES.map((type) =>
      inCurrency.find((balance) => balance.balanceType === type),
    ).find((balance) => balance !== undefined) ?? inCurrency[0];
  if (chosen === undefined) {
    return { balance: null, otherCurrencies };
  }
  const negative = chosen.amount.amount.startsWith("-");
  const magnitude = unsignedMinor(
    negative ? chosen.amount.amount.slice(1) : chosen.amount.amount,
    accountCurrency,
  );
  return {
    balance: {
      amountMinor: negative ? -magnitude : magnitude,
      currency: accountCurrency,
      balanceType: chosen.balanceType,
      referenceDate: chosen.referenceDate,
    },
    otherCurrencies,
  };
}
