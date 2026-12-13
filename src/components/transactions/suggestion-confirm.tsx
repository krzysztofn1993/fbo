"use client";

// The confirmation of a decision about the suggestions of categories of many
// transactions, reached from the bar of the list: how many transactions with
// a pending suggestion are chosen, what that decision does, and their targets
// grouped (the same category, label and class), each with its number of
// transactions and its sum in each currency. "Zatwierdź N podpowiedzi" or
// "Odrzuć N podpowiedzi" sends the selection and the count shown back to the
// action, which refuses when the set changed in between and writes all or
// nothing.
//
// `SuggestionDecisionForm` holds the action state,
// `SuggestionDecisionFormPreview` shows made-up states in the kitchen sink and
// never submits, and both render the same view. The rest takes its data as
// props and reads nothing.

import { Check, CircleAlert, Lightbulb, SearchX, X } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useActionState } from "react";

import { Amount } from "@/components/amount";
import { Spinner } from "@/components/form-field";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { bulkSuggestionTexts, reportingClassNames, transactionCountName } from "@/i18n/pl";
import {
  approveCategorySuggestionsAction,
  rejectCategorySuggestionsAction,
} from "@/lib/category-suggestions/actions";
import type { SuggestionGroup } from "@/lib/category-suggestions/bulk-queries";
import {
  type BulkSuggestionActionState,
  initialBulkSuggestionActionState,
} from "@/lib/category-suggestions/suggestion-action-state";
import type { SuggestionDecision } from "@/lib/transactions/move-selection";

/** How a view submits: through its action, or not at all in the kitchen sink. */
type Submit = {
  action?: (formData: FormData) => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
};

const preventSubmit: Submit = {
  onSubmit: (event) => {
    event.preventDefault();
  },
};

/** The target of a group: its category path with the label, and a class other than the standard one. */
function TargetName({ group }: { group: SuggestionGroup }) {
  return (
    <span className="fbo-label font-medium">
      {group.categoryPath}
      {group.label !== null && ` (${group.label})`}
      {group.reportingClass !== "standard" && `, ${reportingClassNames[group.reportingClass]}`}
    </span>
  );
}

/** The targets, each with its number of transactions and its sum in each currency. */
function Targets({ groups }: { groups: readonly SuggestionGroup[] }) {
  return (
    <section aria-label={bulkSuggestionTexts.targets} className="flex flex-col gap-2">
      <h3 className="text-sm font-medium text-muted-foreground">{bulkSuggestionTexts.targets}</h3>
      <ul className="flex flex-col divide-y rounded-lg border">
        {groups.map((group) => (
          <li
            key={`${group.categoryId}:${group.label ?? ""}:${group.reportingClass}`}
            className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
          >
            <span className="min-w-0">
              <TargetName group={group} /> — {transactionCountName(group.count)}
            </span>
            <span className="flex flex-col sm:items-end">
              {group.totals.map((total) => (
                <Amount
                  key={total.currency}
                  amountMinor={total.amountMinor}
                  currency={total.currency}
                />
              ))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SuggestionDecisionView({
  decision,
  query,
  groups,
  backHref,
  state,
  pending,
  submit,
}: {
  decision: SuggestionDecision;
  query: string;
  groups: readonly SuggestionGroup[];
  backHref: string;
  state: BulkSuggestionActionState;
  pending: boolean;
  submit: Submit;
}) {
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialBulkSuggestionActionState : state;
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const Icon = decision === "approve" ? Check : X;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-heading text-base">
          {bulkSuggestionTexts.chosen(total)}
        </CardTitle>
        <CardDescription>{bulkSuggestionTexts.effect[decision]}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          action={submit.action}
          onSubmit={submit.onSubmit}
          aria-busy={pending}
          aria-label={bulkSuggestionTexts.formName[decision]}
          className="flex flex-col gap-5"
        >
          <input type="hidden" name="query" value={query} />
          <input type="hidden" name="expectedCount" value={total} />
          {shown.status === "error" && (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertTitle>{shown.message}</AlertTitle>
            </Alert>
          )}
          <Targets groups={groups} />
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button
              type="submit"
              variant={decision === "approve" ? "default" : "secondary"}
              disabled={pending || total === 0}
            >
              {pending ? <Spinner /> : <Icon aria-hidden="true" data-icon="inline-start" />}
              {pending
                ? bulkSuggestionTexts.pending[decision]
                : bulkSuggestionTexts.submit[decision](total)}
            </Button>
            <Button variant="outline" asChild>
              <Link href={backHref}>{bulkSuggestionTexts.cancel}</Link>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

const ACTIONS = {
  approve: approveCategorySuggestionsAction,
  reject: rejectCategorySuggestionsAction,
} as const;

/** The confirmation form of the page of a decision about many suggestions. */
export function SuggestionDecisionForm({
  decision,
  query,
  groups,
  backHref,
}: {
  decision: SuggestionDecision;
  query: string;
  groups: readonly SuggestionGroup[];
  backHref: string;
}) {
  const [state, action, pending] = useActionState(
    ACTIONS[decision],
    initialBulkSuggestionActionState,
  );
  return (
    <SuggestionDecisionView
      decision={decision}
      query={query}
      groups={groups}
      backHref={backHref}
      state={state}
      pending={pending}
      submit={{ action }}
    />
  );
}

/** The confirmation form with a made-up state; it never submits. */
export function SuggestionDecisionFormPreview({
  decision,
  groups,
  state = initialBulkSuggestionActionState,
}: {
  decision: SuggestionDecision;
  groups: readonly SuggestionGroup[];
  state?: BulkSuggestionActionState;
}) {
  return (
    <SuggestionDecisionView
      decision={decision}
      query=""
      groups={groups}
      backHref="/transactions"
      state={state}
      pending={false}
      submit={preventSubmit}
    />
  );
}

/** No pending suggestion to decide about: none chosen, or none of them pending any more. */
export function NothingToDecide({ backHref }: { backHref: string }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{bulkSuggestionTexts.nothingTitle}</EmptyTitle>
        <EmptyDescription>{bulkSuggestionTexts.nothingDescription}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href={backHref}>{bulkSuggestionTexts.nothingBack}</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** The shape of the confirmation while it loads. */
export function SuggestionConfirmationSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label={bulkSuggestionTexts.loading}>
      <Card>
        <CardHeader className="gap-2">
          <Skeleton className="h-6 w-64" />
          <Skeleton className="h-5 w-full" />
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-20 w-full" />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Skeleton className="h-11 sm:w-48 md:h-10" />
            <Skeleton className="h-11 sm:w-24 md:h-10" />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** The notice of the list after a decision about many suggestions. */
export function SuggestionsDecidedNotice({
  decision,
  count,
}: {
  decision: SuggestionDecision;
  count: number;
}) {
  return (
    <p
      role="status"
      className="fbo-label flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground"
    >
      <Lightbulb aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {bulkSuggestionTexts.notice[decision](count)}
    </p>
  );
}
