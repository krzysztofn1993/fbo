"use client";

// The card "Stała pozycja" on the page of a transaction that paid an
// occurrence of a fixed item: the item with a link to its page, the due date,
// what the occurrence planned, the differences of amount and days, and
// "Cofnij dopasowanie". Its answer is said in a toast: an undoing takes the
// card off the refreshed page in the same render, so the toast is fired when
// the answer comes; a refusal also stays on the card. The view takes the
// match and the state of the form as props, so the kitchen sink shows it with
// made-up data and a form that never submits.

import { CalendarClock, Link2Off } from "lucide-react";
import Link from "next/link";
import { type FormEvent, startTransition, useActionState, useId } from "react";

import { Amount } from "@/components/amount";
import { showAnswerToast } from "@/components/answer-toast";
import { DateText } from "@/components/date-text";
import { Spinner } from "@/components/form-field";
import { FieldError } from "@/components/transactions/split-editor";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Term } from "@/components/ui/term";
import { dayDifferenceText, fixedMatchTexts, reportingClassNames } from "@/i18n/pl";
import { messageAnswer } from "@/lib/answer-toast";
import { matchOccurrenceAction } from "@/lib/fixed-plan/actions";
import {
  initialOccurrenceActionState,
  type OccurrenceActionState,
} from "@/lib/fixed-plan/fixed-item-action-state";
import type { TransactionFixedPlanMatch } from "@/lib/fixed-plan/queries";
import { daysBetween } from "@/lib/fixed-plan/recurrence";

import { AmountDifference } from "./occurrence-match";

type ViewProps = {
  match: TransactionFixedPlanMatch;
  transactionId: string;
  state: OccurrenceActionState;
  pending: boolean;
  /** Sends the undoing; never called in the kitchen sink. */
  send: (formData: FormData) => void;
};

export function MatchedItemCardView({ match, transactionId, state, pending, send }: ViewProps) {
  const paidMinor =
    match.transactionAmountMinor < 0n ? -match.transactionAmountMinor : match.transactionAmountMinor;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData();
    formData.set("operation", "undo");
    formData.set("itemId", match.itemId);
    formData.set("dueDate", match.dueDate);
    formData.set("transactionId", transactionId);
    startTransition(() => {
      send(formData);
    });
  }

  const shown = pending ? initialOccurrenceActionState : state;
  return (
    <Card role="region" aria-labelledby="stala-pozycja">
      <CardHeader>
        <CardTitle>
          <h2 id="stala-pozycja" className="font-heading text-base">
            <Term term="matchedFixedItem">{fixedMatchTexts.cardTitle}</Term>
          </h2>
        </CardTitle>
        <CardDescription>{fixedMatchTexts.cardDescription}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <dt className="text-sm text-muted-foreground">{fixedMatchTexts.cardTitle}</dt>
            <dd>
              <Link
                href={`/fixed-items/${match.itemId}`}
                className="fbo-label font-medium underline underline-offset-4"
              >
                {match.itemName}
              </Link>
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-sm text-muted-foreground">{fixedMatchTexts.dueDate}</dt>
            <dd className="flex items-center gap-1.5">
              <CalendarClock aria-hidden="true" className="size-4 text-muted-foreground" />
              <DateText value={match.dueDate} />
              <span className="text-sm text-muted-foreground">
                ({dayDifferenceText(daysBetween(match.dueDate, match.bookingDate))})
              </span>
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-sm text-muted-foreground">{fixedMatchTexts.planned}</dt>
            <dd className="flex flex-col gap-1">
              <Amount
                amountMinor={match.amountMinor}
                currency={match.currency}
                className="self-start"
              />
              <span className="fbo-label text-sm text-muted-foreground">
                {match.categoryPath}
                {match.label !== null && ` · ${match.label}`}
                {match.reportingClass !== "standard" &&
                  ` · ${reportingClassNames[match.reportingClass]}`}
              </span>
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-sm text-muted-foreground">{fixedMatchTexts.difference}</dt>
            <dd>
              <AmountDifference
                differenceMinor={paidMinor - match.amountMinor}
                currency={match.currency}
              />
            </dd>
          </div>
        </dl>
        <p className="text-sm text-muted-foreground">{fixedMatchTexts.paidNote}</p>
        {shown.status === "error" && (
          <FieldError id="stala-pozycja-blad">{shown.message}</FieldError>
        )}
        <form onSubmit={submit} className="flex flex-col sm:flex-row">
          <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto">
            {pending ? <Spinner /> : <Link2Off aria-hidden="true" data-icon="inline-start" />}
            {fixedMatchTexts.undo}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

/** The card with a made-up state and a form that never submits, for the kitchen sink. */
export function MatchedItemCardPreview({
  match,
  transactionId,
  state = initialOccurrenceActionState,
}: {
  match: TransactionFixedPlanMatch;
  transactionId: string;
  state?: OccurrenceActionState;
}) {
  return (
    <MatchedItemCardView
      match={match}
      transactionId={transactionId}
      state={state}
      pending={false}
      send={() => {}}
    />
  );
}

/** The card with its undoing; the page refreshes without it once the match is undone. */
export function MatchedItemCard({
  match,
  transactionId,
}: {
  match: TransactionFixedPlanMatch;
  transactionId: string;
}) {
  const toastId = useId();
  const [state, send, pending] = useActionState(
    async (previous: OccurrenceActionState, formData: FormData) => {
      const next = await matchOccurrenceAction(previous, formData);
      const answer = messageAnswer(next);
      if (answer !== null) {
        showAnswerToast(answer, toastId);
      }
      return next;
    },
    initialOccurrenceActionState,
  );
  return (
    <MatchedItemCardView
      match={match}
      transactionId={transactionId}
      state={state}
      pending={pending}
      send={send}
    />
  );
}
