// The list of transactions, one page of it: a table on wide screens and
// labelled cards on a phone, with the page navigation under it. A transaction
// with a comment has a mark after its description (never the comment itself),
// and one with a reporting scope set by hand a badge. Every row has a checkbox,
// and the bar above the rows moves the chosen transactions, or every one of
// the filters, to another account (`bulk-move-bar.tsx`). A row that can be
// approved from the list and has a pending suggestion shows its target and
// "Zatwierdź podpowiedź" under its category, and every row that can be
// approved from the list "Zatwierdź", which opens the sheet of the manual
// approval (`quick-approval.tsx`, which also moves the focus after an
// approval). Under the description of every row stand "Tagi", which opens the
// panel of its tags, and its tags as chips (`src/components/tags/row-tags.tsx`,
// which also moves the focus after the panel). Under the rows stand the number
// of the listed transactions and their sums in each currency, of every page.
// Takes the data as props and reads nothing, so the kitchen sink can show it
// with made-up rows.

import { ChevronLeft, ChevronRight, Inbox, SearchX } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { RowTagsButton, RowTagsProvider } from "@/components/tags/row-tags";
import { TagChip } from "@/components/tags/tag-chip";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Term } from "@/components/ui/term";
import {
  classificationStateColumnName,
  quickApprovalTexts,
  tagTexts,
  transactionListSumTexts,
} from "@/i18n/pl";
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
import type { CategoryApprovalOption } from "@/lib/catalog/category-options";
import type { CategorySuggestionMark } from "@/lib/category-suggestions/queries";
import type { SuggestionActionState } from "@/lib/category-suggestions/suggestion-action-state";
import type { TransactionId } from "@/lib/ids";
import type { TagSummary } from "@/lib/tags/queries";
import type {
  PartCategory,
  TransactionList as TransactionPage,
  TransactionListItem,
  TransactionListSum,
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
import {
  type QuickApprovalRowState,
  QuickApprovalProvider,
  QuickApprovalSheet,
  QuickSuggestionApproval,
} from "./quick-approval";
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

/**
 * How a checkbox and a quick approval name their transaction: the description
 * and the date.
 */
function selectionName(item: TransactionListItem): string {
  return quickApprovalTexts.rowName(item.description, formatDate(item.bookingDate));
}

/**
 * The pending suggestion a row approves with one click: only on a row that
 * can be approved from the list. None for a conflict.
 */
function quickSuggestion(
  item: TransactionListItem,
): Extract<CategorySuggestionMark, { status: "pending" }> | null {
  return item.quickApproval !== null && item.categorySuggestion?.status === "pending"
    ? item.categorySuggestion
    : null;
}

/**
 * What a quick approval follows of a row: it changes with the version and
 * with the suggestion and its target, so the list knows when the answer of an
 * approval or a refusal is rendered.
 */
function quickApprovalRowKey(item: TransactionListItem): string {
  const mark = item.categorySuggestion;
  const suggestion =
    mark === null
      ? "none"
      : mark.status === "pending"
        ? [mark.id, mark.categoryId, mark.label ?? "", mark.reportingClass].join("|")
        : mark.status;
  return `${item.id}:${item.version}:${suggestion}`;
}

/** Refusals of quick approvals shown from the start, by row, for the kitchen sink. */
type QuickApprovalErrors = Partial<Record<TransactionId, SuggestionActionState>>;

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
        "kn-label font-medium text-foreground underline-offset-4 hover:text-primary hover:underline",
        // In the table the link takes the press where the press area of the
        // comment mark or of a badge next to it reaches over it; on a card it
        // covers the card and the terms sit above it.
        stretched ? "after:absolute after:inset-0" : "kn-term-neighbour",
      )}
    >
      {item.description ?? quickApprovalTexts.noDescription}
    </Link>
  );
}

/**
 * "Tagi" of a row and its tags, all of them, wrapped next to the button. The
 * margins let the button keep its touch height in a line hardly higher than
 * the chips. The chips are no links and the line lies under the link that
 * covers a card, so there a press on them opens the transaction; only the
 * button is raised above that link, or above the press areas of the terms in
 * a table (`buttonClassName`).
 */
function RowTags({
  item,
  index,
  buttonClassName,
}: {
  item: TransactionListItem;
  index: number;
  buttonClassName: string;
}) {
  return (
    <div className="flex items-start gap-1">
      <RowTagsButton
        transaction={{
          id: item.id,
          description: item.description,
          bookingDate: item.bookingDate,
          accountName: item.accountName,
          amountMinor: item.amountMinor,
          currency: item.currency,
          tags: item.tags,
        }}
        index={index}
        className={cn("-my-1.5 -ml-3 text-muted-foreground", buttonClassName)}
      />
      {item.tags.length > 0 && (
        <ul
          aria-label={tagTexts.listName}
          className="flex min-w-0 flex-wrap gap-1.5 py-1 md:py-0.5"
        >
          {item.tags.map((tag) => (
            <li key={tag.id} className="flex max-w-full min-w-0">
              <TagChip tag={tag} />
            </li>
          ))}
        </ul>
      )}
    </div>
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

/**
 * The quick approval of a row: its pending suggestion with "Zatwierdź
 * podpowiedź", then "Zatwierdź", which opens the sheet of the manual approval;
 * nothing on a row that cannot be approved from the list.
 */
function RowQuickApproval({
  item,
  index,
  errors,
  className,
}: {
  item: TransactionListItem;
  index: number;
  errors: QuickApprovalErrors | undefined;
  className?: string;
}) {
  if (item.quickApproval === null) {
    return null;
  }
  const suggestion = quickSuggestion(item);
  const rowKey = quickApprovalRowKey(item);
  const rowName = selectionName(item);
  return (
    <div className={cn("flex flex-col items-start gap-2", className)}>
      {suggestion !== null && (
        <QuickSuggestionApproval
          transactionId={item.id}
          index={index}
          rowKey={rowKey}
          rowName={rowName}
          version={item.version}
          suggestion={suggestion}
          initialState={errors?.[item.id]}
        />
      )}
      <QuickApprovalSheet
        transaction={{
          id: item.id,
          description: item.description,
          bookingDate: item.bookingDate,
          accountName: item.accountName,
          amountMinor: item.amountMinor,
          currency: item.currency,
          version: item.version,
          approval: item.quickApproval,
          suggestion,
        }}
        index={index}
        rowKey={rowKey}
        rowName={rowName}
      />
    </div>
  );
}

function TransactionTable({
  items,
  position,
  errors,
}: {
  items: readonly TransactionListItem[];
  position: ListPosition;
  errors: QuickApprovalErrors | undefined;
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
          <TableHead scope="col">
            <Term term="classificationStateColumn">{classificationStateColumnName}</Term>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item, index) => (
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
                <RowTags item={item} index={index} buttonClassName="kn-term-neighbour" />
                <Marks item={item} />
              </div>
            </TableCell>
            <TableCell className="text-muted-foreground">{item.accountName}</TableCell>
            <TableCell>
              <div className="flex flex-col items-start gap-2">
                {categoryLabel(item.parts)}
                <RowQuickApproval item={item} index={index} errors={errors} />
              </div>
            </TableCell>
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
  errors,
}: {
  items: readonly TransactionListItem[];
  position: ListPosition;
  errors: QuickApprovalErrors | undefined;
}) {
  return (
    <ul aria-label="Transakcje" className="divide-y md:hidden">
      {items.map((item, index) => (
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
          <RowTags item={item} index={index} buttonClassName="relative z-10" />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Konto</dt>
            <dd className="kn-label">{item.accountName}</dd>
            <dt className="text-muted-foreground">Kategoria</dt>
            <dd className="kn-label">{categoryLabel(item.parts)}</dd>
            <dt className="text-muted-foreground">
              <Term term="classificationStateColumn">{classificationStateColumnName}</Term>
            </dt>
            <dd>
              <StateBadge state={item.state} />
            </dd>
          </dl>
          {/* Above the link that covers the card, like the checkbox. */}
          <RowQuickApproval item={item} index={index} errors={errors} className="relative z-10" />
          <Marks item={item} />
        </li>
      ))}
    </ul>
  );
}

/**
 * "Suma listy": what the listed transactions of each currency add up to, one
 * line per currency: on a phone each name stands over its amount, so the three
 * fit side by side, and from `sm` next to it, the amounts of the currencies
 * under each other. The currency is in each amount.
 */
function ListSums({ sums }: { sums: readonly TransactionListSum[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-muted-foreground">
        <Term term="listSum">{transactionListSumTexts.title}</Term>
      </p>
      <ul
        aria-label={transactionListSumTexts.title}
        className="flex flex-col gap-3 sm:grid sm:grid-cols-[repeat(3,auto)] sm:justify-start sm:gap-x-6 sm:gap-y-1.5"
      >
        {sums.map((sum) => (
          <li key={sum.currency} className="sm:col-span-full sm:grid sm:grid-cols-subgrid">
            <dl className="flex flex-wrap gap-x-4 gap-y-1 sm:col-span-full sm:grid sm:grid-cols-subgrid">
              {(
                [
                  [transactionListSumTexts.inflow, sum.inflowMinor],
                  [transactionListSumTexts.outflow, sum.outflowMinor],
                  [transactionListSumTexts.total, sum.totalMinor],
                ] as const
              ).map(([name, amountMinor]) => (
                <div
                  key={name}
                  className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between sm:gap-2"
                >
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd>
                    <Amount amountMinor={amountMinor} currency={sum.currency} />
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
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
 * `requestedPage` is the page the address asked for, which may be past the
 * last one: the list keeps its focus and its choice under it while the page
 * shown moves back. Without a row (every one left the filters after an
 * approval), it shows `NoMatchingTransactions`, whose wrapper takes the focus.
 * For the kitchen sink, `selection` chooses rows from the start and
 * `quickApprovalErrors` shows the refusal next to the control of a row.
 * `approvalOptions` and `taxLabels` serve the manual approval of a row, and
 * `allTags` the panel of its tags.
 */
export function TransactionList({
  items,
  total,
  sums,
  page,
  pageCount,
  filters,
  requestedPage = page,
  selection,
  approvalOptions,
  taxLabels,
  allTags,
  quickApprovalErrors,
}: TransactionPage & {
  filters: TransactionFilters;
  requestedPage?: number;
  /** The categories a transaction can be approved in (`categoryApprovalOptions`). */
  approvalOptions: readonly CategoryApprovalOption[];
  /** The labels with the business tax class in their category (`listTaxLabels`). */
  taxLabels: readonly string[];
  /** Every tag there is (`listTags`). */
  allTags: readonly TagSummary[];
  selection?: TransactionSelectionState;
  quickApprovalErrors?: QuickApprovalErrors;
}) {
  const position: ListPosition = { filters, page };
  const pageIds = items.map((item) => item.id);
  const rowTags = items.map(({ id, tags }) => ({ id, tags }));
  const rows: QuickApprovalRowState[] = items.map((item) => ({
    id: item.id,
    key: quickApprovalRowKey(item),
    hasControl: quickSuggestion(item) !== null,
  }));
  // A new page or new filters start with nothing chosen; a refresh of the
  // same list (after an approval from a row) keeps the choice and the focus,
  // also when the approval emptied the last page, so the page shown moved
  // back, or emptied the list. The providers stay at the root of both returns.
  const listKey = transactionsHref(filters, requestedPage);
  if (items.length === 0) {
    return (
      <QuickApprovalProvider
        key={listKey}
        rows={rows}
        options={approvalOptions}
        taxLabels={taxLabels}
      >
        <RowTagsProvider rows={rowTags} allTags={allTags}>
          <NoMatchingTransactions />
        </RowTagsProvider>
      </QuickApprovalProvider>
    );
  }
  return (
    <QuickApprovalProvider
      key={listKey}
      rows={rows}
      options={approvalOptions}
      taxLabels={taxLabels}
    >
      <RowTagsProvider rows={rowTags} allTags={allTags}>
        <Card className="gap-0 py-0">
          <TransactionSelection
            key={listKey}
            pageIds={pageIds}
            filters={filters}
            total={total}
            initial={selection}
          >
            <BulkMoveBar />
            <TransactionTable items={items} position={position} errors={quickApprovalErrors} />
            <TransactionCards items={items} position={position} errors={quickApprovalErrors} />
          </TransactionSelection>
          <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
            <div className="flex flex-col gap-3 text-sm">
              <p className="text-muted-foreground">Liczba transakcji: {total}</p>
              <ListSums sums={sums} />
            </div>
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
      </RowTagsProvider>
    </QuickApprovalProvider>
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
      <Skeleton className="h-8 w-20" />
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
 * and under them the counter with the sums of one currency and the page
 * navigation in its phone layout (the page number, then the two buttons).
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
            <div key={index} className="flex items-center gap-4 px-4 py-2.5">
              <Skeleton className="h-5 w-24" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-5" />
                <Skeleton className="h-7 w-20" />
              </div>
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
        <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
          <div className="flex flex-col gap-3">
            <Skeleton className="h-5 w-36" />
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-5 w-20" />
              <Skeleton className="h-10 w-72 sm:h-5" />
            </div>
          </div>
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
