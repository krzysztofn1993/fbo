import { io } from "next/cache";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { FixedItemView } from "@/components/fixed-plan/fixed-item-view";
import { FixedItemSkeleton } from "@/components/fixed-plan/fixed-item-details";
import { fixedItemTexts } from "@/i18n/pl";
import { verifySession } from "@/lib/auth/dal";
import { plannableCategoryOptions } from "@/lib/budget/plan-rules";
import { listPlanLabels, mergeLabelSuggestions } from "@/lib/budget/queries";
import { listAccounts, listCategoryTree, listLabeledCategoryLabels } from "@/lib/catalog/queries";
import { dayInWarsaw } from "@/lib/dates/day";
import { getDb } from "@/lib/db/client";
import { readFixedItem, readItemOccurrences } from "@/lib/fixed-plan/queries";
import { FixedPlanItemIdSchema } from "@/lib/ids";

// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/fixed-items/[id]">["params"];

export default function FixedItemPage({ params }: PageProps<"/fixed-items/[id]">) {
  return (
    <>
      <PageHeader
        title={fixedItemTexts.itemTitle}
        titleTerm="fixedItems"
        back={{ href: "/fixed-items", label: fixedItemTexts.backToList }}
      />
      {/* The session, the ID, the clock and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<FixedItemSkeleton />}>
        <FixedItem params={params} />
      </Suspense>
    </>
  );
}

async function FixedItem({ params }: { params: Params }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;
  // A malformed ID and an unknown one end in the same place: not-found.tsx.
  const id = FixedPlanItemIdSchema.safeParse((await params).id);
  if (!id.success) {
    notFound();
  }
  const [item, accounts, tree, partLabels, planLabels] = await Promise.all([
    readFixedItem(db, id.data),
    listAccounts(db),
    listCategoryTree(db),
    listLabeledCategoryLabels(db),
    listPlanLabels(db),
  ]);
  if (item === null) {
    notFound();
  }
  // The clock is read at request time only, after this suspension point.
  await io();
  const today = dayInWarsaw(new Date());
  const occurrences = await readItemOccurrences(db, { itemId: item.id, today });
  return (
    <FixedItemView
      item={item}
      occurrences={occurrences}
      today={today}
      options={plannableCategoryOptions(tree, mergeLabelSuggestions(partLabels, planLabels))}
      accounts={accounts.map(({ id: accountId, name, currency }) => ({
        id: accountId,
        name,
        currency,
      }))}
    />
  );
}
