// The page of one proposal of the chat: a summary (its state, the proposed
// category and label, when it was made and decided, how many transactions it
// holds and how many of them are approved already, its sums per currency and
// the model), why a stale one is stale, where a decided one led (the entries
// of an applied one in the history, the newer proposal of a superseded one),
// the decision of a pending one (a slot the page fills with the forms), and
// its transactions: each with its date, description, account, amount and
// state, its category and label now and the proposed ones, its reporting
// class now and the suggested one, and "zmieniona" on one that changed since.
// A table on wide screens and cards on a phone. Takes the data as props and
// reads nothing, so the kitchen sink shows it with made-up proposals.

import { History, RefreshCw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { DateTimeText } from "@/components/date-time-text";
import { StateBadge } from "@/components/transactions/badges";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TermBadge } from "@/components/ui/term";
import { proposalItemCountText, proposalTexts, reportingClassNames } from "@/i18n/pl";
import type {
  ProposalDetails,
  ProposalItem,
  ProposalItemCurrent,
} from "@/lib/chat/proposal-queries";
import { historyHref } from "@/lib/history/filters";

import {
  ApprovedNote,
  proposalCategoryPath,
  ProposalStatusBadge,
  proposalShownState,
  ProposalTarget,
  ProposalTotals,
} from "./proposal-status";

/** One field of the summary: its name above its value. */
function SummaryField({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-sm text-muted-foreground">{name}</dt>
      <dd className="fbo-label">{children}</dd>
    </div>
  );
}

/** Why a pending proposal is stale, on the warning fill. */
function StaleNotice({ reason }: { reason: "items" | "category" }) {
  const title =
    reason === "items" ? proposalTexts.staleItemsTitle : proposalTexts.staleCategoryTitle;
  const description =
    reason === "items"
      ? proposalTexts.staleItemsDescription
      : proposalTexts.staleCategoryDescription;
  return (
    <div className="flex items-start gap-3 rounded-lg bg-warning px-4 py-3 text-sm text-warning-foreground">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="flex flex-col gap-1">
        <p className="font-medium">{title}</p>
        <p>{description}</p>
      </div>
    </div>
  );
}

/** Where a decided proposal led: its entries in the history, or the proposal that replaced it. */
function DecidedLinks({ proposal }: { proposal: ProposalDetails }) {
  if (proposal.status === "applied" && proposal.appliedBatchId !== null) {
    return (
      <Button asChild variant="outline" className="w-full sm:w-fit">
        <Link href={historyHref({ batchId: proposal.appliedBatchId })}>
          <History aria-hidden="true" data-icon="inline-start" />
          {proposalTexts.appliedHistory}
        </Link>
      </Button>
    );
  }
  if (proposal.status === "superseded" && proposal.supersededById !== null) {
    return (
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <p className="text-sm text-muted-foreground">{proposalTexts.supersededBy}</p>
        <Button asChild variant="outline" className="w-full sm:w-fit">
          <Link href={`/proposals/${proposal.supersededById}`}>
            <RefreshCw aria-hidden="true" data-icon="inline-start" />
            {proposalTexts.openNewer}
          </Link>
        </Button>
      </div>
    );
  }
  return null;
}

function Summary({ proposal }: { proposal: ProposalDetails }) {
  const fields = proposalTexts.fields;
  const links = <DecidedLinks proposal={proposal} />;
  return (
    <Card role="region" aria-label={proposalTexts.summaryName}>
      <CardContent className="flex flex-col gap-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <p className="fbo-label font-heading text-lg font-medium break-words">
            <ProposalTarget proposal={proposal} />
          </p>
          <ProposalStatusBadge state={proposalShownState(proposal)} />
        </div>
        {proposal.stale && <StaleNotice reason={proposal.staleReason} />}
        <Separator />
        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          <SummaryField name={fields.category}>{proposalCategoryPath(proposal)}</SummaryField>
          <SummaryField name={fields.label}>{proposal.label ?? proposalTexts.noLabel}</SummaryField>
          <SummaryField name={fields.created}>
            <DateTimeText value={proposal.createdAt} />
          </SummaryField>
          {proposal.decidedAt !== null && (
            <SummaryField name={fields.decided}>
              <DateTimeText value={proposal.decidedAt} />
            </SummaryField>
          )}
          <SummaryField name={fields.items}>
            <span className="flex flex-col gap-0.5">
              <span>{proposalItemCountText(proposal.itemCount)}</span>
              <ApprovedNote count={proposal.approvedCount} />
            </span>
          </SummaryField>
          <SummaryField name={fields.total}>
            <ProposalTotals totals={proposal.totals} start />
          </SummaryField>
          <SummaryField name={fields.model}>
            <span className="break-all">{proposal.modelName}</span>
          </SummaryField>
        </dl>
        {links}
      </CardContent>
    </Card>
  );
}

/** The category and label of an item's transaction now. */
function currentCategoryText(current: ProposalItemCurrent): string {
  switch (current.kind) {
    case "none":
      return proposalTexts.noCategory;
    case "split":
      return proposalTexts.split(current.partCount);
    case "part":
      return current.label === null
        ? proposalCategoryPath(current)
        : `${proposalCategoryPath(current)} · ${current.label}`;
  }
}

/** The reporting class of an item's transaction now: only one with one part has one. */
function currentClassText(current: ProposalItemCurrent): string {
  return current.kind === "part"
    ? reportingClassNames[current.reportingClass]
    : proposalTexts.noCategory;
}

/** What is there now and what the proposal puts there, the arrow named for a screen reader. */
function Change({ from, to }: { from: string; to: ReactNode }) {
  return (
    <span className="flex flex-wrap items-baseline gap-x-1.5">
      <span className="text-muted-foreground">{from}</span>
      <span aria-hidden="true">{proposalTexts.arrow}</span>
      <span className="sr-only">{proposalTexts.arrowName}</span>
      <span className="font-medium">{to}</span>
    </span>
  );
}

function ChangedBadge() {
  return (
    <TermBadge term="proposalItemChanged" variant="warning">
      <TriangleAlert aria-hidden="true" />
      {proposalTexts.changed}
    </TermBadge>
  );
}

function DescriptionLink({ item, stretched = false }: { item: ProposalItem; stretched?: boolean }) {
  return (
    <Link
      href={`/transactions/${item.transactionId}`}
      className={
        stretched
          ? "fbo-label font-medium text-foreground underline-offset-4 after:absolute after:inset-0 hover:text-primary hover:underline"
          : "fbo-label font-medium text-foreground underline-offset-4 hover:text-primary hover:underline"
      }
    >
      {item.description ?? proposalTexts.noDescription}
    </Link>
  );
}

type Proposed = { target: ReactNode };

function ItemTable({ items, proposed }: { items: readonly ProposalItem[]; proposed: Proposed }) {
  const columns = proposalTexts.itemColumns;
  // Hidden by a wrapper, not on the table: Table renders a scroll container.
  return (
    <div className="hidden md:block">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col" className="pl-5 text-right">
              {columns.date}
            </TableHead>
            <TableHead scope="col">{columns.description}</TableHead>
            <TableHead scope="col" className="text-right">
              {columns.amount}
            </TableHead>
            <TableHead scope="col">{columns.state}</TableHead>
            <TableHead scope="col">{columns.category}</TableHead>
            <TableHead scope="col" className="pr-5">
              {columns.reportingClass}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => (
            <TableRow key={item.transactionId}>
              <TableCell className="pl-5 text-right">
                <DateText value={item.bookingDate} />
              </TableCell>
              <TableCell className="min-w-40">
                <span className="flex flex-col items-start gap-1">
                  <DescriptionLink item={item} />
                  <span className="text-sm text-muted-foreground">{item.accountName}</span>
                  {item.changed && <ChangedBadge />}
                </span>
              </TableCell>
              <TableCell className="text-right">
                <Amount amountMinor={item.amountMinor} currency={item.currency} />
              </TableCell>
              <TableCell>
                <StateBadge state={item.state} />
              </TableCell>
              <TableCell className="min-w-48">
                <Change from={currentCategoryText(item.current)} to={proposed.target} />
              </TableCell>
              <TableCell className="min-w-36 pr-5">
                <Change
                  from={currentClassText(item.current)}
                  to={reportingClassNames[item.proposedReportingClass]}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function ItemCards({ items, proposed }: { items: readonly ProposalItem[]; proposed: Proposed }) {
  const columns = proposalTexts.itemColumns;
  return (
    <ul aria-label={proposalTexts.itemsName} className="divide-y border-t md:hidden">
      {items.map((item) => (
        <li
          key={item.transactionId}
          className="relative flex flex-col gap-3 px-4 py-4 hover:bg-muted/50"
        >
          <div className="flex items-center justify-between gap-4">
            <DateText value={item.bookingDate} className="text-sm text-muted-foreground" />
            <Amount amountMinor={item.amountMinor} currency={item.currency} />
          </div>
          <DescriptionLink item={item} stretched />
          {item.changed && <ChangedBadge />}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">{columns.account}</dt>
            <dd className="fbo-label">{item.accountName}</dd>
            <dt className="text-muted-foreground">{columns.state}</dt>
            <dd>
              <StateBadge state={item.state} />
            </dd>
            <dt className="text-muted-foreground">{columns.category}</dt>
            <dd className="fbo-label">
              <Change from={currentCategoryText(item.current)} to={proposed.target} />
            </dd>
            <dt className="text-muted-foreground">{columns.reportingClass}</dt>
            <dd>
              <Change
                from={currentClassText(item.current)}
                to={reportingClassNames[item.proposedReportingClass]}
              />
            </dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

function Items({ proposal }: { proposal: ProposalDetails }) {
  const proposed: Proposed = { target: <ProposalTarget proposal={proposal} /> };
  return (
    <Card role="region" aria-label={proposalTexts.itemsName} className="gap-0 pb-0">
      <CardHeader className="pb-4">
        <CardTitle>
          <h2>{proposalTexts.itemsTitle}</h2>
        </CardTitle>
        <CardDescription>{proposalTexts.itemsDescription}</CardDescription>
      </CardHeader>
      {proposal.items.length === 0 ? (
        <CardContent className="pb-6">
          <p className="text-sm text-muted-foreground">{proposalTexts.itemsEmpty}</p>
        </CardContent>
      ) : (
        <>
          <ItemTable items={proposal.items} proposed={proposed} />
          <ItemCards items={proposal.items} proposed={proposed} />
        </>
      )}
    </Card>
  );
}

/**
 * The page of a proposal; `decision` is the decision of a pending one (the
 * forms on the page, their previews in the kitchen sink), null otherwise.
 */
export function ProposalDetailsView({
  proposal,
  decision,
}: {
  proposal: ProposalDetails;
  decision: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      <Summary proposal={proposal} />
      {decision}
      <Items proposal={proposal} />
    </div>
  );
}

/** The shape of the page while it loads, so nothing jumps when it arrives. */
export function ProposalDetailsSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={proposalTexts.loadingOne}
      className="flex flex-col gap-6"
    >
      <Card>
        <CardContent className="flex flex-col gap-5">
          <div className="flex items-start justify-between gap-4">
            <Skeleton className="h-7 w-64" />
            <Skeleton className="h-5.5 w-20" />
          </div>
          <Separator />
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="flex flex-col gap-1.5">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-5 w-36" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-48" />
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-full" />
        </CardContent>
      </Card>
    </div>
  );
}
