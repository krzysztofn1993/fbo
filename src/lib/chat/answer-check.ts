// The check of the numbers in a finished answer: every amount the answer
// writes must be an amount of its results, so a number the model got wrong
// (10 or 100 times too big, a sum it made up) is shown to the user.
//
// - An amount in the answer is a number directly before or after a marker of
//   a currency (one space allowed between them): its ISO code, its symbol as
//   `formatAmount` writes it ("zł", "€"), or a Polish word for it ("złotych"
//   for PLN, "euro" for EUR). A number without a marker (a count, a year, a
//   percentage, a date) is never checked.
// - It is read with the decimal places of its currency and compared without
//   its sign, because an expense is positive in the views and negative on a
//   transaction.
// - It is allowed when it equals, in its currency, an amount cell of a query
//   without an error (`chatCell`), an amount of a totals row, a range total
//   (`totalsRangeSums`), an amount the model read in the conversation before
//   (the question, or an earlier answer that passed this check), or the
//   difference of two of these. A sum is never allowed: it comes from SQL or
//   from the range total.
// - An amount in space-separated groups also passes when it is allowed
//   without its leading groups, since a digit that ends a name ("Podkategoria
//   1 984,00 zł") is read as its first group.
//
// Read in the browser and by plain `node` scripts, so it imports only
// packages and relative `.ts` paths.

import { currencyFractionDigits, formatAmount } from "../money/format.ts";
import { TOTALS_AMOUNT_FIELDS, totalsRangeSums } from "./amounts.ts";
import type { ChatEvidence } from "./conversation.ts";
import { chatCell } from "./evidence.ts";

/** An amount written in an answer: its text as written, its size and currency. */
export type AnswerAmount = { text: string; amountMinor: bigint; currency: string };

/**
 * Currencies whose markers are read even when the evidence has none of them,
 * so an amount in a currency the results never mention is flagged too.
 */
const KNOWN_CURRENCIES = ["PLN", "EUR", "USD", "GBP", "CHF"] as const;

/** Polish words for a currency, besides its code and symbol. */
const CURRENCY_WORDS: Record<string, readonly string[]> = {
  PLN: ["złotych", "złotego", "złote", "złoty"],
  EUR: ["euro"],
};

/** A space between digit groups or between a number and its marker. */
const SPACE = "[ \\u00a0\\u202f\\u2009]";

/**
 * The whole part of a number: digits, optionally in groups of three separated
 * by a space, or by a dot when a decimal comma follows ("266.656,00").
 */
const WHOLE = `(\\d{1,3}(?:${SPACE}\\d{3})+|\\d{1,3}(?:\\.\\d{3})+(?=,\\d)|\\d+)`;

/** A number: its whole part, then optionally a decimal comma or dot with its decimal places. */
const NUMBER = `${WHOLE}(?:[,.](\\d+))?`;

/**
 * A number written after its marker must have decimal places ("PLN 2 466,56"),
 * so a count or a year after a currency name ("w PLN 12 transakcji") is not
 * read as an amount.
 */
const DECIMAL_NUMBER = `${WHOLE}[,.](\\d+)`;

/** What separates the digit groups of a whole part. */
const GROUP_SEPARATORS = /[ \u00a0\u202f\u2009.]/g;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The symbol of `currency` as `formatAmount` writes it: "zł", "€", or the code. */
function currencySymbol(currency: string): string {
  return formatAmount(0n, currency)
    .replace(/[\d\s,.  -]/g, "")
    .trim();
}

function magnitude(amountMinor: bigint): bigint {
  return amountMinor < 0n ? -amountMinor : amountMinor;
}

/** The allowed magnitudes of each currency, as digit text. */
function allowedAmounts(
  evidence: readonly ChatEvidence[],
  known: readonly AnswerAmount[],
): Map<string, Set<string>> {
  const allowed = new Map<string, Set<string>>();
  const add = (currency: string, amountMinor: bigint) => {
    let set = allowed.get(currency);
    if (set === undefined) {
      set = new Set();
      allowed.set(currency, set);
    }
    set.add(magnitude(amountMinor).toString());
  };

  for (const amount of known) {
    add(amount.currency, amount.amountMinor);
  }
  for (const item of evidence) {
    if (item.kind === "query") {
      if (item.error !== undefined) {
        continue;
      }
      for (const row of item.rows) {
        row.forEach((_, column) => {
          const cell = chatCell(item.columns, row, column);
          if (cell.kind === "amount") {
            add(cell.currency, cell.amountMinor);
          }
        });
      }
    } else {
      for (const row of [...item.rows, ...totalsRangeSums(item.rows)]) {
        for (const field of TOTALS_AMOUNT_FIELDS) {
          add(row.currency, BigInt(row[field]));
        }
      }
    }
  }
  return allowed;
}

/** The regular expression of the amounts, and the currency of each marker in lower case. */
function amountMatcher(currencies: Iterable<string>): {
  pattern: RegExp;
  currencyOf: Map<string, string>;
} {
  const currencyOf = new Map<string, string>();
  for (const currency of currencies) {
    for (const marker of [currency, currencySymbol(currency), ...(CURRENCY_WORDS[currency] ?? [])]) {
      if (marker !== "" && !currencyOf.has(marker.toLowerCase())) {
        currencyOf.set(marker.toLowerCase(), currency);
      }
    }
  }
  // The longest first, so "złotych" is not read as "zł" with letters after it.
  const markers = [...currencyOf.keys()]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");
  const before = `(?<![\\p{L}\\p{N}])(${markers})${SPACE}?${DECIMAL_NUMBER}(?![\\p{N}]|[,.]\\p{N})`;
  const after = `(?<![\\p{N},.])${NUMBER}${SPACE}?(${markers})(?![\\p{L}\\p{N}])`;
  return { pattern: new RegExp(`${before}|${after}`, "giu"), currencyOf };
}

/** The minor units of a number read in `currency`, or null when it has too many decimal places. */
function readMinor(whole: string, fraction: string | undefined, currency: string): bigint | null {
  const digits = currencyFractionDigits(currency);
  const decimals = fraction ?? "";
  if (decimals.length > digits) {
    return null;
  }
  return BigInt(whole.replace(GROUP_SEPARATORS, "") + decimals.padEnd(digits, "0"));
}

/** The amounts written in `answer`, each once per currency and size, in the order they come. */
function answerAmounts(answer: string, currencies: Iterable<string>): AnswerAmount[] {
  const { pattern, currencyOf } = amountMatcher(currencies);
  const amounts: AnswerAmount[] = [];
  const seen = new Set<string>();
  for (const match of answer.matchAll(pattern)) {
    const [text, markerBefore, wholeBefore, fractionBefore, wholeAfter, fractionAfter, markerAfter] =
      match;
    const marker = markerBefore ?? markerAfter;
    const whole = wholeBefore ?? wholeAfter;
    const fraction = markerBefore === undefined ? fractionAfter : fractionBefore;
    const currency = currencyOf.get(marker.toLowerCase());
    if (currency === undefined) {
      continue;
    }
    const amountMinor = readMinor(whole, fraction, currency);
    // A number with more decimal places than its currency is not an amount
    // of it ("1.234 zł" groups thousands with a dot).
    if (amountMinor === null) {
      continue;
    }
    const key = `${currency}\u0000${amountMinor}`;
    if (!seen.has(key)) {
      seen.add(key);
      amounts.push({ text: text.trim(), amountMinor, currency });
    }
  }
  return amounts;
}

/**
 * The amounts written in `text`, read with the markers of the known
 * currencies and of `currencies`, each once per currency and size.
 */
export function textAmounts(text: string, currencies: Iterable<string> = []): AnswerAmount[] {
  return answerAmounts(text, new Set([...KNOWN_CURRENCIES, ...currencies]));
}

/** Whether `amountMinor` is an allowed value of `set`, or the difference of two. */
function isAllowed(set: ReadonlySet<string>, amountMinor: bigint): boolean {
  if (set.has(amountMinor.toString())) {
    return true;
  }
  for (const value of set) {
    if (set.has((BigInt(value) + amountMinor).toString())) {
      return true;
    }
  }
  return false;
}

/** A whole part written in space-separated groups of three. */
const SPACED_WHOLE = new RegExp(`\\d{1,3}(?:${SPACE}\\d{3})+`);

/**
 * The ways to read an amount written as `text`: its value, and when its
 * whole part is written in space-separated groups, the values without one or
 * more of its leading groups, as long as the rest does not start with a
 * zero. A digit that ends a name is then read as the first group of the
 * amount after it: "Podkategoria 1 984,00 zł" is 1 984,00 zł or 984,00 zł.
 */
function readings({ text, amountMinor, currency }: AnswerAmount): bigint[] {
  const result = [amountMinor];
  const spaced = SPACED_WHOLE.exec(text);
  if (spaced === null) {
    return result;
  }
  const groups = spaced[0].split(new RegExp(SPACE));
  const digits = BigInt(currencyFractionDigits(currency));
  for (let kept = groups.length - 1; kept >= 1; kept -= 1) {
    if (groups[groups.length - kept].startsWith("0")) {
      continue;
    }
    result.push(amountMinor % 10n ** (3n * BigInt(kept) + digits));
  }
  return result;
}

/**
 * The amounts of `answer` that equal no allowed value of `evidence` and
 * `known` in their currency: no amount of a result, of a range total, no
 * amount the model already read in the conversation (`known`), nor the
 * difference of two such amounts. The differences are never listed: `x` is a
 * difference when some allowed `a` has `a + x` allowed too, one pass per
 * amount of the answer.
 *
 * An amount whose whole part is written in space-separated groups also
 * passes when it is allowed without one or more of its leading groups
 * (`readings`), because a name that ends in a digit, such as "Podkategoria 1",
 * glues that digit to the amount after it. The accepted limit: a wrong amount
 * that is an allowed one with extra groups in front ("1 984,00 zł" when only
 * 984,00 zł is in the results) passes too. A wrong number of digits in the
 * groups themselves (266 656,00 zł for 2 666,56 zł) is still flagged.
 */
export function answerAmountMismatches(
  answer: string,
  evidence: readonly ChatEvidence[],
  known: readonly AnswerAmount[] = [],
): AnswerAmount[] {
  const allowed = allowedAmounts(evidence, known);
  const amounts = answerAmounts(answer, new Set([...KNOWN_CURRENCIES, ...allowed.keys()]));
  return amounts.filter((amount) => {
    const set = allowed.get(amount.currency);
    return set === undefined || !readings(amount).some((minor) => isAllowed(set, minor));
  });
}
