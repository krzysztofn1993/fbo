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

/**
 * The state of a form whose every answer is one message: none before the
 * first answer, a save that went through, or a refusal. A state with more
 * fields (a refused field, what was typed) fits it as well.
 */
export type MessageActionState =
  | { status: "idle" }
  | { status: "saved"; message: string }
  | { status: "error"; message: string };

/**
 * The toast of such a state: its message, a success when saved, a refusal
 * when refused (for one tied to a field, the message its field shows too);
 * nothing before the first answer.
 */
export function messageAnswer(state: MessageActionState): Answer | null {
  switch (state.status) {
    case "idle":
      return null;
    case "saved":
      return { tone: "success", message: state.message };
    case "error":
      return { tone: "error", message: state.message };
  }
}
