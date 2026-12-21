// The end of a sign-in at a bank, reached from the bounce of
// `/bank-connections/callback` on this site, so with the session cookie. The
// session is checked first (without one the browser goes to `/login`); then
// the code the bank returned is exchanged for a session of the intermediary
// and the connection is saved (`completeAuthorization`). The browser goes to
// the page of the new connection, or to the page of banks, with a toast that
// says it was connected or why not (a notice cookie, `redirectNoticeHeader`).
// The code and the state are never logged; a failure only by its reason.

import { type NextRequest } from "next/server";

import { verifySession } from "@/lib/auth/dal";
import type { AuthorizationError } from "@/lib/banking/action-state";
import { completeAuthorization } from "@/lib/banking/authorization";
import { readBankReturn } from "@/lib/banking/bank-return";
import { configuredBankProvider } from "@/lib/banking/configured-provider";
import { connectionBank } from "@/lib/banking/queries";
import { getDb } from "@/lib/db/client";
import { noticeName, type RedirectNotice } from "@/lib/redirect-notice";
import { redirectNoticeHeader } from "@/lib/redirect-notice-server";

/**
 * A redirect on this site that is never cached and sends no referrer, with
 * the toast of `notice` for the page it goes to.
 */
function goTo(path: string, notice: RedirectNotice | null): Response {
  const headers = new Headers({
    Location: path,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  });
  if (notice !== null) {
    headers.append("Set-Cookie", redirectNoticeHeader(notice));
  }
  return new Response(null, { status: 303, headers });
}

function failed(reason: AuthorizationError): Response {
  return goTo("/bank-connections", { kind: "bank-authorization-failed", reason });
}

export async function GET(request: NextRequest): Promise<Response> {
  await verifySession();

  const bankReturn = readBankReturn(request.nextUrl.searchParams);
  if (bankReturn.kind === "error") {
    return failed("bank-denied");
  }
  if (bankReturn.kind === "invalid") {
    return failed("state-unknown");
  }
  const db = getDb();
  if (!db.ok) {
    return failed("database-not-configured");
  }
  const configured = configuredBankProvider();
  if (!configured.ok) {
    return failed("provider-not-configured");
  }
  let result;
  try {
    result = await completeAuthorization(db.db, configured.provider, {
      code: bankReturn.code,
      state: bankReturn.state,
      now: new Date(),
    });
  } catch (error) {
    // Only the kind of the failure: its message may carry what the
    // intermediary or the database answered.
    console.error(
      "Completing a connection to a bank failed:",
      error instanceof Error ? error.name : typeof error,
    );
    return failed("provider-error");
  }
  if (result.unendedSessionCode !== undefined) {
    // A session the app does not keep could not be ended: it expires at the
    // intermediary with its consent. Only the code of the error.
    console.warn("Ending a session of a bank the app does not keep failed:", result.unendedSessionCode);
  }
  if (!result.ok) {
    console.warn("A return from a bank was refused:", result.reason);
    return failed(result.reason);
  }
  // The name of the bank for the toast; without it (a read that failed) no toast.
  const bank = await connectionBank(db.db, result.connectionId).catch(() => null);
  return goTo(
    `/bank-connections/${result.connectionId}`,
    bank === null ? null : { kind: "bank-connected", bank: noticeName(bank.name) },
  );
}
