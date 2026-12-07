// The annual report: the month totals of one year, currency and reporting
// view, month by month, with the sums and averages of the year, and the
// category matrices of its expense and income. This part reads the data; the
// view itself is in src/components/annual-report/.
//
// Render it inside a <Suspense> boundary: it reads the session, the query
// string, the clock and the database at request time.

import { io } from "next/cache";
import { z } from "zod";

import { AnnualReportView } from "@/components/annual-report/annual-report";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { NoAccounts } from "@/components/no-accounts";
import { verifySession } from "@/lib/auth/dal";
import { listCategoryTree } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { buildAnnualReport } from "@/lib/reporting/annual";
import { buildCategoryMatrix } from "@/lib/reporting/category-matrix";
import { categoryMonthTotals } from "@/lib/reporting/category-totals";
import { currentMonth, currentYear, monthsOfYear, YearSchema } from "@/lib/reporting/month";
import {
  listReportingCurrencies,
  monthTotals,
  REPORTING_VIEWS,
} from "@/lib/reporting/month-totals";
import { countRefundCandidates } from "@/lib/transactions/refund-candidates";

const DEFAULT_CURRENCY = "PLN";

// Each parameter is one value; a repeated key (an array), an empty or a
// malformed value falls back to its default.
const YearParamSchema = YearSchema.optional().catch(undefined);
const CurrencyParamSchema = z.string().min(1).optional().catch(undefined);
const ViewParamSchema = z.enum(REPORTING_VIEWS).catch("all");

type SearchParams = PageProps<"/annual-report">["searchParams"];

export function AnnualReport({ searchParams }: { searchParams: SearchParams }) {
  // The page title names the page; the region keeps the report findable
  // without a second visible heading.
  return (
    <section aria-label="Raport roczny">
      <AnnualReportContent searchParams={searchParams} />
    </section>
  );
}

async function AnnualReportContent({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  const params = await searchParams;
  const requestedYear = YearParamSchema.parse(params.year);
  const requestedCurrency = CurrencyParamSchema.parse(params.currency);
  const view = ViewParamSchema.parse(params.scope);

  // The clock is read at request time only, after this suspension point.
  await io();
  const today = new Date();
  const now = currentMonth(today);
  const year = requestedYear ?? currentYear(today);

  const currencies = await listReportingCurrencies(db);
  if (currencies.length === 0) {
    return <NoAccounts />;
  }
  const currency =
    requestedCurrency !== undefined && currencies.includes(requestedCurrency)
      ? requestedCurrency
      : currencies.includes(DEFAULT_CURRENCY)
        ? DEFAULT_CURRENCY
        : currencies[0];

  const months = monthsOfYear(year);
  // The matrices count the months the sums of the table count: none in a
  // future year, up to the current month in the current one.
  const countedTo = months[11] < now ? months[11] : now;
  const futureYear = months[0] > now;
  const yearSelection = { fromMonth: months[0], toMonth: months[11], currency, view };
  const [rows, refundCandidates, categoryTotals, tree] = await Promise.all([
    monthTotals(db, yearSelection),
    // The whole year, as the list its warning leads to.
    countRefundCandidates(db, yearSelection),
    futureYear
      ? []
      : categoryMonthTotals(db, { fromMonth: months[0], toMonth: countedTo, currency, view }),
    futureYear ? [] : listCategoryTree(db),
  ]);
  const report = buildAnnualReport({ year, currency, view, rows, now });
  const matrices = {
    expense: buildCategoryMatrix({ side: "expense", months, totals: categoryTotals, tree }),
    income: buildCategoryMatrix({ side: "income", months, totals: categoryTotals, tree }),
  };

  return (
    <AnnualReportView
      report={report}
      currencies={currencies}
      matrices={matrices}
      refundCandidates={refundCandidates}
    />
  );
}
