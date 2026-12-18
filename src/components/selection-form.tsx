// The selection form at the top of a month page (the month overview, the
// budget and the occurrences of fixed items): the month, the currency and, where the page counts in a reporting
// view, the view, with the links to the month before and after that keep the
// rest of the selection. Submits by GET to the page's own address, so the
// selection lives in the query string.

import { ChevronLeft, ChevronRight } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { useId } from "react";

import { SelectionField } from "@/components/selection-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { reportingViewFieldName, reportingViewNames } from "@/i18n/pl";
import { addMonths, type Month } from "@/lib/reporting/month";
import { REPORTING_VIEWS, type ReportingView } from "@/lib/reporting/month-totals";

export type SelectionFormProps = {
  /** The address of the page the form and the links lead to. */
  action: "/" | "/budget" | "/fixed-items";
  month: Month;
  currency: string;
  /** The currencies of the accounts, offered in the form; `currency` is one of them. */
  currencies: readonly string[];
  /** The reporting view; without it the form has no field for it. */
  view?: ReportingView;
};

/** The query of a selection, in the order of the form fields. */
export function selectionQuery(month: Month, currency: string, view?: ReportingView): string {
  return new URLSearchParams(
    view === undefined ? { month, currency } : { month, currency, scope: view },
  ).toString();
}

export function SelectionForm({ action, month, currency, currencies, view }: SelectionFormProps) {
  // The IDs that tie each label to its control, unique in the document: by
  // the page, as Next keeps a page left by client navigation hidden in it
  // (where the same place in the tree gives the same `useId`), and by the
  // form, as the kitchen sink shows several on one page.
  const id = `selection-${action === "/" ? "overview" : action.slice(1)}${useId()}`;
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      {/* Keyed by the selection: a page kept hidden after navigation must not keep stale values. */}
      <Form
        key={selectionQuery(month, currency, view)}
        action={action}
        className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-end"
      >
        <div className="col-span-2 sm:w-48">
          <SelectionField id={`${id}-month`} label="Miesiąc">
            <Input id={`${id}-month`} type="month" name="month" defaultValue={month} required />
          </SelectionField>
        </div>
        <SelectionField id={`${id}-currency`} label="Waluta">
          <NativeSelect
            id={`${id}-currency`}
            name="currency"
            defaultValue={currency}
            className="w-full sm:w-28"
          >
            {currencies.map((code) => (
              <NativeSelectOption key={code} value={code}>
                {code}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </SelectionField>
        {view !== undefined && (
          <SelectionField id={`${id}-scope`} label={reportingViewFieldName} term="reportingView">
            <NativeSelect
              id={`${id}-scope`}
              name="scope"
              defaultValue={view}
              className="w-full sm:w-36"
            >
              {REPORTING_VIEWS.map((option) => (
                <NativeSelectOption key={option} value={option}>
                  {reportingViewNames[option]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </SelectionField>
        )}
        {/* Under the fields on a phone; with the currency alone, next to it. */}
        <Button type="submit" className={view === undefined ? "self-end" : "col-span-2"}>
          Pokaż
        </Button>
      </Form>

      <nav aria-label="Miesiące" className="grid grid-cols-2 gap-3 sm:flex">
        <Button variant="outline" asChild>
          <Link href={`${action}?${selectionQuery(addMonths(month, -1), currency, view)}`}>
            <ChevronLeft aria-hidden="true" data-icon="inline-start" />
            Poprzedni miesiąc
          </Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href={`${action}?${selectionQuery(addMonths(month, 1), currency, view)}`}>
            Następny miesiąc
            <ChevronRight aria-hidden="true" data-icon="inline-end" />
          </Link>
        </Button>
      </nav>
    </div>
  );
}
