// The glossary of terms (`termGlossary` in pl.ts) against the views: every
// value of a name map behind a badge or a state has its explanation, every
// explanation keeps the writing rules, every entry is still used by a term in
// the code, and no badge is drawn without its explanation. The lists below
// grow with the terms; the type of the glossary already refuses a missing or
// unknown key of `TermKey` at build time.

import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  bankAccountUsageNames,
  bankConnectionStatusNames,
  bankHeldReasonNames,
  bankSyncOutcomeNames,
  categoryTypeNames,
  chatProposalStatusNames,
  classificationStateNames,
  occurrenceStatusNames,
  openingBalanceStatusNames,
  reportingClassNames,
  reportingScopeNames,
  type TermKey,
  termGlossary,
} from "@/i18n/pl";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/**
 * The name maps whose values a badge or a state shows, each with the family
 * of its glossary keys: the value `v` of the map is explained by `family.v`.
 */
const BADGE_NAME_MAPS: ReadonlyArray<readonly [family: string, names: Record<string, string>]> = [
  ["classificationState", classificationStateNames],
  ["chatProposalStatus", chatProposalStatusNames],
  ["openingBalanceStatus", openingBalanceStatusNames],
  ["occurrenceStatus", occurrenceStatusNames],
  ["bankSyncOutcome", bankSyncOutcomeNames],
  ["bankConnectionStatus", bankConnectionStatusNames],
  ["bankHeldReason", bankHeldReasonNames],
  ["reportingScope", reportingScopeNames],
  ["reportingClass", reportingClassNames],
  ["bankAccountUsage", bankAccountUsageNames],
  ["categoryType", categoryTypeNames],
];

/**
 * The files outside `src/components/ui/` that may draw a bare `Badge`, each
 * with its reason. Every other badge is a `TermBadge`.
 */
const BARE_BADGE_ALLOWED: ReadonlyArray<{ file: string; reason: string }> = [
  {
    file: "src/components/app-shell/open-proposals-count.tsx",
    reason: "a number inside a menu link, where no button can go",
  },
];

/**
 * An import of the shared badge, by the alias or by a relative path: a path
 * that ends in `/ui/badge`, or `./badge` from a neighbour of the badge.
 */
const BADGE_IMPORT = /\b(from|import)\s*\(?\s*["'](@\/components\/ui|(\.\.?\/)+(components\/)?ui|\.)\/badge["']/;

const MAX_LENGTH = 300;
const MAX_SENTENCES = 2;

/**
 * The sentences of a text: one ends at ".", "!" or "?" followed by a space
 * and a capital letter (or an opening „), or at the end of the text, so a
 * date such as "1. dzień" ends none.
 */
function sentenceCount(text: string): number {
  return (text.match(/[.!?](?=\s+[„\p{Lu}])/gu) ?? []).length + 1;
}

const entries = Object.entries(termGlossary) as [TermKey, string][];

/** The source files of src/ outside the glossary and the tests. */
const SOURCES = globSync("src/**/*.{ts,tsx}", {
  cwd: ROOT,
  exclude: ["**/*.test.ts", "src/i18n/pl.ts"],
}).sort();

/** The code of a file without its comments, so a key named in a comment does not count. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

/**
 * The code a term may be used in: the sources above, plus the glossary's own
 * file, whose sentences built of parts (`term: "key"`) are terms too. Its
 * entries (`key: "text"`) take none of the forms of a term, so they never
 * count as a use of themselves.
 */
const code = [...SOURCES, "src/i18n/pl.ts"]
  .map((path) => withoutComments(readFileSync(`${ROOT}${path}`, "utf8")))
  .join("\n");

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Whether a key is used in `code` in one of the forms a term takes: a single
 * key as `term="key"`, `term: "key"` or `titleTerm="key"`; a key of a family
 * as a `term` value that starts with `` `family.${ `` or `"family.`. Any
 * other literal does not count, since many keys are also routes, properties
 * or parameters.
 */
function isUsed(key: TermKey): boolean {
  const dot = key.indexOf(".");
  if (dot === -1) {
    const name = escaped(key);
    return new RegExp(`(\\bterm(=|:\\s*)|\\btitleTerm=)["']${name}["']`).test(code);
  }
  const family = escaped(key.slice(0, dot));
  return new RegExp(`\\bterm(=\\{?|:\\s*)(\`${family}\\.\\$\\{|["']${family}\\.)`).test(code);
}

describe("the glossary of terms", () => {
  it.each(BADGE_NAME_MAPS)("explains every value of the badge family %s", (family, names) => {
    for (const value of Object.keys(names)) {
      expect(termGlossary, `${family}.${value} has an explanation`).toHaveProperty([
        `${family}.${value}`,
      ]);
    }
  });

  it.each(entries)("keeps the writing rules in %s", (key, text) => {
    expect(text.trim(), key).not.toBe("");
    expect(text.length, `${key} has at most ${MAX_LENGTH} characters`).toBeLessThanOrEqual(
      MAX_LENGTH,
    );
    expect(text.endsWith("."), `${key} ends with a full stop`).toBe(true);
    expect(sentenceCount(text), `${key} has at most ${MAX_SENTENCES} sentences`).toBeLessThanOrEqual(
      MAX_SENTENCES,
    );
  });

  it("counts sentences without splitting at a date", () => {
    expect(sentenceCount("Saldo na 1. dzień miesiąca.")).toBe(1);
    expect(sentenceCount("Pierwsze zdanie. Drugie zdanie.")).toBe(2);
    expect(sentenceCount("Pierwsze? „Drugie”. Trzecie!")).toBe(3);
  });

  it("finds the sources to scan", () => {
    expect(SOURCES).toContain("src/components/ui/term.tsx");
    expect(SOURCES).not.toContain("src/i18n/pl.ts");
  });

  it.each(entries.map(([key]) => key))("uses the entry %s in a term", (key) => {
    expect(isUsed(key), `${key} is used as a term in src/`).toBe(true);
  });

  it("sees an import of the badge by the alias and by a relative path", () => {
    for (const source of [
      'import { Badge } from "@/components/ui/badge";',
      "import { Badge } from '../ui/badge';",
      'import { Badge } from "../../components/ui/badge";',
      'import { Badge } from "./badge";',
      'const { Badge } = await import("@/components/ui/badge");',
      'export { Badge } from "@/components/ui/badge";',
    ]) {
      expect(BADGE_IMPORT.test(source), source).toBe(true);
    }
    for (const source of [
      'import { TermBadge } from "@/components/ui/term";',
      'import { Badge } from "@/components/ui/badge-group";',
      'import { badges } from "./badges";',
    ]) {
      expect(BADGE_IMPORT.test(source), source).toBe(false);
    }
  });

  it("draws no bare Badge outside src/components/ui/ but the allowed files", () => {
    const importers = SOURCES.filter(
      (path) =>
        !path.startsWith("src/components/ui/") &&
        BADGE_IMPORT.test(withoutComments(readFileSync(`${ROOT}${path}`, "utf8"))),
    );
    for (const allowed of BARE_BADGE_ALLOWED) {
      expect(allowed.reason.trim(), allowed.file).not.toBe("");
    }
    expect(importers).toEqual(BARE_BADGE_ALLOWED.map((allowed) => allowed.file).sort());
  });
});
