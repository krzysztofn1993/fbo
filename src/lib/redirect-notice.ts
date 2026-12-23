// The notice a save that ends in a redirect leaves for the page it goes to:
// a Server Action (or the return from a bank, a Route Handler) sets it in a
// one-shot cookie right before the redirect (`redirect-notice-server.ts`),
// the shell of the signed-in pages reads it once and shows it as a toast
// (`RedirectNoticeToast`), and the browser deletes it, so a refresh never
// brings it back. The address keeps only what the page shows, never the
// answer of a save.
//
// Each notice is a kind with its numbers and names, checked with Zod where
// it is read back, since the cookie comes from the browser; its Polish text
// is built here from `src/i18n/pl.ts`. The cookie carries no secret,
// description, amount or account number: only counts and names. Its payload
// keeps the time it was set (`at`), so two equal notices in a row (the same
// person renamed twice) are still two toasts.

import { z } from "zod";

import {
  applyRulesTexts,
  bulkSuggestionTexts,
  bulkTagsTexts,
  categorySuggestionsTexts,
  redirectNoticeTexts,
  ruleProposalTexts,
} from "@/i18n/pl";
import type { Answer } from "@/lib/answer-toast";
import { AUTHORIZATION_ERRORS, authorizationErrorMessages } from "@/lib/banking/action-state";
import { BULK_TAG_CHANGES } from "@/lib/tags/bulk-tags";
import { SUGGESTION_DECISIONS } from "@/lib/transactions/move-selection";

/** The name of the cookie. */
export const REDIRECT_NOTICE_COOKIE = "kn_notice";

/** How long the cookie lives when no page reads it, in seconds. */
export const REDIRECT_NOTICE_MAX_AGE_SECONDS = 60;

/**
 * The longest name a notice carries, in characters (code points); a longer
 * one is cut by `noticeName` when the notice is set. Short enough that a
 * notice with two names stays well under the 4 KB a browser keeps of a
 * cookie, even when every character takes 12 bytes once encoded.
 */
export const NOTICE_NAME_MAX_LENGTH = 100;

/** The length of `text` in characters, so an emoji counts once. */
function characterCount(text: string): number {
  return Array.from(text).length;
}

const NameSchema = z
  .string()
  .min(1)
  .refine((name) => characterCount(name) <= NOTICE_NAME_MAX_LENGTH);
const CountSchema = z.number().int().min(0).max(999_999_999);

/** Every notice, by its kind. */
export const RedirectNoticeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("account-created"), name: NameSchema }),
  z.strictObject({ kind: z.literal("account-saved"), name: NameSchema }),
  z.strictObject({ kind: z.literal("account-deleted"), name: NameSchema }),
  z.strictObject({ kind: z.literal("accounts-merged"), source: NameSchema, target: NameSchema }),
  z.strictObject({ kind: z.literal("person-saved"), name: NameSchema }),
  z.strictObject({ kind: z.literal("person-deleted"), name: NameSchema }),
  z.strictObject({ kind: z.literal("tag-saved"), name: NameSchema }),
  z.strictObject({
    kind: z.literal("tag-deleted"),
    name: NameSchema,
    /** The number of transactions it was taken off. */
    count: CountSchema,
  }),
  z.strictObject({ kind: z.literal("unchanged") }),
  z.strictObject({ kind: z.literal("label-renamed"), label: NameSchema }),
  z.strictObject({ kind: z.literal("category-suggestions-updated") }),
  z.strictObject({ kind: z.literal("category-suggestions-failed") }),
  z.strictObject({ kind: z.literal("rule-created") }),
  z.strictObject({ kind: z.literal("rule-suggestions-failed") }),
  z.strictObject({
    kind: z.literal("rule-proposal-accepted"),
    created: CountSchema,
    conflicts: CountSchema,
  }),
  z.strictObject({ kind: z.literal("rule-proposal-suggestions-failed") }),
  z.strictObject({ kind: z.literal("fixed-item-created"), name: NameSchema }),
  z.strictObject({ kind: z.literal("fixed-item-deleted"), name: NameSchema }),
  z.strictObject({ kind: z.literal("transaction-created") }),
  z.strictObject({ kind: z.literal("transaction-deleted") }),
  z.strictObject({
    kind: z.literal("transactions-moved"),
    moved: CountSchema,
    alreadyThere: CountSchema,
    /** Null for an account that is gone since. */
    accountName: NameSchema.nullable(),
  }),
  z.strictObject({
    kind: z.literal("transactions-tagged"),
    change: z.enum(BULK_TAG_CHANGES),
    changed: CountSchema,
    /** The chosen transactions whose tags stayed as they were. */
    unchanged: CountSchema,
  }),
  z.strictObject({
    kind: z.literal("suggestions-decided"),
    decision: z.enum(SUGGESTION_DECISIONS),
    count: CountSchema,
  }),
  z.strictObject({ kind: z.literal("proposal-refreshed") }),
  z.strictObject({ kind: z.literal("proposal-deleted") }),
  z.strictObject({ kind: z.literal("bank-connected"), bank: NameSchema }),
  z.strictObject({ kind: z.literal("bank-disconnected"), bank: NameSchema }),
  z.strictObject({ kind: z.literal("bank-authorization-failed"), reason: z.enum(AUTHORIZATION_ERRORS) }),
]);

export type RedirectNotice = z.infer<typeof RedirectNoticeSchema>;

const PayloadSchema = z.strictObject({
  notice: RedirectNoticeSchema,
  /** When the notice was set, in milliseconds since the epoch. */
  at: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});

/** A notice with the time it was set, as the cookie holds it. */
export type RedirectNoticePayload = z.infer<typeof PayloadSchema>;

/**
 * A name cut to the length a notice carries, by whole characters (an emoji is
 * never split), ending in "…" when it was cut.
 */
export function noticeName(name: string): string {
  const characters = Array.from(name);
  return characters.length <= NOTICE_NAME_MAX_LENGTH
    ? name
    : `${characters.slice(0, NOTICE_NAME_MAX_LENGTH - 1).join("")}…`;
}

/** The fields of the kinds that hold a name. */
const NAME_FIELDS = ["name", "source", "target", "label", "bank", "accountName"] as const;

/**
 * `notice` with each of its names cut by `noticeName`, so a long name (an
 * account of the old version, which limits no length) never makes the page
 * refuse the notice and show nothing.
 */
export function fitRedirectNotice(notice: RedirectNotice): RedirectNotice {
  const fitted: Record<string, unknown> = { ...notice };
  for (const field of NAME_FIELDS) {
    const value = fitted[field];
    if (typeof value === "string") {
      fitted[field] = noticeName(value);
    }
  }
  // Only the names changed, each to a shorter string of the same kind.
  return fitted as RedirectNotice;
}

/** The value of the cookie for `notice`, set at `at` (ms), with its names cut to fit. */
export function serializeRedirectNotice(notice: RedirectNotice, at: number): string {
  return JSON.stringify({ notice: fitRedirectNotice(notice), at });
}

/** The notice of the value of the cookie (already decoded); null for none or anything invalid. */
export function parseRedirectNotice(value: string | undefined): RedirectNoticePayload | null {
  if (value === undefined || value === "") {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(value);
  } catch {
    return null;
  }
  const parsed = PayloadSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** The key that fires the toast of a notice once: one per value of the cookie. */
export function redirectNoticeKey(payload: RedirectNoticePayload): string {
  return `notice-${payload.at}`;
}

function success(message: string): Answer {
  return { tone: "success", message };
}

function warning(message: string): Answer {
  return { tone: "warning", message };
}

/** The toast of `notice`: its tone and its Polish text. */
export function redirectNoticeAnswer(notice: RedirectNotice): Answer {
  const texts = redirectNoticeTexts;
  switch (notice.kind) {
    case "account-created":
      return success(texts.accountCreated(notice.name));
    case "account-saved":
      return success(texts.accountSaved(notice.name));
    case "account-deleted":
      return success(texts.accountDeleted(notice.name));
    case "accounts-merged":
      return success(texts.accountsMerged(notice.source, notice.target));
    case "person-saved":
      return success(texts.personSaved(notice.name));
    case "person-deleted":
      return success(texts.personDeleted(notice.name));
    case "tag-saved":
      return success(texts.tagSaved(notice.name));
    case "tag-deleted":
      return success(texts.tagDeleted(notice.name, notice.count));
    case "unchanged":
      return success(texts.unchanged);
    case "label-renamed":
      return success(texts.labelRenamed(notice.label));
    case "category-suggestions-updated":
      return success(texts.categorySuggestionsUpdated);
    case "category-suggestions-failed":
      return warning(categorySuggestionsTexts.failed);
    case "rule-created":
      return success(texts.ruleCreated);
    case "rule-suggestions-failed":
      return warning(applyRulesTexts.failedAfterRule);
    case "rule-proposal-accepted":
      return success(ruleProposalTexts.accepted(notice.created, notice.conflicts));
    case "rule-proposal-suggestions-failed":
      return warning(ruleProposalTexts.acceptedFailed);
    case "fixed-item-created":
      return success(texts.fixedItemCreated(notice.name));
    case "fixed-item-deleted":
      return success(texts.fixedItemDeleted(notice.name));
    case "transaction-created":
      return success(texts.transactionCreated);
    case "transaction-deleted":
      return success(texts.transactionDeleted);
    case "transactions-moved":
      return success(texts.moved(notice.moved, notice.alreadyThere, notice.accountName));
    case "transactions-tagged":
      return success(bulkTagsTexts.notice[notice.change](notice.changed, notice.unchanged));
    case "suggestions-decided":
      return success(bulkSuggestionTexts.notice[notice.decision](notice.count));
    case "proposal-refreshed":
      return success(texts.proposalRefreshed);
    case "proposal-deleted":
      return success(texts.proposalDeleted);
    case "bank-connected":
      return success(texts.bankConnected(notice.bank));
    case "bank-disconnected":
      return success(texts.bankDisconnected(notice.bank));
    case "bank-authorization-failed":
      return { tone: "error", message: authorizationErrorMessages[notice.reason] };
  }
}

/** The attributes the cookie is set with; `Secure` follows the session cookie. */
function cookieAttributes({ secure }: { secure: boolean }, maxAge: number): string[] {
  const attributes = ["Path=/", `Max-Age=${maxAge}`, "SameSite=Lax"];
  if (secure) {
    attributes.push("Secure");
  }
  return attributes;
}

/**
 * The `Set-Cookie` header of `notice` set at `at`, for a Route Handler that
 * builds its own response. Not `HttpOnly`: the browser deletes it.
 */
export function redirectNoticeSetCookie(
  notice: RedirectNotice,
  at: number,
  options: { secure: boolean },
): string {
  const value = encodeURIComponent(serializeRedirectNotice(notice, at));
  return [
    `${REDIRECT_NOTICE_COOKIE}=${value}`,
    ...cookieAttributes(options, REDIRECT_NOTICE_MAX_AGE_SECONDS),
  ].join("; ");
}

/**
 * The whole `document.cookie` assignment that deletes the cookie, with its
 * path. Never `Secure`: a deletion needs no such attribute, and a browser that
 * refuses a `Secure` cookie on a plain-HTTP address would ignore it.
 */
export function redirectNoticeDeleteCookie(): string {
  return [`${REDIRECT_NOTICE_COOKIE}=`, ...cookieAttributes({ secure: false }, 0)].join("; ");
}
