// The question every delete asks in place of its button: "Usuń" opens it, its
// confirming button deletes, and its take-back button ("Nie usuwaj", or
// "Anuluj") closes it unanswered.
//
// - The question takes the focus to its take-back button when it opens, the
//   least harmful answer: the pressed button goes away, so the focus would
//   otherwise fall to the page, out of reach of Escape, and a second Enter on
//   "Usuń" never deletes.
// - Escape inside the question takes it back as the take-back button does,
//   and the focus goes back to the button that opened it. Escape is ignored
//   while the take-back button is disabled (`busy`), so it never closes a
//   question whose delete is being sent.
// - A failed delete leaves the question open with its message. While the
//   delete ran its buttons were disabled, and the browser moved the focus off
//   them to the page; the focus then goes back to the take-back button, so
//   Escape keeps working. A focus the user or another view moved elsewhere is
//   left where it is.
// - The focus moves only on a user action, never when a question is rendered
//   open: a preview in the kitchen sink neither scrolls nor shows a focus ring.
//
// `useDeleteQuestion` is called where the open button and the question are
// both rendered, `useDeleteQuestionKeyboard` where the flags of the delete are
// known, which is the same component unless the delete's form keeps them.

import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/** The open state of a delete question and the two buttons the focus moves between. */
export type DeleteQuestion = {
  open: boolean;
  /** Opens the question and focuses its take-back button. Only from a user action. */
  ask: () => void;
  /** Closes the question and focuses the open button. */
  takeBack: () => void;
  askRef: RefObject<HTMLButtonElement | null>;
  takeBackRef: RefObject<HTMLButtonElement | null>;
};

/** A delete question, open from the start when `initiallyOpen` (a preview), without a focus move. */
export function useDeleteQuestion(initiallyOpen: boolean): DeleteQuestion {
  const [open, setOpen] = useState(initiallyOpen);
  const askRef = useRef<HTMLButtonElement>(null);
  const takeBackRef = useRef<HTMLButtonElement>(null);

  function ask() {
    flushSync(() => setOpen(true));
    takeBackRef.current?.focus();
  }

  function takeBack() {
    flushSync(() => setOpen(false));
    askRef.current?.focus();
  }

  return { open, ask, takeBack, askRef, takeBackRef };
}

/**
 * The keys of an open question and the focus after a failed delete. `busy` is
 * the flag that disables the take-back button; `deleting` is whether the
 * question's own delete is being sent. They differ where the take-back button
 * also waits for another form of the page, whose save never moves the focus.
 */
export function useDeleteQuestionKeyboard(
  question: DeleteQuestion,
  flags: { busy: boolean; deleting: boolean },
): { onKeyDown: (event: KeyboardEvent<HTMLElement>) => void } {
  const { open, takeBack, takeBackRef } = question;
  const { busy, deleting } = flags;
  const wasDeleting = useRef(deleting);

  useEffect(() => {
    const ended = wasDeleting.current && !deleting;
    wasDeleting.current = deleting;
    if (!ended || !open) {
      return;
    }
    const focused = document.activeElement;
    if (focused === null || focused === document.body) {
      takeBackRef.current?.focus();
    }
  }, [deleting, open, takeBackRef]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || busy || event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    // One Escape closes this question only, never also a view around it.
    event.stopPropagation();
    takeBack();
  }

  return { onKeyDown };
}
