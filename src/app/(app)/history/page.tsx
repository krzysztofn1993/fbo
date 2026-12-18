import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { HistoryFiltersView, type HistoryLookups } from "@/components/history/history-filters";
import {
  HistoryList,
  HistoryListSkeleton,
  NoHistoryEntries,
  NoMatchingHistoryEntries,
  NoSubjectHistory,
  NoTransactionHistory,
  UnknownBatchHistory,
  UnknownSubjectHistory,
  UnknownTransactionHistory,
} from "@/components/history/history-list";
import { historyPageTitle } from "@/i18n/pl";
import { verifySession } from "@/lib/auth/dal";
import { listCategoryTree } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import {
  hasHistoryFilters,
  hasHistoryFormFilters,
  historyCardFilters,
  type HistoryFilters,
  parseHistoryFilters,
  parseHistoryPage,
} from "@/lib/history/filters";
import {
  getHistoryBatch,
  getHistorySubject,
  getHistoryTransaction,
  historyCategoryPaths,
  listHistoryEntries,
  listMergeRedirects,
} from "@/lib/history/queries";

type SearchParams = PageProps<"/history">["searchParams"];

export default function HistoryPage({ searchParams }: PageProps<"/history">) {
  // The header reads no query string, so it stays outside the boundary; what
  // depends on the filters (the form, the count, an empty result) is inside it.
  return (
    <>
      <PageHeader
        title={historyPageTitle}
        titleTerm="history"
        description="Decyzje o danych, od najnowszej; zawęź je filtrami."
      />
      {/* The session, the query string and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<HistoryListSkeleton />}>
        <HistoryEntries searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/** Whether exactly one filter of the cards is set, and no field of the form. */
function onlyOneCardFilter(filters: HistoryFilters): boolean {
  return (
    !hasHistoryFormFilters(filters) && Object.keys(historyCardFilters(filters)).length === 1
  );
}

/**
 * Why a filtered history is empty: a filter of a card names something that is
 * not there; the one filter set is a record that has no entries yet; or
 * nothing matches all the filters. A batch that exists always has entries.
 */
function EmptyFilteredHistory({
  filters,
  transaction,
  batch,
  subject,
}: HistoryLookups & { filters: HistoryFilters }) {
  if (transaction?.status === "unknown") {
    return <UnknownTransactionHistory />;
  }
  if (batch?.status === "unknown") {
    return <UnknownBatchHistory />;
  }
  if (subject?.status === "unknown") {
    return <UnknownSubjectHistory kind={subject.kind} />;
  }
  if (onlyOneCardFilter(filters)) {
    if (filters.transactionId !== undefined) {
      return <NoTransactionHistory />;
    }
    if (subject?.status === "found") {
      return <NoSubjectHistory kind={subject.kind} />;
    }
  }
  return <NoMatchingHistoryEntries filters={filters} />;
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

  // Where merged records went, read once: the list, the subject card and the
  // names of the categories all show the record a merge went into.
  const redirects = await listMergeRedirects(db);
  // What the cards of the filters show, read only for the filters that are set.
  const [list, tree, transaction, batch, subject] = await Promise.all([
    listHistoryEntries(db, filters, requested, redirects),
    listCategoryTree(db),
    filters.transactionId === undefined
      ? Promise.resolve(undefined)
      : getHistoryTransaction(db, filters.transactionId),
    filters.batchId === undefined
      ? Promise.resolve(undefined)
      : getHistoryBatch(db, filters.batchId),
    filters.subject === undefined
      ? Promise.resolve(undefined)
      : getHistorySubject(db, filters.subject, redirects),
  ]);

  if (list.total === 0 && !hasHistoryFilters(filters)) {
    return <NoHistoryEntries />;
  }
  const categoryPaths = historyCategoryPaths(tree, redirects);
  const lookups: HistoryLookups = { transaction, batch, subject };
  return (
    <div className="flex flex-col gap-4">
      <HistoryFiltersView filters={filters} categoryPaths={categoryPaths} {...lookups} />
      {list.total > 0 ? (
        <HistoryList {...list} filters={filters} categoryPaths={categoryPaths} />
      ) : (
        <EmptyFilteredHistory filters={filters} {...lookups} />
      )}
    </div>
  );
}
