// Sets the notice of a save that ends in a redirect (`redirect-notice.ts`):
// from a Server Action through `cookies()`, right before `redirect()` and
// only after the write went through, or as the `Set-Cookie` header of a Route
// Handler that builds its own response. `Secure` follows the session cookie.

import "server-only";

import { cookies } from "next/headers";

import { readAuthConfig } from "@/lib/auth/config";
import {
  REDIRECT_NOTICE_COOKIE,
  REDIRECT_NOTICE_MAX_AGE_SECONDS,
  type RedirectNotice,
  redirectNoticeSetCookie,
  serializeRedirectNotice,
} from "@/lib/redirect-notice";

/** Whether the cookie is sent only over HTTPS: as the session cookie, secure unless turned off. */
function cookieSecure(): boolean {
  const config = readAuthConfig();
  return config.ok ? config.config.cookieSecure : true;
}

/**
 * Leaves `notice` for the page a Server Action redirects to. Call it right
 * before `redirect()`, outside any `try`.
 */
export async function setRedirectNotice(notice: RedirectNotice): Promise<void> {
  const store = await cookies();
  store.set(REDIRECT_NOTICE_COOKIE, serializeRedirectNotice(notice, Date.now()), {
    path: "/",
    maxAge: REDIRECT_NOTICE_MAX_AGE_SECONDS,
    sameSite: "lax",
    secure: cookieSecure(),
    // The browser deletes it once its page showed it.
    httpOnly: false,
  });
}

/** The `Set-Cookie` header that leaves `notice` for the page a Route Handler redirects to. */
export function redirectNoticeHeader(notice: RedirectNotice): string {
  return redirectNoticeSetCookie(notice, Date.now(), { secure: cookieSecure() });
}
