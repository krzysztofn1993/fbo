"use client";

// The match of an occurrence of a fixed item to the transaction that paid it,
// in a row of the occurrences: for one still expected or overdue, the
// suggested transaction ("Pasuje: <data>, <kwota> (o X więcej)") with
// "Potwierdź", "Inna…", which opens every candidate in a sheet, and
// "Odrzuć"; for one paid, the transaction with the differences of amount and
// days and "Cofnij dopasowanie". Nothing is matched until the user confirms
// it. The views take the occurrence and a function that sends one form, so
// the kitchen sink shows them with made-up data and forms that never submit.

import { Check, Link2Off, ListFilter, X } from "lucide-react";
import Link from "next/link";
import { type FormEvent, type ReactNode, startTransition, useState } from "react";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { Spinner } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Term, TermBadge } from "@/components/ui/term";
import { dayDifferenceText, fixedMatchTexts } from "@/i18n/pl";
import { formatDate } from "@/lib/dates/format";
import type { MatchCandidate } from "@/lib/fixed-plan/matching-rank";
import type { DatedOccurrence } from "@/lib/fixed-plan/queries";
import { daysBetween } from "@/lib/fixed-plan/recurrence";

/** What a form of a match asks for. */
export type MatchOperation = "confirm" | "undo" | "dismiss";

/** Sends one form of a match; never called in the kitchen sink. */
export type SendMatch = (formData: FormData) => void;

function absolute(value: bigint): bigint {
  return value < 0n ? -value : value;
}

/** "(o 20,00 zł więcej)", "(o 5,00 zł mniej)" or "(ta sama kwota)". */
export function AmountDifference({
  differenceMinor,
  currency,
}: {
  /** Paid less planned: above zero when more was paid. */
  differenceMinor: bigint;
  currency: string;
}) {
  if (differenceMinor === 0n) {
    return <span className="text-muted-foreground">({fixedMatchTexts.sameAmount})</span>;
  }
  return (
    <span className="text-muted-foreground">
      (o{" "}
      <Amount
        amountMinor={absolute(differenceMinor)}
        currency={currency}
        className="text-muted-foreground"
      />{" "}
      {differenceMinor > 0n ? fixedMatchTexts.more : fixedMatchTexts.less})
    </span>
  );
}

/** A form of one match operation: the occurrence and the transaction as hidden fields. */
function MatchForm({
  occurrence,
  transactionId,
  operation,
  send,
  children,
  onSent,
}: {
  occurrence: Pick<DatedOccurrence, "itemId" | "dueDate">;
  transactionId: string;
  operation: MatchOperation;
  send: SendMatch;
  children: ReactNode;
  onSent?: () => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData();
    formData.set("operation", operation);
    formData.set("itemId", occurrence.itemId);
    formData.set("dueDate", occurrence.dueDate);
    formData.set("transactionId", transactionId);
    startTransition(() => {
      send(formData);
    });
    onSent?.();
  }
  return (
    <form onSubmit={submit} className="contents">
      {children}
    </form>
  );
}

/** The transaction of a candidate in one line: its date, amount and description. */
function CandidateSummary({ candidate, currency }: { candidate: MatchCandidate; currency: string }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <DateText value={candidate.bookingDate} />
      <Amount amountMinor={candidate.amountMinor} currency={currency} className="font-medium" />
      <AmountDifference differenceMinor={candidate.amountDifferenceMinor} currency={currency} />
    </span>
  );
}

/** Where a candidate comes from: its description, account and parts, and the difference of days. */
function CandidateFacts({ candidate }: { candidate: MatchCandidate }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
      <span className="fbo-label text-foreground">
        {candidate.description ?? fixedMatchTexts.noDescription}
      </span>
      <span className="fbo-label">{candidate.accountName}</span>
      <span className="fbo-label">
        {candidate.parts.length === 0
          ? fixedMatchTexts.noCategory
          : candidate.parts
              .map((part) => part.categoryPath + (part.label === null ? "" : ` · ${part.label}`))
              .join(", ")}
      </span>
      <span>{dayDifferenceText(candidate.dayDifference)}</span>
    </span>
  );
}

/**
 * The candidates of an occurrence, each with "Dopasuj" and "Odrzuć", in the
 * order they are offered; in the sheet of "Inna…", and inline in the kitchen
 * sink.
 */
export function CandidateList({
  occurrence,
  pending,
  send,
  onSent,
}: {
  occurrence: DatedOccurrence;
  pending: boolean;
  send: SendMatch;
  onSent?: () => void;
}) {
  if (occurrence.candidates.length === 0) {
    return <p className="text-sm text-muted-foreground">{fixedMatchTexts.noCandidates}</p>;
  }
  return (
    <ul aria-label={fixedMatchTexts.candidatesLabel} className="flex flex-col divide-y">
      {occurrence.candidates.map((candidate) => {
        const describe = `${candidate.description ?? fixedMatchTexts.noDescription}, ${formatDate(candidate.bookingDate)}`;
        return (
          <li key={candidate.id} className="flex flex-col gap-2 py-3">
            <CandidateSummary candidate={candidate} currency={occurrence.currency} />
            <CandidateFacts candidate={candidate} />
            {(candidate.sameAccount || candidate.sameCategory) && (
              <span className="flex flex-wrap gap-2">
                {candidate.sameAccount && (
                  <TermBadge term="candidateSameAccount" variant="outline">
                    {fixedMatchTexts.sameAccount}
                  </TermBadge>
                )}
                {candidate.sameCategory && (
                  <TermBadge term="candidateSameCategory" variant="outline">
                    {fixedMatchTexts.sameCategory}
                  </TermBadge>
                )}
              </span>
            )}
            <span className="flex flex-col gap-2 sm:flex-row">
              <MatchForm
                occurrence={occurrence}
                transactionId={candidate.id}
                operation="confirm"
                send={send}
                onSent={onSent}
              >
                <Button
                  type="submit"
                  disabled={pending}
                  className="w-full sm:w-auto"
                  aria-label={`${fixedMatchTexts.choose}: ${describe}`}
                >
                  {pending ? <Spinner /> : <Check aria-hidden="true" data-icon="inline-start" />}
                  {fixedMatchTexts.choose}
                </Button>
              </MatchForm>
              <MatchForm
                occurrence={occurrence}
                transactionId={candidate.id}
                operation="dismiss"
                send={send}
              >
                <Button
                  type="submit"
                  variant="outline"
                  disabled={pending}
                  className="w-full sm:w-auto"
                  aria-label={`${fixedMatchTexts.dismiss}: ${describe}`}
                >
                  <X aria-hidden="true" data-icon="inline-start" />
                  {fixedMatchTexts.dismiss}
                </Button>
              </MatchForm>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The candidates of an occurrence with forms that never submit, for the kitchen sink. */
export function CandidateListPreview({ occurrence }: { occurrence: DatedOccurrence }) {
  return <CandidateList occurrence={occurrence} pending={false} send={() => {}} />;
}

/**
 * The suggestion of an occurrence still expected or overdue: its first
 * candidate with "Potwierdź", "Inna…" (when there are others) and "Odrzuć".
 * Nothing when it has no candidate.
 */
export function MatchSuggestion({
  occurrence,
  pending,
  send,
  initialSheetOpen = false,
}: {
  occurrence: DatedOccurrence;
  pending: boolean;
  send: SendMatch;
  /** The sheet of the candidates open, for the kitchen sink. */
  initialSheetOpen?: boolean;
}) {
  const [sheetOpen, setSheetOpen] = useState(initialSheetOpen);
  const suggested = occurrence.candidates[0];
  if (suggested === undefined) {
    return null;
  }
  const describe = `${occurrence.name}, ${formatDate(occurrence.dueDate)}`;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-muted px-3 py-2">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="font-medium">
          <Term term="fixedMatchSuggested">{fixedMatchTexts.suggestion}</Term>:
        </span>
        <CandidateSummary candidate={suggested} currency={occurrence.currency} />
      </span>
      <CandidateFacts candidate={suggested} />
      <span className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <MatchForm
          occurrence={occurrence}
          transactionId={suggested.id}
          operation="confirm"
          send={send}
        >
          <Button
            type="submit"
            disabled={pending}
            className="w-full sm:w-auto"
            aria-label={`${fixedMatchTexts.confirm}: ${describe}`}
          >
            {pending ? <Spinner /> : <Check aria-hidden="true" data-icon="inline-start" />}
            {fixedMatchTexts.confirm}
          </Button>
        </MatchForm>
        {occurrence.candidates.length > 1 && (
          <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
            {/* A trigger, so closing the sheet gives the focus back to it. */}
            <SheetTrigger asChild>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                className="w-full sm:w-auto"
                aria-label={`${fixedMatchTexts.other}: ${describe}`}
              >
                <ListFilter aria-hidden="true" data-icon="inline-start" />
                {fixedMatchTexts.other}
              </Button>
            </SheetTrigger>
            <SheetContent
              side="right"
              className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md"
            >
              <SheetHeader className="pr-12">
                <SheetTitle>{fixedMatchTexts.candidatesTitle}</SheetTitle>
                <SheetDescription>
                  <span className="fbo-label">{occurrence.name}</span>,{" "}
                  <DateText value={occurrence.dueDate} />,{" "}
                  <Amount
                    amountMinor={occurrence.amountMinor}
                    currency={occurrence.currency}
                    className="text-muted-foreground"
                  />
                  . {fixedMatchTexts.candidatesDescription}
                </SheetDescription>
              </SheetHeader>
              <div className="px-4 pb-4">
                <CandidateList
                  occurrence={occurrence}
                  pending={pending}
                  send={send}
                  onSent={() => setSheetOpen(false)}
                />
              </div>
            </SheetContent>
          </Sheet>
        )}
        <MatchForm
          occurrence={occurrence}
          transactionId={suggested.id}
          operation="dismiss"
          send={send}
        >
          <Button
            type="submit"
            variant="ghost"
            disabled={pending}
            className="w-full sm:w-auto"
            aria-label={`${fixedMatchTexts.dismiss}: ${describe}`}
          >
            <X aria-hidden="true" data-icon="inline-start" />
            {fixedMatchTexts.dismiss}
          </Button>
        </MatchForm>
      </span>
    </div>
  );
}

/**
 * An occurrence paid: "zapłacone <data>" with a link to the transaction, its
 * amount, the differences of amount and days, the note on the execution and
 * "Cofnij dopasowanie".
 */
export function MatchedPayment({
  occurrence,
  pending,
  send,
}: {
  occurrence: DatedOccurrence;
  pending: boolean;
  send: SendMatch;
}) {
  const { match } = occurrence;
  if (match === null) {
    return null;
  }
  const describe = `${occurrence.name}, ${formatDate(occurrence.dueDate)}`;
  return (
    <div className="flex flex-col gap-2">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="font-medium">
          {fixedMatchTexts.paid} <DateText value={match.bookingDate} />
        </span>
        <Amount amountMinor={match.amountMinor} currency={occurrence.currency} />
        <AmountDifference
          differenceMinor={absolute(match.amountMinor) - occurrence.amountMinor}
          currency={occurrence.currency}
        />
        <span className="text-muted-foreground">
          {dayDifferenceText(daysBetween(occurrence.dueDate, match.bookingDate))}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        <Link
          href={`/transactions/${match.transactionId}`}
          className="fbo-label text-foreground underline underline-offset-4"
        >
          {match.description ?? fixedMatchTexts.noDescription}
        </Link>
        <span className="fbo-label">{match.accountName}</span>
      </span>
      <p className="text-sm text-muted-foreground">{fixedMatchTexts.paidNote}</p>
      <span className="flex flex-col sm:flex-row">
        <MatchForm
          occurrence={occurrence}
          transactionId={match.transactionId}
          operation="undo"
          send={send}
        >
          <Button
            type="submit"
            variant="outline"
            disabled={pending}
            className="w-full sm:w-auto"
            aria-label={`${fixedMatchTexts.undo}: ${describe}`}
          >
            {pending ? <Spinner /> : <Link2Off aria-hidden="true" data-icon="inline-start" />}
            {fixedMatchTexts.undo}
          </Button>
        </MatchForm>
      </span>
    </div>
  );
}
