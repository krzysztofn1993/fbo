// The patterns of the rules `description_pattern`: regular expressions with
// the flags `iu`, tested on the normalised description (`normalizeText`). The
// form writes "opis zawiera" and "opis jest równy" as patterns too
// (`containsPattern`, `equalsPattern`), and the list reads such a pattern back
// in those words (`describePattern`), so only a pattern written by hand shows
// as an expression. One place checks that a pattern is safe to run on every
// description (`checkPattern`), by the rules of the old version and stricter
// ones against long backtracking.
//
// Imports only relative `.ts` paths, so the browser, plain `node` scripts and
// the database tests can all load it.

import { normalizeText } from "./normalize.ts";

/** The longest pattern, in code points, as `classification_rules_pattern_check` counts them. */
export const PATTERN_MAX_LENGTH = 256;

/** The flags every pattern runs with: case-insensitive, Unicode. */
const PATTERN_FLAGS = "iu";

/** Why a pattern is refused. */
export type PatternProblem = "empty" | "too-long" | "invalid" | "unsafe";

export type PatternCheck = { ok: true } | { ok: false; reason: PatternProblem };

/** The characters of the syntax `escapePattern` escapes, and `/`. */
const SYNTAX_CHARACTERS = new Set([..."^$\\.*+?()[]{}|/"]);

/** A quantifier of a pattern: its length with a lazy `?`, and how far it repeats. */
type Quantifier = {
  length: number;
  /** Whether it can match its item more than once (all but `?`, `{0,1}`, `{1}`). */
  repeats: boolean;
  /** Whether it has no small bound (`*`, `+`, `{n,}` or `{n,m}` above `BOUNDED_REPEAT_MAX`). */
  unbounded: boolean;
};

/** The largest upper bound of `{n,m}` that does not count as unbounded. */
const BOUNDED_REPEAT_MAX = 10;

/** The most unbounded quantifiers one pattern may have. */
const UNBOUNDED_QUANTIFIERS_MAX = 2;

/**
 * The quantifier at `index` of `pattern` (`*`, `+`, `?` or `{n}`, `{n,}`,
 * `{n,m}`), with its lazy `?`, or null when there is none.
 */
function quantifierAt(pattern: string, index: number): Quantifier | null {
  const char = pattern[index];
  let quantifier: Quantifier | null = null;
  if (char === "*" || char === "+") {
    quantifier = { length: 1, repeats: true, unbounded: true };
  } else if (char === "?") {
    quantifier = { length: 1, repeats: false, unbounded: false };
  } else if (char === "{") {
    const match = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(index));
    if (match !== null) {
      const min = Number(match[1]);
      const max = match[2] === undefined ? min : match[3] === "" ? Infinity : Number(match[3]);
      quantifier = {
        length: match[0].length,
        repeats: max > 1,
        unbounded: max > BOUNDED_REPEAT_MAX,
      };
    }
  }
  if (quantifier !== null && pattern[index + quantifier.length] === "?") {
    quantifier.length += 1;
  }
  return quantifier;
}

/**
 * Whether a pattern that compiles could take very long on a long description
 * (the regular expressions of JavaScript backtrack): a back-reference
 * (`\1`…`\9`, `\k<name>`), a lookbehind, an atomic group, a group with a
 * quantifier inside followed by a quantifier (`(a+)+`), a group with an
 * alternative inside repeated by a quantifier (`(\w|\d)+`, `((a|b)c)*`),
 * more than one `.*` or `.+`, or more than `UNBOUNDED_QUANTIFIERS_MAX`
 * unbounded quantifiers (`\w*\w*\w*`). The two shapes of a repeated group
 * take time exponential in the length of the description, the quantifiers a
 * power of it; two unbounded quantifiers stay at most about a second on a
 * description of the longest normalised length.
 */
function isUnsafe(pattern: string): boolean {
  const groups: { quantified: boolean; alternation: boolean }[] = [];
  let inClass = false;
  let previousWasDot = false;
  let wildcards = 0;
  let unbounded = 0;
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index];
    if (char === "\\") {
      const next = pattern[index + 1] ?? "";
      if (!inClass && (/[1-9]/.test(next) || (next === "k" && pattern[index + 2] === "<"))) {
        return true;
      }
      // `\p{…}` and `\u{…}` take their braces along.
      const braced =
        /[pPu]/.test(next) && pattern[index + 2] === "{"
          ? pattern.indexOf("}", index + 2)
          : -1;
      index = braced === -1 ? index + 2 : braced + 1;
      previousWasDot = false;
      continue;
    }
    if (inClass) {
      inClass = char !== "]";
      index += 1;
      previousWasDot = false;
      continue;
    }
    if (char === "[") {
      inClass = true;
      index += 1;
      previousWasDot = false;
      continue;
    }
    if (char === "|") {
      for (const open of groups) {
        open.alternation = true;
      }
      index += 1;
      previousWasDot = false;
      continue;
    }
    if (char === "(") {
      if (
        pattern.startsWith("(?<=", index) ||
        pattern.startsWith("(?<!", index) ||
        pattern.startsWith("(?>", index)
      ) {
        return true;
      }
      groups.push({ quantified: false, alternation: false });
      if (pattern[index + 1] !== "?") {
        index += 1;
      } else if (pattern[index + 2] === "<") {
        const end = pattern.indexOf(">", index + 3);
        index = end === -1 ? pattern.length : end + 1;
      } else {
        index += 3;
      }
      previousWasDot = false;
      continue;
    }
    if (char === ")") {
      const group = groups.pop();
      index += 1;
      const quantifier = quantifierAt(pattern, index);
      if (quantifier !== null) {
        if (group?.quantified === true || (group?.alternation === true && quantifier.repeats)) {
          return true;
        }
        if (quantifier.unbounded) {
          unbounded += 1;
          if (unbounded > UNBOUNDED_QUANTIFIERS_MAX) {
            return true;
          }
        }
        for (const open of groups) {
          open.quantified = true;
        }
        index += quantifier.length;
      }
      previousWasDot = false;
      continue;
    }
    const quantifier = quantifierAt(pattern, index);
    if (quantifier !== null) {
      if (previousWasDot && (char === "*" || char === "+")) {
        wildcards += 1;
        if (wildcards > 1) {
          return true;
        }
      }
      if (quantifier.unbounded) {
        unbounded += 1;
        if (unbounded > UNBOUNDED_QUANTIFIERS_MAX) {
          return true;
        }
      }
      for (const open of groups) {
        open.quantified = true;
      }
      index += quantifier.length;
      previousWasDot = false;
      continue;
    }
    previousWasDot = char === ".";
    index += 1;
  }
  return false;
}

/**
 * Whether `pattern` can be saved: not blank, at most `PATTERN_MAX_LENGTH`
 * code points, a regular expression with the flags `iu`, and safe to run
 * (`unsafe`: see `isUnsafe`).
 */
export function checkPattern(pattern: string): PatternCheck {
  if (pattern.trim() === "") {
    return { ok: false, reason: "empty" };
  }
  if (Array.from(pattern).length > PATTERN_MAX_LENGTH) {
    return { ok: false, reason: "too-long" };
  }
  try {
    new RegExp(pattern, PATTERN_FLAGS);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  return isUnsafe(pattern) ? { ok: false, reason: "unsafe" } : { ok: true };
}

/**
 * The text with each character of the syntax escaped (`^ $ \ . * + ? ( ) [ ]
 * { } |` and `/`), and nothing else, so the pattern stays readable. Not
 * `RegExp.escape`, which also escapes a first letter or digit as `\x…`.
 */
export function escapePattern(text: string): string {
  return Array.from(text, (char) => (SYNTAX_CHARACTERS.has(char) ? `\\${char}` : char)).join("");
}

/** The pattern "opis zawiera" `text`: the normalised text, escaped. */
export function containsPattern(text: string): string {
  return escapePattern(normalizeText(text));
}

/** The pattern "opis jest równy" `text`: the normalised text, escaped, from start to end. */
export function equalsPattern(text: string): string {
  return `^${escapePattern(normalizeText(text))}$`;
}

/**
 * The text a pattern of escaped characters and plain ones stands for, or null
 * when it has any other syntax (or is empty). A plain `/` is a plain
 * character too.
 */
function literalText(pattern: string): string | null {
  let text = "";
  const chars = Array.from(pattern);
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    if (char === "\\") {
      const next = chars[index + 1];
      if (next === undefined || !SYNTAX_CHARACTERS.has(next)) {
        return null;
      }
      text += next;
      index += 1;
    } else if (SYNTAX_CHARACTERS.has(char) && char !== "/") {
      return null;
    } else {
      text += char;
    }
  }
  return text === "" ? null : text;
}

/** How a pattern reads in words: "opis jest równy" or "opis zawiera" a text, or an expression. */
export type PatternDescription = {
  mode: "equals" | "contains" | "regex";
  /** The text for `equals` and `contains`; the pattern itself for `regex`. */
  text: string;
};

/**
 * The pattern in words: `^text$` of a plain text as `equals`, a plain text as
 * `contains`, anything else as `regex` with the pattern itself.
 */
export function describePattern(pattern: string): PatternDescription {
  if (pattern.length >= 2 && pattern.startsWith("^") && pattern.endsWith("$")) {
    const text = literalText(pattern.slice(1, -1));
    if (text !== null) {
      return { mode: "equals", text };
    }
  }
  const text = literalText(pattern);
  return text === null ? { mode: "regex", text: pattern } : { mode: "contains", text };
}

/** The pattern as a regular expression with the flags `iu`; throws for one `checkPattern` refuses as invalid. */
export function compilePattern(pattern: string): RegExp {
  return new RegExp(pattern, PATTERN_FLAGS);
}

/** Whether the description matches the pattern, once normalised; no description never matches. */
export function matchesDescription(compiled: RegExp, description: string | null): boolean {
  return description !== null && compiled.test(normalizeText(description));
}

/** What a rule matches, in words: a pattern read by `describePattern`, or the name of the other party. */
export type RuleMatch = PatternDescription | { mode: "counterparty"; text: string };

/** What the rule matches, in words. */
export function describeRule(rule: {
  pattern: string | null;
  counterpartyName: string | null;
}): RuleMatch {
  return rule.pattern !== null
    ? describePattern(rule.pattern)
    : { mode: "counterparty", text: rule.counterpartyName ?? "" };
}

/** How the form of a rule writes its pattern: from a text it contains or equals, or by hand. */
export const PATTERN_MODES = ["contains", "equals", "regex"] as const;
export type PatternMode = (typeof PATTERN_MODES)[number];

/**
 * How the form of a rule says what it matches: one of the modes of a pattern
 * of the description, or "kontrahent jest równy" (`counterparty`), a rule
 * `counterparty_exact` on the name of the other party.
 */
export const RULE_MODES = [...PATTERN_MODES, "counterparty"] as const;
export type RuleMode = (typeof RULE_MODES)[number];

/** The pattern the form writes for `text` in the mode `mode`; an expression stays as it was typed. */
export function patternFor(mode: PatternMode, text: string): string {
  switch (mode) {
    case "contains":
      return containsPattern(text);
    case "equals":
      return equalsPattern(text);
    case "regex":
      return text;
  }
}
