import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import {
  MixedCurrencies,
  MoveConfirmationSkeleton,
  MoveTransactionsForm,
  NothingToMove,
} from "@/components/transactions/move-confirmation";
import { verifySession } from "@/lib/auth/dal";
import { listAccounts } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import {
  parseTransactionFilters,
  type SearchParamValues,
  transactionsHref,
} from "@/lib/transactions/filters";
import { groupCurrencies, groupTotal } from "@/lib/transactions/move-impact";
import { parseMoveSelection } from "@/lib/transactions/move-selection";
import { listMoveGroups } from "@/lib/transactions/queries";

// The confirmation of a move of transactions to another account, reached from
// the bar of the list with the filters of the list and the selection in its
// address (`transactionMoveHref`). The set is counted here when the page is
// shown, and the form sends that count back with the same query.

type SearchParams = PageProps<"/transactions/move">["searchParams"];

const TITLE = "Przeniesienie na inne konto";
const DESCRIPTION = "Wybierz konto, na które trafią zaznaczone transakcje, i potwierdź.";
const BACK_LABEL = "← Transakcje";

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

export default function MoveTransactionsPage({ searchParams }: PageProps<"/transactions/move">) {
  return (
    <>
      {/* The link back keeps the filters of the list, read at request time. */}
      <Suspense
        fallback={
          <PageHeader
            title={TITLE}
            description={DESCRIPTION}
            back={{ href: "/transactions", label: BACK_LABEL }}
          />
        }
      >
        <MoveHeader searchParams={searchParams} />
      </Suspense>
      {/* The session, the query string and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<MoveConfirmationSkeleton />}>
        <MoveConfirmation searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function MoveHeader({ searchParams }: { searchParams: SearchParams }) {
  const filters = parseTransactionFilters(await searchParams);
  return (
    <PageHeader
      title={TITLE}
      description={DESCRIPTION}
      back={{ href: transactionsHref(filters), label: BACK_LABEL }}
    />
  );
}

async function MoveConfirmation({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  const params = await searchParams;
  const filters = parseTransactionFilters(params);
  const backHref = transactionsHref(filters);
  const selection = parseMoveSelection(params);
  if (selection === null) {
    return <NothingToMove backHref={backHref} />;
  }

  const [groups, accounts] = await Promise.all([listMoveGroups(db, selection), listAccounts(db)]);
  if (groupTotal(groups) === 0) {
    return <NothingToMove backHref={backHref} />;
  }
  const currencies = groupCurrencies(groups);
  if (currencies.length > 1) {
    return <MixedCurrencies groups={groups} filters={filters} />;
  }
  const [currency] = currencies;
  return (
    <MoveTransactionsForm
      query={queryOf(params)}
      groups={groups}
      targets={accounts.filter((account) => account.currency === currency)}
      backHref={backHref}
    />
  );
}
