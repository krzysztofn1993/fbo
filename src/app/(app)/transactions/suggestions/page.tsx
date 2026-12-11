import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import {
  NothingToDecide,
  SuggestionConfirmationSkeleton,
  SuggestionDecisionForm,
} from "@/components/transactions/suggestion-confirm";
import { bulkSuggestionTexts } from "@/i18n/pl";
import { verifySession } from "@/lib/auth/dal";
import {
  listSuggestionGroups,
  suggestionGroupTotal,
} from "@/lib/category-suggestions/bulk-queries";
import { getDb } from "@/lib/db/client";
import {
  parseTransactionFilters,
  type SearchParamValues,
  transactionsHref,
} from "@/lib/transactions/filters";
import { parseMoveSelection, parseSuggestionDecision } from "@/lib/transactions/move-selection";

// The confirmation of a decision about the suggestions of categories of many
// transactions, reached from the bar of the list with the filters of the
// list, the selection and the decision (`action=approve` or `reject`) in its
// address (`transactionSuggestionsHref`). The pending suggestions of the
// selection are counted here when the page is shown, and the form sends that
// count back with the same query.

type SearchParams = PageProps<"/transactions/suggestions">["searchParams"];

/** The query string the page was opened with, as the form sends it back. */
function queryOf(params: SearchParamValues): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const item of value === undefined ? [] : Array.isArray(value) ? value : [value]) {
      query.append(key, item);
    }
  }
  return query.toString();
}

export default function TransactionSuggestionsPage({
  searchParams,
}: PageProps<"/transactions/suggestions">) {
  return (
    <>
      {/* The title names the decision and the link back keeps the filters of the list, read at request time. */}
      <Suspense
        fallback={
          <PageHeader
            title={bulkSuggestionTexts.fallbackTitle}
            back={{ href: "/transactions", label: bulkSuggestionTexts.back }}
          />
        }
      >
        <SuggestionsHeader searchParams={searchParams} />
      </Suspense>
      {/* The session, the query string and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<SuggestionConfirmationSkeleton />}>
        <SuggestionsConfirmation searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function SuggestionsHeader({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const filters = parseTransactionFilters(params);
  const decision = parseSuggestionDecision(params);
  return (
    <PageHeader
      title={
        decision === null ? bulkSuggestionTexts.fallbackTitle : bulkSuggestionTexts.title[decision]
      }
      description={decision === null ? undefined : bulkSuggestionTexts.description[decision]}
      back={{ href: transactionsHref(filters), label: bulkSuggestionTexts.back }}
    />
  );
}

async function SuggestionsConfirmation({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  const params = await searchParams;
  const backHref = transactionsHref(parseTransactionFilters(params));
  const selection = parseMoveSelection(params);
  const decision = parseSuggestionDecision(params);
  if (selection === null || decision === null) {
    return <NothingToDecide backHref={backHref} />;
  }

  const groups = await listSuggestionGroups(db, selection);
  if (suggestionGroupTotal(groups) === 0) {
    return <NothingToDecide backHref={backHref} />;
  }
  return (
    <SuggestionDecisionForm
      decision={decision}
      query={queryOf(params)}
      groups={groups}
      backHref={backHref}
    />
  );
}
