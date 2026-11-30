// The month overview of the home page: totals from approved transactions for
// one month, currency and reporting view, how complete the classification is,
// and what needs attention.
//
// Render it inside a <Suspense> boundary: it reads the session, the query
// string, the clock and the database at request time.

import Form from "next/form";
import { io } from "next/cache";
import Link from "next/link";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { formatAmount } from "@/lib/money/format";
import { addMonths, currentMonth, type Month, MonthSchema } from "@/lib/reporting/month";
import {
  countPossibleDuplicatePairs,
  emptyMonthTotals,
  monthTotals,
  listReportingCurrencies,
  REPORTING_VIEWS,
  type ReportingView,
} from "@/lib/reporting/month-totals";
import { monthMetricNames, reportingViewNames } from "@/i18n/pl";

const DEFAULT_CURRENCY = "PLN";

// Each parameter is one value; a repeated key (an array), an empty or a
// malformed value falls back to its default.
const MonthParamSchema = MonthSchema.optional().catch(undefined);
const CurrencyParamSchema = z.string().min(1).optional().catch(undefined);
const ViewParamSchema = z.enum(REPORTING_VIEWS).catch("all");

// Keys in the order the overview lists the amounts.
const METRICS = Object.keys(monthMetricNames) as (keyof typeof monthMetricNames)[];

// The day is fixed and the time zone is UTC, so the name is the one of `month`.
const monthNameFormat = new Intl.DateTimeFormat("pl-PL", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** "marzec 2026" for `2026-03`. */
function monthName(month: Month): string {
  return monthNameFormat.format(new Date(`${month}-01T00:00:00Z`));
}

/** The query of a selection, in the order of the form fields. */
function selectionQuery(month: Month, currency: string, view: ReportingView): string {
  return new URLSearchParams({ month, currency, scope: view }).toString();
}

/** Basis points as a Polish percentage with two decimals, e.g. 8571 → "85,71%". */
function formatBps(bps: number): string {
  return `${Math.floor(bps / 100)},${String(bps % 100).padStart(2, "0")}%`;
}

type SearchParams = PageProps<"/">["searchParams"];

const message = "text-zinc-700 dark:text-zinc-300";

const fieldClassName =
  "h-10 w-full rounded-lg bg-white px-3 text-zinc-900 ring-1 ring-black/[.08] dark:bg-zinc-950 dark:text-zinc-100 dark:ring-white/[.145]";

const buttonClassName =
  "flex h-10 items-center justify-center rounded-full border border-solid border-black/[.08] px-5 font-medium transition-colors hover:border-transparent hover:bg-black/[.04] dark:border-white/[.145] dark:hover:bg-[#1a1a1a]";

const cardClassName =
  "rounded-2xl bg-white p-4 text-sm ring-1 ring-black/[.08] dark:bg-zinc-950 dark:ring-white/[.145]";

const textLinkClassName = "font-medium underline underline-offset-4";

export function MonthOverview({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section aria-labelledby="month-overview-heading" className="flex flex-col gap-4">
      <h2
        id="month-overview-heading"
        className="text-xl font-semibold tracking-tight text-black dark:text-zinc-50"
      >
        Przegląd miesiąca
      </h2>
      <MonthOverviewContent searchParams={searchParams} />
    </section>
  );
}

async function MonthOverviewContent({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <p className={message}>Baza danych nie jest skonfigurowana.</p>;
  }
  const { db } = result;

  const params = await searchParams;
  const requestedMonth = MonthParamSchema.parse(params.month);
  const requestedCurrency = CurrencyParamSchema.parse(params.currency);
  const view = ViewParamSchema.parse(params.scope);

  // The clock is read at request time only, after this suspension point.
  await io();
  const month = requestedMonth ?? currentMonth(new Date());

  const currencies = await listReportingCurrencies(db);
  if (currencies.length === 0) {
    return <p className={message}>Nie ma jeszcze żadnych kont.</p>;
  }
  const currency =
    requestedCurrency !== undefined && currencies.includes(requestedCurrency)
      ? requestedCurrency
      : currencies.includes(DEFAULT_CURRENCY)
        ? DEFAULT_CURRENCY
        : currencies[0];

  const selection = { month, currency, view };
  const [rows, duplicatePairs] = await Promise.all([
    monthTotals(db, selection),
    countPossibleDuplicatePairs(db, selection),
  ]);
  const totals = rows[0] ?? emptyMonthTotals(view, month, currency);
  const pending = totals.needsReviewCount + totals.unclassifiedCount;
  const query = selectionQuery(month, currency, view);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-zinc-900 dark:text-zinc-100">
        {monthName(month)}, {currency}, {reportingViewNames[view]}
      </p>

      {/* Keyed by the selection: a page kept hidden after navigation must not keep stale values. */}
      <Form key={query} action="/" className="flex flex-wrap items-end gap-3">
        <label className="flex w-full flex-col gap-1 text-sm sm:w-auto">
          <span className="text-zinc-600 dark:text-zinc-400">Miesiąc</span>
          <input
            type="month"
            name="month"
            defaultValue={month}
            required
            className={fieldClassName}
          />
        </label>
        <label className="flex w-full flex-col gap-1 text-sm sm:w-auto">
          <span className="text-zinc-600 dark:text-zinc-400">Waluta</span>
          <select name="currency" defaultValue={currency} className={fieldClassName}>
            {currencies.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </label>
        <label className="flex w-full flex-col gap-1 text-sm sm:w-auto">
          <span className="text-zinc-600 dark:text-zinc-400">Ujęcie</span>
          <select name="scope" defaultValue={view} className={fieldClassName}>
            {REPORTING_VIEWS.map((option) => (
              <option key={option} value={option}>
                {reportingViewNames[option]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={buttonClassName}>
          Pokaż
        </button>
      </Form>

      <nav aria-label="Miesiące" className="flex flex-wrap justify-between gap-3">
        <Link
          href={`/?${selectionQuery(addMonths(month, -1), currency, view)}`}
          className={buttonClassName}
        >
          Poprzedni miesiąc
        </Link>
        <Link
          href={`/?${selectionQuery(addMonths(month, 1), currency, view)}`}
          className={buttonClassName}
        >
          Następny miesiąc
        </Link>
      </nav>

      {totals.transactionCount === 0 && (
        <p className={message}>W tym miesiącu nie ma transakcji w tej walucie i ujęciu.</p>
      )}

      <dl className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${cardClassName}`}>
        {METRICS.map((metric) => (
          <div key={metric} className="flex items-baseline justify-between gap-4">
            <dt className="text-zinc-600 dark:text-zinc-400">{monthMetricNames[metric]}</dt>
            <dd className="whitespace-nowrap text-right font-mono text-zinc-900 dark:text-zinc-100">
              {formatAmount(totals[metric], currency)}
            </dd>
          </div>
        ))}
      </dl>

      <div className={`flex flex-col gap-1 text-zinc-900 dark:text-zinc-100 ${cardClassName}`}>
        <p>
          Zatwierdzone: {totals.approvedCount} z {totals.transactionCount} (
          {formatBps(totals.approvedBps)})
        </p>
        <p>Do przeglądu: {totals.needsReviewCount}</p>
        <p>Niesklasyfikowane: {totals.unclassifiedCount}</p>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="font-semibold text-black dark:text-zinc-50">Wymaga uwagi</h3>
        {pending === 0 && duplicatePairs === 0 ? (
          <p className={message}>Nic nie wymaga uwagi.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-zinc-900 dark:text-zinc-100">
            {pending > 0 && (
              <li className="flex flex-wrap gap-x-3">
                <span>Transakcje czekające na klasyfikację lub zatwierdzenie: {pending}</span>
                <Link href="/transactions" className={textLinkClassName}>
                  Lista transakcji
                </Link>
              </li>
            )}
            {duplicatePairs > 0 && (
              <li className="flex flex-wrap gap-x-3">
                <span>Pary możliwych duplikatów: {duplicatePairs}</span>
                <Link href="/transactions" className={textLinkClassName}>
                  Lista transakcji
                </Link>
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
