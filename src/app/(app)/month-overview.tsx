// The month overview of the home page: totals from approved transactions for
// one month, currency and reporting view, the opening balances of its
// accounts, the plan of the budget of the month next to its execution in the
// view (the plan is shared by both views), how complete the classification
// is, and what needs attention, with the transactions of banks waiting for a
// decision, the consents of banks that end soon or ended, the fixed items
// of the plan overdue or still expected, the suggestions of categories of the
// month waiting for a decision and the rules to fix. This
// part reads the data; the view itself is in src/components/month-overview/.
//
// Render it inside a <Suspense> boundary: it reads the session, the query
// string, the clock and the database at request time.

import { io } from "next/cache";
import { z } from "zod";

import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { MonthOverviewView } from "@/components/month-overview/month-overview";
import { NoAccounts } from "@/components/no-accounts";
import { verifySession } from "@/lib/auth/dal";
import { openingBalances } from "@/lib/balances/opening-balances";
import { bankAttention } from "@/lib/banking/attention";
import { monthPlanOverview } from "@/lib/budget/plan-overview";
import { countPendingSuggestions } from "@/lib/category-suggestions/bulk-queries";
import { dayInWarsaw } from "@/lib/dates/day";
import { getDb } from "@/lib/db/client";
import { currentMonth, MonthSchema } from "@/lib/reporting/month";
import {
  countTransactionsWithPossibleDuplicate,
  emptyMonthTotals,
  monthTotals,
  listReportingCurrencies,
  REPORTING_VIEWS,
} from "@/lib/reporting/month-totals";
import { countRuleProblems } from "@/lib/rules/queries";
import { countRefundCandidates } from "@/lib/transactions/refund-candidates";

const DEFAULT_CURRENCY = "PLN";

// Each parameter is one value; a repeated key (an array), an empty or a
// malformed value falls back to its default.
const MonthParamSchema = MonthSchema.optional().catch(undefined);
const CurrencyParamSchema = z.string().min(1).optional().catch(undefined);
const ViewParamSchema = z.enum(REPORTING_VIEWS).catch("all");

type SearchParams = PageProps<"/">["searchParams"];

export function MonthOverview({ searchParams }: { searchParams: SearchParams }) {
  // The page title names the page; the region keeps the overview findable
  // without a second visible heading.
  return (
    <section aria-label="Przegląd miesiąca">
      <MonthOverviewContent searchParams={searchParams} />
    </section>
  );
}

async function MonthOverviewContent({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  const params = await searchParams;
  const requestedMonth = MonthParamSchema.parse(params.month);
  const requestedCurrency = CurrencyParamSchema.parse(params.currency);
  const view = ViewParamSchema.parse(params.scope);

  // The clock is read at request time only, after this suspension point.
  await io();
  const now = new Date();
  const month = requestedMonth ?? currentMonth(now);
  const today = dayInWarsaw(now);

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

  const selection = { month, currency, view };
  const [
    rows,
    duplicateTransactions,
    refundCandidates,
    balances,
    bank,
    plan,
    pendingSuggestions,
    ruleProblems,
  ] = await Promise.all([
    monthTotals(db, selection),
    countTransactionsWithPossibleDuplicate(db, selection),
    countRefundCandidates(db, { fromMonth: month, toMonth: month, currency, view }),
    openingBalances(db, selection),
    bankAttention(db, now),
    monthPlanOverview(db, { ...selection, today }),
    countPendingSuggestions(db, selection),
    countRuleProblems(db),
  ]);
  const totals = rows[0] ?? emptyMonthTotals(view, month, currency);

  return (
    <MonthOverviewView
      month={month}
      currency={currency}
      view={view}
      currencies={currencies}
      totals={totals}
      duplicateTransactions={duplicateTransactions}
      refundCandidates={refundCandidates}
      openingBalances={balances}
      bank={bank}
      plan={plan}
      pendingSuggestions={pendingSuggestions}
      ruleProblems={ruleProblems}
    />
  );
}
