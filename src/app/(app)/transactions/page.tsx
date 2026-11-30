import { Suspense } from "react";
import { z } from "zod";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import {
  NoTransactions,
  TransactionList,
  TransactionListSkeleton,
} from "@/components/transactions/transaction-list";
import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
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
  return (
    <>
      <PageHeader
        title="Transakcje"
        description="Wszystkie operacje, od najnowszej, ze stanem ich klasyfikacji."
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

  const requested = PageParamSchema.parse((await searchParams).page);
  const list = await listTransactions(result.db, {}, requested);
  if (list.total === 0) {
    return <NoTransactions />;
  }
  return <TransactionList {...list} />;
}
