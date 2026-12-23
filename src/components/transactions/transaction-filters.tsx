// The filters of the transaction list: the form above it and the row of
// classification states. Takes the filters and the options as props and reads
// nothing, so the kitchen sink can show it with made-up options.

import { ChevronDown, ChevronUp, X } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId } from "react";

import { cn } from "@/lib/utils";

import { TagFilterField } from "@/components/tags/tag-filter-field";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Term } from "@/components/ui/term";
import {
  attentionFilterNames,
  categorySuggestionTexts,
  classificationStateFilterNames,
  directionNames,
  labelFilterName,
  removeLabelFilterName,
  reportingClassNames,
  reportingViewFieldName,
  reportingViewNames,
  suggestionFilterNames,
  type TermKey,
  transactionFilterTexts,
} from "@/i18n/pl";
import { categoryFilterOptions } from "@/lib/catalog/category-options";
import type { AccountListItem, PersonListItem, RootCategoryNode } from "@/lib/catalog/queries";
import { reportingClass } from "@/lib/db/schema";
import { REPORTING_VIEWS } from "@/lib/reporting/month-totals";
import type { TagSummary } from "@/lib/tags/queries";
import { CLASSIFICATION_STATES } from "@/lib/transactions/classification-state";
import {
  ATTENTION_FILTERS,
  DIRECTIONS,
  SUGGESTION_FILTERS,
  type TransactionFilters,
  transactionsHref,
} from "@/lib/transactions/filters";

import { CategoryCombobox } from "./category-combobox";
import { FilterForm } from "./filter-form";

// Two columns on a phone; from `sm` as many as fit at 12rem each.
const FIELD_GRID = "grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]";
// A field that takes the whole row on a phone and one column above it.
const WIDE_ON_PHONE = "col-span-2 sm:col-span-1";

export type TransactionFiltersData = {
  filters: TransactionFilters;
  accounts: readonly Pick<AccountListItem, "id" | "name">[];
  people: readonly Pick<PersonListItem, "id" | "name">[];
  categories: readonly RootCategoryNode[];
  /** The currencies of the accounts. */
  currencies: readonly string[];
  /** Every tag there is (`listTags`). */
  tags: readonly TagSummary[];
};

/**
 * One field with its name above it, in one label that holds the control. A
 * name that is a term (`term`) never goes into a label around its control,
 * where its button would become the labelled control: then the label sits
 * next to the control, tied to it by `id`, which the caller gives the control
 * too, and the control inherits the type of the label as before.
 */
function Field({
  label,
  className,
  children,
  ...termed
}: {
  label: string;
  className?: string;
  children: ReactNode;
} & ({ term?: undefined; id?: undefined } | { term: TermKey; id: string })) {
  if (termed.term !== undefined) {
    return (
      <div className={cn("flex flex-col gap-2 text-sm leading-snug font-medium", className)}>
        <Label htmlFor={termed.id} className="leading-snug text-muted-foreground">
          <Term term={termed.term}>{label}</Term>
        </Label>
        {children}
      </div>
    );
  }
  return (
    <Label className={cn("flex-col items-stretch gap-2 leading-snug", className)}>
      <span className="text-muted-foreground">{label}</span>
      {children}
    </Label>
  );
}

/** Whether a filter behind "more filters" is set, so the section starts open. */
function hasMoreFilters(filters: TransactionFilters): boolean {
  return (
    filters.reportingClass !== undefined ||
    filters.currency !== undefined ||
    filters.scope !== undefined ||
    filters.duplicates !== undefined ||
    filters.attention !== undefined
  );
}

function FilterFields({
  filters,
  accounts,
  people,
  categories,
  currencies,
  tags,
}: TransactionFiltersData) {
  // The IDs that tie a label with a term to its control, unique in the
  // document: by the page, as Next keeps a page left by client navigation
  // hidden in it, and by the form, as the kitchen sink shows several.
  const id = `transaction-filter${useId()}`;
  return (
    <Card className="px-4 py-4">
      {/* Keyed by the filters: a page kept hidden after navigation must not keep stale values. */}
      <FilterForm
        key={transactionsHref(filters)}
        action="/transactions"
        label="Filtry transakcji"
        className="flex flex-col gap-4"
      >
        <div className={FIELD_GRID}>
          <Field label="Szukaj" className="col-span-2">
            <Input
              type="search"
              name="q"
              defaultValue={filters.q}
              placeholder="Fragment opisu lub komentarza"
              autoComplete="off"
            />
          </Field>
          <Field label="Od">
            <Input type="date" name="from" defaultValue={filters.from} />
          </Field>
          <Field label="Do">
            <Input type="date" name="to" defaultValue={filters.to} />
          </Field>
          <Field label="Konto" className={WIDE_ON_PHONE}>
            <NativeSelect name="account" defaultValue={filters.account ?? ""} className="w-full">
              <NativeSelectOption value="">Wszystkie konta</NativeSelectOption>
              {accounts.map((account) => (
                <NativeSelectOption key={account.id} value={account.id}>
                  {account.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Osoba" className={WIDE_ON_PHONE}>
            <NativeSelect name="person" defaultValue={filters.person ?? ""} className="w-full">
              <NativeSelectOption value="">Wszystkie osoby</NativeSelectOption>
              {people.map((person) => (
                <NativeSelectOption key={person.id} value={person.id}>
                  {person.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <div className={WIDE_ON_PHONE}>
            <CategoryCombobox
              name="category"
              label="Kategoria"
              labelTone="muted"
              options={categoryFilterOptions(categories)}
              defaultValue={filters.category}
              emptyLabel="Wszystkie kategorie"
            />
          </div>
          {/* The label is set from a link (the category matrix of the annual
              report); a submit keeps it, in its place after the category. */}
          {filters.label !== undefined && (
            <input type="hidden" name="label" value={filters.label} />
          )}
          <Field
            label={transactionFilterTexts.tags}
            term="tag"
            id={`${id}-tags`}
            className={WIDE_ON_PHONE}
          >
            <TagFilterField id={`${id}-tags`} tags={tags} defaultIds={filters.tags} />
          </Field>
          <Field label="Typ" className={WIDE_ON_PHONE}>
            <NativeSelect
              name="direction"
              defaultValue={filters.direction ?? ""}
              className="w-full"
            >
              <NativeSelectOption value="">Wszystkie</NativeSelectOption>
              {DIRECTIONS.map((direction) => (
                <NativeSelectOption key={direction} value={direction}>
                  {directionNames[direction]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field
            label={categorySuggestionTexts.filter}
            term="categorySuggestion"
            id={`${id}-suggestion`}
            className={WIDE_ON_PHONE}
          >
            <NativeSelect
              id={`${id}-suggestion`}
              name="suggestion"
              defaultValue={filters.suggestion ?? ""}
              className="w-full"
            >
              <NativeSelectOption value="">{categorySuggestionTexts.filterAny}</NativeSelectOption>
              {SUGGESTION_FILTERS.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {suggestionFilterNames[value]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </div>

        <Collapsible defaultOpen={hasMoreFilters(filters)} className="flex flex-col gap-4">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" className="self-start px-2">
              {/* Swapped, not rotated: a rotation caught mid-way shows a corner. */}
              <ChevronDown
                aria-hidden="true"
                data-icon="inline-start"
                className="group-data-[state=open]/button:hidden"
              />
              <ChevronUp
                aria-hidden="true"
                data-icon="inline-start"
                className="hidden group-data-[state=open]/button:block"
              />
              Więcej filtrów
            </Button>
          </CollapsibleTrigger>
          {/* Always in the form: with forceMount the folded fields are only hidden
              (display: none), so their filters still go with it. */}
          <CollapsibleContent forceMount className={cn(FIELD_GRID, "data-[state=closed]:hidden")}>
            <Field
              label={transactionFilterTexts.reportingClass}
              term="reportingClassField"
              id={`${id}-class`}
              className={WIDE_ON_PHONE}
            >
              <NativeSelect
                id={`${id}-class`}
                name="class"
                defaultValue={filters.reportingClass ?? ""}
                className="w-full"
              >
                <NativeSelectOption value="">Wszystkie klasy</NativeSelectOption>
                {reportingClass.enumValues.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {reportingClassNames[value]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Waluta" className={WIDE_ON_PHONE}>
              <NativeSelect
                name="currency"
                defaultValue={filters.currency ?? ""}
                className="w-full"
              >
                <NativeSelectOption value="">Wszystkie waluty</NativeSelectOption>
                {currencies.map((code) => (
                  <NativeSelectOption key={code} value={code}>
                    {code}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field
              label={reportingViewFieldName}
              term="reportingView"
              id={`${id}-scope`}
              className={WIDE_ON_PHONE}
            >
              <NativeSelect
                id={`${id}-scope`}
                name="scope"
                defaultValue={filters.scope ?? ""}
                className="w-full"
              >
                <NativeSelectOption value="">Wszystkie</NativeSelectOption>
                {REPORTING_VIEWS.map((view) => (
                  <NativeSelectOption key={view} value={view}>
                    {reportingViewNames[view]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field
              label={transactionFilterTexts.duplicates}
              term="possibleDuplicate"
              id={`${id}-duplicates`}
              className={WIDE_ON_PHONE}
            >
              <NativeSelect
                id={`${id}-duplicates`}
                name="duplicates"
                defaultValue={filters.duplicates === true ? "only" : ""}
                className="w-full"
              >
                <NativeSelectOption value="">Wszystkie</NativeSelectOption>
                <NativeSelectOption value="only">Tylko możliwe duplikaty</NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field
              label={transactionFilterTexts.attention}
              term="attentionFilter"
              id={`${id}-attention`}
              className={WIDE_ON_PHONE}
            >
              <NativeSelect
                id={`${id}-attention`}
                name="attention"
                defaultValue={filters.attention ?? ""}
                className="w-full"
              >
                <NativeSelectOption value="">Wszystkie</NativeSelectOption>
                {ATTENTION_FILTERS.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {attentionFilterNames[value]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </CollapsibleContent>
        </Collapsible>

        {/* The state is chosen with the links below the form; a submit keeps it. */}
        <input type="hidden" name="state" value={filters.state ?? ""} />

        <div className="grid grid-cols-2 gap-3 sm:flex">
          <Button type="submit">Pokaż</Button>
          <Button variant="outline" asChild>
            <Link href="/transactions">Wyczyść filtry</Link>
          </Button>
        </div>
      </FilterForm>
    </Card>
  );
}

/**
 * The label filter, which has no field: the label the list is narrowed to and
 * a link to the list with every other filter kept.
 */
function LabelFilter({ filters }: { filters: TransactionFilters }) {
  return (
    <Card className="px-4 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="kn-label">
          <span className="text-muted-foreground">{labelFilterName}: </span>
          <span className="font-medium">{filters.label}</span>
        </p>
        <Button variant="outline" asChild>
          <Link href={transactionsHref({ ...filters, label: undefined })}>
            <X aria-hidden="true" data-icon="inline-start" />
            {removeLabelFilterName}
          </Link>
        </Button>
      </div>
    </Card>
  );
}

/**
 * The classification states as links, each to the list with the other filters
 * kept and this state: links, not submit buttons, as the form sends no
 * button's value. The chosen one is marked and filled with the primary colour.
 */
function StateLinks({ filters }: { filters: TransactionFilters }) {
  const states = [undefined, ...CLASSIFICATION_STATES] as const;
  return (
    <nav aria-label="Stan klasyfikacji" className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
      {states.map((state) => {
        const current = filters.state === state;
        return (
          <Button key={state ?? "all"} variant={current ? "default" : "outline"} asChild>
            <Link
              href={transactionsHref({ ...filters, state })}
              aria-current={current ? "true" : undefined}
            >
              {state === undefined ? "Wszystkie" : classificationStateFilterNames[state]}
            </Link>
          </Button>
        );
      })}
    </nav>
  );
}

export function TransactionFiltersView(data: TransactionFiltersData) {
  return (
    <div className="flex flex-col gap-4">
      {data.filters.label !== undefined && <LabelFilter filters={data.filters} />}
      <FilterFields {...data} />
      <StateLinks filters={data.filters} />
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

/**
 * The shape of the filters while they load, with "more filters" folded: the
 * fields, the toggle, the two actions and the state links.
 */
export function TransactionFiltersSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Card className="px-4 py-4">
        <div className="flex flex-col gap-4">
          <div className={FIELD_GRID}>
            <FieldSkeleton className="col-span-2" />
            <FieldSkeleton />
            <FieldSkeleton />
            <FieldSkeleton className={WIDE_ON_PHONE} />
            <FieldSkeleton className={WIDE_ON_PHONE} />
            <FieldSkeleton className={WIDE_ON_PHONE} />
            <FieldSkeleton className={WIDE_ON_PHONE} />
            <FieldSkeleton className={WIDE_ON_PHONE} />
          </div>
          <Skeleton className="h-11 w-36 md:h-10" />
          <div className="grid grid-cols-2 gap-3 sm:flex">
            <Skeleton className="h-11 sm:w-20 md:h-10" />
            <Skeleton className="h-11 sm:w-32 md:h-10" />
          </div>
        </div>
      </Card>
      <div className="grid grid-cols-2 gap-3 sm:flex">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-11 sm:w-32 md:h-10" />
        ))}
      </div>
    </div>
  );
}
