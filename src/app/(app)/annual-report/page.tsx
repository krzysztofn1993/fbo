import { Suspense } from "react";

import { AnnualReportSkeleton } from "@/components/annual-report/annual-report";
import { PageHeader } from "@/components/app-shell/page-header";

import { AnnualReport } from "./annual-report";

export default function AnnualReportPage({ searchParams }: PageProps<"/annual-report">) {
  return (
    <>
      <PageHeader title="Raport roczny" />
      {/* The report reads the session, the query string, the clock and the data at request time. */}
      <Suspense fallback={<AnnualReportSkeleton />}>
        <AnnualReport searchParams={searchParams} />
      </Suspense>
    </>
  );
}
