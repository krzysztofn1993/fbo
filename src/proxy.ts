// Checks the session on every request before any route renders.
//
// The session needs no database, so this is the full check (the same rules
// as the data access layer), not only an optimistic one: a page request
// without a valid session is redirected to the sign-in screen. It is also
// where activity refreshes the session cookie, because Server Components
// cannot set cookies. Server Actions are POST requests to the page that uses
// them, so they pass through here too and count as activity.
//
// This is not the only guard. A Server Action can still be posted to a public
// path such as /login without a session, and a browser repeats a POST after a
// 307 redirect. Every page, Server Action and Route Handler that touches data
// must therefore call `verifySession()` from the data access layer itself.
//
// That is also why a Server Action call without a session is let through
// instead of redirected: the browser would repeat its POST at /login, the
// client would not understand the answer, and the page would end in its error
// boundary. The action's own `verifySession()` redirects to the sign-in page
// instead, which Next.js turns into a client-side navigation, and the action
// changes nothing. The header is set by the client, so any POST that carries
// it passes without a session, whatever its path: a Route Handler (`route.ts`)
// is reached as well and must check the session itself.
//
// The paths of `OPEN_PATHS` (`src/lib/auth/open-paths.ts`) pass in every
// case, with a session, without one and without a configured sign-in, and
// are never redirected: only the bounce of the return from a bank, a Route
// Handler that reads and writes nothing, so the session cookie, which the
// browser leaves out of a navigation another site started, is sent again on
// the page it bounces to.
//
// This file must not import `server-only`: Proxy is not built with the
// `react-server` condition.

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { readAuthConfig, sessionCookieOptions } from "@/lib/auth/config";
import type { AuthConfig, SessionCookieOptions } from "@/lib/auth/config";
import { isOpenPath } from "@/lib/auth/open-paths";
import { needsRefresh, openSession, sealSession, touch } from "@/lib/auth/session-token";

/** Paths that need no session. */
const PUBLIC_PATHS: readonly string[] = ["/login"];

const LOGIN_PATH = "/login";
const HOME_PATH = "/";

// Kept on globalThis so the warning is printed once per process even if the
// bundler loads this module more than once.
const INSECURE_WARNING_KEY = "__knInsecureCookieWarned";

type WarningHolder = { [INSECURE_WARNING_KEY]?: boolean };

function warnIfInsecure(config: AuthConfig): void {
  if (config.cookieSecure) {
    return;
  }
  const holder = globalThis as typeof globalThis & WarningHolder;
  if (holder[INSECURE_WARNING_KEY] === true) {
    return;
  }
  holder[INSECURE_WARNING_KEY] = true;
  console.warn(
    "SESSION_COOKIE_SECURE=false: the session cookie is sent without Secure and without the __Host- prefix. Use this only on a trusted network without HTTPS.",
  );
}

const STATIC_FILE = /\.[A-Za-z0-9]+$/;

function isStaticFile(pathname: string): boolean {
  return STATIC_FILE.test(pathname);
}

// A Server Action called from the page: a POST with the action ID in this
// header. A form sent without JavaScript has no such header and keeps the
// redirect.
function isServerActionCall(request: NextRequest): boolean {
  return request.method === "POST" && request.headers.has("next-action");
}

function redirectTo(request: NextRequest, path: string): NextResponse {
  return NextResponse.redirect(new URL(path, request.url), 307);
}

// An expired cookie needs the same Path and Secure attributes as the one it
// replaces; a `__Host-` cookie is not accepted without them.
function expireCookie(response: NextResponse, options: SessionCookieOptions): NextResponse {
  response.cookies.delete({
    name: options.name,
    path: options.path,
    secure: options.secure,
    httpOnly: options.httpOnly,
    sameSite: options.sameSite,
  });
  return response;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  // Before the configuration and the session: an open path passes whatever
  // they are, and its response carries no cookie.
  if (isOpenPath(request.nextUrl.pathname)) {
    return NextResponse.next();
  }
  const isPublic = PUBLIC_PATHS.includes(request.nextUrl.pathname);

  const result = readAuthConfig();
  if (!result.ok) {
    return isPublic ? NextResponse.next() : redirectTo(request, LOGIN_PATH);
  }
  const authConfig = result.config;
  warnIfInsecure(authConfig);

  const options = sessionCookieOptions(authConfig);
  const cookie = request.cookies.get(options.name)?.value;
  const now = Date.now();
  const session = cookie === undefined ? null : await openSession(cookie, authConfig, now);

  if (session === null) {
    const response =
      isPublic || isServerActionCall(request)
        ? NextResponse.next()
        : redirectTo(request, LOGIN_PATH);
    return cookie === undefined ? response : expireCookie(response, options);
  }

  if (isPublic) {
    return redirectTo(request, HOME_PATH);
  }

  const response = NextResponse.next();
  // Files from public/ (anything with an extension) are still guarded, but
  // they do not refresh the session, so their responses carry no cookie.
  if (!isStaticFile(request.nextUrl.pathname) && needsRefresh(session, now)) {
    const value = await sealSession(touch(session, now), authConfig.sessionSecret);
    response.cookies.set({ ...options, value });
  }
  return response;
}

export const config = {
  // Skips only build assets, the image optimizer and the three icons of the
  // app (the files `favicon.ico`, `icon.svg` and `apple-icon.png` of
  // `src/app/`), which the browser loads on the sign-in page, before there is a
  // session. Each icon is a full name, with its dot escaped and its end
  // anchored, and never a prefix or an extension: a path that merely starts
  // with one (`/icon.svgx`, `/icon.svg/x`) still runs here, so a page or a file
  // added later under a similar name is not opened by accident.
  matcher: ["/((?!_next/static/|_next/image$|favicon\\.ico$|icon\\.svg$|apple-icon\\.png$).*)"],
};
