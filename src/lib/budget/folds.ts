// The parts of the budget page the user folded, remembered in the browser in
// one cookie, so a reload and a later visit start as they were left. The
// browser writes the cookie on each toggle (`budget-folds.tsx`), and the
// request-time budget part reads it (`src/app/(app)/budget/month-budget.tsx`),
// so the first render is already right. It holds interface state only, never
// data, so it is not `HttpOnly`.
//
// The value is the folded keys joined by `.`, oldest first: the pool
// (`pool`), the suggestions card (`suggestions`), the lists of fixed
// occurrences (`fixed`) and a root category group (`root-<category id>`). The
// cookie comes from outside, so every entry is checked: an entry of no known
// form is dropped, a repeated one keeps only its newest place, and at most
// `BUDGET_FOLDS_MAX` root keys are kept, the newest, while the three named
// keys always stay (they are folded once and early, so a cap on every key
// would forget them first). A root key is 42 bytes with its separator, so the
// cookie stays below the 4096 bytes after which a browser drops it without an
// error. A value with no valid entry folds nothing.
//
// Each toggle applies its one change to the cookie as it is now
// (`toggleBudgetFold` on `readBudgetFoldsCookie`), so two tabs of the budget
// do not overwrite each other's choices.
//
// Pure, and loaded by the browser and by the tests, so it imports only
// relative `.ts` paths.

import { z } from "zod";

import { type CategoryId, CategoryIdSchema } from "../ids.ts";

export const BUDGET_FOLDS_COOKIE = "fbo_budget_folds";

/** The most root keys the cookie keeps; the newest win. The named keys always stay. */
export const BUDGET_FOLDS_MAX = 80;

/** One year, in seconds. */
const MAX_AGE_SECONDS = 31_536_000;

const SEPARATOR = ".";

const ROOT_PREFIX = "root-";

export type BudgetFoldKey = "pool" | "suggestions" | "fixed" | `root-${string}`;

/** `root-` followed by the ID of a category. */
function isRootKey(value: unknown): value is `root-${string}` {
  return (
    typeof value === "string" &&
    value.startsWith(ROOT_PREFIX) &&
    CategoryIdSchema.safeParse(value.slice(ROOT_PREFIX.length)).success
  );
}

const BudgetFoldKeySchema = z.union([
  z.enum(["pool", "suggestions", "fixed"]),
  z.custom<`root-${string}`>(isRootKey),
]);

/** The key of the group of a root category. */
export function rootFoldKey(rootId: CategoryId): BudgetFoldKey {
  return `${ROOT_PREFIX}${rootId}`;
}

/**
 * The valid keys of `entries`, oldest first: each once, at its newest place,
 * the named keys all, and at most `BUDGET_FOLDS_MAX` root keys, the newest.
 */
function normalize(entries: readonly string[]): BudgetFoldKey[] {
  const newestFirst: BudgetFoldKey[] = [];
  const seen = new Set<string>();
  let roots = 0;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const parsed = BudgetFoldKeySchema.safeParse(entries[index]);
    if (!parsed.success || seen.has(parsed.data)) {
      continue;
    }
    seen.add(parsed.data);
    if (isRootKey(parsed.data)) {
      if (roots === BUDGET_FOLDS_MAX) {
        continue;
      }
      roots += 1;
    }
    newestFirst.push(parsed.data);
  }
  return newestFirst.reverse();
}

/** `keys` with `key` folded (moved to the end, the newest) or unfolded (left out), under the same rules. */
export function toggleBudgetFold(
  keys: readonly BudgetFoldKey[],
  key: BudgetFoldKey,
  fold: boolean,
): BudgetFoldKey[] {
  const others = keys.filter((other) => other !== key);
  return normalize(fold ? [...others, key] : others);
}

/** The folded keys of the value of the cookie; none when it is missing or malformed. */
export function parseBudgetFolds(value: string | undefined): BudgetFoldKey[] {
  if (value === undefined || value === "") {
    return [];
  }
  return normalize(value.split(SEPARATOR));
}

/** The folded keys of the cookie in `document.cookie` (`name=value; …`); none when it is missing. */
export function readBudgetFoldsCookie(documentCookie: string): BudgetFoldKey[] {
  const prefix = `${BUDGET_FOLDS_COOKIE}=`;
  const entry = documentCookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return parseBudgetFolds(entry?.slice(prefix.length));
}

/** The value of the cookie for `keys`, oldest first, with the same rules as the parser. */
export function serializeBudgetFolds(keys: readonly BudgetFoldKey[]): string {
  return normalize(keys).join(SEPARATOR);
}

/** The whole `document.cookie` assignment that remembers `keys`; `Secure` on HTTPS. */
export function budgetFoldsCookie(
  keys: readonly BudgetFoldKey[],
  { secure }: { secure: boolean },
): string {
  const attributes = [
    `${BUDGET_FOLDS_COOKIE}=${serializeBudgetFolds(keys)}`,
    "Path=/budget",
    `Max-Age=${MAX_AGE_SECONDS}`,
    "SameSite=Lax",
  ];
  if (secure) {
    attributes.push("Secure");
  }
  return attributes.join("; ");
}
