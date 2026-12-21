"use client";

// The toast that answers a save, fired by the form that got the answer. Each
// form instance has a base id; each new answer closes the toast that instance
// opened last and opens a new one with a fresh id (`<base>-<counter>`).
// sonner updates a toast with a reused id in place (the same element), so a
// repeated answer, such as the same refusal after a second press, would
// change nothing on screen and stay silent for a screen reader. Base ids are
// per instance, never per kind of form, so two rows of a list never close
// each other's refusals. How long a toast stays is the rule of
// `src/lib/answer-toast.ts`. An answer belongs to the page where the user
// acted: once the address moves to another page, the toasts opened on the
// one before close (`DismissStaleAnswerToasts`), so a refusal never stays
// over the page a later save or a link led to.

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef } from "react";
import { toast } from "sonner";

import { type Answer, answerToastOptions } from "@/lib/answer-toast";

/** The full id of the toast each base id opened last, while it is open. */
const lastToastIds = new Map<string, string>();
/** The page (path of the address) each open toast was opened on, by its full id. */
const openToastPages = new Map<string, string>();
let toastCounter = 0;

/** Forgets a toast once it closed, so neither map grows with every answer. */
function forgetToast(baseId: string, fullId: string): void {
  openToastPages.delete(fullId);
  if (lastToastIds.get(baseId) === fullId) {
    lastToastIds.delete(baseId);
  }
}

/**
 * Shows `answer` as the toast of the form with the base id `id`, closing the
 * toast that form opened last. For a component that learns of an answer in a
 * callback; a form with an action state calls `useAnswerToast`.
 */
export function showAnswerToast(answer: Answer, id: string): void {
  const last = lastToastIds.get(id);
  if (last !== undefined) {
    toast.dismiss(last);
  }
  toastCounter += 1;
  const next = `${id}-${toastCounter}`;
  lastToastIds.set(id, next);
  // The address has already moved when a page that a redirect led to fires
  // its notice, so that toast belongs to the new page.
  openToastPages.set(next, window.location.pathname);
  const forget = () => forgetToast(id, next);
  const options = {
    id: next,
    ...answerToastOptions(answer.tone),
    onDismiss: forget,
    onAutoClose: forget,
  };
  switch (answer.tone) {
    case "success":
      toast.success(answer.message, options);
      break;
    case "warning":
      toast.warning(answer.message, options);
      break;
    case "error":
      toast.error(answer.message, options);
      break;
  }
}

/**
 * Fires the toast of `answer` once per new `key` (the state object of the
 * form's action), never for the key of the first render and never twice for
 * one key: React runs the effects of a page kept hidden and shown again with
 * the same state, and in development under Strict Mode it runs them twice.
 * The base id defaults to one per calling form instance.
 */
export function useAnswerToast(answer: Answer | null, key: unknown, id?: string): void {
  const ownId = useId();
  const baseId = id ?? ownId;
  const firstKey = useRef(key);
  const firedKey = useRef(key);

  useEffect(() => {
    if (key === firstKey.current || key === firedKey.current) {
      return;
    }
    firedKey.current = key;
    if (answer !== null) {
      showAnswerToast(answer, baseId);
    }
  }, [answer, key, baseId]);
}

/**
 * Closes the toasts opened on another page whenever the address moves to a
 * new page: a failed sign-in does not stay over the home page, and a refusal
 * does not stay next to the success of the save that redirected. A toast the
 * new page opened itself, such as the notice of that redirect, stays,
 * whichever effect runs first. Mounted once, next to the toaster.
 */
export function DismissStaleAnswerToasts(): null {
  const pathname = usePathname();
  useEffect(() => {
    for (const [fullId, page] of openToastPages) {
      if (page !== pathname) {
        toast.dismiss(fullId);
        openToastPages.delete(fullId);
      }
    }
  }, [pathname]);
  return null;
}
