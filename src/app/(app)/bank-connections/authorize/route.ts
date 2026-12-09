// The end of a sign-in at a bank, reached from the bounce of
// `/bank-connections/callback` on this site, so with the session cookie. The
// session is checked first (without one the browser goes to `/login`); then
// the code the bank returned is exchanged for a session of the intermediary
// and the connection is saved (`completeAuthorization`). The browser goes to
// the page of the new connection, or to the page of banks with the reason in
// `?error=`. The code and the state are never logged; a failure only by its
// reason.

import { type NextRequest } from "next/server";

import { verifySession } from "@/lib/auth/dal";
import type { AuthorizationError } from "@/lib/banking/action-state";
import { completeAuthorization } from "@/lib/banking/authorization";
import { readBankReturn } from "@/lib/banking/bank-return";
import { configuredBankProvider } from "@/lib/banking/configured-provider";
import { getDb } from "@/lib/db/client";

/** A redirect on this site that is never cached and sends no referrer. */
function goTo(path: string): Response {
  return new Response(null, {
    status: 303,
    headers: {
      Location: path,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function failed(reason: AuthorizationError): Response {
  return goTo(`/bank-connections?error=${reason}`);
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
  return goTo(`/bank-connections/${result.connectionId}`);
}
