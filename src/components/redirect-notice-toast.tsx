// The toast of a save that ended in a redirect: reads the one-shot notice
// cookie (`src/lib/redirect-notice.ts`) at request time, checks it and builds
// its Polish text, and hands it to the browser part, which shows it once and
// deletes the cookie. Rendered by the shell of the signed-in pages inside its
// own <Suspense>, so the shell stays static and only this hole streams; an
// invalid cookie renders nothing.

import { cookies } from "next/headers";
import { connection } from "next/server";

import { RedirectNoticeFire } from "@/components/redirect-notice-fire";
import {
  parseRedirectNotice,
  REDIRECT_NOTICE_COOKIE,
  redirectNoticeAnswer,
  redirectNoticeKey,
} from "@/lib/redirect-notice";

export async function RedirectNoticeToast() {
  // Never in a prerendered or prefetched shell: a notice belongs to one request.
  await connection();
  const store = await cookies();
  const payload = parseRedirectNotice(store.get(REDIRECT_NOTICE_COOKIE)?.value);
  if (payload === null) {
    return null;
  }
  return (
    <RedirectNoticeFire
      answer={redirectNoticeAnswer(payload.notice)}
      noticeKey={redirectNoticeKey(payload)}
    />
  );
}
