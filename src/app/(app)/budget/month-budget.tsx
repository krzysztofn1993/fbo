// The budget of one month and currency: the items planned by hand and the
// occurrences of fixed items (their states on the day of today in Poland) with
// the execution of the month from the approved transactions of both views, the
// transactions of the month that are not approved, the opening balances of the
// accounts of both views on the first day, for the pool, and the category tree for
// the names and the order of the groups; for the editor of the plan, the
// categories an item can plan with the labels their parts and the items of
// budgets use, for a month without a plan the budget of the month before,
// which it can copy, and the execution of each category in the 12 months
// before, which its suggestions are worked out from (once; the shorter
// periods are worked out in the browser), and the parts of the page the
// browser remembers folded (the cookie of `src/lib/budget/folds.ts`), so the
// first render already shows them folded. This part reads the data; the view
// itself is in src/components/budget/.
//
// Render it inside a <Suspense> boundary: it reads the session, the cookies,
// the query string, the clock and the database at request time.

import { io } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";

import { BudgetView } from "@/components/budget/budget-view";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { NoAccounts } from "@/components/no-accounts";
import { verifySession } from "@/lib/auth/dal";
import { openingBalances } from "@/lib/balances/opening-balances";
import { BUDGET_FOLDS_COOKIE, parseBudgetFolds } from "@/lib/budget/folds";
import { readMonthBudget } from "@/lib/budget/month-budget";
import { plannableCategoryOptions } from "@/lib/budget/plan-rules";
import { listPlanLabels, mergeLabelSuggestions } from "@/lib/budget/queries";
import { categoryHistory } from "@/lib/budget/suggestion-history";
import { listCategoryTree, listLabeledCategoryLabels } from "@/lib/catalog/queries";
import { dayInWarsaw } from "@/lib/dates/day";
import { getDb } from "@/lib/db/client";
import { addMonths, currentMonth, MonthSchema } from "@/lib/reporting/month";
import {
  emptyMonthTotals,
  listReportingCurrencies,
  monthTotals,
} from "@/lib/reporting/month-totals";

const DEFAULT_CURRENCY = "PLN";

// Each parameter is one value; a repeated key (an array), an empty or a
// malformed value falls back to its default.
const MonthParamSchema = MonthSchema.optional().catch(undefined);
const CurrencyParamSchema = z.string().min(1).optional().catch(undefined);

type SearchParams = PageProps<"/budget">["searchParams"];

export function MonthBudget({ searchParams }: { searchParams: SearchParams }) {
  // The page title names the page; the region keeps the budget findable
  // without a second visible heading.
  return (
    <section aria-label="Budżet miesiąca">
      <MonthBudgetContent searchParams={searchParams} />
    </section>
  );
}

async function MonthBudgetContent({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();
  // Interface state written by the browser: checked entry by entry, and
  // nothing folded when malformed.
  const folded = parseBudgetFolds((await cookies()).get(BUDGET_FOLDS_COOKIE)?.value);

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

  // The budget is one for both views, so its execution and the transactions
  // that are not approved are counted in the view `all`.
  const view = "all";
  // The pool counts the opening balances of the accounts of both views too.
  const [budget, rows, tree, partLabels, planLabels, history, balances] = await Promise.all([
    readMonthBudget(db, { month, currency, today }),
    monthTotals(db, { month, currency, view }),
    listCategoryTree(db),
    listLabeledCategoryLabels(db),
    listPlanLabels(db),
    categoryHistory(db, { currency, month }),
    openingBalances(db, { month, currency, view }),
  ]);
  const totals = rows[0] ?? emptyMonthTotals(view, month, currency);

  // A month without a plan can copy the plan of the month before.
  const hasItems = budget.lines.some((line) => line.item !== null);
  const previousMonth = addMonths(month, -1);
  const previous = hasItems
    ? null
    : {
        month: previousMonth,
        budget: await readMonthBudget(db, { month: previousMonth, currency, today }),
      };

  return (
    <BudgetView
      month={month}
      currency={currency}
      currencies={currencies}
      budget={budget}
      tree={tree}
      pending={totals}
      balances={balances}
      editor={{
        options: plannableCategoryOptions(tree, mergeLabelSuggestions(partLabels, planLabels)),
        previous,
        history,
      }}
      folds={{ folded, remember: true }}
    />
  );
}
