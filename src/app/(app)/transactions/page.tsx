import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { SuggestionsDecidedNotice } from "@/components/transactions/suggestion-confirm";
import { TransactionFiltersView } from "@/components/transactions/transaction-filters";
import {
  MovedNotice,
  NoMatchingTransactions,
  NoTransactions,
  TransactionList,
  TransactionListSkeleton,
} from "@/components/transactions/transaction-list";
import { Button } from "@/components/ui/button";
import { verifySession } from "@/lib/auth/dal";
import { categoryApprovalOptions } from "@/lib/catalog/category-options";
import {
  listAccounts,
  listCategoryTree,
  listLabeledCategoryLabels,
  listPeople,
} from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { listReportingCurrencies } from "@/lib/reporting/month-totals";
import {
  hasFilters,
  parseTransactionFilters,
  parseTransactionsPage,
  type TransactionFilters,
} from "@/lib/transactions/filters";
import { parseMoveNotice, parseSuggestionsNotice } from "@/lib/transactions/move-selection";
import { listTaxLabels, listTransactions } from "@/lib/transactions/queries";

type SearchParams = PageProps<"/transactions">["searchParams"];

export default function TransactionsPage({ searchParams }: PageProps<"/transactions">) {
  // The header reads no query string, so it stays outside the boundary; what
  // depends on the filters (the form, the count, an empty result) is inside it.
  return (
    <>
      <PageHeader
        title="Transakcje"
        description="Operacje od najnowszej; zawęź je filtrami."
        actions={
          <Button asChild>
            <Link href="/transactions/new">
              <Plus aria-hidden="true" data-icon="inline-start" />
              Dodaj transakcję
            </Link>
          </Button>
        }
      />
      {/* The session, the query string and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<TransactionListSkeleton />}>
        <Transactions searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Transactions({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  const params = await searchParams;
  const requested = parseTransactionsPage(params);
  const parsed = parseTransactionFilters(params);

  // The labels and the tax labels serve the manual approval of a row.
  const [accounts, people, categories, currencies, labels, taxLabels] = await Promise.all([
    listAccounts(db),
    listPeople(db),
    listCategoryTree(db),
    listReportingCurrencies(db),
    listLabeledCategoryLabels(db),
    listTaxLabels(db),
  ]);

  // An account, person, category or currency the form does not offer is no filter, so
  // the form always shows what the list is filtered by.
  const categoryIds = new Set(
    categories.flatMap((root) => [root.id, ...root.children.map((child) => child.id)]),
  );
  const filters: TransactionFilters = {
    ...parsed,
    account: accounts.some((account) => account.id === parsed.account)
      ? parsed.account
      : undefined,
    person: people.some((person) => person.id === parsed.person) ? parsed.person : undefined,
    category:
      parsed.category !== undefined && categoryIds.has(parsed.category)
        ? parsed.category
        : undefined,
    currency:
      parsed.currency !== undefined && currencies.includes(parsed.currency)
        ? parsed.currency
        : undefined,
  };

  // What a move to another account did, when the list is where it went back to.
  const moved = parseMoveNotice(params);
  const movedTo =
    moved === null ? undefined : accounts.find((account) => account.id === moved.accountId);
  // What a decision about many suggestions did, when the list is where it went back to.
  const decided = parseSuggestionsNotice(params);

  const list = await listTransactions(db, filters, requested);
  if (list.total === 0 && !hasFilters(filters)) {
    return <NoTransactions />;
  }
  return (
    <div className="flex flex-col gap-4">
      {moved !== null && (
        <MovedNotice
          moved={moved.moved}
          alreadyThere={moved.alreadyThere}
          accountName={movedTo?.name ?? null}
        />
      )}
      {decided !== null && (
        <SuggestionsDecidedNotice decision={decided.decision} count={decided.count} />
      )}
      <TransactionFiltersView
        filters={filters}
        accounts={accounts}
        people={people}
        categories={categories}
        currencies={currencies}
      />
      {list.total === 0 ? (
        <NoMatchingTransactions />
      ) : (
        <TransactionList
          {...list}
          filters={filters}
          approvalOptions={categoryApprovalOptions(categories, labels)}
          taxLabels={taxLabels}
        />
      )}
    </div>
  );
}
