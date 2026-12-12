import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { BudgetSkeleton } from "@/components/budget/budget-view";
import { BUDGET_POOL_ID } from "@/components/month-overview/month-plan";
import { ScrollToHash } from "@/components/scroll-to-hash";

import { MonthBudget } from "./month-budget";

export default function BudgetPage({ searchParams }: PageProps<"/budget">) {
  return (
    <>
      <PageHeader title="Budżet" />
      {/* A link to the "Pula" card arrives before the card streams in: this
          scrolls to it once it is there. */}
      <ScrollToHash id={BUDGET_POOL_ID} />
      {/* The budget reads the session, the query string, the clock and the data at request time. */}
      <Suspense fallback={<BudgetSkeleton />}>
        <MonthBudget searchParams={searchParams} />
      </Suspense>
    </>
  );
}
