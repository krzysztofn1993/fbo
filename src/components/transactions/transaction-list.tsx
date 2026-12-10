// The list of transactions, one page of it: a table on wide screens and
// labelled cards on a phone, with the page navigation under it. A transaction
// with a comment has a mark after its description (never the comment itself),
// and one with a reporting scope set by hand a badge. Every row has a checkbox,
// and the bar above the rows moves the chosen transactions, or every one of
// the filters, to another account (`bulk-move-bar.tsx`). Takes the data as
// props and reads nothing, so the kitchen sink can show it with made-up rows.

import { ChevronLeft, ChevronRight, CircleCheck, Inbox, SearchX } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { transactionCountName } from "@/i18n/pl";
import { formatDate } from "@/lib/dates/format";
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
  transactionDetailsHref,
  type TransactionFilters,
  transactionsHref,
} from "@/lib/transactions/filters";
import type {
  PartCategory,
  TransactionList as TransactionPage,
  TransactionListItem,
} from "@/lib/transactions/queries";

import {
  BulkMoveBar,
  SelectTransaction,
  TransactionSelection,
  type TransactionSelectionState,
} from "./bulk-move-bar";
import {
  CommentMark,
  CategorySuggestionBadge,
  PossibleDuplicateBadge,
  ScopeOverriddenBadge,
  StateBadge,
} from "./badges";
import { TransactionFiltersSkeleton } from "./transaction-filters";

/** One part: "root / subcategory" or the root name; several: "split (N)"; none: a dash. */
function categoryLabel(parts: readonly PartCategory[]): string {
  if (parts.length === 0) {
    return "—";
  }
  if (parts.length > 1) {
    return `Podzielona (${parts.length})`;
  }
  const [{ categoryName, parentCategoryName }] = parts;
  return parentCategoryName === null ? categoryName : `${parentCategoryName} / ${categoryName}`;
}

/** How a checkbox names its transaction: the description and the date. */
function selectionName(item: TransactionListItem): string {
  return `${item.description ?? "Bez opisu"} (${formatDate(item.bookingDate)})`;
}

/** The filters and the page of the list shown, which a details link carries. */
type ListPosition = { filters: TransactionFilters; page: number };

/**
 * The description, linking to the details with the filters and the page of the
 * list, so the details lead back to it. `stretched` makes the link cover its
 * nearest positioned ancestor, so a whole card is one touch target.
 */
function DescriptionLink({
  item,
  position,
  stretched = false,
}: {
  item: TransactionListItem;
  position: ListPosition;
  stretched?: boolean;
}) {
  return (
    <Link
      href={transactionDetailsHref(item.id, position.filters, position.page)}
      className={cn(
        "fbo-label font-medium text-foreground underline-offset-4 hover:text-primary hover:underline",
        stretched && "after:absolute after:inset-0",
      )}
    >
      {item.description ?? "Bez opisu"}
    </Link>
  );
}

/** The badges of a transaction that may be a duplicate or has its own scope; nothing without. */
function Marks({ item }: { item: TransactionListItem }) {
  if (
    !item.hasPossibleDuplicate &&
    item.reportingScopeOverride === null &&
    item.categorySuggestion === null
  ) {
    return null;
  }
  return (
    <span className="flex flex-wrap gap-1.5">
      {item.categorySuggestion !== null && <CategorySuggestionBadge mark={item.categorySuggestion} />}
      {item.hasPossibleDuplicate && <PossibleDuplicateBadge />}
      {item.reportingScopeOverride !== null && <ScopeOverriddenBadge />}
    </span>
  );
}

function TransactionTable({
  items,
  position,
}: {
  items: readonly TransactionListItem[];
  position: ListPosition;
}) {
  return (
    <Table className="hidden md:table">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col" className="w-0">
            <span className="sr-only">Zaznacz</span>
          </TableHead>
          <TableHead scope="col" className="text-right">
            Data
          </TableHead>
          <TableHead scope="col">Opis</TableHead>
          <TableHead scope="col">Konto</TableHead>
          <TableHead scope="col">Kategoria</TableHead>
          <TableHead scope="col" className="text-right">
            Kwota
          </TableHead>
          <TableHead scope="col">Stan</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.id}>
            <TableCell className="py-0">
              <SelectTransaction id={item.id} name={selectionName(item)} />
            </TableCell>
            <TableCell className="text-right">
              <DateText value={item.bookingDate} />
            </TableCell>
            <TableCell className="min-w-48">
              <div className="flex flex-col items-start gap-1.5">
                <span className="flex items-center gap-1.5">
                  <DescriptionLink item={item} position={position} />
                  {item.hasComment && <CommentMark />}
                </span>
                <Marks item={item} />
              </div>
            </TableCell>
            <TableCell className="text-muted-foreground">{item.accountName}</TableCell>
            <TableCell>{categoryLabel(item.parts)}</TableCell>
            <TableCell className="text-right">
              <Amount amountMinor={item.amountMinor} currency={item.currency} />
            </TableCell>
            <TableCell>
              <StateBadge state={item.state} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function TransactionCards({
  items,
  position,
}: {
  items: readonly TransactionListItem[];
  position: ListPosition;
}) {
  return (
    <ul aria-label="Transakcje" className="divide-y md:hidden">
      {items.map((item) => (
        <li key={item.id} className="relative flex flex-col gap-3 px-4 py-4 hover:bg-muted/50">
          <div className="flex items-center justify-between gap-4">
            {/* Above the link that covers the card, so a touch here chooses the row. */}
            <span className="flex items-center">
              <SelectTransaction
                id={item.id}
                name={selectionName(item)}
                className="relative z-10 -my-3 -ml-3 flex size-11 shrink-0 items-center justify-center"
              />
              <DateText value={item.bookingDate} className="text-sm text-muted-foreground" />
            </span>
            <Amount amountMinor={item.amountMinor} currency={item.currency} />
          </div>
          <span className="flex items-center gap-1.5">
            <DescriptionLink item={item} position={position} stretched />
            {item.hasComment && <CommentMark />}
          </span>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Konto</dt>
            <dd className="fbo-label">{item.accountName}</dd>
            <dt className="text-muted-foreground">Kategoria</dt>
            <dd className="fbo-label">{categoryLabel(item.parts)}</dd>
            <dt className="text-muted-foreground">Stan</dt>
            <dd>
              <StateBadge state={item.state} />
            </dd>
          </dl>
          <Marks item={item} />
        </li>
      ))}
    </ul>
  );
}

function PageLink({
  filters,
  page,
  direction,
}: {
  filters: TransactionFilters;
  page: number | null;
  direction: "previous" | "next";
}) {
  const content =
    direction === "previous" ? (
      <>
        <ChevronLeft aria-hidden="true" data-icon="inline-start" />
        Poprzednia
      </>
    ) : (
      <>
        Następna
        <ChevronRight aria-hidden="true" data-icon="inline-end" />
      </>
    );

  // No page that way: a disabled button, not a link, so it cannot be followed.
  if (page === null) {
    return (
      <Button variant="outline" disabled>
        {content}
      </Button>
    );
  }
  return (
    <Button variant="outline" asChild>
      <Link href={transactionsHref(filters, page)}>{content}</Link>
    </Button>
  );
}

/**
 * One page of the list; the page links and the details links keep `filters`.
 * `selection` chooses rows from the start, for the kitchen sink.
 */
export function TransactionList({
  items,
  total,
  page,
  pageCount,
  filters,
  selection,
}: TransactionPage & { filters: TransactionFilters; selection?: TransactionSelectionState }) {
  const position: ListPosition = { filters, page };
  const pageIds = items.map((item) => item.id);
  return (
    <Card className="gap-0 py-0">
      {/* A new page or new filters start with nothing chosen. */}
      <TransactionSelection
        key={`${page}:${pageIds.join(",")}`}
        pageIds={pageIds}
        filters={filters}
        total={total}
        initial={selection}
      >
        <BulkMoveBar />
        <TransactionTable items={items} position={position} />
        <TransactionCards items={items} position={position} />
      </TransactionSelection>
      <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">Liczba transakcji: {total}</p>
        {/* On a phone the counter takes its own row and the buttons half of the next each. */}
        <nav aria-label="Strony" className="grid grid-cols-2 items-center gap-3 sm:flex">
          <p className="col-span-2 text-center text-sm tabular-nums sm:order-2">
            Strona {page} z {pageCount}
          </p>
          <div className="grid sm:order-1">
            <PageLink filters={filters} direction="previous" page={page > 1 ? page - 1 : null} />
          </div>
          <div className="grid sm:order-3">
            <PageLink
              filters={filters}
              direction="next"
              page={page < pageCount ? page + 1 : null}
            />
          </div>
        </nav>
      </div>
    </Card>
  );
}

/** A card of `TransactionCards` while it loads: the same rows, spacing and heights. */
function TransactionCardSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-4 py-4">
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-5 w-24" />
      </div>
      <Skeleton className="h-5 w-3/4" />
      <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        <Skeleton className="h-5 w-16" />
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-5 w-16" />
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-5 w-16" />
        <Skeleton className="h-5.5 w-28" />
      </div>
    </div>
  );
}

/**
 * The shape of the list while it loads, so nothing jumps when it arrives: the
 * filters above it, then table rows from `md`, the cards of a phone below it,
 * and the page navigation in its phone layout (counter, page number, then the
 * two buttons).
 */
export function TransactionListSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Ładowanie transakcji"
      className="flex flex-col gap-4"
    >
      <TransactionFiltersSkeleton />
      <Card className="gap-0 py-0">
        <div className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <Skeleton className="h-11 w-56 md:h-10" />
          <div className="flex flex-col gap-3 sm:flex-row">
            <Skeleton className="h-11 sm:w-44 md:h-10" />
            <Skeleton className="h-11 sm:w-44 md:h-10" />
          </div>
        </div>
        <div className="hidden flex-col divide-y md:flex">
          {Array.from({ length: 8 }, (_, index) => (
            <div key={index} className="flex items-center gap-4 px-4 py-3">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-5 flex-1" />
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-5 w-24" />
            </div>
          ))}
        </div>
        <div className="flex flex-col divide-y md:hidden">
          {Array.from({ length: 4 }, (_, index) => (
            <TransactionCardSkeleton key={index} />
          ))}
        </div>
        <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <Skeleton className="h-5 w-36" />
          <div className="grid grid-cols-2 items-center gap-3 sm:flex">
            <Skeleton className="col-span-2 mx-auto h-5 w-24 sm:order-2" />
            <Skeleton className="h-11 sm:order-1 sm:w-32 md:h-10" />
            <Skeleton className="h-11 sm:order-3 sm:w-32 md:h-10" />
          </div>
        </div>
      </Card>
    </div>
  );
}

/**
 * What a move to another account did, above the list it went back to: how
 * many moved, to which account, and how many were on it already.
 */
export function MovedNotice({
  moved,
  alreadyThere,
  accountName,
}: {
  moved: number;
  alreadyThere: number;
  /** Null for an account that is gone since. */
  accountName: string | null;
}) {
  const account = accountName === null ? "" : ` na konto „${accountName}”`;
  const skipped =
    alreadyThere === 0 ? "" : ` Pominięto ${transactionCountName(alreadyThere)} już na tym koncie.`;
  return (
    <p
      role="status"
      className="fbo-label flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground"
    >
      <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {`Przeniesiono ${transactionCountName(moved)}${account}.${skipped}`}
    </p>
  );
}

/** Shown before the first migration from the old version. */
export function NoTransactions() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Inbox aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Nie ma jeszcze żadnych transakcji</EmptyTitle>
        <EmptyDescription>
          Przenieś je ze starej wersji poleceniem <code>npm run legacy:migrate</code>.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** Shown when there are transactions, but none matches the filters. */
export function NoMatchingTransactions() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Brak transakcji dla tych filtrów</EmptyTitle>
        <EmptyDescription>
          Zmień filtry albo wyczyść je, żeby zobaczyć wszystkie transakcje.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href="/transactions">Wyczyść filtry</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
