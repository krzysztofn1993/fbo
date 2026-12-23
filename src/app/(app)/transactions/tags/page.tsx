import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { BulkTagsForm, BulkTagsSkeleton, NothingToTag } from "@/components/tags/bulk-tags-form";
import { bulkTagsTexts } from "@/i18n/pl";
import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { readSelectionTagCounts } from "@/lib/tags/bulk-queries";
import type { SelectionTag } from "@/lib/tags/bulk-tags";
import { listTags } from "@/lib/tags/queries";
import { parseTransactionFilters, transactionsHref } from "@/lib/transactions/filters";
import { parseMoveSelection, selectionQuery } from "@/lib/transactions/move-selection";

// The confirmation of a change of the tags of many transactions, reached from
// the bar of the list with the filters of the list and the selection in its
// address (`transactionTagsHref`). The set is counted here when the page is
// shown, and the form sends that count back with the same query.

type SearchParams = PageProps<"/transactions/tags">["searchParams"];

export default function TransactionTagsPage({ searchParams }: PageProps<"/transactions/tags">) {
  return (
    <>
      {/* The link back keeps the filters of the list, read at request time. */}
      <Suspense
        fallback={
          <PageHeader
            title={bulkTagsTexts.title}
            description={bulkTagsTexts.description}
            back={{ href: "/transactions", label: bulkTagsTexts.back }}
          />
        }
      >
        <TagsHeader searchParams={searchParams} />
      </Suspense>
      {/* The session, the query string and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<BulkTagsSkeleton />}>
        <TagsConfirmation searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function TagsHeader({ searchParams }: { searchParams: SearchParams }) {
  const filters = parseTransactionFilters(await searchParams);
  return (
    <PageHeader
      title={bulkTagsTexts.title}
      description={bulkTagsTexts.description}
      back={{ href: transactionsHref(filters), label: bulkTagsTexts.back }}
    />
  );
}

async function TagsConfirmation({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  const params = await searchParams;
  const backHref = transactionsHref(parseTransactionFilters(params));
  const selection = parseMoveSelection(params);
  if (selection === null) {
    return <NothingToTag backHref={backHref} />;
  }

  const [counts, allTags] = await Promise.all([
    readSelectionTagCounts(db, selection),
    listTags(db),
  ]);
  if (counts.total === 0) {
    return <NothingToTag backHref={backHref} />;
  }
  const query = selectionQuery(params);
  return (
    // A page left by a link is kept with its state: another selection starts empty.
    <BulkTagsForm
      key={query}
      query={query}
      total={counts.total}
      tags={allTags.map(
        ({ id, name, color }): SelectionTag => ({
          id,
          name,
          color,
          selectedCount: counts.byTag.get(id) ?? 0,
        }),
      )}
      backHref={backHref}
    />
  );
}
