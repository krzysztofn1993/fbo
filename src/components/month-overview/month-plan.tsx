// The section "Plan miesiąca" of the month overview: the plan of the budget
// next to its execution, income and expense apart, each root category with a
// bar of its progress in the colour of its band (below 85%, from 85% to 100%,
// beyond 100% of the plan) and its share as a number, a root without a plan
// as "poza planem" without a bar, and in a view other than "Łącznie" the note
// that the plan is shared by the whole household. Takes the data as props and
// reads nothing, so the kitchen sink can show it with made-up numbers.

import { Info, TriangleAlert } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";

import { Amount } from "@/components/amount";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Term, TermBadge } from "@/components/ui/term";
import { budgetSectionNames, budgetTexts, monthPlanTexts } from "@/i18n/pl";
import type { BudgetSide } from "@/lib/budget/budget-groups";
import type { MonthPlanOverview, PlanBand, PlanOverviewRoot } from "@/lib/budget/plan-overview";
import type { Month } from "@/lib/reporting/month";

import { formatBps } from "./format-bps";

const TITLE_ID = "plan-miesiaca-title";

/** The budget page of the month and currency. */
export function budgetHref(month: Month, currency: string): string {
  return `/budget?${new URLSearchParams({ month, currency }).toString()}`;
}

/** The anchor of the card "Pula" of the budget page, where the opening balances are edited. */
export const BUDGET_POOL_ID = "pula";

/** The card "Pula" of the budget page of the month and currency. */
export function budgetPoolHref(month: Month, currency: string): string {
  return `${budgetHref(month, currency)}#${BUDGET_POOL_ID}`;
}

/** The fixed items page of the month and currency. */
export function fixedItemsHref(month: Month, currency: string): string {
  return `/fixed-items?${new URLSearchParams({ month, currency }).toString()}`;
}

// The fill of an expense bar says its band; income beyond its plan is no
// problem, so its bars keep the income colour.
const EXPENSE_BAND_FILL: Record<Exclude<PlanBand, "unplanned">, string> = {
  within: "bg-plan-within",
  near: "bg-plan-near",
  over: "bg-plan-over",
};

/** An amount in the text colour: the side says what it is. */
function PlainAmount({ amountMinor, currency }: { amountMinor: bigint; currency: string }) {
  return <Amount amountMinor={amountMinor} currency={currency} className="text-foreground" />;
}

function RootRow({ root, currency }: { root: PlanOverviewRoot; currency: string }) {
  const { band, ratioBps } = root;
  const unplanned = band === "unplanned" || ratioBps === null;
  const overrun = root.kind === "expense" && band === "over";
  return (
    <li className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="fbo-label font-medium">{root.name}</span>
        <span className="text-sm text-muted-foreground">
          <PlainAmount amountMinor={root.executed} currency={currency} />
          {!unplanned && (
            <>
              {" "}
              {monthPlanTexts.ofPlan}{" "}
              <PlainAmount amountMinor={root.planned} currency={currency} />
            </>
          )}
        </span>
      </div>
      {band === "unplanned" || ratioBps === null ? (
        <TermBadge term="outsidePlan" variant="secondary">
          {budgetTexts.outsidePlan}
        </TermBadge>
      ) : (
        <div className="flex items-center gap-3">
          <Progress
            value={Math.min(100, Math.max(0, ratioBps / 100))}
            aria-label={monthPlanTexts.progressName(root.name)}
            aria-valuetext={formatBps(ratioBps)}
            className="h-2 bg-secondary"
            indicatorClassName={root.kind === "income" ? "bg-income" : EXPENSE_BAND_FILL[band]}
          />
          <span className="fbo-number w-20 shrink-0 text-right text-sm">
            {formatBps(ratioBps)}
          </span>
        </div>
      )}
      {overrun && (
        <TermBadge term="overrun" variant="warning">
          <TriangleAlert aria-hidden="true" />
          {budgetTexts.overrun} {monthPlanTexts.overrunBy}{" "}
          <Amount
            amountMinor={root.executed - root.planned}
            currency={currency}
            className="text-inherit"
          />
        </TermBadge>
      )}
    </li>
  );
}

/** One side of the plan: what it plans and executed in all, then its root categories. */
function PlanSide({
  side,
  planned,
  executed,
  roots,
  currency,
}: {
  side: BudgetSide;
  planned: bigint;
  executed: bigint;
  roots: readonly PlanOverviewRoot[];
  currency: string;
}) {
  const titleId = `plan-miesiaca-${side}`;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b pb-2">
        <h3 id={titleId} className="font-heading font-medium">
          {budgetSectionNames[side]}
        </h3>
        <span className="text-sm text-muted-foreground">
          <Term term="budgetExecution">{budgetTexts.executed}</Term>{" "}
          <PlainAmount amountMinor={executed} currency={currency} />{" "}
          {monthPlanTexts.ofPlan} <PlainAmount amountMinor={planned} currency={currency} />
        </span>
      </div>
      {roots.length === 0 ? (
        <p className="text-sm text-muted-foreground">{monthPlanTexts.noRows}</p>
      ) : (
        <ul aria-label={budgetSectionNames[side]} className="flex flex-col divide-y">
          {roots.map((root) => (
            <RootRow key={root.rootCategoryId} root={root} currency={currency} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function MonthPlan({
  plan,
  month,
  currency,
}: {
  plan: MonthPlanOverview;
  month: Month;
  currency: string;
}) {
  const sides = (["income", "expense"] as const).map((side) => ({
    side,
    planned: side === "income" ? plan.plannedIncome : plan.plannedExpense,
    executed: side === "income" ? plan.executedIncome : plan.executedExpense,
    roots: plan.roots.filter((root) => root.kind === side),
  }));
  return (
    <Card role="region" aria-labelledby={TITLE_ID}>
      <CardHeader>
        <CardTitle>
          <h2 id={TITLE_ID}>
            <Term term="monthPlan">{monthPlanTexts.title}</Term>
          </h2>
        </CardTitle>
        <CardDescription className={cn(plan.sharedPlanNote && "flex items-start gap-2")}>
          {plan.sharedPlanNote ? (
            <>
              <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>{monthPlanTexts.sharedPlanNote}</span>
            </>
          ) : (
            monthPlanTexts.description
          )}
        </CardDescription>
        <CardAction>
          <Button variant="outline" asChild>
            <Link href={budgetHref(month, currency)}>{monthPlanTexts.openBudget}</Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {plan.hasPlan ? (
          <div className="grid gap-6 lg:grid-cols-2">
            {sides.map((side) => (
              <PlanSide key={side.side} {...side} currency={currency} />
            ))}
          </div>
        ) : (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Info aria-hidden="true" className="size-4 shrink-0" />
            <span>{monthPlanTexts.noPlan}</span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}
