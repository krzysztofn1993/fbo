import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import {
  TransactionDetailsSkeleton,
  TransactionDetailsView,
} from "@/components/transactions/transaction-details";
import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { TransactionIdSchema } from "@/lib/ids";
import { getTransaction } from "@/lib/transactions/queries";

// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/transactions/[id]">["params"];

export default function TransactionPage({ params }: PageProps<"/transactions/[id]">) {
  return (
    <>
      <PageHeader title="Transakcja" back={{ href: "/transactions", label: "← Transakcje" }} />
      {/* The session, the ID and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<TransactionDetailsSkeleton />}>
        <TransactionDetails params={params} />
      </Suspense>
    </>
  );
}

async function TransactionDetails({ params }: { params: Params }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  // A malformed ID and an unknown one end in the same place: not-found.tsx.
  const id = TransactionIdSchema.safeParse((await params).id);
  if (!id.success) {
    notFound();
  }
  const transaction = await getTransaction(result.db, id.data);
  if (transaction === null) {
    notFound();
  }

  return <TransactionDetailsView transaction={transaction} />;
}
