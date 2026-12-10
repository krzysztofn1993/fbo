// What the error code a connection keeps from its last attempt
// (`bank_connections.last_error_code`) means, as a closed kind the page of
// banks names in Polish (`bankSyncErrorNames` in `src/i18n/pl.ts`) without
// showing the code or anything technical. The codes come from this app
// (`time_budget`, `lock_lost`…) and from the intermediary, whose codes are
// open, so they are recognised by their shape and anything else is `other`.
//
// Imports nothing and uses erasable syntax only.

export const SYNC_ERROR_KINDS = [
  "rate_limited",
  "reconnect",
  "unavailable",
  "invalid_response",
  "too_many_transactions",
  "time_budget",
  "lock_lost",
  "assignment_changed",
  "entry_conflict",
  "other",
] as const;

export type SyncErrorKind = (typeof SYNC_ERROR_KINDS)[number];

/** The codes of this app and the fixed codes of the client of the intermediary. */
const EXACT: Readonly<Record<string, SyncErrorKind>> = {
  consent_expired: "reconnect",
  reconnect_required: "reconnect",
  timeout: "unavailable",
  network_error: "unavailable",
  invalid_json: "invalid_response",
  invalid_response: "invalid_response",
  pagination_loop: "invalid_response",
  transaction_limit_exceeded: "too_many_transactions",
  transaction_page_limit_exceeded: "too_many_transactions",
  time_budget: "time_budget",
  lock_lost: "lock_lost",
  assignment_changed: "assignment_changed",
  entry_identity_conflict: "entry_conflict",
};

/** The kind of the stored error code `code` (lower case, `[a-z0-9_-]`). */
export function syncErrorKind(code: string): SyncErrorKind {
  const exact = EXACT[code];
  if (exact !== undefined) {
    return exact;
  }
  if (/rate_limit/.test(code) || code === "http_429") {
    return "rate_limited";
  }
  // As `errorKindOfResponse` (`provider-errors.ts`) reads a refusal.
  if (/session|consent|authorization/.test(code) || /^http_40[134]$/.test(code)) {
    return "reconnect";
  }
  if (/unavailable/.test(code) || /^http_5\d\d$/.test(code)) {
    return "unavailable";
  }
  return "other";
}
