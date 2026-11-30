import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { Skeleton } from "@/components/ui/skeleton";

import { MonthOverview } from "./month-overview";

// The sections, the signed-in user and sign-out are in the app shell.
export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <>
      <PageHeader title="Pulpit miesiąca" />
      {/* The overview reads the session, the query string, the clock and the data at request time. */}
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <MonthOverview searchParams={searchParams} />
      </Suspense>
    </>
  );
}
