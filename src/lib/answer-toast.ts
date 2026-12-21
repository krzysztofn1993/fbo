// The rule of the toast that answers a save: a success closes itself after a
// few seconds (sonner pauses the timer on hover, on press and in a hidden
// tab), while a warning or a refusal stays until its close button is pressed,
// so a user who looked away still sees what went wrong. The client side that
// fires the toasts is `src/components/answer-toast.ts`.

/** How a save answered: done, done with something to look at, or refused. */
export type AnswerTone = "success" | "warning" | "error";

/** The answer of a form, as one toast shows it. */
export type Answer = { tone: AnswerTone; message: string };

/** How long a toast stays and whether it has a close button. */
export type AnswerToastOptions = { duration: number; closeButton: boolean };

/** How long a success stays on screen, in milliseconds. */
export const SUCCESS_TOAST_DURATION_MS = 5000;

/** The duration and close button of a toast of `tone`. */
export function answerToastOptions(tone: AnswerTone): AnswerToastOptions {
  return tone === "success"
    ? { duration: SUCCESS_TOAST_DURATION_MS, closeButton: false }
    : { duration: Infinity, closeButton: true };
}
