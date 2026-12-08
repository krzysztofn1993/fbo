import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { BudgetSkeleton } from "@/components/budget/budget-view";

import { MonthBudget } from "./month-budget";

export default function BudgetPage({ searchParams }: PageProps<"/budget">) {
  return (
    <>
      <PageHeader title="Budżet" />
      {/* The budget reads the session, the query string, the clock and the data at request time. */}
      <Suspense fallback={<BudgetSkeleton />}>
        <MonthBudget searchParams={searchParams} />
      </Suspense>
    </>
  );
}
