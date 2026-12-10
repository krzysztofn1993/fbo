// The page "Stałe pozycje": the fixed items of the plan, active and ended, the
// overdue occurrences of the chosen currency in every month, and the
// occurrences of the chosen month and currency with their states on the day
// of today in Poland; and for the form of a new item, the categories it can
// plan with the labels their parts and plans use, and the accounts. This part
// reads the data; the view itself is in src/components/fixed-plan/.
//
// Render it inside a <Suspense> boundary: it reads the session, the query
// string, the clock and the database at request time.

import { io } from "next/cache";
import { z } from "zod";

import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { FixedItemsView } from "@/components/fixed-plan/fixed-items-view";
import { NoAccounts } from "@/components/no-accounts";
import { verifySession } from "@/lib/auth/dal";
import { plannableCategoryOptions } from "@/lib/budget/plan-rules";
import { listPlanLabels, mergeLabelSuggestions } from "@/lib/budget/queries";
import { listAccounts, listCategoryTree, listLabeledCategoryLabels } from "@/lib/catalog/queries";
import { dayInWarsaw } from "@/lib/dates/day";
import { getDb } from "@/lib/db/client";
import {
  listFixedItems,
  readNewestOverdueOccurrences,
  readMonthOccurrences,
} from "@/lib/fixed-plan/queries";
import { currentMonth, MonthSchema } from "@/lib/reporting/month";
import { listReportingCurrencies } from "@/lib/reporting/month-totals";

const DEFAULT_CURRENCY = "PLN";

// Each parameter is one value; a repeated key (an array), an empty or a
// malformed value falls back to its default.
const MonthParamSchema = MonthSchema.optional().catch(undefined);
const CurrencyParamSchema = z.string().min(1).optional().catch(undefined);

type SearchParams = PageProps<"/fixed-items">["searchParams"];

export function FixedItems({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section aria-label="Stałe pozycje planu">
      <FixedItemsContent searchParams={searchParams} />
    </section>
  );
}

async function FixedItemsContent({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  const params = await searchParams;
  const requestedMonth = MonthParamSchema.parse(params.month);
  const requestedCurrency = CurrencyParamSchema.parse(params.currency);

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

  const [lists, overdue, occurrences, accounts, tree, partLabels, planLabels] = await Promise.all([
    listFixedItems(db, { today }),
    readNewestOverdueOccurrences(db, { currency, today }),
    readMonthOccurrences(db, { month, currency, today, candidates: true }),
    listAccounts(db),
    listCategoryTree(db),
    listLabeledCategoryLabels(db),
    listPlanLabels(db),
  ]);

  return (
    <FixedItemsView
      month={month}
      currency={currency}
      currencies={currencies}
      overdue={overdue.occurrences}
      olderOverdue={overdue.older}
      occurrences={occurrences}
      lists={lists}
      form={{
        options: plannableCategoryOptions(tree, mergeLabelSuggestions(partLabels, planLabels)),
        accounts: accounts.map(({ id, name, currency: accountCurrency }) => ({
          id,
          name,
          currency: accountCurrency,
        })),
        today,
      }}
    />
  );
}
