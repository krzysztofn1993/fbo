// The form of a description and of the name of the other party that the
// classification rules compare: the same rules as the old version, so a
// pattern moved over from it matches the same transactions.
//
// Imports nothing, so the browser, plain `node` scripts and the database tests
// can all load it.

/** The longest normalised text, in code points; the rest is cut off. */
export const NORMALIZED_TEXT_MAX_LENGTH = 2000;

/**
 * The text in its compatibility form (NFKC: a no-break space becomes a space,
 * a full-width letter a letter), each run of Unicode white space as one
 * space, trimmed, and cut to `NORMALIZED_TEXT_MAX_LENGTH` code points.
 */
export function normalizeText(text: string): string {
  const collapsed = text.normalize("NFKC").replace(/\s+/gu, " ").trim();
  const codePoints = Array.from(collapsed);
  return codePoints.length <= NORMALIZED_TEXT_MAX_LENGTH
    ? collapsed
    : codePoints.slice(0, NORMALIZED_TEXT_MAX_LENGTH).join("");
}

/**
 * The name of the other party as a rule `counterparty_exact` stores and shows
 * it: normalised (`normalizeText`), in the case it was written in, so a rule
 * made from a transaction reads as the transaction does.
 */
export function normalizeCounterparty(name: string): string {
  return normalizeText(name);
}

/**
 * The name of the other party as a rule `counterparty_exact` compares it:
 * normalised and in capitals, so "sklep 1" and "SKLEP 1" are the same party.
 */
export function counterpartyKey(name: string): string {
  return normalizeCounterparty(name).toLocaleUpperCase("pl");
}

/**
 * The longest name of the other party of a rule, in code points, as
 * `classification_rules_counterparty_name_check` counts them.
 */
export const COUNTERPARTY_NAME_MAX_LENGTH = 200;

/** Why the name of the other party of a rule is refused. */
export type CounterpartyNameProblem = "empty" | "counterparty-too-long";

/**
 * The name of the other party as a rule `counterparty_exact` stores it
 * (`normalizeCounterparty`), or why it cannot be one: blank once normalised,
 * or longer than `COUNTERPARTY_NAME_MAX_LENGTH`.
 */
export function checkCounterpartyName(
  name: string,
): { ok: true; name: string } | { ok: false; reason: CounterpartyNameProblem } {
  const normalized = normalizeCounterparty(name);
  if (normalized === "") {
    return { ok: false, reason: "empty" };
  }
  if (Array.from(normalized).length > COUNTERPARTY_NAME_MAX_LENGTH) {
    return { ok: false, reason: "counterparty-too-long" };
  }
  return { ok: true, name: normalized };
}
