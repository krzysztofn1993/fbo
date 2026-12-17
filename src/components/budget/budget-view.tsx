// The budget page of one month and currency: the selection form, a warning
// about the transactions of the month that are not approved (they count in no
// execution) with links to them, the pool of the month (`budget-pool.tsx`:
// the opening balances, the planned income and expense and what is left to
// share out), the plan entered by hand with its execution
// in the sections "Wpływy" and "Wydatki", the rows outside the plan, and the
// items to fix. A month without items says so and still shows its execution
// as outside the plan. With the data of the editor, the plan can be edited in
// place, or a month without one planned or copied from the month before
// (`budget-editor.tsx`), with suggestions from the execution of the months
// before. The pool, the suggestions card, the root category groups of the
// plan and, by one toggle above the plan, the lists of fixed occurrences under
// its rows fold, and the page remembers them (`budget-folds.tsx`): the folded
// parts come as a prop, read by the page from the cookie, and without it
// nothing is folded and nothing is written.
// Takes the data as props and reads nothing, so the kitchen sink can show it
// with made-up numbers.

import { CalendarClock, CircleHelp, ClipboardList, SearchCheck, TriangleAlert } from "lucide-react";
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
  expectedFixedText,
  noBudgetPlanText,
  unapprovedTransactionsNote,
  unapprovedTransactionsText,
} from "@/i18n/pl";
import type { OpeningBalancesSummary } from "@/lib/balances/opening-balances";
import { type BudgetSections, budgetSections } from "@/lib/budget/budget-groups";
import type { BudgetLine, MonthBudget } from "@/lib/budget/month-budget";
import { NEW_BUDGET_VERSION } from "@/lib/budget/plan-rules";
import { budgetPool } from "@/lib/budget/pool";
import type { BudgetFoldKey } from "@/lib/budget/folds";
import type { CategoryHistory } from "@/lib/budget/suggestion-history";
import { suggestionLineKey } from "@/lib/budget/suggestions";
import type { CategoryApprovalOption } from "@/lib/catalog/category-options";
import type { CategoryTreeRoot } from "@/lib/catalog/queries";
import { formatMonthName } from "@/lib/dates/format";
import { formatAmountInput } from "@/lib/money/parse";
import { type Month, monthBounds, monthLastDay } from "@/lib/reporting/month";
import type { MonthTotals } from "@/lib/reporting/month-totals";
import type { ClassificationState } from "@/lib/transactions/classification-state";
import { transactionsHref } from "@/lib/transactions/filters";

import {
  BudgetPlanArea,
  BudgetPlanAreaPreview,
  type BudgetPlanPreview,
  type PlanSeed,
} from "./budget-editor";
import { BudgetFoldsProvider, FixedListsToggle } from "./budget-folds";
import { BudgetSectionCard, BudgetToFix } from "./budget-lines";
import { BudgetPool } from "./budget-pool";
import type { OpeningBalancePreviews } from "./opening-balance-form";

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
  /**
   * The opening balances of the accounts of the currency on the first day of
   * the month in the view `all` (`openingBalances`), for the pool.
   */
  balances: OpeningBalancesSummary;
  /** What the editor of the plan needs; without it the plan is read only. */
  editor?: BudgetEditorInput;
  /**
   * Made-up states of the balance forms of the pool, for the kitchen sink:
   * with them (even none) no form submits. The page never passes them.
   * Every sample of the kitchen sink must pass them (`{}` without a state):
   * without them the pool renders live forms bound to the real Server Actions
   * and a second anchor `pula` on the page.
   */
  balancePreviews?: OpeningBalancePreviews;
  /**
   * The parts folded to start with (from the cookie of the page, or made up
   * in the kitchen sink), and whether a toggle remembers its choice in the
   * cookie. Without it nothing is folded and nothing is written.
   */
  folds?: { folded: readonly BudgetFoldKey[]; remember: boolean };
};

/** What the page gives the editor of the plan besides the budget of the month. */
export type BudgetEditorInput = {
  /** The categories an item can plan (`plannableCategoryOptions`), with their labels. */
  options: readonly CategoryApprovalOption[];
  /** The month before with its budget, read when this month has no plan, for a copy. */
  previous: { month: Month; budget: MonthBudget } | null;
  /** The execution of the 12 months before, for the suggestions (`categoryHistory`). */
  history: CategoryHistory;
  /** A made-up state for the kitchen sink, which never saves. */
  preview?: BudgetPlanPreview;
};

/**
 * The items of a month as the editor starts from them: income and expense in
 * the order of the page, then the items to fix with their reason.
 */
function planSeeds(sections: BudgetSections, currency: string): PlanSeed[] {
  const seed = (
    section: PlanSeed["section"],
    line: BudgetSections["toFix"][number]["line"],
  ): PlanSeed[] => {
    const { item } = line;
    if (item === null) {
      return [];
    }
    return [
      {
        section,
        categoryId: line.categoryId,
        label: item.label ?? "",
        amount: formatAmountInput(item.plannedAmountMinor, currency),
        reportingClass: item.reportingClass,
        planningMethod: item.planningMethod,
        lookbackMonths: item.lookbackMonths,
        note: item.note ?? "",
      },
    ];
  };
  return [
    ...(["income", "expense"] as const).flatMap((side) =>
      sections[side].groups.flatMap((group) => group.rows.flatMap((row) => seed(side, row.line))),
    ),
    ...sections.toFix.flatMap((row) =>
      seed("toFix", row.line).map((planned) => ({
        ...planned,
        problem: { reason: row.problem, categoryPath: row.categoryPath },
      })),
    ),
  ];
}

/**
 * What the occurrences of fixed items plan in the month, by line of the
 * suggestions (`suggestionLineKey`): a category, and in a labeled category
 * each label, so a suggestion subtracts only the fixed items of its own line.
 */
function fixedByLine(lines: readonly BudgetLine[]): Map<string, bigint> {
  const fixed = new Map<string, bigint>();
  for (const line of lines) {
    if (line.plannedFixed !== 0n) {
      const key = suggestionLineKey(line.categoryId, line.labelKey);
      fixed.set(key, (fixed.get(key) ?? 0n) + line.plannedFixed);
    }
  }
  return fixed;
}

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

export function BudgetView({
  month,
  currency,
  currencies,
  budget,
  tree,
  pending,
  balances,
  editor,
  balancePreviews,
  folds,
}: BudgetViewData) {
  const sections = budgetSections(budget.lines, tree);
  // The occurrences of the month whose window is still open.
  const expected = budget.lines
    .flatMap((line) => line.fixedOccurrences)
    .filter((occurrence) => occurrence.status === "expected").length;
  const hasExecution = sections.income.groups.length > 0 || sections.expense.groups.length > 0;
  // Without a plan a side without execution has nothing to show.
  const shown = [sections.income, sections.expense].filter(
    (section) => sections.hasPlan || section.groups.length > 0,
  );
  // The read-only plan, so the toggle of the fixed lists is not in the editor.
  const plan = (
    <>
      {sections.hasFixedPlan && (
        <div>
          <FixedListsToggle />
        </div>
      )}

      {!sections.hasPlan && <NoPlan month={month} hasExecution={hasExecution} />}

      {shown.map((section) => (
        <BudgetSectionCard
          key={section.side}
          section={section}
          currency={currency}
          showFixed={sections.hasFixedPlan}
        />
      ))}

      <BudgetToFix rows={sections.toFix} currency={currency} />
    </>
  );
  // The pool of the plan saved; the editor works out the one of its draft.
  const pool = (
    <BudgetPool
      pool={budgetPool({ balances, lines: budget.lines })}
      rows={balances.accounts}
      month={month}
      currency={currency}
      previews={balancePreviews}
    />
  );
  let planArea = (
    <>
      {pool}
      {plan}
    </>
  );
  if (editor !== undefined) {
    const data = {
      month,
      currency,
      balances,
      version: budget.budget?.version ?? NEW_BUDGET_VERSION,
      options: editor.options,
      seeds: planSeeds(sections, currency),
      fixed: { income: sections.income.plannedFixed, expense: sections.expense.plannedFixed },
      copy:
        editor.previous === null
          ? null
          : {
              month: editor.previous.month,
              seeds: planSeeds(budgetSections(editor.previous.budget.lines, tree), currency),
            },
      suggestions: { history: editor.history, fixed: fixedByLine(budget.lines) },
    };
    planArea =
      editor.preview === undefined ? (
        <BudgetPlanArea data={data} hasPlan={sections.hasManualPlan} pool={pool}>
          {plan}
        </BudgetPlanArea>
      ) : (
        <BudgetPlanAreaPreview
          data={data}
          hasPlan={sections.hasManualPlan}
          pool={pool}
          preview={editor.preview}
          // A sample never renders a live form, even one without previews of its own.
          balancePreviews={balancePreviews ?? {}}
        >
          {plan}
        </BudgetPlanAreaPreview>
      );
  }
  return (
    <BudgetFoldsProvider folded={folds?.folded ?? []} remember={folds?.remember ?? false}>
      <div className="flex flex-col gap-6">
        <SelectionForm action="/budget" month={month} currency={currency} currencies={currencies} />

        <div className="flex flex-col gap-1">
          <h2 className="font-heading text-lg font-medium first-letter:uppercase">
            {formatMonthName(month)}, {currency}
          </h2>
          <p className="text-sm text-muted-foreground">{budgetTexts.executionNote}</p>
          {sections.hasFixedPlan && (
            <p className="text-sm text-muted-foreground">{budgetTexts.fixedNote}</p>
          )}
        </div>

        {expected > 0 && (
          <div>
            <Button variant="outline" asChild>
              <Link href={`/fixed-items?${new URLSearchParams({ month, currency }).toString()}`}>
                <CalendarClock aria-hidden="true" data-icon="inline-start" />
                {expectedFixedText(expected)}
              </Link>
            </Button>
          </div>
        )}

        <PendingWarning month={month} currency={currency} pending={pending} />

        {planArea}
      </div>
    </BudgetFoldsProvider>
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
      <Skeleton className="h-48" />
      <Skeleton className="h-56" />
      <Skeleton className="h-96" />
    </div>
  );
}
