// The annual report: the selection form, and for one year, currency and
// reporting view a table of the twelve months by the month totals, with the
// sums and averages of the year and how complete each month's classification
// is, plus warnings with links to the list when transactions are waiting or
// inflows sit in expense categories.
// Each month links to the month overview of the same selection. Below it the
// category matrices of expense and of income (`category-matrix.tsx`). Takes the
// data as props and reads nothing, so the kitchen sink can show it with
// made-up numbers.

import {
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Info,
  SearchCheck,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { useId } from "react";

import { cn } from "@/lib/utils";

import { Amount } from "@/components/amount";
import { SelectionField } from "@/components/selection-field";
import { formatBps } from "@/components/month-overview/month-overview";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Term } from "@/components/ui/term";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  annualMetricNames,
  annualReportTexts,
  attentionFilterNames,
  categoryMatrixTexts,
  reportingViewFieldName,
  reportingViewNames,
} from "@/i18n/pl";
import { formatMonthName } from "@/lib/dates/format";
import type {
  AnnualAmounts,
  AnnualCompleteness,
  AnnualMonth,
  AnnualReport,
} from "@/lib/reporting/annual";
import type { CategoryMatrix } from "@/lib/reporting/category-matrix";
import type { MatrixSide } from "@/lib/reporting/category-totals";
import type { Month, Year } from "@/lib/reporting/month";
import { REPORTING_VIEWS, type ReportingView } from "@/lib/reporting/month-totals";
import { type TransactionFilters, transactionsHref } from "@/lib/transactions/filters";

import { CategoryMatrixView } from "./category-matrix";

type Metric = keyof typeof annualMetricNames;

const METRICS = Object.keys(annualMetricNames) as Metric[];

/**
 * The amount columns before the completeness column and after it: the result
 * and the completeness come right after income and expense, so a laptop
 * width shows them without scrolling; the columns derived from them follow.
 */
const LEAD_METRICS = METRICS.slice(0, METRICS.indexOf("net") + 1);
const TAIL_METRICS = METRICS.slice(METRICS.indexOf("net") + 1);

/** The matrices in the order the report shows them. */
const MATRIX_SIDES: readonly MatrixSide[] = ["expense", "income"];

/** What a cell without a value shows: a month still to come, the completeness of the average. */
const NO_VALUE = "—";

/** The year `n` years after `year`, as `YYYY`; may fall outside the accepted years. */
function addYears(year: Year, n: number): string {
  return String(Number(year) + n).padStart(4, "0");
}

/** The query of a selection, in the order of the form fields. */
function selectionQuery(year: string, currency: string, view: ReportingView): string {
  return new URLSearchParams({ year, currency, scope: view }).toString();
}

/** The month overview of `month` with the same currency and view. */
function monthOverviewHref(month: Month, currency: string, view: ReportingView): string {
  return `/?${new URLSearchParams({ month, currency, scope: view }).toString()}`;
}

/** The list of the transactions of the whole year, currency and view, plus `filter`. */
function yearListHref(
  report: AnnualReport,
  filter: Pick<TransactionFilters, "state" | "attention">,
): string {
  return transactionsHref({
    from: `${report.year}-01-01`,
    to: `${report.year}-12-31`,
    currency: report.currency,
    scope: report.view,
    ...filter,
  });
}

/** "z 1 miesiąca", "z 3 miesięcy": the genitive the average needs. */
function monthsInAverageName(count: number): string {
  return count === 1 ? "1 miesiąca" : `${count} miesięcy`;
}

function SelectionForm({
  report,
  currencies,
}: {
  report: AnnualReport;
  currencies: readonly string[];
}) {
  const { year, currency, view } = report;
  // The IDs that tie each label to its control, unique in the document: by
  // the page, as Next keeps a page left by client navigation hidden in it
  // (where the same place in the tree gives the same `useId`), and by the
  // form, as the kitchen sink shows several reports on one page.
  const id = `selection-annual-report${useId()}`;
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      {/* Keyed by the selection: a page kept hidden after navigation must not keep stale values. */}
      <Form
        key={selectionQuery(year, currency, view)}
        action="/annual-report"
        className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-end"
      >
        <div className="col-span-2 sm:w-32">
          <SelectionField id={`${id}-year`} label="Rok">
            <Input
              id={`${id}-year`}
              type="number"
              name="year"
              inputMode="numeric"
              min={1900}
              max={2999}
              step={1}
              defaultValue={year}
              required
            />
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
        <Button type="submit" className="col-span-2">
          Pokaż
        </Button>
      </Form>

      <nav aria-label="Lata" className="grid grid-cols-2 gap-3 sm:flex">
        <Button variant="outline" asChild>
          <Link href={`/annual-report?${selectionQuery(addYears(year, -1), currency, view)}`}>
            <ChevronLeft aria-hidden="true" data-icon="inline-start" />
            Poprzedni rok
          </Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href={`/annual-report?${selectionQuery(addYears(year, 1), currency, view)}`}>
            Następny rok
            <ChevronRight aria-hidden="true" data-icon="inline-end" />
          </Link>
        </Button>
      </nav>
    </div>
  );
}

/**
 * The amounts of one row. Sums are shown in the text colour, as the column
 * says what they count; only the result keeps the colour of its sign, as on
 * the month overview.
 */
function AmountCells({
  metrics,
  amounts,
  currency,
}: {
  metrics: readonly Metric[];
  amounts: AnnualAmounts | null;
  currency: string;
}) {
  return metrics.map((metric) => (
    <TableCell key={metric} className="px-2 text-right">
      {amounts === null ? (
        <span className="text-muted-foreground">{NO_VALUE}</span>
      ) : (
        <Amount
          amountMinor={amounts[metric]}
          currency={currency}
          className={cn(metric !== "net" && "text-foreground")}
        />
      )}
    </TableCell>
  ));
}

function CompletenessCell({ completeness }: { completeness: AnnualCompleteness | null }) {
  return (
    <TableCell className="px-2 text-right">
      {completeness === null ? (
        <span className="text-muted-foreground">{NO_VALUE}</span>
      ) : (
        <span className="flex flex-col items-end">
          <span className="fbo-number">{formatBps(completeness.approvedBps)}</span>
          <span className="fbo-number text-xs text-muted-foreground">
            {completeness.approvedCount} z {completeness.transactionCount}
          </span>
        </span>
      )}
    </TableCell>
  );
}

// The first column stays in view while the table scrolls sideways on a phone,
// above the terms of the column headers, which sit on `z-10` themselves.
const STICKY = "sticky left-0 z-20 bg-card";

function MonthRow({ month, report }: { month: AnnualMonth; report: AnnualReport }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableHead scope="row" className={cn(STICKY, "font-normal text-foreground")}>
        <Link
          href={monthOverviewHref(month.month, report.currency, report.view)}
          className="underline-offset-3 hover:underline"
        >
          {formatMonthName(month.month)}
        </Link>
      </TableHead>
      <AmountCells metrics={LEAD_METRICS} amounts={month.amounts} currency={report.currency} />
      <CompletenessCell completeness={month.future ? null : month.completeness} />
      <AmountCells metrics={TAIL_METRICS} amounts={month.amounts} currency={report.currency} />
    </TableRow>
  );
}

function MetricHeads({ metrics }: { metrics: readonly Metric[] }) {
  return metrics.map((metric) => (
    <TableHead
      key={metric}
      scope="col"
      className="h-auto min-w-24 px-2 py-2 text-right align-bottom whitespace-normal"
    >
      {/* Its lines aligned to the right, as the column. */}
      <Term term={`metric.${metric}`} className="text-right">
        {annualMetricNames[metric]}
      </Term>
    </TableHead>
  ));
}

function MonthTable({ report }: { report: AnnualReport }) {
  return (
    <Card className="gap-0 py-0">
      <Table aria-label={`Wykonanie miesiąc po miesiącu: ${report.year}`}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col" className={cn(STICKY, "h-auto py-2 align-bottom")}>
              Miesiąc
            </TableHead>
            <MetricHeads metrics={LEAD_METRICS} />
            <TableHead scope="col" className="h-auto px-2 py-2 text-right align-bottom">
              <Term term="classificationCompleteness" className="text-right">
                {annualReportTexts.completeness}
              </Term>
            </TableHead>
            <MetricHeads metrics={TAIL_METRICS} />
          </TableRow>
        </TableHeader>
        <TableBody>
          {report.months.map((month) => (
            <MonthRow key={month.month} month={month} report={report} />
          ))}
        </TableBody>
        <TableFooter className="bg-card">
          <TableRow className="hover:bg-transparent">
            <TableHead scope="row" className={cn(STICKY, "text-foreground")}>
              Suma
            </TableHead>
            <AmountCells metrics={LEAD_METRICS} amounts={report.totals} currency={report.currency} />
            <CompletenessCell completeness={report.completeness} />
            <AmountCells metrics={TAIL_METRICS} amounts={report.totals} currency={report.currency} />
          </TableRow>
          {report.averages !== null && (
            <TableRow className="hover:bg-transparent">
              <TableHead scope="row" className={cn(STICKY, "text-foreground")}>
                <Term term="annualAverage">{annualReportTexts.average}</Term>
              </TableHead>
              <AmountCells
                metrics={LEAD_METRICS}
                amounts={report.averages}
                currency={report.currency}
              />
              <CompletenessCell completeness={null} />
              <AmountCells
                metrics={TAIL_METRICS}
                amounts={report.averages}
                currency={report.currency}
              />
            </TableRow>
          )}
        </TableFooter>
      </Table>
    </Card>
  );
}

function PendingWarning({ report }: { report: AnnualReport }) {
  const { needsReviewCount, unclassifiedCount } = report.completeness;
  if (needsReviewCount === 0 && unclassifiedCount === 0) {
    return null;
  }
  return (
    <Alert role="status">
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>Nie wszystkie transakcje roku są zatwierdzone.</AlertTitle>
      <AlertDescription>
        Sumy i średnie liczą tylko transakcje zatwierdzone. Do przeglądu: {needsReviewCount},
        niesklasyfikowane: {unclassifiedCount}.
      </AlertDescription>
      {/* Outside the description, which underlines its links: these are buttons. */}
      <div className="col-start-2 mt-3 flex flex-col gap-3 sm:flex-row">
        {needsReviewCount > 0 && (
          <Button variant="outline" asChild>
            <Link href={yearListHref(report, { state: "needs_review" })}>
              <SearchCheck aria-hidden="true" data-icon="inline-start" />
              Pokaż do przeglądu
            </Link>
          </Button>
        )}
        {unclassifiedCount > 0 && (
          <Button variant="outline" asChild>
            <Link href={yearListHref(report, { state: "unclassified" })}>
              <CircleHelp aria-hidden="true" data-icon="inline-start" />
              Pokaż niesklasyfikowane
            </Link>
          </Button>
        )}
      </div>
    </Alert>
  );
}

/**
 * The inflows of the year booked in expense categories, such as refunds from
 * before the refunds had a category of their own, with a link to the list
 * that finds them, to move them to the refunds by hand.
 */
function RefundCandidatesWarning({ report, count }: { report: AnnualReport; count: number }) {
  if (count === 0) {
    return null;
  }
  return (
    <Alert role="status">
      <Undo2 aria-hidden="true" />
      <AlertTitle>
        {attentionFilterNames["income-in-expense"]}: {count}
      </AlertTitle>
      <AlertDescription>
        Zmniejszają wydatki zamiast liczyć się w przychodach. Zwrot przepięty do kategorii
        „Zwroty” liczy się w przychodach jako zwrot.
      </AlertDescription>
      {/* Outside the description, which underlines its links: this is a button. */}
      <div className="col-start-2 mt-3 flex flex-col gap-3 sm:flex-row">
        <Button variant="outline" asChild>
          <Link href={yearListHref(report, { attention: "income-in-expense" })}>
            <Undo2 aria-hidden="true" data-icon="inline-start" />
            Pokaż wpływy w kategoriach wydatku
          </Link>
        </Button>
      </div>
    </Alert>
  );
}

export type AnnualReportViewProps = {
  report: AnnualReport;
  /** The currencies of the accounts, offered in the form; the report's currency is one of them. */
  currencies: readonly string[];
  /** The category matrices of the same year, currency and view; empty in a future year. */
  matrices: Record<MatrixSide, CategoryMatrix>;
  /**
   * The transactions of the whole year, currency and view with a positive
   * part in an expense category.
   */
  refundCandidates: number;
};

export function AnnualReportView({
  report,
  currencies,
  matrices,
  refundCandidates,
}: AnnualReportViewProps) {
  const { year, currency, view, yearKind, monthsInAverage } = report;
  const futureMonths = report.months.filter((month) => month.future).map((month) => month.month);
  const hasFutureMonths = futureMonths.length > 0;
  return (
    <div className="flex flex-col gap-6">
      <SelectionForm report={report} currencies={currencies} />

      <div className="flex flex-col gap-4">
        <h2 className="font-heading text-lg font-medium">
          {year}, {currency}, {reportingViewNames[view]}
        </h2>

        {yearKind === "future" ? (
          <Alert role="status">
            <Info aria-hidden="true" />
            <AlertTitle>
              Ten rok jeszcze się nie zaczął, więc nie ma w nim sum ani średnich.
            </AlertTitle>
          </Alert>
        ) : (
          report.completeness.transactionCount === 0 && (
            <Alert role="status">
              <Info aria-hidden="true" />
              <AlertTitle>W tym roku nie ma transakcji w tej walucie i ujęciu.</AlertTitle>
            </Alert>
          )
        )}

        <PendingWarning report={report} />
        <RefundCandidatesWarning report={report} count={refundCandidates} />

        <MonthTable report={report} />

        {monthsInAverage > 0 && (
          <p className="text-sm text-muted-foreground">
            Średnia z {monthsInAverageName(monthsInAverage)}
            {hasFutureMonths && ", do bieżącego włącznie; miesiące przyszłe nie wchodzą do sumy"}.
          </p>
        )}

        {MATRIX_SIDES.map((side) => (
          <CategoryMatrixView
            // A new selection starts folded.
            key={`${side}-${selectionQuery(year, currency, view)}`}
            matrix={matrices[side]}
            title={categoryMatrixTexts[side].title}
            linkBase={{ year, currency, view }}
            futureMonths={futureMonths}
          />
        ))}
      </div>
    </div>
  );
}

/** The shape of the report while it loads, so nothing jumps when it arrives. */
export function AnnualReportSkeleton() {
  return (
    <div aria-busy="true" aria-label="Ładowanie raportu rocznego" className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="grid grid-cols-2 gap-3 sm:flex sm:items-end">
          <Skeleton className="col-span-2 h-11 sm:w-32 md:h-10" />
          <Skeleton className="h-11 sm:w-28 md:h-10" />
          <Skeleton className="h-11 sm:w-36 md:h-10" />
          <Skeleton className="col-span-2 h-11 sm:w-20 md:h-10" />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:flex">
          <Skeleton className="h-11 sm:w-40 md:h-10" />
          <Skeleton className="h-11 sm:w-40 md:h-10" />
        </div>
      </div>
      <div className="flex flex-col gap-4">
        <Skeleton className="h-7 w-48" />
        <Card className="gap-0 py-0">
          <div className="flex flex-col divide-y">
            {Array.from({ length: 15 }, (_, index) => (
              <div key={index} className="flex items-center gap-4 px-3 py-3">
                <Skeleton className="h-5 w-32 shrink-0" />
                <Skeleton className="h-5 flex-1" />
                <Skeleton className="hidden h-5 flex-1 sm:block" />
                <Skeleton className="hidden h-5 flex-1 md:block" />
                <Skeleton className="hidden h-5 flex-1 lg:block" />
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
