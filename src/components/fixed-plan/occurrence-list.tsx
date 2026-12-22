"use client";

// The occurrences of fixed items on the page "Stałe pozycje": those of the
// chosen month, each with its state and the decisions about it ("Pomiń w tym
// miesiącu", "Inna kwota w tym miesiącu", "Przywróć"), and the overdue ones of
// every month, each with "Pomiń". An occurrence still expected or overdue
// shows the transaction suggested as its payment, to confirm, choose another
// or turn down, and one paid shows its transaction with "Cofnij dopasowanie"
// (`occurrence-match.tsx`). A decision is sent at once and the page
// refreshes with it; each answer is said in a toast, fired when it comes,
// since a decision can take its row off the list (an overdue occurrence
// skipped), and a refusal is also said next to the occurrence. Each row has a
// view that takes its state as props, so the kitchen sink shows the refusals
// with made-up data and forms that never submit.

import {
  CalendarClock,
  CircleCheck,
  CircleX,
  Clock,
  RotateCcw,
  SkipForward,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { type FormEvent, startTransition, useActionState, useId, useState } from "react";

import { Amount } from "@/components/amount";
import { showAnswerToast } from "@/components/answer-toast";
import { DateText } from "@/components/date-text";
import { Spinner } from "@/components/form-field";
import { FieldError } from "@/components/transactions/split-editor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TermBadge } from "@/components/ui/term";
import { fixedItemTexts, fixedPlanDirectionNames, occurrenceStatusNames } from "@/i18n/pl";
import { messageAnswer } from "@/lib/answer-toast";
import { formatDate } from "@/lib/dates/format";
import { matchOccurrenceAction, setOccurrenceAction } from "@/lib/fixed-plan/actions";
import {
  initialOccurrenceActionState,
  type OccurrenceActionState,
} from "@/lib/fixed-plan/fixed-item-action-state";
import type { OccurrenceStatus } from "@/lib/fixed-plan/occurrences";
import type { DatedOccurrence } from "@/lib/fixed-plan/queries";
import { AMOUNT_INPUT_MAX_LENGTH, formatAmountInput } from "@/lib/money/parse";

import { MatchedPayment, MatchSuggestion, type SendMatch } from "./occurrence-match";

/** The state of an occurrence as a badge: an icon and its name, never colour alone. */
export function OccurrenceStatusBadge({ status }: { status: OccurrenceStatus }) {
  switch (status) {
    case "expected":
      return (
        <TermBadge term="occurrenceStatus.expected" variant="outline">
          <Clock aria-hidden="true" />
          {occurrenceStatusNames.expected}
        </TermBadge>
      );
    case "overdue":
      return (
        <TermBadge term="occurrenceStatus.overdue" variant="warning">
          <TriangleAlert aria-hidden="true" />
          {occurrenceStatusNames.overdue}
        </TermBadge>
      );
    case "matched":
      return (
        <TermBadge term="occurrenceStatus.matched" variant="approved">
          <CircleCheck aria-hidden="true" />
          {occurrenceStatusNames.matched}
        </TermBadge>
      );
    case "skipped":
      return (
        <TermBadge term="occurrenceStatus.skipped" variant="unclassified">
          <CircleX aria-hidden="true" />
          {occurrenceStatusNames.skipped}
        </TermBadge>
      );
  }
}

/** What the list shows: the occurrences of a month, or the overdue ones of every month. */
export type OccurrenceListMode = "month" | "overdue";

/** A made-up state of one row for the kitchen sink, by its place in the list. */
export type OccurrenceRowPreview = {
  /** The amount field open, with this text. */
  amount?: string;
  state?: OccurrenceActionState;
  /** The refusal of a match, confirmed, undone or turned down. */
  matchState?: OccurrenceActionState;
  /** The sheet of the candidates open. */
  candidatesOpen?: boolean;
};

type RowViewProps = {
  occurrence: DatedOccurrence;
  mode: OccurrenceListMode;
  state: OccurrenceActionState;
  pending: boolean;
  /** Sends one decision; never called in the kitchen sink. */
  send: (formData: FormData) => void;
  matchState: OccurrenceActionState;
  matchPending: boolean;
  sendMatch: SendMatch;
  initialAmount?: string;
  initialCandidatesOpen?: boolean;
};

function OccurrenceRowView({
  occurrence,
  mode,
  state,
  pending,
  send,
  matchState,
  matchPending,
  sendMatch,
  initialAmount,
  initialCandidatesOpen,
}: RowViewProps) {
  const id = useId();
  const [amountOpen, setAmountOpen] = useState(initialAmount !== undefined);
  const [amount, setAmount] = useState(
    initialAmount ?? formatAmountInput(occurrence.amountMinor, occurrence.currency),
  );
  // The state an amount was sent from: the field stays open until the answer
  // comes, and closes only when the amount was saved, so a refusal is shown
  // next to it with the amount typed.
  const [amountSentFrom, setAmountSentFrom] = useState<OccurrenceActionState | null>(null);
  if (amountSentFrom !== null && !pending && state !== amountSentFrom) {
    setAmountSentFrom(null);
    if (state.status === "saved") {
      setAmountOpen(false);
    }
  }
  const shown = pending ? initialOccurrenceActionState : state;
  const shownMatch = matchPending ? initialOccurrenceActionState : matchState;
  const busy = pending || matchPending;
  const describe = `${occurrence.name}, ${formatDate(occurrence.dueDate)}`;

  function submit(change: "skip" | "amount" | "reset") {
    return (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const formData = new FormData(event.currentTarget);
      formData.set("itemId", occurrence.itemId);
      formData.set("dueDate", occurrence.dueDate);
      formData.set("currency", occurrence.currency);
      formData.set("change", change);
      if (change === "amount") {
        setAmountSentFrom(state);
      }
      startTransition(() => {
        send(formData);
      });
    };
  }

  const decided = occurrence.skipped || occurrence.overridden;
  const errorId = `${id}-error`;
  return (
    <li className="flex flex-col gap-3 px-4 py-3 md:px-5" aria-busy={busy}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <Link
            href={`/fixed-items/${occurrence.itemId}`}
            className="fbo-label font-medium underline-offset-4 hover:underline"
          >
            {occurrence.name}
          </Link>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <CalendarClock aria-hidden="true" className="size-4" />
              <DateText value={occurrence.dueDate} />
            </span>
            <span>{fixedPlanDirectionNames[occurrence.direction]}</span>
            <span className="fbo-label">
              {occurrence.category.path}
              {occurrence.label !== null && ` · ${occurrence.label}`}
            </span>
          </span>
          {occurrence.termProblem !== null && (
            <TermBadge term="fixedTermsToFix" variant="warning">
              <TriangleAlert aria-hidden="true" />
              {fixedItemTexts.toFix}
            </TermBadge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
          <Amount
            amountMinor={occurrence.amountMinor}
            currency={occurrence.currency}
            className={
              occurrence.skipped ? "text-muted-foreground line-through" : "font-medium text-foreground"
            }
          />
          {occurrence.overridden && (
            <span className="text-sm text-muted-foreground">
              {fixedItemTexts.insteadOf}{" "}
              <Amount
                amountMinor={occurrence.termsAmountMinor}
                currency={occurrence.currency}
                className="text-muted-foreground"
              />
            </span>
          )}
          <OccurrenceStatusBadge status={occurrence.status} />
        </div>
      </div>

      {shown.status === "error" && <FieldError id={errorId}>{shown.message}</FieldError>}
      {shownMatch.status === "error" && (
        <FieldError id={`${id}-match-error`}>{shownMatch.message}</FieldError>
      )}

      {occurrence.status === "matched" && (
        <MatchedPayment occurrence={occurrence} pending={busy} send={sendMatch} />
      )}
      {(occurrence.status === "expected" || occurrence.status === "overdue") && (
        <MatchSuggestion
          occurrence={occurrence}
          pending={busy}
          send={sendMatch}
          initialSheetOpen={initialCandidatesOpen}
        />
      )}

      {occurrence.status !== "matched" && (
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          {!occurrence.skipped && (
            <form onSubmit={submit("skip")}>
              <Button
                type="submit"
                variant="outline"
                disabled={pending}
                className="w-full sm:w-auto"
                aria-label={`${mode === "overdue" ? fixedItemTexts.skip : fixedItemTexts.skipMonth}: ${describe}`}
              >
                {pending ? <Spinner /> : <SkipForward aria-hidden="true" data-icon="inline-start" />}
                {mode === "overdue" ? fixedItemTexts.skip : fixedItemTexts.skipMonth}
              </Button>
            </form>
          )}
          {mode === "month" && !occurrence.skipped && !amountOpen && (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              className="w-full sm:w-auto"
              onClick={() => setAmountOpen(true)}
              aria-label={`${fixedItemTexts.otherAmount}: ${describe}`}
            >
              {fixedItemTexts.otherAmount}
            </Button>
          )}
          {mode === "month" && decided && (
            <form onSubmit={submit("reset")}>
              <Button
                type="submit"
                variant="outline"
                disabled={pending}
                className="w-full sm:w-auto"
                aria-label={`${fixedItemTexts.restore}: ${describe}`}
              >
                <RotateCcw aria-hidden="true" data-icon="inline-start" />
                {fixedItemTexts.restore}
              </Button>
            </form>
          )}
          {mode === "month" && !occurrence.skipped && amountOpen && (
            <form
              onSubmit={submit("amount")}
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
            >
              <div className="flex min-w-0 flex-col gap-2">
                <Label htmlFor={`${id}-amount`}>{fixedItemTexts.amountInMonth}</Label>
                <div className="flex items-center gap-3">
                  <Input
                    id={`${id}-amount`}
                    name="amount"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={AMOUNT_INPUT_MAX_LENGTH}
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    aria-invalid={shown.status === "error" || undefined}
                    aria-describedby={shown.status === "error" ? errorId : undefined}
                    className="tabular-nums sm:w-40"
                  />
                  <span className="text-sm font-medium text-muted-foreground">
                    {occurrence.currency}
                  </span>
                </div>
              </div>
              <Button type="submit" disabled={pending} className="w-full sm:w-auto">
                {pending && <Spinner />}
                {fixedItemTexts.saveAmount}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={pending}
                className="w-full sm:w-auto"
                onClick={() => setAmountOpen(false)}
              >
                {fixedItemTexts.cancel}
              </Button>
            </form>
          )}
        </div>
      )}
    </li>
  );
}

function OccurrenceRow({
  occurrence,
  mode,
}: {
  occurrence: DatedOccurrence;
  mode: OccurrenceListMode;
}) {
  // One base ID for the decisions and the matches of the row, never shared
  // with another row, so a refusal of one row never closes another's.
  const toastId = useId();
  const answering =
    (action: typeof setOccurrenceAction) =>
    async (previous: OccurrenceActionState, formData: FormData) => {
      const next = await action(previous, formData);
      const answer = messageAnswer(next);
      if (answer !== null) {
        showAnswerToast(answer, toastId);
      }
      return next;
    };
  const [state, send, pending] = useActionState(
    answering(setOccurrenceAction),
    initialOccurrenceActionState,
  );
  const [matchState, sendMatch, matchPending] = useActionState(
    answering(matchOccurrenceAction),
    initialOccurrenceActionState,
  );
  return (
    <OccurrenceRowView
      occurrence={occurrence}
      mode={mode}
      state={state}
      pending={pending}
      send={send}
      matchState={matchState}
      matchPending={matchPending}
      sendMatch={sendMatch}
    />
  );
}

/**
 * The occurrences, each with the decisions about it; `previews` gives the
 * kitchen sink made-up states by the place of a row, and its rows never
 * submit.
 */
export function OccurrenceList({
  occurrences,
  mode,
  label,
  previews,
}: {
  occurrences: readonly DatedOccurrence[];
  mode: OccurrenceListMode;
  /** The name of the list for a screen reader. */
  label: string;
  previews?: readonly (OccurrenceRowPreview | undefined)[];
}) {
  return (
    <ul aria-label={label} className="flex flex-col divide-y">
      {occurrences.map((occurrence, index) => {
        const key = `${occurrence.itemId}-${occurrence.dueDate}`;
        if (previews === undefined) {
          return <OccurrenceRow key={key} occurrence={occurrence} mode={mode} />;
        }
        const preview = previews[index];
        return (
          <OccurrenceRowView
            key={key}
            occurrence={occurrence}
            mode={mode}
            state={preview?.state ?? initialOccurrenceActionState}
            pending={false}
            send={() => {}}
            matchState={preview?.matchState ?? initialOccurrenceActionState}
            matchPending={false}
            sendMatch={() => {}}
            initialAmount={preview?.amount}
            initialCandidatesOpen={preview?.candidatesOpen}
          />
        );
      })}
    </ul>
  );
}
