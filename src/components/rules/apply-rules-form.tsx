"use client";

// "Zastosuj reguły" on the rules page: runs the suggestions of categories for
// every transaction without parts and says in a toast what the run did, in
// words.

import { Play } from "lucide-react";
import { useActionState } from "react";

import { useAnswerToast } from "@/components/answer-toast";
import { Spinner } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { applyRulesTexts } from "@/i18n/pl";
import type { Answer } from "@/lib/answer-toast";
import {
  type ApplyRulesActionState,
  initialApplyRulesActionState,
} from "@/lib/category-suggestions/suggestion-action-state";
import { applyRulesAction } from "@/lib/rules/actions";

type ViewProps = {
  pending: boolean;
  action?: () => void;
};

/** The toast of a run: what it did, or its refusal. */
function applyRulesAnswer(state: ApplyRulesActionState): Answer | null {
  switch (state.status) {
    case "idle":
      return null;
    case "applied":
      return { tone: "success", message: state.message };
    case "error":
      return { tone: "error", message: state.message };
  }
}

function ApplyRulesView({ pending, action }: ViewProps) {
  return (
    <Card className="px-4 py-4">
      <form
        action={action}
        onSubmit={action === undefined ? (event) => event.preventDefault() : undefined}
        aria-busy={pending}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">{applyRulesTexts.description}</p>
          <Button type="submit" variant="outline" disabled={pending} className="sm:shrink-0">
            {pending ? <Spinner /> : <Play aria-hidden="true" data-icon="inline-start" />}
            {applyRulesTexts.button}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** The button with its action, for the rules page. */
export function ApplyRulesForm() {
  const [state, action, pending] = useActionState(applyRulesAction, initialApplyRulesActionState);
  useAnswerToast(applyRulesAnswer(state), state);
  return <ApplyRulesView pending={pending} action={action} />;
}

/** The button with made-up data for the kitchen sink; it never submits. */
export function ApplyRulesFormPreview({ pending = false }: { pending?: boolean }) {
  return <ApplyRulesView pending={pending} />;
}
