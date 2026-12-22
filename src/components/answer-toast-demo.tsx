"use client";

import { useId } from "react";

import { showAnswerToast } from "@/components/answer-toast";
import { Button } from "@/components/ui/button";
import { toastDemoTexts } from "@/i18n/pl";
import type { Answer } from "@/lib/answer-toast";

/** The three tones in the order "Pokaż trzy" opens them, the newest in front. */
const STACK: ReadonlyArray<Answer> = [
  { tone: "success", message: toastDemoTexts.success },
  { tone: "warning", message: toastDemoTexts.warning },
  { tone: "error", message: toastDemoTexts.error },
];

/**
 * The live toasts of the kitchen sink, made-up messages: one refusal long
 * enough to wrap to two lines, and one toast of each tone at once. Each toast
 * has a base id of its own, so the three of the stack do not close each
 * other, and a second press replaces the toasts of the first.
 */
export function AnswerToastDemo() {
  const id = useId();
  return (
    <div className="flex flex-wrap gap-3">
      <Button
        variant="outline"
        onClick={() =>
          showAnswerToast({ tone: "error", message: toastDemoTexts.longError }, `${id}-long`)
        }
      >
        {toastDemoTexts.showError}
      </Button>
      <Button
        variant="outline"
        onClick={() => {
          for (const answer of STACK) {
            showAnswerToast(answer, `${id}-stack-${answer.tone}`);
          }
        }}
      >
        {toastDemoTexts.showStack}
      </Button>
    </div>
  );
}
