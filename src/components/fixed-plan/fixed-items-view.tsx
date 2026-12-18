// The page "Stałe pozycje": "Dodaj stałą pozycję" with its form, the overdue
// occurrences of every month in the chosen currency with "Pomiń", the
// occurrences of the chosen month and currency with their decisions, and the
// items in the tabs "Aktywne" and "Zakończone". Takes the data as props and
// reads nothing, so the kitchen sink can show it with made-up data and a
// given day.

import { CalendarCheck } from "lucide-react";

import { SelectionForm } from "@/components/selection-form";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Term } from "@/components/ui/term";
import { fixedItemTexts, olderOverdueText } from "@/i18n/pl";
import { formatMonthName } from "@/lib/dates/format";
import type { DatedOccurrence, FixedItemLists } from "@/lib/fixed-plan/queries";
import type { Month } from "@/lib/reporting/month";

import { FixedItemTabs } from "./fixed-item-list";
import {
  NewFixedItemForm,
  type NewFixedItemFormProps,
  NewFixedItemFormPreview,
  type NewFixedItemPreview,
} from "./fixed-item-form";
import { OccurrenceList, type OccurrenceRowPreview } from "./occurrence-list";

export type FixedItemsViewData = {
  month: Month;
  currency: string;
  /** The currencies of the accounts; `currency` is one of them. */
  currencies: readonly string[];
  /** The newest overdue occurrences of `currency`, of any month. */
  overdue: readonly DatedOccurrence[];
  /** How many older overdue occurrences `overdue` leaves out. */
  olderOverdue: number;
  /** The occurrences of `month` in `currency`. */
  occurrences: readonly DatedOccurrence[];
  lists: FixedItemLists;
  /** What the form of a new item needs. */
  form: Omit<NewFixedItemFormProps, "currencies" | "defaultCurrency">;
  /** Made-up states for the kitchen sink, whose forms never submit. */
  preview?: {
    form?: NewFixedItemPreview;
    occurrences?: readonly (OccurrenceRowPreview | undefined)[];
    tab?: "active" | "ended";
  };
};

export function FixedItemsView({
  month,
  currency,
  currencies,
  overdue,
  olderOverdue,
  occurrences,
  lists,
  form,
  preview,
}: FixedItemsViewData) {
  const formProps = { ...form, currencies, defaultCurrency: currency };
  const monthTitleId = "wystapienia-miesiaca";
  return (
    <div className="flex flex-col gap-6">
      {preview === undefined ? (
        <NewFixedItemForm {...formProps} />
      ) : (
        <NewFixedItemFormPreview {...formProps} preview={preview.form ?? {}} />
      )}

      {overdue.length > 0 && (
        <Card role="region" aria-labelledby="po-terminie" className="gap-0 pb-0">
          <CardHeader className="border-b">
            <CardTitle>
              <h2 id="po-terminie" className="font-heading text-base">
                {fixedItemTexts.overdueTitle} ({overdue.length + olderOverdue})
              </h2>
            </CardTitle>
            <CardDescription>
              {fixedItemTexts.overdueDescription}
              {olderOverdue > 0 && ` ${olderOverdueText(overdue.length, olderOverdue)}`}
            </CardDescription>
          </CardHeader>
          <OccurrenceList
            occurrences={overdue}
            mode="overdue"
            label={fixedItemTexts.overdueTitle}
            previews={preview === undefined ? undefined : []}
          />
        </Card>
      )}

      <section aria-labelledby={monthTitleId} className="flex flex-col gap-4">
        <SelectionForm
          action="/fixed-items"
          month={month}
          currency={currency}
          currencies={currencies}
        />
        <Card className="gap-0 pb-0">
          <CardHeader className="border-b">
            <CardTitle>
              <h2 id={monthTitleId} className="font-heading text-base first-letter:uppercase">
                {formatMonthName(month)}, {currency}
              </h2>
            </CardTitle>
            <CardDescription>
              <Term term="occurrences">{fixedItemTexts.monthTitle}</Term>
            </CardDescription>
          </CardHeader>
          {occurrences.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CalendarCheck aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>{fixedItemTexts.noOccurrences}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <OccurrenceList
              occurrences={occurrences}
              mode="month"
              label={fixedItemTexts.monthTitle}
              previews={preview === undefined ? undefined : (preview.occurrences ?? [])}
            />
          )}
        </Card>
      </section>

      <Card role="region" aria-labelledby="pozycje" className="gap-0 pb-0">
        <CardHeader className="border-b">
          <CardTitle>
            <h2 id="pozycje" className="font-heading text-base">
              {fixedItemTexts.listTitle}
            </h2>
          </CardTitle>
        </CardHeader>
        <FixedItemTabs lists={lists} initialTab={preview?.tab} />
      </Card>
    </div>
  );
}

/** The page while it loads, so nothing jumps when it arrives. */
export function FixedItemsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Ładowanie stałych pozycji" className="flex flex-col gap-6">
      <Skeleton className="h-11 w-full sm:w-56 md:h-10" />
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="grid grid-cols-2 gap-3 sm:flex sm:items-end">
          <Skeleton className="col-span-2 h-11 sm:w-48 md:h-10" />
          <Skeleton className="h-11 sm:w-28 md:h-10" />
          <Skeleton className="h-11 sm:w-20 md:h-10" />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:flex">
          <Skeleton className="h-11 sm:w-48 md:h-10" />
          <Skeleton className="h-11 sm:w-48 md:h-10" />
        </div>
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
      <Skeleton className="h-96 w-full rounded-xl" />
    </div>
  );
}
