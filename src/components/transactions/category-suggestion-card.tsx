"use client";

// The current suggestion of a category on the details of a transaction,
// above the approval form in the card of the parts: where it comes from (a
// rule with what it matches in words and its priority, with a link to the
// rules; the same description in the history with how many approved
// transactions agree; a similar one with its score, which is no
// probability; the local model with its confidence and its reason), its target, and "Zatwierdź podpowiedź" and "Odrzuć". A conflict of
// rules shows a warning with the rules and their targets instead, and no
// buttons: the form below picks a category by hand. Without a suggestion it
// says that the app is asking the local model about the transaction right
// now ("Model lokalny szuka kategorii…"), polling `/api/model-suggestions`
// until the mark goes and then refreshing the page once (which keeps what
// was typed in the approval form below), or that the model did not answer a
// moment ago. Always mounted by the page, so the message of a decision stays
// after the page refreshes and the suggestion is gone; it renders nothing
// without a suggestion, a message and a question to the model.

import { Check, CircleAlert, CircleCheck, Info, Lightbulb, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useActionState, useEffect, useState, useTransition } from "react";

import { Spinner } from "@/components/form-field";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Term, TermBadge } from "@/components/ui/term";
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
import type { ModelSuggestionState } from "@/lib/category-suggestions/model-in-flight";
import {
  MODEL_POLL_INTERVAL_MS,
  type ModelPollOutcome,
  nextModelPollStep,
  readModelPollResponse,
} from "@/lib/category-suggestions/model-poll";
import type { CategorySuggestionDetails, SuggestionRule } from "@/lib/category-suggestions/queries";
import {
  initialSuggestionActionState,
  type SuggestionActionState,
} from "@/lib/category-suggestions/suggestion-action-state";
import type { TransactionId } from "@/lib/ids";
import type { ReportingClass } from "@/lib/transactions/filters";

type Decision = "approve" | "reject";

type CardProps = {
  suggestion: CategorySuggestionDetails | null;
  /** The version of the transaction the page was shown with. */
  version: string;
};

/** Whether the app is asking the local model about the transaction, as the page read it. */
type ModelProps = {
  transactionId: TransactionId;
  modelState: ModelSuggestionState;
  /** Whether the card follows a pending question (by default it does; the previews never poll). */
  poll?: boolean;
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
      {rule.deleted && (
        <TermBadge term="suggestionRuleDeleted" variant="outline">
          {categorySuggestionTexts.ruleDeleted}
        </TermBadge>
      )}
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
        {only.deleted && (
          <TermBadge term="suggestionRuleDeleted" variant="outline">
            {categorySuggestionTexts.ruleDeleted}
          </TermBadge>
        )}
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
  modelState,
  state,
  pending,
  forms,
}: CardProps & {
  modelState: ModelSuggestionState;
  state: SuggestionActionState;
  pending: Decision | null;
  forms: Record<Decision, FormBinding>;
}) {
  const message = state.status === "idle" ? null : state;
  // A suggestion, or a conflict, always wins over the question to the model.
  const model = suggestion === null ? modelState : "none";
  if (suggestion === null && message === null && model === "none") {
    return null;
  }
  return (
    <div className="flex flex-col gap-4">
      {/* Always there, so a screen reader announces the message or the state
          of the question to the model when it appears. */}
      <div role="status" className="flex flex-col gap-4 empty:hidden">
        {model === "pending" && (
          <p className="flex items-center gap-2 rounded-lg border border-border px-4 py-3 text-sm text-muted-foreground">
            <Spinner className="size-4 shrink-0" />
            <Term term="modelPending">{categorySuggestionTexts.modelPending}</Term>
          </p>
        )}
        {model === "failed" && (
          <p className="flex items-start gap-2 rounded-lg bg-muted px-4 py-3 text-sm text-foreground">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {categorySuggestionTexts.modelFailed}
          </p>
        )}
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

const MODEL_STATE_ENDPOINT = "/api/model-suggestions";

/**
 * The state of the question to the model about `transactionId`: the one the
 * page was rendered with, followed while it is pending and `poll` is on. A
 * poll every `MODEL_POLL_INTERVAL_MS` until the state is no longer pending: a
 * failure shows the note at once, the end of the mark refreshes the page
 * once (the mark stays until the new page arrives), and the polls also stop
 * after failed requests, an answer that is not the JSON of the endpoint and
 * a time limit (`nextModelPollStep`), which hide the mark, and when the card
 * unmounts. A new state from the server replaces what the polls learned;
 * a refresh that brings the state it had means following it again.
 */
function useModelState(
  transactionId: TransactionId,
  modelState: ModelSuggestionState,
  poll: boolean,
): ModelSuggestionState {
  const router = useRouter();
  const rendered = `${transactionId}:${modelState}`;
  const [seen, setSeen] = useState(rendered);
  const [local, setLocal] = useState<ModelSuggestionState | "refreshing">(modelState);
  const [refreshing, startRefresh] = useTransition();
  if (seen !== rendered) {
    setSeen(rendered);
    setLocal(modelState);
  } else if (local === "refreshing" && !refreshing) {
    // The refresh is over and brought the same state (the transaction was
    // sent to the model again meanwhile, or the refresh failed): follow it
    // again.
    setLocal(modelState);
  }
  const polling = poll && local === "pending";

  useEffect(() => {
    if (!polling) {
      return;
    }
    const controller = new AbortController();
    const started = Date.now();
    const url = `${MODEL_STATE_ENDPOINT}?transaction=${encodeURIComponent(transactionId)}`;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      let outcome: ModelPollOutcome;
      try {
        const response = await fetch(url, {
          cache: "no-store",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        outcome = await readModelPollResponse(response);
      } catch {
        outcome = { kind: "error" };
      }
      if (controller.signal.aborted) {
        return;
      }
      const step = nextModelPollStep(outcome, failures, Date.now() - started);
      if (step.kind === "wait") {
        failures = step.failures;
        timer = setTimeout(ask, MODEL_POLL_INTERVAL_MS);
      } else if (step.kind === "failed") {
        setLocal("failed");
      } else if (step.kind === "refresh") {
        setLocal("refreshing");
        startRefresh(() => {
          router.refresh();
        });
      } else {
        // The card can no longer follow the question, so it stops saying
        // that the model is looking.
        setLocal("none");
      }
    };
    timer = setTimeout(ask, MODEL_POLL_INTERVAL_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [polling, transactionId, router, startRefresh]);

  return local === "refreshing" ? "pending" : local;
}

/** The card with its actions, for the details page. */
export function CategorySuggestionCard({
  suggestion,
  version,
  transactionId,
  modelState,
  poll = true,
}: CardProps & ModelProps) {
  const model = useModelState(transactionId, modelState, poll && suggestion === null);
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
      modelState={model}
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
 * The card with a made-up answer for the kitchen sink, a decision still
 * running with `pending`, or a question to the model with `modelState`. It
 * never submits and never polls.
 */
export function CategorySuggestionCardPreview({
  suggestion,
  version,
  modelState = "none",
  state = initialSuggestionActionState,
  pending = null,
}: CardProps & {
  modelState?: ModelSuggestionState;
  state?: SuggestionActionState;
  pending?: Decision | null;
}) {
  const preventSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
  };
  return (
    <CardView
      suggestion={suggestion}
      version={version}
      modelState={modelState}
      state={state}
      pending={pending}
      forms={{ approve: { onSubmit: preventSubmit }, reject: { onSubmit: preventSubmit } }}
    />
  );
}
