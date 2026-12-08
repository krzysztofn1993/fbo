// The budget page of one month and currency: the selection form, a warning
// about the transactions of the month that are not approved (they count in no
// execution) with links to them, the plan entered by hand with its execution
// in the sections "Wpływy" and "Wydatki", the rows outside the plan, and the
// items to fix. A month without items says so and still shows its execution
// as outside the plan. Takes the data as props and reads nothing, so the
// kitchen sink can show it with made-up numbers.

import { CircleHelp, ClipboardList, SearchCheck, TriangleAlert } from "lucide-react";
import Link from "next/link";

import { Amount } from "@/components/amount";
import { SelectionForm } from "@/components/selection-form";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import {
  budgetTexts,
  noBudgetPlanText,
  unapprovedTransactionsNote,
  unapprovedTransactionsText,
} from "@/i18n/pl";
import { budgetSections } from "@/lib/budget/budget-groups";
import type { MonthBudget } from "@/lib/budget/month-budget";
import type { CategoryTreeRoot } from "@/lib/catalog/queries";
import { formatMonthName } from "@/lib/dates/format";
import { type Month, monthBounds, monthLastDay } from "@/lib/reporting/month";
import type { MonthTotals } from "@/lib/reporting/month-totals";
import type { ClassificationState } from "@/lib/transactions/classification-state";
import { transactionsHref } from "@/lib/transactions/filters";

import { BudgetSectionCard, BudgetToFix } from "./budget-lines";

/** The transactions of the month that are not approved, from the month totals of the view `all`. */
export type BudgetPending = Pick<
  MonthTotals,
  "needsReviewCount" | "unclassifiedCount" | "pendingAmountMinor"
>;

export type BudgetViewData = {
  month: Month;
  currency: string;
  /** The currencies of the accounts, offered in the form; `currency` is one of them. */
  currencies: readonly string[];
  budget: MonthBudget;
  /** The category tree, for the names and the order of the groups. */
  tree: readonly CategoryTreeRoot[];
  pending: BudgetPending;
};

/**
 * The list of the month in the currency, both views together, in one state.
 * The list counts with the same rules as the month totals, so it shows as
 * many transactions as the warning says.
 */
function pendingListHref(month: Month, currency: string, state: ClassificationState): string {
  return transactionsHref({
    from: monthBounds(month).from,
    to: monthLastDay(month),
    currency,
    scope: "all",
    state,
  });
}

function PendingWarning({
  month,
  currency,
  pending,
}: {
  month: Month;
  currency: string;
  pending: BudgetPending;
}) {
  const { needsReviewCount, unclassifiedCount, pendingAmountMinor } = pending;
  const count = needsReviewCount + unclassifiedCount;
  if (count === 0) {
    return null;
  }
  return (
    <Alert role="status">
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>
        {unapprovedTransactionsText(count)} (suma{" "}
        <Amount amountMinor={pendingAmountMinor} currency={currency} />)
      </AlertTitle>
      <AlertDescription>
        {unapprovedTransactionsNote(count)} Do przeglądu: {needsReviewCount}, niesklasyfikowane:{" "}
        {unclassifiedCount}.
      </AlertDescription>
      {/* Outside the description, which underlines its links: these are buttons. */}
      <div className="col-start-2 mt-3 flex flex-col gap-3 sm:flex-row">
        {needsReviewCount > 0 && (
          <Button variant="outline" asChild>
            <Link href={pendingListHref(month, currency, "needs_review")}>
              <SearchCheck aria-hidden="true" data-icon="inline-start" />
              Pokaż do przeglądu
            </Link>
          </Button>
        )}
        {unclassifiedCount > 0 && (
          <Button variant="outline" asChild>
            <Link href={pendingListHref(month, currency, "unclassified")}>
              <CircleHelp aria-hidden="true" data-icon="inline-start" />
              Pokaż niesklasyfikowane
            </Link>
          </Button>
        )}
      </div>
    </Alert>
  );
}

/** A month without items: says so, and whether its execution follows outside the plan. */
function NoPlan({ month, hasExecution }: { month: Month; hasExecution: boolean }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ClipboardList aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{noBudgetPlanText(formatMonthName(month))}</EmptyTitle>
        <EmptyDescription>
          {hasExecution ? budgetTexts.noPlanOutsideNote : budgetTexts.noPlanNoExecution}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function BudgetView({ month, currency, currencies, budget, tree, pending }: BudgetViewData) {
  const sections = budgetSections(budget.lines, tree);
  const hasExecution = sections.income.groups.length > 0 || sections.expense.groups.length > 0;
  // Without a plan a side without execution has nothing to show.
  const shown = [sections.income, sections.expense].filter(
    (section) => sections.hasPlan || section.groups.length > 0,
  );
  return (
    <div className="flex flex-col gap-6">
      <SelectionForm action="/budget" month={month} currency={currency} currencies={currencies} />

      <div className="flex flex-col gap-1">
        <h2 className="font-heading text-lg font-medium first-letter:uppercase">
          {formatMonthName(month)}, {currency}
        </h2>
        <p className="text-sm text-muted-foreground">{budgetTexts.executionNote}</p>
      </div>

      <PendingWarning month={month} currency={currency} pending={pending} />

      {!sections.hasPlan && <NoPlan month={month} hasExecution={hasExecution} />}

      {shown.map((section) => (
        <BudgetSectionCard key={section.side} section={section} currency={currency} />
      ))}

      <BudgetToFix rows={sections.toFix} currency={currency} />
    </div>
  );
}

/** The shape of the budget while it loads, so nothing jumps when it arrives. */
export function BudgetSkeleton() {
  return (
    <div aria-busy="true" aria-label="Ładowanie budżetu" className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="grid grid-cols-2 gap-3 sm:flex sm:items-end">
          <Skeleton className="col-span-2 h-11 sm:w-48 md:h-10" />
          <Skeleton className="h-11 sm:w-28 md:h-10" />
          <Skeleton className="h-11 sm:w-20 md:h-10" />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:flex">
          <Skeleton className="h-11 sm:w-48 md:h-10" />
          <Skeleton className="h-11 sm:w-48 md:h-10" />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-5 w-full max-w-xl" />
      </div>
      <Skeleton className="h-56" />
      <Skeleton className="h-96" />
    </div>
  );
}
