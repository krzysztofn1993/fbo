import { Suspense } from "react";
import { z } from "zod";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { TransactionFiltersView } from "@/components/transactions/transaction-filters";
import {
  NoMatchingTransactions,
  NoTransactions,
  TransactionList,
  TransactionListSkeleton,
} from "@/components/transactions/transaction-list";
import { verifySession } from "@/lib/auth/dal";
import { listAccounts, listCategoryTree } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { listReportingCurrencies } from "@/lib/reporting/month-totals";
import {
  hasFilters,
  parseTransactionFilters,
  type TransactionFilters,
} from "@/lib/transactions/filters";
import { listTransactions } from "@/lib/transactions/queries";

// `?page=` is a whole number from 1; anything else, or nothing, is page 1. A
// page beyond the last one is clamped by the query.
const PageParamSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(1))
  .catch(1);

type SearchParams = PageProps<"/transactions">["searchParams"];

export default function TransactionsPage({ searchParams }: PageProps<"/transactions">) {
  // The header reads no query string, so it stays outside the boundary; what
  // depends on the filters (the form, the count, an empty result) is inside it.
  return (
    <>
      <PageHeader title="Transakcje" description="Operacje od najnowszej; zawęź je filtrami." />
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
  const requested = PageParamSchema.parse(params.page);
  const parsed = parseTransactionFilters(params);

  const [accounts, categories, currencies] = await Promise.all([
    listAccounts(db),
    listCategoryTree(db),
    listReportingCurrencies(db),
  ]);

  // An account, category or currency the form does not offer is no filter, so
  // the form always shows what the list is filtered by.
  const categoryIds = new Set(
    categories.flatMap((root) => [root.id, ...root.children.map((child) => child.id)]),
  );
  const filters: TransactionFilters = {
    ...parsed,
    account: accounts.some((account) => account.id === parsed.account)
      ? parsed.account
      : undefined,
    category:
      parsed.category !== undefined && categoryIds.has(parsed.category)
        ? parsed.category
        : undefined,
    currency:
      parsed.currency !== undefined && currencies.includes(parsed.currency)
        ? parsed.currency
        : undefined,
  };

  const list = await listTransactions(db, filters, requested);
  if (list.total === 0 && !hasFilters(filters)) {
    return <NoTransactions />;
  }
  return (
    <div className="flex flex-col gap-4">
      <TransactionFiltersView
        filters={filters}
        accounts={accounts}
        categories={categories}
        currencies={currencies}
      />
      {list.total === 0 ? (
        <NoMatchingTransactions />
      ) : (
        <TransactionList {...list} filters={filters} />
      )}
    </div>
  );
}
