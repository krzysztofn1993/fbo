"use client";

// The proposals of rules out of the approved history: each with the rule it
// would add ("opis jest równy" a description, with its direction), its target
// (category, label, a class that is not the standard one), how many times the
// history approved it and how many transactions without a category it would
// cover, with "Utwórz regułę" and "Odrzuć". A table on wide screens, cards on
// a phone. Above them the result of a proposal just accepted, and a real empty
// state for none. Takes the proposals as props and reads nothing, so the
// kitchen sink can show it with made-up data.

import { CircleAlert, CircleCheck, History, Plus, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { Fragment, useActionState } from "react";

import { Spinner } from "@/components/form-field";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  reportingClassNames,
  ruleDirectionText,
  ruleMatchText,
  ruleProposalTexts,
  rulesPageTexts,
} from "@/i18n/pl";
import { acceptRuleProposalAction, dismissRuleProposalAction } from "@/lib/rules/actions";
import type { RuleProposal } from "@/lib/rules/proposals";
import {
  initialRuleProposalActionState,
  type RuleProposalActionState,
} from "@/lib/rules/rule-action-state";

/** A proposal as the list shows it: its target with the path of its category. */
export type RuleProposalRow = RuleProposal;

/** The result of a proposal just accepted, from the address. */
export type RuleProposalNotice =
  | { status: "accepted"; created: number; conflicts: number }
  | { status: "suggestions-failed" };

/** The rule of a proposal in words: "opis jest równy „…”". */
function matchText(proposal: RuleProposalRow): string {
  return ruleMatchText({ mode: "equals", text: proposal.description });
}

/** The category of a proposal, with its label and a class that is not the standard one. */
function targetText(proposal: RuleProposalRow): string {
  const { target } = proposal;
  return (
    proposal.categoryPath +
    (target.label === null ? "" : ` (${target.label})`) +
    (target.reportingClass === "standard" ? "" : `, ${reportingClassNames[target.reportingClass]}`)
  );
}

function MatchText({ proposal }: { proposal: RuleProposalRow }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="fbo-label font-medium">{matchText(proposal)}</span>
      <span className="text-sm text-muted-foreground">
        {rulesPageTexts.direction(ruleDirectionText(proposal.key.direction))}
      </span>
    </div>
  );
}

function HistoryText({ proposal }: { proposal: RuleProposalRow }) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span>{ruleProposalTexts.approved(proposal.approved)}</span>
      <span className="text-muted-foreground">{ruleProposalTexts.covers(proposal.unclassified)}</span>
    </div>
  );
}

/** The message of a decision that did not write, announced when it appears. */
function ProposalError({ state }: { state: RuleProposalActionState }) {
  return (
    <div role="status" className="empty:hidden">
      {state.status === "error" && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{state.message}</AlertTitle>
        </Alert>
      )}
    </div>
  );
}

/** The two decisions about one proposal, each its own form, with the message of a refusal. */
function useProposalActions(proposal: RuleProposalRow) {
  const { normalizedDescription, direction } = proposal.key;
  const [acceptState, accept, accepting] = useActionState(
    acceptRuleProposalAction.bind(null, normalizedDescription, direction),
    initialRuleProposalActionState,
  );
  const [dismissState, dismiss, dismissing] = useActionState(
    dismissRuleProposalAction.bind(null, normalizedDescription, direction),
    initialRuleProposalActionState,
  );
  const pending = accepting || dismissing;
  const state = acceptState.status === "error" ? acceptState : dismissState;
  const buttons = (
    <div className="flex flex-col gap-3 sm:flex-row md:justify-end">
      <form action={accept} aria-busy={accepting}>
        <Button
          type="submit"
          disabled={pending}
          aria-label={ruleProposalTexts.acceptName(matchText(proposal))}
          className="w-full sm:w-auto"
        >
          {accepting ? <Spinner /> : <Plus aria-hidden="true" data-icon="inline-start" />}
          {ruleProposalTexts.accept}
        </Button>
      </form>
      <form action={dismiss} aria-busy={dismissing}>
        <Button
          type="submit"
          variant="outline"
          disabled={pending}
          aria-label={ruleProposalTexts.dismissName(matchText(proposal))}
          className="w-full sm:w-auto"
        >
          {dismissing ? <Spinner /> : <X aria-hidden="true" data-icon="inline-start" />}
          {ruleProposalTexts.dismiss}
        </Button>
      </form>
    </div>
  );
  return { buttons, state };
}

function ProposalTableRow({ proposal }: { proposal: RuleProposalRow }) {
  const { buttons, state } = useProposalActions(proposal);
  return (
    <Fragment>
      <TableRow>
        <TableCell className="min-w-48 align-top">
          <MatchText proposal={proposal} />
        </TableCell>
        <TableCell className="fbo-label min-w-40 align-top">{targetText(proposal)}</TableCell>
        <TableCell className="align-top">
          <HistoryText proposal={proposal} />
        </TableCell>
        <TableCell className="py-1 text-right align-top">{buttons}</TableCell>
      </TableRow>
      {state.status === "error" && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={4}>
            <ProposalError state={state} />
          </TableCell>
        </TableRow>
      )}
    </Fragment>
  );
}

function ProposalTable({ proposals }: { proposals: readonly RuleProposalRow[] }) {
  const { columns } = ruleProposalTexts;
  return (
    <Table className="hidden md:table">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col">{columns.match}</TableHead>
          <TableHead scope="col">{columns.target}</TableHead>
          <TableHead scope="col">{columns.history}</TableHead>
          <TableHead scope="col" className="text-right">
            <span className="sr-only">{columns.actions}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {proposals.map((proposal) => (
          <ProposalTableRow key={proposalKey(proposal)} proposal={proposal} />
        ))}
      </TableBody>
    </Table>
  );
}

function ProposalCard({ proposal }: { proposal: RuleProposalRow }) {
  const { buttons, state } = useProposalActions(proposal);
  const { columns } = ruleProposalTexts;
  return (
    <li className="flex flex-col gap-3 px-4 py-4">
      <MatchText proposal={proposal} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted-foreground">{columns.target}</dt>
        <dd className="fbo-label">{targetText(proposal)}</dd>
        <dt className="text-muted-foreground">{columns.history}</dt>
        <dd>
          <HistoryText proposal={proposal} />
        </dd>
      </dl>
      <ProposalError state={state} />
      {buttons}
    </li>
  );
}

function proposalKey(proposal: RuleProposalRow): string {
  return `${proposal.key.direction}:${proposal.key.normalizedDescription}`;
}

/** The result of a proposal just accepted, with the way to the rules. */
function Notice({ notice }: { notice: RuleProposalNotice }) {
  const failed = notice.status === "suggestions-failed";
  return (
    <div
      role="status"
      className={
        failed
          ? "flex flex-col gap-3 rounded-lg bg-warning px-4 py-3 text-sm font-medium text-warning-foreground sm:flex-row sm:items-center sm:justify-between"
          : "flex flex-col gap-3 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground sm:flex-row sm:items-center sm:justify-between"
      }
    >
      <p className="flex items-start gap-2">
        {failed ? (
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        ) : (
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        )}
        {failed
          ? ruleProposalTexts.acceptedFailed
          : ruleProposalTexts.accepted(notice.created, notice.conflicts)}
      </p>
      <Button variant="outline" asChild className="sm:shrink-0">
        <Link href="/rules">{ruleProposalTexts.rules}</Link>
      </Button>
    </div>
  );
}

function NoProposals() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <History aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{ruleProposalTexts.emptyTitle}</EmptyTitle>
        <EmptyDescription>{ruleProposalTexts.emptyDescription}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href="/rules">{ruleProposalTexts.back}</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** The proposals of the page, with the result of the one just accepted. */
export function RuleProposalList({
  proposals,
  notice = null,
}: {
  proposals: readonly RuleProposalRow[];
  notice?: RuleProposalNotice | null;
}) {
  return (
    <div className="flex flex-col gap-4">
      {notice !== null && <Notice notice={notice} />}
      {proposals.length === 0 ? (
        <NoProposals />
      ) : (
        <Card className="gap-0 py-0">
          <ProposalTable proposals={proposals} />
          <ul aria-label={ruleProposalTexts.listName} className="divide-y md:hidden">
            {proposals.map((proposal) => (
              <ProposalCard key={proposalKey(proposal)} proposal={proposal} />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/** The list while the proposals are worked out. */
export function RuleProposalsSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-hidden="true">
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}
