// The month overview of the home page: the selection form, the month totals as
// cards (the income with its share of refunds), the plan of the budget next
// to its execution (`month-plan.tsx`), the opening balances of the
// accounts, how complete the classification is, and what needs attention,
// each item with a link to the transaction list
// filtered to the same selection (also the suggestions of categories waiting
// for a decision), to the budget or the fixed items of the month (no budget,
// its largest overruns, fixed items overdue or still expected), to the rules
// to fix, or to the pool of the budget, where a missing opening balance is
// entered and a difference between a stored and a computed balance decided.
// Takes the data as props and reads nothing, so the kitchen sink can show it
// with made-up numbers.

import {
  CalendarClock,
  CalendarDays,
  CalendarX,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  Info,
  Landmark,
  Lightbulb,
  PiggyBank,
  Scale,
  type LucideIcon,
  SearchCheck,
  TrendingUp,
  TriangleAlert,
  Undo2,
  Unplug,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { Amount } from "@/components/amount";
import { SelectionForm } from "@/components/selection-form";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Term } from "@/components/ui/term";
import {
  accountCountName,
  attentionFilterNames,
  balanceAttentionTexts,
  bankAttentionTexts,
  classificationStateFilterNames,
  expectedFixedShortText,
  monthMetricNames,
  monthOverviewTexts,
  monthPlanTexts,
  overdueFixedText,
  reportingViewNames,
  suggestionAttentionTexts,
} from "@/i18n/pl";
import { isUnresolved, type OpeningBalancesSummary } from "@/lib/balances/opening-balances";
import { type BankAttention, CONSENT_WARNING_DAYS } from "@/lib/banking/attention";
import type { MonthPlanOverview } from "@/lib/budget/plan-overview";
import { formatMonthName } from "@/lib/dates/format";
import { type Month, monthBounds, monthLastDay } from "@/lib/reporting/month";
import type { MonthTotals, ReportingView } from "@/lib/reporting/month-totals";
import { type TransactionFilters, transactionsHref } from "@/lib/transactions/filters";

import { formatBps } from "./format-bps";
import { budgetHref, budgetPoolHref, fixedItemsHref, MonthPlan } from "./month-plan";
import { OpeningBalances } from "./opening-balances";

type Metric = keyof typeof monthMetricNames;

// The three amounts that answer "how did the month go", in large type; the
// parts of the expenses follow in smaller cards, in the order of the names.
// Each row fits as many cards as their minimum width allows, so an amount,
// which never wraps, keeps its full width whatever the sidebar leaves.
const LEAD_GRID = "grid gap-4 grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]";
const DETAIL_GRID = "grid gap-4 grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]";
const LEAD_METRICS = ["income", "expense", "net"] as const satisfies readonly Metric[];
const DETAIL_METRICS = (Object.keys(monthMetricNames) as Metric[]).filter(
  (metric) => !(LEAD_METRICS as readonly Metric[]).includes(metric),
);

export { formatBps };

export type MonthOverviewData = {
  month: Month;
  currency: string;
  view: ReportingView;
  /** The currencies of the accounts, offered in the form; `currency` is one of them. */
  currencies: readonly string[];
  totals: MonthTotals;
  /** The transactions of the selection in a possible duplicate pair. */
  duplicateTransactions: number;
  /** The transactions of the selection with a positive part in an expense category. */
  refundCandidates: number;
  openingBalances: OpeningBalancesSummary;
  /** What of the connections to banks needs attention, whatever the month. */
  bank: BankAttention;
  /** The plan of the budget of the month next to its execution in the view. */
  plan: MonthPlanOverview;
  /** The transactions of the selection with a current pending suggestion of a category. */
  pendingSuggestions: number;
  /** The rules not deleted whose target no longer fits their category, whatever the month. */
  ruleProblems: number;
};

/**
 * One amount as a flat card: the label at the top, the amount under it. A
 * smaller card puts the amount at the bottom, so the amounts of a row share a
 * baseline however their labels wrap; a lead card, whose label never wraps,
 * keeps it under the label, so the line of refunds under the income leaves it
 * in line with the others. Totals are shown in the text colour, as their label
 * says what they count; only the result keeps the colour of its sign.
 */
function MetricCard({
  metric,
  totals,
  lead = false,
}: {
  metric: Metric;
  totals: MonthTotals;
  lead?: boolean;
}) {
  return (
    <Card
      size={lead ? "default" : "sm"}
      className={cn(lead ? "justify-start px-5" : "justify-between px-3")}
    >
      <dt className="fbo-label font-medium text-muted-foreground">
        <Term term={`metric.${metric}`}>{monthMetricNames[metric]}</Term>
      </dt>
      <dd>
        <Amount
          amountMinor={totals[metric]}
          currency={totals.currency}
          className={cn(
            "font-semibold",
            lead ? "text-amount-lead" : "text-lg",
            metric !== "net" && "text-foreground",
          )}
        />
      </dd>
      {metric === "income" && (
        // Close under the amount it is a share of, not a card gap away.
        <dd className="-mt-3 text-sm text-muted-foreground">
          <Term term="metric.incomeRefunds">{monthOverviewTexts.incomeRefunds}</Term>:{" "}
          <Amount amountMinor={totals.incomeRefunds} currency={totals.currency} />
        </dd>
      )}
    </Card>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <CardTitle>
      <h2>{children}</h2>
    </CardTitle>
  );
}

function Completeness({ totals }: { totals: MonthTotals }) {
  const percent = formatBps(totals.approvedBps);
  return (
    <Card>
      <CardHeader>
        <SectionTitle>
          <Term term="classificationCompleteness">{monthOverviewTexts.completenessTitle}</Term>
        </SectionTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-4">
          <p>
            <Term term="classificationState.approved">
              {classificationStateFilterNames.approved}
            </Term>
            : <span className="tabular-nums">{totals.approvedCount}</span> z{" "}
            <span className="tabular-nums">{totals.transactionCount}</span>
          </p>
          <p className="fbo-number text-amount-lead font-semibold">
            {percent}
          </p>
        </div>
        <Progress
          value={totals.approvedBps / 100}
          aria-label={monthOverviewTexts.completenessTitle}
          aria-valuetext={percent}
          className="h-2 bg-secondary"
        />
        <ul className="flex flex-wrap gap-x-6 gap-y-2 text-muted-foreground">
          <li className="flex items-center gap-2">
            <SearchCheck aria-hidden="true" className="size-4" />
            <span>
              <Term term="classificationState.needs_review">
                {classificationStateFilterNames.needs_review}
              </Term>
              : {totals.needsReviewCount}
            </span>
          </li>
          <li className="flex items-center gap-2">
            <CircleHelp aria-hidden="true" className="size-4" />
            <span>
              <Term term="classificationState.unclassified">
                {classificationStateFilterNames.unclassified}
              </Term>
              : {totals.unclassifiedCount}
            </span>
          </li>
        </ul>
      </CardContent>
    </Card>
  );
}

/**
 * An item of "Wymaga uwagi": its text, and under it a link to what it counts.
 * A term goes in the text only, never in the link.
 */
function AttentionItem({
  icon: Icon,
  children,
  href,
  linkName,
}: {
  icon: LucideIcon;
  children: ReactNode;
  href: string;
  linkName: string;
}) {
  return (
    // The link always sits under the text, so every item has the same shape
    // whatever the width of the card and the length of the link name.
    <li className="grid grid-cols-[auto_1fr] items-center gap-3 py-3 first:pt-0 last:pb-0">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-warning text-warning-foreground">
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <span className="min-w-0">{children}</span>
      {/* Full width on a phone, and the name wraps when it is still longer than the card. */}
      <Button
        variant="outline"
        className="col-start-2 h-auto min-h-11 w-full justify-self-start py-2 text-center whitespace-normal sm:w-fit md:h-auto md:min-h-10"
        asChild
      >
        <Link href={href}>{linkName}</Link>
      </Button>
    </li>
  );
}

/**
 * The list of the selection: the month as an inclusive date range, the
 * currency and the view, plus `filter`. The list counts these with the same
 * rules as the overview, so it shows as many transactions as the item says.
 */
function selectionListHref(
  { month, currency, view }: Pick<MonthOverviewData, "month" | "currency" | "view">,
  filter: Pick<TransactionFilters, "state" | "duplicates" | "attention" | "suggestion">,
): string {
  return transactionsHref({
    from: monthBounds(month).from,
    to: monthLastDay(month),
    currency,
    scope: view,
    ...filter,
  });
}

function Attention(data: MonthOverviewData) {
  const {
    month,
    currency,
    totals,
    duplicateTransactions,
    refundCandidates,
    openingBalances,
    bank,
    plan,
    pendingSuggestions,
    ruleProblems,
  } = data;
  const differences = openingBalances.accounts.filter(isUnresolved);
  const nothing =
    plan.hasPlan &&
    plan.topOverruns.length === 0 &&
    plan.overdueFixed === 0 &&
    plan.expectedFixed === 0 &&
    bank.heldRecords === 0 &&
    bank.expiringConsents === 0 &&
    bank.reconnectRequired === 0 &&
    totals.needsReviewCount === 0 &&
    totals.unclassifiedCount === 0 &&
    duplicateTransactions === 0 &&
    refundCandidates === 0 &&
    pendingSuggestions === 0 &&
    ruleProblems === 0 &&
    openingBalances.missingCount === 0 &&
    differences.length === 0;
  return (
    <Card>
      <CardHeader>
        <SectionTitle>
          <Term term="attentionSection">{monthOverviewTexts.attentionTitle}</Term>
        </SectionTitle>
      </CardHeader>
      <CardContent>
        {nothing ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <CircleCheck aria-hidden="true" className="size-4" />
            <span>Nic nie wymaga uwagi.</span>
          </p>
        ) : (
          <ul className="flex flex-col divide-y">
            {bank.heldRecords > 0 && (
              <AttentionItem
                icon={Landmark}
                href="/bank-connections"
                linkName={bankAttentionTexts.link}
              >
                <Term term="heldRecords">{bankAttentionTexts.heldRecords}</Term>: {bank.heldRecords}
              </AttentionItem>
            )}
            {bank.reconnectRequired > 0 && (
              <AttentionItem
                icon={Unplug}
                href="/bank-connections"
                linkName={bankAttentionTexts.link}
              >
                <Term term="bankConnectionStatus.reconnect_required">
                  {bankAttentionTexts.reconnectRequired}
                </Term>
                : {bank.reconnectRequired}
              </AttentionItem>
            )}
            {bank.expiringConsents > 0 && (
              <AttentionItem
                icon={CalendarClock}
                href="/bank-connections"
                linkName={bankAttentionTexts.link}
              >
                {bankAttentionTexts.expiringConsents(CONSENT_WARNING_DAYS)}:{" "}
                {bank.expiringConsents}
              </AttentionItem>
            )}
            {totals.needsReviewCount > 0 && (
              <AttentionItem
                icon={SearchCheck}
                href={selectionListHref(data, { state: "needs_review" })}
                linkName="Pokaż do przeglądu"
              >
                Transakcje do przeglądu: {totals.needsReviewCount}
              </AttentionItem>
            )}
            {totals.unclassifiedCount > 0 && (
              <AttentionItem
                icon={CircleHelp}
                href={selectionListHref(data, { state: "unclassified" })}
                linkName="Pokaż niesklasyfikowane"
              >
                Transakcje niesklasyfikowane: {totals.unclassifiedCount}
              </AttentionItem>
            )}
            {pendingSuggestions > 0 && (
              <AttentionItem
                icon={Lightbulb}
                href={selectionListHref(data, { suggestion: "pending" })}
                linkName={suggestionAttentionTexts.pendingLink}
              >
                <Term term="categorySuggestionPending">{suggestionAttentionTexts.pending}</Term>:{" "}
                {pendingSuggestions}
              </AttentionItem>
            )}
            {ruleProblems > 0 && (
              <AttentionItem
                icon={Wrench}
                href="/rules?problem=1"
                linkName={suggestionAttentionTexts.ruleProblemsLink}
              >
                <Term term="ruleToFix">{suggestionAttentionTexts.ruleProblems}</Term>: {ruleProblems}
              </AttentionItem>
            )}
            {duplicateTransactions > 0 && (
              <AttentionItem
                icon={TriangleAlert}
                href={selectionListHref(data, { duplicates: true })}
                linkName="Pokaż możliwe duplikaty"
              >
                Transakcje z możliwym duplikatem: {duplicateTransactions}
              </AttentionItem>
            )}
            {refundCandidates > 0 && (
              <AttentionItem
                icon={Undo2}
                href={selectionListHref(data, { attention: "income-in-expense" })}
                linkName="Pokaż wpływy w kategoriach wydatku"
              >
                <Term term="refundCandidates">{attentionFilterNames["income-in-expense"]}</Term>:{" "}
                {refundCandidates}
              </AttentionItem>
            )}
            {openingBalances.missingCount > 0 && (
              <AttentionItem
                icon={CircleDashed}
                href={budgetPoolHref(month, currency)}
                linkName={balanceAttentionTexts.enterInBudget}
              >
                {balanceAttentionTexts.missing}: {accountCountName(openingBalances.missingCount)}
              </AttentionItem>
            )}
            {!plan.hasPlan && (
              <AttentionItem
                icon={PiggyBank}
                href={budgetHref(month, currency)}
                linkName={monthPlanTexts.planBudget}
              >
                {monthPlanTexts.noBudget}
              </AttentionItem>
            )}
            {plan.topOverruns.length > 0 && (
              <AttentionItem
                icon={TrendingUp}
                href={budgetHref(month, currency)}
                linkName={monthPlanTexts.showBudget}
              >
                <Term term="topOverruns">{monthPlanTexts.topOverruns}</Term>:{" "}
                {plan.topOverruns.map((overrun, index) => (
                  <Fragment key={overrun.rootCategoryId}>
                    {index > 0 && ", "}
                    <span className="fbo-label">{overrun.name}</span>{" "}
                    {monthPlanTexts.overrunBy}{" "}
                    <Amount
                      amountMinor={overrun.overBy}
                      currency={currency}
                      className="text-foreground"
                    />
                  </Fragment>
                ))}
              </AttentionItem>
            )}
            {plan.overdueFixed > 0 && (
              <AttentionItem
                icon={CalendarX}
                href={fixedItemsHref(month, currency)}
                linkName={monthPlanTexts.showOverdue}
              >
                <Term term="occurrenceStatus.overdue">{overdueFixedText(plan.overdueFixed)}</Term>
              </AttentionItem>
            )}
            {plan.expectedFixed > 0 && (
              <AttentionItem
                icon={CalendarDays}
                href={fixedItemsHref(month, currency)}
                linkName={monthPlanTexts.showExpected}
              >
                <Term term="occurrenceStatus.expected">
                  {expectedFixedShortText(plan.expectedFixed)}
                </Term>
              </AttentionItem>
            )}
            {differences.map((row) => {
              if (row.computed === null || row.amountMinor === null) {
                return null;
              }
              return (
                <AttentionItem
                  key={row.accountId}
                  icon={Scale}
                  href={budgetPoolHref(month, currency)}
                  linkName={balanceAttentionTexts.decideInBudget(row.accountName)}
                >
                  <span className="fbo-label">{row.accountName}</span>:{" "}
                  {balanceAttentionTexts.stored}{" "}
                  <Amount amountMinor={row.amountMinor} currency={currency} />,{" "}
                  {balanceAttentionTexts.computed}{" "}
                  <Amount amountMinor={row.computed.amountMinor} currency={currency} />
                </AttentionItem>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function MonthOverviewView(data: MonthOverviewData) {
  const { month, currency, view, totals, openingBalances, plan } = data;
  return (
    <div className="flex flex-col gap-6">
      <SelectionForm
        action="/"
        month={month}
        currency={currency}
        currencies={data.currencies}
        view={view}
      />

      <div className="flex flex-col gap-4">
        <h2 className="font-heading text-lg font-medium first-letter:uppercase">
          {formatMonthName(month)}, {currency}, {reportingViewNames[view]}
        </h2>

        {totals.transactionCount === 0 && (
          <Alert role="status">
            <Info aria-hidden="true" />
            <AlertTitle>W tym miesiącu nie ma transakcji w tej walucie i ujęciu.</AlertTitle>
          </Alert>
        )}

        <dl className={LEAD_GRID}>
          {LEAD_METRICS.map((metric) => (
            <MetricCard key={metric} metric={metric} totals={totals} lead />
          ))}
        </dl>
        <dl className={DETAIL_GRID}>
          {DETAIL_METRICS.map((metric) => (
            <MetricCard key={metric} metric={metric} totals={totals} />
          ))}
        </dl>
      </div>

      <MonthPlan plan={plan} month={month} currency={currency} />

      <OpeningBalances summary={openingBalances} month={month} currency={currency} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Completeness totals={totals} />
        <Attention {...data} />
      </div>
    </div>
  );
}

/** The shape of the overview while it loads, so nothing jumps when it arrives. */
export function MonthOverviewSkeleton() {
  return (
    <div aria-busy="true" aria-label="Ładowanie pulpitu" className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="grid grid-cols-2 gap-3 sm:flex sm:items-end">
          <Skeleton className="col-span-2 h-11 sm:w-48 md:h-10" />
          <Skeleton className="h-11 sm:w-28 md:h-10" />
          <Skeleton className="h-11 sm:w-36 md:h-10" />
          <Skeleton className="col-span-2 h-11 sm:w-20 md:h-10" />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:flex">
          <Skeleton className="h-11 sm:w-48 md:h-10" />
          <Skeleton className="h-11 sm:w-48 md:h-10" />
        </div>
      </div>
      <div className="flex flex-col gap-4">
        <Skeleton className="h-7 w-64" />
        <div className={LEAD_GRID}>
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} className="h-28" />
          ))}
        </div>
        <div className={DETAIL_GRID}>
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-24" />
          ))}
        </div>
      </div>
      <Skeleton className="h-80" />
      <Skeleton className="h-72" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-48" />
        <Skeleton className="h-48" />
      </div>
    </div>
  );
}
