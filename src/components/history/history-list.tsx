// The history of decisions, one page of it: a table on wide screens and
// labelled cards on a phone, with the page navigation under it, and the empty
// states of the history page. Takes the data as props and reads nothing, so
// the kitchen sink can show it with made-up entries. The description of a
// transaction is shown only in its details, never here.

import { ChevronLeft, ChevronRight, History, SearchX } from "lucide-react";
import Link from "next/link";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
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
import {
  historyEntryKindNames,
  historySourceNames,
  unreadableHistoryEntryName,
} from "@/i18n/pl";
import { type HistoryFilters, historyHref } from "@/lib/history/filters";
import type { HistoryList as HistoryPage, HistoryListItem } from "@/lib/history/queries";
import { transactionDetailsHref } from "@/lib/transactions/filters";

import { type CategoryPaths, EntryChange } from "./entry-change";
import { HistoryFiltersSkeleton } from "./history-filters";

/**
 * The kind of the entry, and where it came from unless it was done by hand;
 * for an entry this version cannot read, only that it cannot be read.
 */
function Operation({ item }: { item: HistoryListItem }) {
  if (item.kind === null) {
    return <span className="font-medium">{unreadableHistoryEntryName}</span>;
  }
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-medium">{historyEntryKindNames[item.kind]}</span>
      {item.source !== "manual" && (
        <span className="text-sm text-muted-foreground">{historySourceNames[item.source]}</span>
      )}
    </div>
  );
}

/**
 * The transaction of the entry: its booking date as the link to its details,
 * its account and amount. A transaction that is gone is named so; an entry
 * about no transaction (the data migration) has a dash.
 */
function TransactionSummary({ item }: { item: HistoryListItem }) {
  const { transaction } = item;
  if (transaction === null) {
    return item.transactionId === null ? (
      <span className="text-muted-foreground">—</span>
    ) : (
      <span className="text-muted-foreground">Transakcja usunięta</span>
    );
  }
  return (
    <div className="flex flex-col items-start gap-0.5">
      {/* A band 44 px high on a phone (40 px from md) around the date is the
          touch target, as the buttons are, without spacing out the lines. */}
      <Link
        href={transactionDetailsHref(transaction.id, {})}
        className="relative font-medium text-foreground underline-offset-4 hover:text-primary hover:underline after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 md:after:h-10"
      >
        <DateText value={transaction.bookingDate} />
      </Link>
      <span className="fbo-label text-sm text-muted-foreground">{transaction.accountName}</span>
      <Amount amountMinor={transaction.amountMinor} currency={transaction.currency} />
    </div>
  );
}

function Change({ item, categoryPaths }: { item: HistoryListItem; categoryPaths: CategoryPaths }) {
  if (item.kind === null) {
    return <span className="text-muted-foreground">Szczegółów tego wpisu nie da się pokazać.</span>;
  }
  return (
    <EntryChange
      entry={item}
      categoryPaths={categoryPaths}
      currency={item.transaction?.currency ?? null}
    />
  );
}

type EntriesProps = { items: readonly HistoryListItem[]; categoryPaths: CategoryPaths };

function HistoryTable({ items, categoryPaths }: EntriesProps) {
  return (
    <Table className="hidden md:table">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col">Kiedy</TableHead>
          <TableHead scope="col">Operacja</TableHead>
          <TableHead scope="col">Transakcja</TableHead>
          <TableHead scope="col">Zmiana</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          // Top-aligned: an entry with several parts is taller than its other cells.
          <TableRow key={item.id}>
            <TableCell className="align-top">
              <DateTimeText value={item.recordedAt} />
            </TableCell>
            <TableCell className="min-w-40 align-top">
              <Operation item={item} />
            </TableCell>
            <TableCell className="align-top">
              <TransactionSummary item={item} />
            </TableCell>
            <TableCell className="min-w-64 align-top">
              <Change item={item} categoryPaths={categoryPaths} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function HistoryCards({ items, categoryPaths }: EntriesProps) {
  return (
    <ul aria-label="Wpisy historii" className="divide-y md:hidden">
      {items.map((item) => (
        <li key={item.id} className="flex flex-col gap-3 px-4 py-4">
          <DateTimeText value={item.recordedAt} className="text-sm text-muted-foreground" />
          <Operation item={item} />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-3 text-sm">
            <dt className="text-muted-foreground">Transakcja</dt>
            <dd className="min-w-0">
              <TransactionSummary item={item} />
            </dd>
            <dt className="text-muted-foreground">Zmiana</dt>
            <dd className="min-w-0">
              <Change item={item} categoryPaths={categoryPaths} />
            </dd>
          </dl>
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
  filters: HistoryFilters;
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
      <Link href={historyHref(filters, page)}>{content}</Link>
    </Button>
  );
}

/** One page of the history; the page links keep `filters`. */
export function HistoryList({
  items,
  total,
  page,
  pageCount,
  filters,
  categoryPaths,
}: HistoryPage & { filters: HistoryFilters; categoryPaths: CategoryPaths }) {
  return (
    <Card className="gap-0 py-0">
      <HistoryTable items={items} categoryPaths={categoryPaths} />
      <HistoryCards items={items} categoryPaths={categoryPaths} />
      <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">Liczba wpisów: {total}</p>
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

/** A card of `HistoryCards` while it loads: the same rows, spacing and heights. */
function HistoryCardSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-4 py-4">
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-5 w-44" />
      <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-3">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-16 w-32" />
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-5 w-3/4" />
      </div>
    </div>
  );
}

/**
 * The shape of the history while it loads, so nothing jumps when it arrives:
 * the filters above it, then table rows from `md`, the cards of a phone below
 * it, and the page navigation in its phone layout.
 */
export function HistoryListSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Ładowanie historii"
      className="flex flex-col gap-4"
    >
      <HistoryFiltersSkeleton />
      <Card className="gap-0 py-0">
        <div className="hidden flex-col divide-y md:flex">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="flex items-start gap-4 px-4 py-3">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-16 w-28" />
              <Skeleton className="h-5 flex-1" />
            </div>
          ))}
        </div>
        <div className="flex flex-col divide-y md:hidden">
          {Array.from({ length: 3 }, (_, index) => (
            <HistoryCardSkeleton key={index} />
          ))}
        </div>
        <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <Skeleton className="h-5 w-32" />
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

/** Shown when the history has no entry at all and no filter is set. */
export function NoHistoryEntries() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <History aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Historia jest pusta</EmptyTitle>
        <EmptyDescription>
          Pierwszy wpis pojawi się po przeniesieniu danych ze starej wersji albo po pierwszej
          decyzji o klasyfikacji transakcji.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/**
 * Shown when the transaction filter names a transaction that is not there and
 * has no entries either: it never existed, or was deleted before any decision
 * about it.
 */
export function UnknownTransactionHistory() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Nie ma takiej transakcji</EmptyTitle>
        <EmptyDescription>
          Historia nie ma wpisów o transakcji z tego adresu, a na liście transakcji jej nie ma.
          Sprawdź adres albo pokaż całą historię.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** Shown when only the transaction filter is set and that transaction has no entries. */
export function NoTransactionHistory() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <History aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Ta transakcja nie ma jeszcze wpisów w historii</EmptyTitle>
        <EmptyDescription>
          Wpis pojawi się, gdy przypiszesz, zmienisz albo zatwierdzisz jej klasyfikację.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/**
 * Shown when the history has entries, but none matches the filters. Clearing
 * the filters drops the kind and the period and keeps the transaction filter,
 * which "Pokaż całą historię" above the list drops.
 */
export function NoMatchingHistoryEntries({ filters }: { filters: HistoryFilters }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Brak wpisów dla tych filtrów</EmptyTitle>
        <EmptyDescription>Zmień filtry albo wyczyść je, żeby zobaczyć więcej wpisów.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href={historyHref({ transactionId: filters.transactionId })}>Wyczyść filtry</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
