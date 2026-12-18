import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { FixedItemsSkeleton } from "@/components/fixed-plan/fixed-items-view";
import { fixedItemTexts } from "@/i18n/pl";

import { FixedItems } from "./fixed-items";

export default function FixedItemsPage({ searchParams }: PageProps<"/fixed-items">) {
  return (
    <>
      <PageHeader
        title={fixedItemTexts.pageTitle}
        titleTerm="fixedItems"
        description={fixedItemTexts.pageDescription}
      />
      {/* The items read the session, the query string, the clock and the data at request time. */}
      <Suspense fallback={<FixedItemsSkeleton />}>
        <FixedItems searchParams={searchParams} />
      </Suspense>
    </>
  );
}
