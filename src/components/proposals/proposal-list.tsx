// The list of the proposals of the chat, newest first: the open ones (waiting,
// stale ones included) or, through the filter link, the finished ones
// (applied, rejected, superseded). Each shows when it was made, its category
// and label (the link to its page), how many transactions it holds and how
// many of them are approved already, its sums per currency and its state. A
// table on wide screens and cards on a phone, as the transaction list. Takes
// the data as props and reads nothing, so the kitchen sink shows it with
// made-up proposals.

import { ListChecks, MessagesSquare } from "lucide-react";
import Link from "next/link";

import { DateTimeText } from "@/components/date-time-text";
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
import { proposalItemCountText, proposalTexts } from "@/i18n/pl";
import type { ProposalListItem } from "@/lib/chat/proposal-queries";
import { cn } from "@/lib/utils";

import {
  ApprovedNote,
  ProposalStatusBadge,
  proposalShownState,
  ProposalTarget,
  ProposalTotals,
} from "./proposal-status";

/** The address of the list: the open proposals, or the finished ones. */
export function proposalsHref(finished: boolean): "/proposals" | "/proposals?status=finished" {
  return finished ? "/proposals?status=finished" : "/proposals";
}

/** The two lists as links, the shown one marked. */
export function ProposalFilterLinks({ finished }: { finished: boolean }) {
  const links = [
    { finishedList: false, label: proposalTexts.filterOpen },
    { finishedList: true, label: proposalTexts.filterFinished },
  ];
  return (
    <nav aria-label={proposalTexts.filterName} className="grid grid-cols-2 gap-3 sm:flex">
      {links.map(({ finishedList, label }) => {
        const current = finishedList === finished;
        return (
          <Button key={label} asChild variant={current ? "secondary" : "outline"}>
            <Link href={proposalsHref(finishedList)} aria-current={current ? "page" : undefined}>
              {label}
            </Link>
          </Button>
        );
      })}
    </nav>
  );
}

/** The category and label, linking to the page of the proposal; `stretched` covers its card. */
function ProposalLink({
  proposal,
  stretched = false,
}: {
  proposal: ProposalListItem;
  stretched?: boolean;
}) {
  return (
    <Link
      href={`/proposals/${proposal.id}`}
      className={cn(
        "fbo-label font-medium text-foreground underline-offset-4 hover:text-primary hover:underline",
        stretched && "after:absolute after:inset-0",
      )}
    >
      <ProposalTarget proposal={proposal} />
    </Link>
  );
}

function ProposalTable({ items }: { items: readonly ProposalListItem[] }) {
  const columns = proposalTexts.columns;
  return (
    <Table className="hidden md:table">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col" className="pl-5">
            {columns.created}
          </TableHead>
          <TableHead scope="col">{columns.category}</TableHead>
          <TableHead scope="col">{columns.items}</TableHead>
          <TableHead scope="col" className="text-right">
            {columns.total}
          </TableHead>
          <TableHead scope="col" className="pr-5">
            {columns.status}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.id}>
            <TableCell className="pl-5">
              <DateTimeText value={item.createdAt} />
            </TableCell>
            <TableCell className="min-w-48">
              <ProposalLink proposal={item} />
            </TableCell>
            <TableCell>
              <span className="flex flex-col gap-0.5">
                <span>{proposalItemCountText(item.itemCount)}</span>
                <ApprovedNote count={item.approvedCount} />
              </span>
            </TableCell>
            <TableCell className="text-right">
              <ProposalTotals totals={item.totals} />
            </TableCell>
            <TableCell className="pr-5">
              <ProposalStatusBadge state={proposalShownState(item)} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ProposalCards({ items }: { items: readonly ProposalListItem[] }) {
  const columns = proposalTexts.columns;
  return (
    <ul aria-label={proposalTexts.listName} className="divide-y md:hidden">
      {items.map((item) => (
        <li key={item.id} className="relative flex flex-col gap-3 px-4 py-4 hover:bg-muted/50">
          <div className="flex items-center justify-between gap-4">
            <DateTimeText value={item.createdAt} className="text-sm text-muted-foreground" />
            {/* Above the link that covers the card, which comes after it. */}
            <span className="relative z-10 flex">
              <ProposalStatusBadge state={proposalShownState(item)} />
            </span>
          </div>
          <ProposalLink proposal={item} stretched />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">{columns.items}</dt>
            <dd className="flex flex-col gap-0.5">
              <span>{proposalItemCountText(item.itemCount)}</span>
              <ApprovedNote count={item.approvedCount} />
            </dd>
            <dt className="text-muted-foreground">{columns.total}</dt>
            <dd>
              <ProposalTotals totals={item.totals} start />
            </dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

/** No proposal in the list shown: the open list leads to the chat, which makes them. */
function ProposalsEmpty({ finished }: { finished: boolean }) {
  if (finished) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ListChecks aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{proposalTexts.emptyFinishedTitle}</EmptyTitle>
          <EmptyDescription>{proposalTexts.emptyFinishedDescription}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ListChecks aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{proposalTexts.emptyTitle}</EmptyTitle>
        <EmptyDescription>{proposalTexts.emptyDescription}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild>
          <Link href="/chat">
            <MessagesSquare aria-hidden="true" data-icon="inline-start" />
            {proposalTexts.openChat}
          </Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/**
 * The list of the open proposals, or of the finished ones, with the filter
 * links above and, when older finished proposals are left out, a note below.
 */
export function ProposalListView({
  items,
  finished,
  olderHidden = false,
}: {
  items: readonly ProposalListItem[];
  finished: boolean;
  /** Older finished proposals are left out of `items`. */
  olderHidden?: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      <ProposalFilterLinks finished={finished} />
      {items.length === 0 ? (
        <ProposalsEmpty finished={finished} />
      ) : (
        <Card className="gap-0 py-0">
          <ProposalTable items={items} />
          <ProposalCards items={items} />
        </Card>
      )}
      {olderHidden ? (
        <p className="text-sm text-muted-foreground">{proposalTexts.olderFinishedHidden}</p>
      ) : null}
    </div>
  );
}

/** The shape of the list while it loads: the filter links, then rows or cards. */
export function ProposalListSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={proposalTexts.loading}
      className="flex flex-col gap-4"
    >
      <div className="grid grid-cols-2 gap-3 sm:flex">
        <Skeleton className="h-11 sm:w-28 md:h-10" />
        <Skeleton className="h-11 sm:w-32 md:h-10" />
      </div>
      <Card className="gap-0 py-0">
        <div className="hidden flex-col divide-y md:flex">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="flex items-center gap-4 px-5 py-3">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-5 flex-1" />
              <Skeleton className="h-5 w-28" />
              <Skeleton className="h-5 w-24" />
            </div>
          ))}
        </div>
        <div className="flex flex-col divide-y md:hidden">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="flex flex-col gap-3 px-4 py-4">
              <div className="flex items-center justify-between gap-4">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-5.5 w-20" />
              </div>
              <Skeleton className="h-5 w-3/4" />
              <Skeleton className="h-5 w-40" />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
