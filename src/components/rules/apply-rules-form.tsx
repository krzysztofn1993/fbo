"use client";

// "Zastosuj reguły" on the rules page: runs the suggestions of categories for
// every transaction without parts and says in a toast what the run did, in
// words. Also the warning that a rule was written while its suggestions
// failed (`?suggestions=failed`, after an add or a delete of a rule).

import { Play, TriangleAlert } from "lucide-react";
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
  state: ApplyRulesActionState;
  pending: boolean;
  /** The rule was written, its suggestions were not counted. */
  failedAfterRule: boolean;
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

function ApplyRulesView({ state, pending, failedAfterRule, action }: ViewProps) {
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
        {state.status === "idle" && failedAfterRule && (
          <p className="flex items-start gap-2 rounded-lg bg-warning px-4 py-3 text-sm font-medium text-warning-foreground">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {applyRulesTexts.failedAfterRule}
          </p>
        )}
      </form>
    </Card>
  );
}

/** The button with its action, for the rules page. */
export function ApplyRulesForm({ failedAfterRule }: { failedAfterRule: boolean }) {
  const [state, action, pending] = useActionState(applyRulesAction, initialApplyRulesActionState);
  useAnswerToast(applyRulesAnswer(state), state);
  return (
    <ApplyRulesView
      state={state}
      pending={pending}
      failedAfterRule={failedAfterRule}
      action={action}
    />
  );
}

/** The button with made-up data for the kitchen sink; it never submits. */
export function ApplyRulesFormPreview({
  pending = false,
  failedAfterRule = false,
}: Partial<Omit<ViewProps, "action" | "state">>) {
  return (
    <ApplyRulesView
      state={initialApplyRulesActionState}
      pending={pending}
      failedAfterRule={failedAfterRule}
    />
  );
}
