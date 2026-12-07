import { io } from "next/cache";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import {
  NewTransactionForm,
  NewTransactionFormSkeleton,
  NoAccountsForTransaction,
} from "@/components/transactions/manual-transaction-form";
import { verifySession } from "@/lib/auth/dal";
import { categoryApprovalOptions } from "@/lib/catalog/category-options";
import { listAccounts, listCategoryTree, listLabeledCategoryLabels } from "@/lib/catalog/queries";
import { dayInWarsaw } from "@/lib/dates/day";
import { getDb } from "@/lib/db/client";
import { listTaxLabels } from "@/lib/transactions/queries";

export default function NewTransactionPage() {
  return (
    <>
      <PageHeader
        title="Nowa transakcja"
        description="Na przykład płatność gotówką, której nie ma na wyciągu z banku."
        back={{ href: "/transactions", label: "← Transakcje" }}
      />
      {/* The session, the accounts and the date of today are read at request time, inside this boundary. */}
      <Suspense fallback={<NewTransactionFormSkeleton />}>
        <NewTransaction />
      </Suspense>
    </>
  );
}

async function NewTransaction() {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  const [accounts, tree, labels, taxLabels] = await Promise.all([
    listAccounts(result.db),
    listCategoryTree(result.db),
    listLabeledCategoryLabels(result.db),
    listTaxLabels(result.db),
  ]);
  if (accounts.length === 0) {
    return <NoAccountsForTransaction />;
  }
  // The clock is read at request time only, after this suspension point.
  await io();
  return (
    <NewTransactionForm
      accounts={accounts}
      options={categoryApprovalOptions(tree, labels)}
      taxLabels={taxLabels}
      today={dayInWarsaw(new Date())}
    />
  );
}
