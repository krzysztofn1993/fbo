"use client";

// The current suggestion of a category on the details of a transaction,
// above the approval form in the card of the parts: where it comes from (a
// rule with what it matches in words and its priority, with a link to the
// rules; the same description in the history with how many approved
// transactions agree; a similar one with its score, which is no
// probability; the local model with its confidence and its reason), its target, and "Zatwierdź podpowiedź" and "Odrzuć". A conflict of
// rules shows a warning with the rules and their targets instead, and no
// buttons: the form below picks a category by hand. Always mounted by the
// page, so the message of a decision stays after the page refreshes and the
// suggestion is gone; it renders nothing without a suggestion and a message.

import { Check, CircleAlert, CircleCheck, Lightbulb, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useActionState, useState } from "react";

import { Spinner } from "@/components/form-field";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  categorySuggestionSourceNames,
  categorySuggestionTexts,
  reportingClassNames,
  ruleMatchText,
} from "@/i18n/pl";
import {
  approveCategorySuggestionAction,
  rejectCategorySuggestionAction,
} from "@/lib/category-suggestions/actions";
import type { CategorySuggestionDetails, SuggestionRule } from "@/lib/category-suggestions/queries";
import {
  initialSuggestionActionState,
  type SuggestionActionState,
} from "@/lib/category-suggestions/suggestion-action-state";
import type { ReportingClass } from "@/lib/transactions/filters";

type Decision = "approve" | "reject";

type CardProps = {
  suggestion: CategorySuggestionDetails | null;
  /** The version of the transaction the page was shown with. */
  version: string;
};

/** A category with its label and a class that is not the standard one. */
function targetText(target: {
  categoryPath: string;
  label: string | null;
  reportingClass: ReportingClass;
}): string {
  return (
    target.categoryPath +
    (target.label === null ? "" : ` (${target.label})`) +
    (target.reportingClass === "standard" ? "" : `, ${reportingClassNames[target.reportingClass]}`)
  );
}

function RuleLine({ rule, withTarget }: { rule: SuggestionRule; withTarget: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="fbo-label">
        {categorySuggestionTexts.rule(ruleMatchText(rule.match), rule.priority)}
        {withTarget && ` → ${targetText(rule)}`}
      </span>
      {rule.deleted && <Badge variant="outline">{categorySuggestionTexts.ruleDeleted}</Badge>}
    </li>
  );
}

/** Where the suggestion comes from, in words. */
function SourceText({ suggestion }: { suggestion: CategorySuggestionDetails }) {
  const [only] = suggestion.rules;
  if (suggestion.rules.length === 1) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="fbo-label">
          {categorySuggestionTexts.fromRule(ruleMatchText(only.match), only.priority)}
        </span>
        {only.deleted && <Badge variant="outline">{categorySuggestionTexts.ruleDeleted}</Badge>}
      </p>
    );
  }
  if (suggestion.rules.length > 1) {
    return (
      <div className="flex flex-col gap-1">
        <p>{categorySuggestionTexts.fromRules(suggestion.rules.length)}</p>
        <ul className="flex list-disc flex-col gap-1 pl-5">
          {suggestion.rules.map((rule) => (
            <RuleLine key={rule.id} rule={rule} withTarget={false} />
          ))}
        </ul>
      </div>
    );
  }
  if (suggestion.source === "exact_history" && suggestion.historyShare !== null) {
    const { agreeing, total } = suggestion.historyShare;
    return (
      <div className="flex flex-col gap-1">
        <p>{categorySuggestionTexts.fromExactHistory(agreeing, total)}</p>
        <p className="text-muted-foreground">
          {categorySuggestionTexts.exactHistoryNote(agreeing, total)}
        </p>
      </div>
    );
  }
  if (suggestion.source === "model" && suggestion.confidenceBps !== null) {
    return (
      <p className="fbo-label">
        {categorySuggestionTexts.fromModel(suggestion.confidenceBps, suggestion.reason)}
      </p>
    );
  }
  if (suggestion.source === "similar_history" && suggestion.confidenceBps !== null) {
    return (
      <div className="flex flex-col gap-1">
        <p>{categorySuggestionTexts.fromSimilarHistory(suggestion.confidenceBps)}</p>
        <p className="text-muted-foreground">{categorySuggestionTexts.similarHistoryNote}</p>
      </div>
    );
  }
  return (
    <p>{categorySuggestionTexts.fromSource(categorySuggestionSourceNames[suggestion.source])}</p>
  );
}

const RULES_LINK =
  "inline-flex min-h-11 items-center text-sm font-medium text-foreground underline underline-offset-4 hover:text-primary md:min-h-10";

type FormBinding = {
  action?: (formData: FormData) => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
};

function CardView({
  suggestion,
  version,
  state,
  pending,
  forms,
}: CardProps & {
  state: SuggestionActionState;
  pending: Decision | null;
  forms: Record<Decision, FormBinding>;
}) {
  const message = state.status === "idle" ? null : state;
  if (suggestion === null && message === null) {
    return null;
  }
  return (
    <div className="flex flex-col gap-4">
      {/* Always there, so a screen reader announces the message when it appears. */}
      <div role="status" className="empty:hidden">
        {message?.status === "saved" && (
          <p className="flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground">
            <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {message.message}
          </p>
        )}
        {message?.status === "error" && (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>{message.message}</AlertTitle>
          </Alert>
        )}
      </div>
      {suggestion !== null && suggestion.status === "conflict" && (
        <section
          aria-label={categorySuggestionTexts.conflictTitle}
          className="flex flex-col gap-3 rounded-lg bg-warning px-4 py-3 text-sm text-warning-foreground"
        >
          <h3 className="flex items-center gap-2 font-medium">
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
            {categorySuggestionTexts.conflictTitle}
          </h3>
          <p>{categorySuggestionTexts.conflictDescription}</p>
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {suggestion.rules.map((rule) => (
              <RuleLine key={rule.id} rule={rule} withTarget />
            ))}
          </ul>
          <Link href="/rules" className={RULES_LINK}>
            {categorySuggestionTexts.rulesLink}
          </Link>
        </section>
      )}
      {suggestion !== null && suggestion.status === "pending" && suggestion.target !== null && (
        <section
          aria-label={categorySuggestionTexts.title}
          className="flex flex-col gap-3 rounded-lg border border-border px-4 py-3 text-sm"
        >
          <h3 className="flex items-center gap-2 font-medium">
            <Lightbulb aria-hidden="true" className="size-4 shrink-0" />
            {categorySuggestionTexts.title}
          </h3>
          <SourceText suggestion={suggestion} />
          <p>
            <span className="text-muted-foreground">{categorySuggestionTexts.target}: </span>
            <span className="fbo-label font-medium">{targetText(suggestion.target)}</span>
          </p>
          {suggestion.rules.length > 0 && (
            <Link href="/rules" className={RULES_LINK}>
              {categorySuggestionTexts.rulesLink}
            </Link>
          )}
          <div className="flex flex-col gap-3 sm:flex-row">
            <form action={forms.approve.action} onSubmit={forms.approve.onSubmit}>
              <input type="hidden" name="version" value={version} />
              <Button type="submit" disabled={pending !== null} className="w-full sm:w-auto">
                {pending === "approve" ? (
                  <Spinner />
                ) : (
                  <Check aria-hidden="true" data-icon="inline-start" />
                )}
                {categorySuggestionTexts.approve}
              </Button>
            </form>
            <form action={forms.reject.action} onSubmit={forms.reject.onSubmit}>
              <Button
                type="submit"
                variant="outline"
                disabled={pending !== null}
                className="w-full sm:w-auto"
              >
                {pending === "reject" ? <Spinner /> : <X aria-hidden="true" data-icon="inline-start" />}
                {categorySuggestionTexts.reject}
              </Button>
            </form>
          </div>
        </section>
      )}
    </div>
  );
}

/** The card with its actions, for the details page. */
export function CategorySuggestionCard({ suggestion, version }: CardProps) {
  const id = suggestion?.id ?? "";
  const [approveState, approve, approving] = useActionState(
    approveCategorySuggestionAction.bind(null, id),
    initialSuggestionActionState,
  );
  const [rejectState, reject, rejecting] = useActionState(
    rejectCategorySuggestionAction.bind(null, id),
    initialSuggestionActionState,
  );
  const [last, setLast] = useState<Decision | null>(null);
  return (
    <CardView
      suggestion={suggestion}
      version={version}
      state={
        last === "approve"
          ? approveState
          : last === "reject"
            ? rejectState
            : initialSuggestionActionState
      }
      pending={approving ? "approve" : rejecting ? "reject" : null}
      forms={{
        approve: { action: approve, onSubmit: () => setLast("approve") },
        reject: { action: reject, onSubmit: () => setLast("reject") },
      }}
    />
  );
}

/**
 * The card with a made-up answer for the kitchen sink, or a decision still
 * running with `pending`. It never submits.
 */
export function CategorySuggestionCardPreview({
  suggestion,
  version,
  state = initialSuggestionActionState,
  pending = null,
}: CardProps & { state?: SuggestionActionState; pending?: Decision | null }) {
  const preventSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
  };
  return (
    <CardView
      suggestion={suggestion}
      version={version}
      state={state}
      pending={pending}
      forms={{ approve: { onSubmit: preventSubmit }, reject: { onSubmit: preventSubmit } }}
    />
  );
}
