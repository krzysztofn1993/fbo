// The filters of the history page: the cards of the filters set from links
// (the transaction, the batch and the record an entry is about), each with the
// way back to the whole history, and the form for the area or kind of entry,
// its source and the period. Takes the filters and what the cards show as
// props and reads nothing, so the kitchen sink can show it with made-up data.

import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { SearchCombobox, SearchListPreview } from "@/components/search-combobox";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Term } from "@/components/ui/term";
import {
  allHistorySourcesName,
  historyAreaNames,
  historyBatchFieldName,
  historyEntryCountName,
  historyEntryKindNames,
  historyMissingSubjectNames,
  historyOperationFieldName,
  historySourceFieldName,
  historySourceNames,
  historySubjectKindNames,
  ruleSubjectText,
  wholeHistoryAreaName,
} from "@/i18n/pl";
import { historySource } from "@/lib/db/schema";
import {
  type HistoryFilters,
  historyCardFilters,
  historyHref,
} from "@/lib/history/filters";
import type { HistorySubject, HistorySubjectKind } from "@/lib/history/kinds";
import { historyOperationOptions, historyOperationValue } from "@/lib/history/operation-options";
import type {
  HistoryBatchLookup,
  HistorySubjectLookup,
  HistoryTransactionLookup,
} from "@/lib/history/queries";
import { transactionDetailsHref } from "@/lib/transactions/filters";

import type { CategoryPaths } from "./entry-change";
import { HistoryFilterForm } from "./history-filter-form";

// Two columns on a phone (the operation and the source take a whole row each);
// from `sm` as many as fit at 12rem each.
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

/** A batch no entry has: in its card and as the title of the empty history. */
export const unknownBatchText = "Nie ma takiej partii";

/**
 * A record that is not there and no entry is about: in its card and as the
 * title of the empty history.
 */
export const unknownSubjectTexts: Record<HistorySubjectKind, string> = {
  account: "Nie ma takiego konta",
  category: "Nie ma takiej kategorii",
  person: "Nie ma takiej osoby",
  fixed_plan_item: "Nie ma takiej stałej pozycji",
  classification_rule: "Nie ma takiej reguły",
  tag: "Nie ma takiego tagu",
};

/**
 * The card of a filter set from a link: what it narrows the history to, and
 * "Pokaż całą historię", which drops every filter.
 */
function FilterCard({ children }: { children: ReactNode }) {
  return (
    <Card className="px-4 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="kn-label">{children}</p>
        <Button variant="outline" asChild>
          <Link href={historyHref({})}>Pokaż całą historię</Link>
        </Button>
      </div>
    </Card>
  );
}

/**
 * Which transaction the history is narrowed to: its booking date as the link
 * to its details, its account and amount, or what the history knows of it
 * when it cannot be shown (deleted, or unknown).
 */
function TransactionFilter({ lookup }: { lookup: HistoryTransactionLookup }) {
  return (
    <FilterCard>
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
    </FilterCard>
  );
}

/** Which batch the history is narrowed to: the number of its entries, or that there is none. */
function BatchFilter({ lookup }: { lookup: HistoryBatchLookup }) {
  return (
    <FilterCard>
      {lookup.status === "found" ? (
        <>
          <span className="text-muted-foreground">
            <Term term="batch">{historyBatchFieldName}</Term>:{" "}
          </span>
          <span className="font-medium">{historyEntryCountName(lookup.size)}</span>
        </>
      ) : (
        <span className="text-muted-foreground">{unknownBatchText}</span>
      )}
    </FilterCard>
  );
}

/**
 * The name of a record the history is narrowed to: an account or a person by
 * the name the query found, a category by its current path; null when it is
 * not there.
 */
function subjectName(
  subject: HistorySubject,
  lookup: HistorySubjectLookup,
  categoryPaths: CategoryPaths,
): string | null {
  if (lookup.status !== "found") {
    return null;
  }
  switch (lookup.kind) {
    case "account":
      return lookup.name;
    case "category":
      return subject.kind === "category" ? (categoryPaths.get(subject.id) ?? null) : null;
    case "person":
      return lookup.name;
    case "fixed_plan_item":
      return lookup.name;
    case "classification_rule":
      return ruleSubjectText(
        lookup.name.match,
        categoryPaths.get(lookup.name.categoryId) ?? historyMissingSubjectNames.category,
        lookup.name.label,
      );
    case "tag":
      return lookup.name;
  }
}

/**
 * What the card says of a record the history is narrowed to that is gone:
 * "Usunięta stała pozycja: <name>" or "Usunięty tag: <name>" for a record whose
 * deletion kept its name, otherwise only that it was deleted.
 */
function missingSubjectText(lookup: HistorySubjectLookup): string {
  const name =
    lookup.status === "deleted" && (lookup.kind === "fixed_plan_item" || lookup.kind === "tag")
      ? lookup.removedName
      : undefined;
  const missing = historyMissingSubjectNames[lookup.kind];
  return name === undefined ? missing : `${missing}: ${name}`;
}

/**
 * Which record the history is narrowed to: "Konto: <name>" or "Kategoria:
 * <path>", or that it was deleted since, or that there is no such record.
 */
function SubjectFilter({
  subject,
  lookup,
  categoryPaths,
}: {
  subject: HistorySubject;
  lookup: HistorySubjectLookup;
  categoryPaths: CategoryPaths;
}) {
  const name = subjectName(subject, lookup, categoryPaths);
  return (
    <FilterCard>
      {name !== null ? (
        <>
          <span className="text-muted-foreground">{historySubjectKindNames[subject.kind]}: </span>
          <span className="font-medium">{name}</span>
        </>
      ) : (
        <span className="text-muted-foreground">
          {lookup.status === "unknown"
            ? unknownSubjectTexts[subject.kind]
            : missingSubjectText(lookup)}
        </span>
      )}
    </FilterCard>
  );
}

/**
 * The cards of the filters set from links, in the order of the address:
 * transaction, batch, record. Each lookup is what the page found for its
 * filter, left out without that filter.
 */
export function HistoryFilterCards({
  filters,
  transaction,
  batch,
  subject,
  categoryPaths,
}: HistoryLookups & { filters: HistoryFilters; categoryPaths: CategoryPaths }) {
  return (
    <>
      {filters.transactionId !== undefined && (
        <TransactionFilter lookup={transaction ?? { status: "unknown" }} />
      )}
      {filters.batchId !== undefined && <BatchFilter lookup={batch ?? { status: "unknown" }} />}
      {filters.subject !== undefined && (
        <SubjectFilter
          subject={filters.subject}
          lookup={subject ?? { kind: filters.subject.kind, status: "unknown" }}
          categoryPaths={categoryPaths}
        />
      )}
    </>
  );
}

/** The texts of the list of the "Operacja" field, and what the field shows without a choice. */
const operationTexts = {
  emptyLabel: "Wszystkie operacje",
  searchLabel: "Szukaj operacji",
  searchPlaceholder: "Fragment nazwy",
  listLabel: "Operacje",
  noResult: "Nie ma takiej operacji.",
} as const;

/** The areas and their kinds as the options of the "Operacja" field. */
function operationGroups() {
  return historyOperationOptions({
    areas: historyAreaNames,
    kinds: historyEntryKindNames,
    wholeArea: wholeHistoryAreaName,
  });
}

/**
 * The list of the "Operacja" field shown open, with `search` typed, for the
 * kitchen sink; `value` is the area or kind chosen before.
 */
export function HistoryOperationListPreview({
  value,
  search,
}: {
  value?: Pick<HistoryFilters, "area" | "kind">;
  search?: string;
}) {
  const chosen = value === undefined ? "" : historyOperationValue(value);
  return (
    <SearchListPreview
      groups={operationGroups()}
      defaultValue={chosen === "" ? undefined : chosen}
      defaultSearch={search}
      {...operationTexts}
    />
  );
}

function FilterFields({ filters }: { filters: HistoryFilters }) {
  const operation = historyOperationValue(filters);
  return (
    <Card className="px-4 py-4">
      {/* Keyed by the filters: a page kept hidden after navigation must not keep stale values. */}
      <HistoryFilterForm key={historyHref(filters)} className="flex flex-col gap-4">
        {/* The filters of the cards, which a submit keeps; with JavaScript the
            address puts every filter in its canonical place. */}
        {filters.transactionId !== undefined && (
          <input type="hidden" name="transaction" value={filters.transactionId} />
        )}
        {filters.batchId !== undefined && (
          <input type="hidden" name="batch" value={filters.batchId} />
        )}
        {filters.subject !== undefined && (
          <input
            type="hidden"
            name="subject"
            value={`${filters.subject.kind}:${filters.subject.id}`}
          />
        )}
        <div className={FIELD_GRID}>
          <div className={WIDE_ON_PHONE}>
            <SearchCombobox
              name="kind"
              label={historyOperationFieldName}
              term="historyOperation"
              labelTone="muted"
              groups={operationGroups()}
              defaultValue={operation === "" ? undefined : operation}
              {...operationTexts}
            />
          </div>
          <Field label={historySourceFieldName} className={WIDE_ON_PHONE}>
            <NativeSelect name="source" defaultValue={filters.source ?? ""} className="w-full">
              <NativeSelectOption value="">{allHistorySourcesName}</NativeSelectOption>
              {historySource.enumValues.map((source) => (
                <NativeSelectOption key={source} value={source}>
                  {historySourceNames[source]}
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
          {/* Drops the fields of the form; the filters of the cards stay. */}
          <Button variant="outline" asChild>
            <Link href={historyHref(historyCardFilters(filters))}>Wyczyść filtry</Link>
          </Button>
        </div>
      </HistoryFilterForm>
    </Card>
  );
}

/** What the page found for the filters of the cards, each left out without its filter. */
export type HistoryLookups = {
  transaction?: HistoryTransactionLookup;
  batch?: HistoryBatchLookup;
  subject?: HistorySubjectLookup;
};

/**
 * The filters above the history: the cards of the filters set from links,
 * then the form. `categoryPaths` names a category of the record filter.
 */
export function HistoryFiltersView({
  filters,
  categoryPaths,
  ...lookups
}: HistoryLookups & { filters: HistoryFilters; categoryPaths: CategoryPaths }) {
  return (
    <div className="flex flex-col gap-4">
      <HistoryFilterCards filters={filters} categoryPaths={categoryPaths} {...lookups} />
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

/** The shape of the filter form while it loads: the four fields and the two actions. */
export function HistoryFiltersSkeleton() {
  return (
    <Card className="px-4 py-4">
      <div className="flex flex-col gap-4">
        <div className={FIELD_GRID}>
          <FieldSkeleton className={WIDE_ON_PHONE} />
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
