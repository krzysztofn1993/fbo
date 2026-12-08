// The paths Proxy lets through whatever the session: with one, without one
// and without a configured sign-in, and never sends on to the home page as it
// does a signed-in request for the sign-in page. Only a page that reads and
// writes nothing belongs here.
//
// `/bank-connections/callback` is where the bank returns after a sign-in. The
// session cookie is `SameSite=Strict`, so the browser leaves it out of that
// navigation, which another site started; the page only bounces to
// `/bank-connections/authorize` on this site, where the cookie is sent again
// and the session is checked before anything is read or written.
//
// A pure function with no imports, so a unit test can check it.

/** Paths that need no session and are never redirected by Proxy. */
export const OPEN_PATHS: readonly string[] = ["/bank-connections/callback"];

/** Whether `pathname` is one of `OPEN_PATHS`, exactly. */
export function isOpenPath(pathname: string): boolean {
  return OPEN_PATHS.includes(pathname);
}
