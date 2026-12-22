// The tags: a table on wide screens and cards on a phone, each with its chip,
// the number of its transactions, which leads to the list filtered by the tag,
// and a link to its edit page. Takes the data as props and reads nothing, so
// the kitchen sink can show it with made-up rows.

import { ArrowLeftRight, Hash, Pencil } from "lucide-react";
import Link from "next/link";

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
import { tagPageTexts } from "@/i18n/pl";
import type { TagWithCount } from "@/lib/tags/queries";
import { transactionsHref } from "@/lib/transactions/filters";

import { TagChip } from "./tag-chip";

/** The address of the edit page of a tag. */
export function tagEditHref(id: TagWithCount["id"]): string {
  return `/tags/${id}/edit`;
}

/** The number of transactions, a link to them when there are any, named after the tag for a screen reader. */
function TransactionCount({ tag }: { tag: TagWithCount }) {
  const text = tagPageTexts.count(tag.transactionCount);
  if (tag.transactionCount === 0) {
    return (
      <span className="inline-flex min-h-11 items-center text-sm text-muted-foreground md:min-h-10">
        {text}
      </span>
    );
  }
  return (
    <Link
      href={transactionsHref({ tags: [tag.id] })}
      aria-label={tagPageTexts.countLinkName(tag.transactionCount, tag.name)}
      className="inline-flex min-h-11 w-fit items-center text-sm underline underline-offset-4 hover:text-primary md:min-h-10"
    >
      {text}
    </Link>
  );
}

/** The link to the edit page, named after the tag for a screen reader. */
function EditLink({ tag, className }: { tag: TagWithCount; className?: string }) {
  return (
    <Button asChild variant="outline" className={className}>
      <Link href={tagEditHref(tag.id)} aria-label={tagPageTexts.editName(tag.name)}>
        <Pencil aria-hidden="true" data-icon="inline-start" />
        {tagPageTexts.edit}
      </Link>
    </Button>
  );
}

function TagTable({ tags }: { tags: readonly TagWithCount[] }) {
  return (
    <Table className="hidden md:table">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col">{tagPageTexts.nameColumn}</TableHead>
          <TableHead scope="col">{tagPageTexts.countColumn}</TableHead>
          <TableHead scope="col">
            <span className="sr-only">{tagPageTexts.actionsColumn}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tags.map((tag) => (
          <TableRow key={tag.id}>
            <TableCell className="min-w-48">
              <TagChip tag={tag} />
            </TableCell>
            <TableCell>
              <TransactionCount tag={tag} />
            </TableCell>
            <TableCell className="text-right">
              <EditLink tag={tag} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function TagCards({ tags }: { tags: readonly TagWithCount[] }) {
  return (
    <ul aria-label={tagPageTexts.listName} className="divide-y md:hidden">
      {tags.map((tag) => (
        <li key={tag.id} className="flex flex-col gap-1 px-4 py-4">
          <div className="flex">
            <TagChip tag={tag} />
          </div>
          <TransactionCount tag={tag} />
          <EditLink tag={tag} className="w-full" />
        </li>
      ))}
    </ul>
  );
}

export function TagList({ tags }: { tags: readonly TagWithCount[] }) {
  return (
    <Card className="gap-0 py-0">
      <TagTable tags={tags} />
      <TagCards tags={tags} />
    </Card>
  );
}

/** Shown when there is no tag: one is made on a transaction, so it leads to them. */
export function NoTags() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Hash aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{tagPageTexts.emptyTitle}</EmptyTitle>
        <EmptyDescription>{tagPageTexts.emptyDescription}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild>
          <Link href="/transactions">
            <ArrowLeftRight aria-hidden="true" data-icon="inline-start" />
            {tagPageTexts.emptyAction}
          </Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/**
 * The shape of the list while it loads, so nothing jumps when it arrives:
 * table rows from `md`, the cards of a phone below it.
 */
export function TagListSkeleton() {
  return (
    <Card className="gap-0 py-0" aria-busy="true" aria-label={tagPageTexts.loadingList}>
      <div className="hidden flex-col divide-y md:flex">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="flex items-center gap-4 px-4 py-3">
            <div className="flex-1">
              <Skeleton className="h-6 w-32" />
            </div>
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-10 w-24" />
          </div>
        ))}
      </div>
      <div className="flex flex-col divide-y md:hidden">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="flex flex-col gap-4 px-4 py-4">
            <Skeleton className="h-6 w-28" />
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-11 w-full" />
          </div>
        ))}
      </div>
    </Card>
  );
}

/** The three cards of the page of a tag while they load: the name, the colour and the deletion. */
export function EditTagSkeleton() {
  return (
    <div aria-busy="true" aria-label={tagPageTexts.loadingTag} className="flex flex-col gap-6">
      <Skeleton className="h-67 w-full rounded-xl sm:h-51" />
      <Skeleton className="h-210 w-full rounded-xl sm:h-96" />
      <Skeleton className="h-40 w-full rounded-xl sm:h-36" />
    </div>
  );
}
