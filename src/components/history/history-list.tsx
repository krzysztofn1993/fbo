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
import { Term } from "@/components/ui/term";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  historyBatchLinkName,
  historyEntryKindNames,
  historyMissingSubjectNames,
  historySourceNames,
  historySubjectKindNames,
  ruleSubjectText,
  unreadableHistoryEntryName,
} from "@/i18n/pl";
import {
  type HistoryFilters,
  historyCardFilters,
  historyHref,
  hasHistoryFormFilters,
} from "@/lib/history/filters";
import type { HistorySubjectKind } from "@/lib/history/kinds";
import type {
  HistoryList as HistoryPage,
  HistoryListItem,
  HistorySubjectItem,
} from "@/lib/history/queries";
import { transactionDetailsHref } from "@/lib/transactions/filters";
import { cn } from "@/lib/utils";

import { type CategoryPaths, EntryChange } from "./entry-change";
import { HistoryFiltersSkeleton, unknownBatchText, unknownSubjectTexts } from "./history-filters";

// A band 44 px high on a phone (40 px from md) around the text of a link is
// the touch target, as the buttons are, without spacing out the lines.
const TOUCH_LINK =
  "relative font-medium text-foreground underline-offset-4 hover:text-primary hover:underline after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 md:after:h-10";

/** The link to every entry of the batch of an entry, with their number. */
function BatchLink({ item, belowTerm }: { item: HistoryListItem; belowTerm: boolean }) {
  if (item.batch === null) {
    return null;
  }
  return (
    // Smaller than the kind above it, so the two do not read as one name.
    // Below the source term its band and the term's press area meet without
    // covering the other's text (12 px apart), and where they would overlap
    // the link takes the press.
    <Link
      href={historyHref({ batchId: item.batch.id })}
      className={cn(TOUCH_LINK, "kn-term-neighbour text-sm", belowTerm && "mt-2.5")}
    >
      {historyBatchLinkName} ({item.batch.size})
    </Link>
  );
}

/**
 * The kind of the entry, and where it came from unless it was done by hand;
 * for an entry this version cannot read, only that it cannot be read. Either
 * way the link to its batch, when it has one, which comes from the table and
 * not from the details.
 */
function Operation({ item }: { item: HistoryListItem }) {
  return (
    <div className="flex flex-col items-start gap-0.5">
      {item.kind === null ? (
        <span className="font-medium">{unreadableHistoryEntryName}</span>
      ) : (
        <>
          <span className="font-medium">{historyEntryKindNames[item.kind]}</span>
          {item.source !== "manual" && (
            <Term term={`historySource.${item.source}`} className="text-sm text-muted-foreground">
              {historySourceNames[item.source]}
            </Term>
          )}
        </>
      )}
      <BatchLink item={item} belowTerm={item.kind !== null && item.source !== "manual"} />
    </div>
  );
}

/** The current name of a record an entry is about, or null when it is gone. */
function subjectItemName(subject: HistorySubjectItem, categoryPaths: CategoryPaths): string | null {
  switch (subject.kind) {
    case "account":
      return subject.name;
    case "category":
      return categoryPaths.get(subject.id) ?? null;
    case "person":
      return subject.name;
    case "fixed_plan_item":
      return subject.name;
    case "classification_rule":
      return subject.name === null
        ? null
        : ruleSubjectText(
            subject.name.match,
            categoryPaths.get(subject.name.categoryId) ?? historyMissingSubjectNames.category,
            subject.name.label,
          );
    case "tag":
      return subject.name;
  }
}

/**
 * What the history shows for a record an entry is about that is gone:
 * "Usunięta stała pozycja: <name>" or "Usunięty tag: <name>" for a record whose
 * deletion kept its name, otherwise only that it was deleted.
 */
function missingSubjectItemName(subject: HistorySubjectItem): string {
  const missing = historyMissingSubjectNames[subject.kind];
  const name =
    subject.kind === "fixed_plan_item" || subject.kind === "tag" ? subject.removedName : undefined;
  return name === undefined ? missing : `${missing}: ${name}`;
}

/**
 * The records an entry about no transaction is about: each as "Konto: <name>"
 * linking to the history of that record, or named deleted when it is gone.
 */
function SubjectList({
  subjects,
  categoryPaths,
}: {
  subjects: readonly HistorySubjectItem[];
  categoryPaths: CategoryPaths;
}) {
  return (
    <ul className="flex flex-col items-start gap-0.5">
      {subjects.map((subject) => {
        const name = subjectItemName(subject, categoryPaths);
        return (
          <li key={`${subject.kind}:${subject.id}`} className="kn-label">
            {name === null ? (
              <span className="text-muted-foreground">{missingSubjectItemName(subject)}</span>
            ) : (
              <Link href={historyHref({ subject })} className={TOUCH_LINK}>
                {historySubjectKindNames[subject.kind]}: {name}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The transaction of the entry: its booking date as the link to its details,
 * its account and amount. A transaction that is gone is named so. An entry
 * about no transaction shows the records it is about instead, and one about
 * none either (the data migration) has a dash.
 */
function TransactionSummary({
  item,
  categoryPaths,
}: {
  item: HistoryListItem;
  categoryPaths: CategoryPaths;
}) {
  const { transaction } = item;
  if (transaction === null) {
    if (item.transactionId !== null) {
      return <span className="text-muted-foreground">Transakcja usunięta</span>;
    }
    return item.subjects.length === 0 ? (
      <span className="text-muted-foreground">—</span>
    ) : (
      <SubjectList subjects={item.subjects} categoryPaths={categoryPaths} />
    );
  }
  return (
    <div className="flex flex-col items-start gap-0.5">
      <Link href={transactionDetailsHref(transaction.id, {})} className={TOUCH_LINK}>
        <DateText value={transaction.bookingDate} />
      </Link>
      <span className="kn-label text-sm text-muted-foreground">{transaction.accountName}</span>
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
      subjects={item.subjects}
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
              <TransactionSummary item={item} categoryPaths={categoryPaths} />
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
              <TransactionSummary item={item} categoryPaths={categoryPaths} />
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
          decyzji o danych: klasyfikacji transakcji albo zmianie kont, kategorii lub osób.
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
          Wpis pojawi się, gdy przypiszesz, zmienisz albo zatwierdzisz jej klasyfikację,
          przeniesiesz ją na inne konto, zmienisz jej osobę, zakres lub komentarz albo poprawisz
          transakcję dodaną ręcznie.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** Shown when the batch filter names a batch no entry has. */
export function UnknownBatchHistory() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{unknownBatchText}</EmptyTitle>
        <EmptyDescription>
          Historia nie ma wpisów z tej partii. Sprawdź adres albo pokaż całą historię.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** Why the history of a record that is not there is empty, by the kind of record. */
const unknownSubjectDescriptions: Record<HistorySubjectKind, string> = {
  account: "Historia nie ma wpisów o nim z tego adresu. Sprawdź adres albo pokaż całą historię.",
  category: "Historia nie ma wpisów o niej z tego adresu. Sprawdź adres albo pokaż całą historię.",
  person: "Historia nie ma wpisów o niej z tego adresu. Sprawdź adres albo pokaż całą historię.",
  fixed_plan_item:
    "Historia nie ma wpisów o niej z tego adresu. Sprawdź adres albo pokaż całą historię.",
  classification_rule:
    "Historia nie ma wpisów o niej z tego adresu. Sprawdź adres albo pokaż całą historię.",
  tag: "Historia nie ma wpisów o nim z tego adresu. Sprawdź adres albo pokaż całą historię.",
};

/**
 * Shown when the record filter names a record that is not there and has no
 * entries either: it never existed, or was deleted before any entry about it.
 */
export function UnknownSubjectHistory({ kind }: { kind: HistorySubjectKind }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{unknownSubjectTexts[kind]}</EmptyTitle>
        <EmptyDescription>{unknownSubjectDescriptions[kind]}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** The empty history of a record that exists, by the kind of record. */
const noSubjectHistoryTexts: Record<HistorySubjectKind, { title: string; description: string }> = {
  account: {
    title: "To konto nie ma jeszcze wpisów w historii",
    description: "Wpis pojawi się, gdy zmienisz coś w tym koncie.",
  },
  category: {
    title: "Ta kategoria nie ma jeszcze wpisów w historii",
    description: "Wpis pojawi się, gdy zmienisz coś w tej kategorii.",
  },
  person: {
    title: "Ta osoba nie ma jeszcze wpisów w historii",
    description:
      "Wpis pojawi się, gdy zmienisz nazwę tej osoby albo przypiszesz ją kontu lub transakcji.",
  },
  fixed_plan_item: {
    title: "Ta stała pozycja nie ma jeszcze wpisów w historii",
    description:
      "Wpis pojawi się, gdy zmienisz tę stałą pozycję, zakończysz ją albo pominiesz lub zmienisz kwotę jednego z jej wystąpień.",
  },
  classification_rule: {
    title: "Ta reguła nie ma jeszcze wpisów w historii",
    description: "Wpis pojawi się, gdy usuniesz tę regułę.",
  },
  tag: {
    title: "Ten tag nie ma jeszcze wpisów w historii",
    description: "Wpis pojawi się, gdy zmienisz ten tag, dodasz go transakcji albo z niej zdejmiesz.",
  },
};

/** Shown when only the record filter is set and that record has no entries. */
export function NoSubjectHistory({ kind }: { kind: HistorySubjectKind }) {
  const { title, description } = noSubjectHistoryTexts[kind];
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <History aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/**
 * Shown when the history has entries, but none matches the filters. Clearing
 * the filters drops the fields of the form and keeps the filters of the cards
 * (transaction, batch, record), which "Pokaż całą historię" in their cards
 * drops. With only those filters set, clearing would lead to this same empty
 * page, so it is not offered.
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
      {hasHistoryFormFilters(filters) && (
        <EmptyContent>
          <Button variant="outline" asChild>
            <Link href={historyHref(historyCardFilters(filters))}>Wyczyść filtry</Link>
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}
