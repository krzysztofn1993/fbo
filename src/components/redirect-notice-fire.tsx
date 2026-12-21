"use client";

// The browser part of the toast of a redirect (`redirect-notice-toast.tsx`):
// shows the notice once per value of the cookie and deletes the cookie, so
// neither a refresh nor a later render of the shell shows it again. React
// runs the effect twice in development under Strict Mode, and the shell may
// render again before the cookie is gone, so the keys already shown are kept.
// Every notice shares one toast id, so a new one replaces the one before.

import { useEffect } from "react";

import { showAnswerToast } from "@/components/answer-toast";
import type { Answer } from "@/lib/answer-toast";
import { redirectNoticeDeleteCookie } from "@/lib/redirect-notice";

/** The keys of the notices already shown in this tab. */
const shownKeys = new Set<string>();

const REDIRECT_NOTICE_TOAST_ID = "redirect-notice";

export function RedirectNoticeFire({ answer, noticeKey }: { answer: Answer; noticeKey: string }) {
  useEffect(() => {
    // `Secure` where the browser accepts it: HTTPS, and localhost.
    document.cookie = redirectNoticeDeleteCookie({ secure: window.isSecureContext });
    if (shownKeys.has(noticeKey)) {
      return;
    }
    shownKeys.add(noticeKey);
    showAnswerToast(answer, REDIRECT_NOTICE_TOAST_ID);
  }, [answer, noticeKey]);
  return null;
}
