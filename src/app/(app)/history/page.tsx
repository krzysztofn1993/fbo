import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { HistoryFiltersView } from "@/components/history/history-filters";
import {
  HistoryList,
  HistoryListSkeleton,
  NoHistoryEntries,
  NoMatchingHistoryEntries,
  NoTransactionHistory,
  UnknownTransactionHistory,
} from "@/components/history/history-list";
import { verifySession } from "@/lib/auth/dal";
import { listCategoryTree } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import {
  hasHistoryFilters,
  type HistoryFilters,
  parseHistoryFilters,
  parseHistoryPage,
} from "@/lib/history/filters";
import {
  getHistoryTransaction,
  historyCategoryPaths,
  listHistoryEntries,
} from "@/lib/history/queries";

type SearchParams = PageProps<"/history">["searchParams"];

export default function HistoryPage({ searchParams }: PageProps<"/history">) {
  // The header reads no query string, so it stays outside the boundary; what
  // depends on the filters (the form, the count, an empty result) is inside it.
  return (
    <>
      <PageHeader
        title="Historia zmian"
        description="Decyzje o klasyfikacji transakcji od najnowszej; zawęź je filtrami."
      />
      {/* The session, the query string and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<HistoryListSkeleton />}>
        <HistoryEntries searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/** Whether the transaction filter is the only filter set. */
function onlyTransactionFilter(filters: HistoryFilters): boolean {
  return (
    filters.transactionId !== undefined &&
    filters.kind === undefined &&
    filters.from === undefined &&
    filters.to === undefined
  );
}

async function HistoryEntries({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  const params = await searchParams;
  const filters = parseHistoryFilters(params);
  const requested = parseHistoryPage(params);

  const [list, tree, transaction] = await Promise.all([
    listHistoryEntries(db, filters, requested),
    listCategoryTree(db),
    filters.transactionId === undefined
      ? Promise.resolve(undefined)
      : getHistoryTransaction(db, filters.transactionId),
  ]);

  if (list.total === 0 && !hasHistoryFilters(filters)) {
    return <NoHistoryEntries />;
  }
  return (
    <div className="flex flex-col gap-4">
      <HistoryFiltersView filters={filters} transaction={transaction} />
      {list.total > 0 ? (
        <HistoryList {...list} filters={filters} categoryPaths={historyCategoryPaths(tree)} />
      ) : transaction?.status === "unknown" ? (
        <UnknownTransactionHistory />
      ) : onlyTransactionFilter(filters) ? (
        <NoTransactionHistory />
      ) : (
        <NoMatchingHistoryEntries filters={filters} />
      )}
    </div>
  );
}
