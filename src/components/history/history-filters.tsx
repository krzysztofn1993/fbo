// The filters of the history page: the transaction a transaction filter is
// about, with the way back to the whole history, and the form for the kind of
// entry and the period. Takes the filters and the transaction as props and
// reads nothing, so the kitchen sink can show it with made-up data.

import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { FilterForm } from "@/components/transactions/filter-form";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { historyEntryKindNames } from "@/i18n/pl";
import { historyEntryKind } from "@/lib/db/schema";
import { type HistoryFilters, historyHref } from "@/lib/history/filters";
import type { HistoryTransactionLookup } from "@/lib/history/queries";
import { transactionDetailsHref } from "@/lib/transactions/filters";

// Two columns on a phone (the kind takes a whole row); from `sm` as many as fit at 12rem each.
const FIELD_GRID = "grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]";
const WIDE_ON_PHONE = "col-span-2 sm:col-span-1";

function Field({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Label className={cn("flex-col items-stretch gap-2 leading-snug", className)}>
      <span className="text-muted-foreground">{label}</span>
      {children}
    </Label>
  );
}

/** What the history knows of a transaction it is narrowed to, but cannot show. */
const missingTransactionText = {
  deleted: "Transakcja usunięta",
  unknown: "Nie ma takiej transakcji",
} as const;

/**
 * Which transaction the history is narrowed to: its booking date as the link
 * to its details, its account and amount, or what the history knows of it
 * when it cannot be shown (deleted, or unknown); and "Pokaż całą historię",
 * which drops every filter.
 */
function TransactionFilter({ lookup }: { lookup: HistoryTransactionLookup }) {
  return (
    <Card className="px-4 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="fbo-label">
          {lookup.status === "found" ? (
            <>
              {/* A band 44 px high on a phone (40 px from md) around the text is the
                  touch target, as the buttons are, without spacing out the line. */}
              <Link
                href={transactionDetailsHref(lookup.transaction.id, {})}
                className="relative inline-block font-medium text-foreground underline-offset-4 hover:text-primary hover:underline after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 md:after:h-10"
              >
                Transakcja z <DateText value={lookup.transaction.bookingDate} />
              </Link>
              <span className="text-muted-foreground"> · {lookup.transaction.accountName} · </span>
              <Amount
                amountMinor={lookup.transaction.amountMinor}
                currency={lookup.transaction.currency}
              />
            </>
          ) : (
            <span className="text-muted-foreground">{missingTransactionText[lookup.status]}</span>
          )}
        </p>
        <Button variant="outline" asChild>
          <Link href={historyHref({})}>Pokaż całą historię</Link>
        </Button>
      </div>
    </Card>
  );
}

function FilterFields({ filters }: { filters: HistoryFilters }) {
  return (
    <Card className="px-4 py-4">
      {/* Keyed by the filters: a page kept hidden after navigation must not keep stale values. */}
      <FilterForm
        key={historyHref(filters)}
        action="/history"
        label="Filtry historii"
        className="flex flex-col gap-4"
      >
        {/* First, as in the canonical address; a submit keeps the transaction. */}
        {filters.transactionId !== undefined && (
          <input type="hidden" name="transaction" value={filters.transactionId} />
        )}
        <div className={FIELD_GRID}>
          <Field label="Operacja" className={WIDE_ON_PHONE}>
            <NativeSelect name="kind" defaultValue={filters.kind ?? ""} className="w-full">
              <NativeSelectOption value="">Wszystkie operacje</NativeSelectOption>
              {historyEntryKind.enumValues.map((kind) => (
                <NativeSelectOption key={kind} value={kind}>
                  {historyEntryKindNames[kind]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Od">
            <Input type="date" name="from" defaultValue={filters.from} />
          </Field>
          <Field label="Do">
            <Input type="date" name="to" defaultValue={filters.to} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:flex">
          <Button type="submit">Pokaż</Button>
          {/* Drops the kind and the period; the transaction filter stays. */}
          <Button variant="outline" asChild>
            <Link href={historyHref({ transactionId: filters.transactionId })}>Wyczyść filtry</Link>
          </Button>
        </div>
      </FilterForm>
    </Card>
  );
}

/**
 * The filters above the history. `transaction` is the transaction of the
 * transaction filter as `getHistoryTransaction` found it, left out without
 * that filter.
 */
export function HistoryFiltersView({
  filters,
  transaction,
}: {
  filters: HistoryFilters;
  transaction?: HistoryTransactionLookup;
}) {
  return (
    <div className="flex flex-col gap-4">
      {filters.transactionId !== undefined && (
        <TransactionFilter lookup={transaction ?? { status: "unknown" }} />
      )}
      <FilterFields filters={filters} />
    </div>
  );
}

function FieldSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Skeleton className="h-5 w-20" />
      <Skeleton className="h-11 md:h-10" />
    </div>
  );
}

/** The shape of the filter form while it loads: the three fields and the two actions. */
export function HistoryFiltersSkeleton() {
  return (
    <Card className="px-4 py-4">
      <div className="flex flex-col gap-4">
        <div className={FIELD_GRID}>
          <FieldSkeleton className={WIDE_ON_PHONE} />
          <FieldSkeleton />
          <FieldSkeleton />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:flex">
          <Skeleton className="h-11 sm:w-20 md:h-10" />
          <Skeleton className="h-11 sm:w-32 md:h-10" />
        </div>
      </div>
    </Card>
  );
}
