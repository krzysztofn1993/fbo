import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { MatchedItemCard } from "@/components/fixed-plan/matched-item-card";
import { TransactionTagEditor, TransactionTagsCard } from "@/components/tags/transaction-tag-editor";
import { CategorySuggestionCard } from "@/components/transactions/category-suggestion-card";
import { ClassificationForm } from "@/components/transactions/classification-form";
import { DeleteTransactionCard } from "@/components/transactions/manual-transaction-form";
import { TransactionSettingsForm } from "@/components/transactions/transaction-settings-form";
import {
  TransactionDetailsSkeleton,
  TransactionDetailsView,
} from "@/components/transactions/transaction-details";
import { verifySession } from "@/lib/auth/dal";
import {
  type ModelSuggestionState,
  modelSuggestionState,
} from "@/lib/category-suggestions/model-in-flight";
import { latestChatApproval } from "@/lib/chat/proposal-queries";
import { categoryApprovalOptions } from "@/lib/catalog/category-options";
import {
  listAccounts,
  listCategoryTree,
  listLabeledCategoryLabels,
  listPeople,
} from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { getTransactionFixedPlanMatch } from "@/lib/fixed-plan/queries";
import { type TransactionId, TransactionIdSchema } from "@/lib/ids";
import { listTags } from "@/lib/tags/queries";
import {
  parseTransactionFilters,
  parseTransactionsPage,
  type TransactionFilters,
  transactionsHref,
} from "@/lib/transactions/filters";
import { getTransaction, listTaxLabels } from "@/lib/transactions/queries";

// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/transactions/[id]">["params"];
type SearchParams = PageProps<"/transactions/[id]">["searchParams"];

const BACK_LABEL = "← Transakcje";

/**
 * The filters and the page of the list the transaction was opened from, which
 * its address carries (`transactionDetailsHref`). Read as the list reads them;
 * an account, category or tag the list does not know is passed on, because the
 * list page leaves it out itself.
 */
async function readReturnTo(
  searchParams: SearchParams,
): Promise<{ filters: TransactionFilters; page: number }> {
  const params = await searchParams;
  return { filters: parseTransactionFilters(params), page: parseTransactionsPage(params) };
}

export default function TransactionPage({ params, searchParams }: PageProps<"/transactions/[id]">) {
  return (
    <>
      {/* The query string is read at request time, so the link back to the list
          with its filters is inside a boundary; until then it leads to the whole list. */}
      <Suspense
        fallback={<PageHeader title="Transakcja" back={{ href: "/transactions", label: BACK_LABEL }} />}
      >
        <TransactionHeader searchParams={searchParams} />
      </Suspense>
      {/* The session, the ID and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<TransactionDetailsSkeleton />}>
        <TransactionDetails params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/**
 * Whether the app is asking the local model about `transaction` right now, or
 * its question failed a moment ago; read at request time, after the session.
 * A transaction with parts waits for no suggestion, so a question still
 * marked for it is not shown.
 */
function currentModelState(transaction: {
  id: TransactionId;
  parts: readonly unknown[];
}): ModelSuggestionState {
  return transaction.parts.length === 0 ? modelSuggestionState(transaction.id, Date.now()) : "none";
}

async function TransactionHeader({ searchParams }: { searchParams: SearchParams }) {
  const { filters, page } = await readReturnTo(searchParams);
  return (
    <PageHeader
      title="Transakcja"
      back={{ href: transactionsHref(filters, page), label: BACK_LABEL }}
    />
  );
}

async function TransactionDetails({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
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
  const [
    transaction,
    fixedPlanMatch,
    chatApproval,
    tree,
    labels,
    taxLabels,
    accounts,
    people,
    allTags,
    returnTo,
  ] = await Promise.all([
    getTransaction(result.db, id.data),
    getTransactionFixedPlanMatch(result.db, id.data),
    latestChatApproval(result.db, id.data),
    listCategoryTree(result.db),
    listLabeledCategoryLabels(result.db),
    listTaxLabels(result.db),
    listAccounts(result.db),
    listPeople(result.db),
    listTags(result.db),
    readReturnTo(searchParams),
  ]);
  if (transaction === null) {
    notFound();
  }

  return (
    <TransactionDetailsView
      transaction={transaction}
      returnFilters={returnTo.filters}
      chatApproval={chatApproval}
      categorySuggestion={
        <CategorySuggestionCard
          suggestion={transaction.categorySuggestion}
          version={transaction.version}
          transactionId={transaction.id}
          modelState={currentModelState(transaction)}
        />
      }
      classification={
        <ClassificationForm
          transaction={transaction}
          suggestion={fixedPlanMatch ?? undefined}
          options={categoryApprovalOptions(tree, labels)}
          taxLabels={taxLabels}
        />
      }
      fixedPlan={
        fixedPlanMatch === null ? null : (
          <MatchedItemCard match={fixedPlanMatch} transactionId={transaction.id} />
        )
      }
      tags={
        <TransactionTagsCard>
          <TransactionTagEditor
            transactionId={transaction.id}
            tags={transaction.tags}
            allTags={allTags}
            linked
          />
        </TransactionTagsCard>
      }
      settings={
        <TransactionSettingsForm transaction={transaction} accounts={accounts} people={people} />
      }
      deletion={
        transaction.origin === "manual" ? <DeleteTransactionCard transaction={transaction} /> : null
      }
    />
  );
}
