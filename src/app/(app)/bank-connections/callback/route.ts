// Where the bank returns the user after a sign-in: the redirect URL given to
// the intermediary. The session cookie is `SameSite=Strict`, so the browser
// leaves it out of this navigation, which the bank's site started; Proxy lets
// this path through without a session (`OPEN_PATHS` in
// `src/lib/auth/open-paths.ts`), and this handler reads and writes no data.
// It answers a small page that sends the browser on to
// `/bank-connections/authorize` on this site, where the cookie is sent again
// and the session is checked before the code is used. Only the code and the
// state, or the error, are passed on, and the answer is never cached and
// sends no referrer, so the code does not leak into a cache or another site.

import { type NextRequest } from "next/server";

import { bankAuthorizeHref, readBankReturn } from "@/lib/banking/bank-return";

/** `&`, `<`, `>` and `"` as entities, for a value inside an attribute. */
function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function GET(request: NextRequest): Response {
  const target = bankAuthorizeHref(readBankReturn(request.nextUrl.searchParams));
  const href = escapeAttribute(target);
  // `location.replace` takes this address, with the code, out of the
  // browser's history; the refresh is there for a browser without scripts.
  const script = JSON.stringify(target).replaceAll("<", "\\u003c");
  const html = `<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0;url=${href}">
<title>Powrót z banku</title>
<script>location.replace(${script});</script>
</head>
<body>
<p><a href="${href}">Dokończ połączenie z bankiem</a></p>
</body>
</html>
`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
