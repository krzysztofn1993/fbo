"use client";

// "Zastosuj reguły" on the rules page: runs the suggestions of categories for
// every transaction without parts and says what the run did, in words. Also
// the warning that a rule was written while its suggestions failed
// (`?suggestions=failed`, after an add or a delete of a rule).

import { CircleAlert, CircleCheck, Play, TriangleAlert } from "lucide-react";
import { useActionState } from "react";

import { Spinner } from "@/components/form-field";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { applyRulesTexts } from "@/i18n/pl";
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
        {/* Always there, so a screen reader announces the message when it appears. */}
        <div role="status" className="empty:hidden">
          {state.status === "applied" && (
            <p className="flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground">
              <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {state.message}
            </p>
          )}
          {state.status === "error" && (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertTitle>{state.message}</AlertTitle>
            </Alert>
          )}
          {state.status === "idle" && failedAfterRule && (
            <p className="flex items-start gap-2 rounded-lg bg-warning px-4 py-3 text-sm font-medium text-warning-foreground">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {applyRulesTexts.failedAfterRule}
            </p>
          )}
        </div>
      </form>
    </Card>
  );
}

/** The button with its action, for the rules page. */
export function ApplyRulesForm({ failedAfterRule }: { failedAfterRule: boolean }) {
  const [state, action, pending] = useActionState(applyRulesAction, initialApplyRulesActionState);
  return (
    <ApplyRulesView
      state={state}
      pending={pending}
      failedAfterRule={failedAfterRule}
      action={action}
    />
  );
}

/** The button with a made-up answer for the kitchen sink; it never submits. */
export function ApplyRulesFormPreview({
  state = initialApplyRulesActionState,
  pending = false,
  failedAfterRule = false,
}: Partial<Omit<ViewProps, "action">>) {
  return <ApplyRulesView state={state} pending={pending} failedAfterRule={failedAfterRule} />;
}
